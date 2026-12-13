import type { DeepReadonly, DraftEnvelope } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { toDistanceUnits } from '../../vendor/mobile-station/packages/station-core/src/numbers.ts';
import { sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { parseInputRecordRef } from '../../src/domain/editor/inputRecords.ts';
import { scaledDistance } from '../../src/domain/geometry.ts';
import type { InputRecordValue } from './records.ts';
import { distanceAnchorKey, scaleAnchorKey, type TrustAnchors } from './anchors.ts';

/**
 * cms-managed-1 공개 사본(managed-data-contract 6절, 12.8절). 초안과 내부 이력은 바꾸지 않고 게시할 때 새 사본을 만듭니다.
 * - 검증·승인 근거 참조: 같은 초안 ZIP 안에서만 의미 있는 불투명 토큰으로 바꿉니다(원래 문자열을 남기지 않음).
 * - 층 축척(metersPerUnit·scaleEvidenceRef): null. 모바일은 층 축척을 쓰지 않습니다.
 * - 거리·소요 시간: 신뢰할 수 있는 실제 측정값만 토큰과 함께 남기고, 근거를 확인할 수 없는 값은 null(무단위).
 * 토큰과 원래 참조의 대응은 게시 감사 기록에만 남습니다.
 */
type Data = DeepReadonly<DraftEnvelope>['data'];
type Edge = Data['edges'][number];
type Floor = Data['floors'][number];
type Measured = NonNullable<Edge['distanceMeters']>;

export interface TokenLink { token: string; field: string; original: string }
export interface PublicCopy {
  data: Data;
  links: TokenLink[];
  /** 공개 사본에서 거리를 뺀 열린 구간(근거를 확인할 수 없음). 권장사항 표시용입니다. */
  untrustedDistanceEdgeIds: string[];
  /** 공개 사본에 원래 내부 참조나 내부 도면처럼 보이는 문자열이 남은 위치. 하나라도 있으면 게시를 막습니다. */
  leaks: { path: string; reason: string }[];
}

/** 서버가 기록한 입력 행위를 읽는 함수입니다(records.ts `inputRecord`). 기록이 없으면 null. */
export type InputRecordLookup = (ref: string) => Promise<InputRecordValue | null>;

const utf8 = (value: string) => new TextEncoder().encode(value);

/** 같은 초안 ZIP(비공개 해시)과 원래 참조로만 정해지는 토큰입니다. 같은 revision을 다시 만들어도 같습니다. */
async function tokenFor(salt: string, original: string) {
  return `cms-${(await sha256(utf8(`${salt}\n${original}`))).slice(0, 32)}`;
}

/**
 * 거리 값을 공개할 수 있는지 판정합니다. 측정 방법·단위·근거가 모두 서버 기록으로 확인될 때만 참입니다(6-A).
 * - 실측(survey)
 *   - CMS 입력 참조: 이 구간의 거리 입력이고, 서버가 그 저장에서 입력을 확인해 남긴 기록(records.ts `recordInputs`)이 있으며
 *     기록된 값과 지금 값이 같아야 합니다. 형식만 맞는 참조, 다른 구간·이전 revision에서 옮긴 참조, 값만 바꾼 참조는 신뢰하지 않습니다.
 *   - 그 밖의 기존 근거 문자열: 구간이 검증 상태이고, 서버가 저장한 기존 공개본에 같은 구간·revision·거리 값이 검증된 상태로 있어야 합니다.
 *     초안 ZIP에만 있는 검증 상태는 근거로 쓰지 않습니다.
 * - 축척(scaledMap): 같은 층 구간이고, 층 축척·근거와 일치하며 geometry로 다시 계산한 값과 같고,
 *   - CMS 축척 입력 참조: 서버 입력 기록이 있고 기록된 축척과 지금 층 축척이 같아야 합니다.
 *   - 기존 근거: 층과 구간이 검증 상태이고 둘 다 기존 공개본의 검증된 값과 같아야 합니다.
 * 관리자 입력 기록은 입력 사실일 뿐 현장 검증이 아니며, verification을 바꾸지 않습니다. 그 밖의 값(estimate·synthetic·근거 없음)은 신뢰하지 않습니다.
 */
async function trustedDistance(edge: Edge, data: Data, recorded: InputRecordLookup, anchors: () => Promise<TrustAnchors>): Promise<boolean> {
  const value = edge.distanceMeters;
  if (!value || (value.source !== 'survey' && value.source !== 'scaledMap') || !value.evidenceRef?.trim() || toDistanceUnits(value.value) === null) return false;
  const parsed = parseInputRecordRef(value.evidenceRef);
  if (value.source === 'survey') {
    if (parsed) {
      if (parsed.kind !== 'distance' || parsed.targetId !== edge.id) return false;
      const saved = await recorded(value.evidenceRef);
      return saved?.inputKind === 'distance' && saved.targetId === edge.id && saved.value === value.value;
    }
    return edge.verification.status === 'verified' && (await anchors()).verifiedDistances.has(distanceAnchorKey(edge));
  }
  const floorId = data.nodes.find(node => node.id === edge.fromNodeId)?.floorId;
  if (!floorId || data.nodes.find(node => node.id === edge.toNodeId)?.floorId !== floorId) return false;
  const floor = data.floors.find(row => row.id === floorId) as Floor | undefined;
  if (!floor || floor.scaleEvidenceRef !== value.evidenceRef) return false;
  if (scaledDistance(edge.geometry, floor)?.value !== value.value) return false;
  if (parsed) {
    if (parsed.kind !== 'scale' || parsed.targetId !== floor.id) return false;
    const saved = await recorded(value.evidenceRef);
    return saved?.inputKind === 'scale' && saved.targetId === floor.id && saved.metersPerUnit === floor.metersPerUnit;
  }
  if (floor.verification.status !== 'verified' || edge.verification.status !== 'verified') return false;
  const found = await anchors();
  return found.verifiedScales.has(scaleAnchorKey(floor)) && found.verifiedDistances.has(distanceAnchorKey(edge));
}

/**
 * 소요 시간은 CMS가 만들지 않습니다. 기존 값은 측정 방법과 근거가 있고 구간이 검증된 경우에만 남깁니다.
 * 6-A: 구간 검증 상태는 서버가 저장한 기존 공개본에서 같은 구간·revision의 검증된 거리로 확인될 때만 인정합니다.
 */
async function trustedSeconds(edge: Edge, anchors: () => Promise<TrustAnchors>): Promise<boolean> {
  const value = edge.estimatedSeconds;
  return Boolean(value && (value.source === 'survey' || value.source === 'scaledMap') && value.evidenceRef?.trim()
    && Number.isFinite(value.value) && value.value > 0 && edge.verification.status === 'verified'
    && edge.distanceMeters && (await anchors()).verifiedDistances.has(distanceAnchorKey(edge)));
}

// 내부 도면 번호·원본 파일·CMS 입력 참조처럼 보이는 문자열입니다(공개 사본 전체 검사, 6절).
const LEAK_PATTERNS: [RegExp, string][] = [
  [/\b[A-Z]{1,2}\d{6,8}-\d{2,3}\b/, '내부 도면 번호처럼 보이는 문자열'],
  [/\.(?:dwg|dxf|pdf)\b/i, '원본 도면 파일 이름처럼 보이는 문자열'],
  [/cms-input\./, 'CMS 내부 입력 기록 참조'],
];

function scan(value: unknown, path: string, originals: ReadonlySet<string>, leaks: PublicCopy['leaks']) {
  if (typeof value === 'string') {
    if (originals.has(value) || [...originals].some(original => original.length >= 8 && value.includes(original))) leaks.push({ path, reason: '원래 내부 근거 참조' });
    else for (const [pattern, reason] of LEAK_PATTERNS) if (pattern.test(value)) { leaks.push({ path, reason }); break; }
    return;
  }
  if (Array.isArray(value)) { value.forEach((child, index) => scan(child, `${path}/${index}`, originals, leaks)); return; }
  if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) scan(child, `${path}/${key}`, originals, leaks);
}

/** 공개 사본을 만듭니다. salt는 비공개 초안 ZIP 해시입니다(공개 manifest에는 없음). */
export async function managedPublicCopy(source: Data, salt: string, recorded: InputRecordLookup, anchors: () => Promise<TrustAnchors>): Promise<PublicCopy> {
  const links: TokenLink[] = [];
  const originals = new Set<string>();
  async function token(field: string, original: string) {
    originals.add(original);
    const value = await tokenFor(salt, original);
    links.push({ token: value, field, original });
    return value;
  }
  async function reviewed<T extends { verification: Edge['verification'] }>(row: T, field: string): Promise<T> {
    const verification = row.verification;
    if (verification.status !== 'verified') return row;
    return { ...row, verification: { ...verification, evidence: { ...verification.evidence, reference: await token(`${field}/verification`, verification.evidence.reference) } } };
  }
  const untrustedDistanceEdgeIds: string[] = [];
  const edges: Edge[] = [];
  for (const edge of source.edges) {
    const field = `edges/${edge.id}`;
    let distanceMeters: Measured | null = null;
    if (edge.distanceMeters && await trustedDistance(edge, source, recorded, anchors)) {
      distanceMeters = { ...edge.distanceMeters, evidenceRef: await token(`${field}/distanceMeters`, edge.distanceMeters.evidenceRef!) };
    } else if (edge.status === 'open') untrustedDistanceEdgeIds.push(edge.id);
    if (edge.distanceMeters?.evidenceRef) originals.add(edge.distanceMeters.evidenceRef);
    const seconds = edge.estimatedSeconds;
    if (seconds?.evidenceRef) originals.add(seconds.evidenceRef);
    const estimatedSeconds = seconds && await trustedSeconds(edge, anchors) ? { ...seconds, evidenceRef: await token(`${field}/estimatedSeconds`, seconds.evidenceRef!) } : null;
    const guide = await reviewed(edge.guide, `${field}/guide`);
    const direction = guide.direction ? await reviewed(guide.direction, `${field}/guide/direction`) : null;
    edges.push(await reviewed({ ...edge, distanceMeters, estimatedSeconds, guide: { ...guide, direction } }, field));
  }
  const floors: Floor[] = [];
  for (const floor of source.floors) {
    if (floor.scaleEvidenceRef) originals.add(floor.scaleEvidenceRef);
    floors.push(await reviewed({ ...floor, metersPerUnit: null, scaleEvidenceRef: null }, `floors/${floor.id}`));
  }
  const assets: Data['assets'][number][] = [];
  for (const asset of source.assets) {
    const approval = asset.usageApproval.status === 'approved'
      ? { status: 'approved' as const, evidenceRef: await token(`assets/${asset.id}/usageApproval`, asset.usageApproval.evidenceRef) } : asset.usageApproval;
    assets.push(await reviewed({ ...asset, usageApproval: approval }, `assets/${asset.id}`));
  }
  const nodes = await Promise.all(source.nodes.map(row => reviewed(row, `nodes/${row.id}`)));
  const destinations = await Promise.all(source.destinations.map(row => reviewed(row, `destinations/${row.id}`)));
  const qrLocations = await Promise.all(source.qrLocations.map(row => reviewed(row, `qrLocations/${row.id}`)));
  const station = await reviewed(source.station, 'station');
  const data = { ...source, station, floors, nodes, edges, destinations, qrLocations, assets } as Data;
  const leaks: PublicCopy['leaks'] = [];
  scan(data, '/data', originals, leaks);
  // 같은 원래 참조가 여러 곳에 쓰여도 대응 기록은 한 번이면 됩니다.
  const unique = [...new Map(links.map(link => [`${link.field}\n${link.token}`, link])).values()];
  return { data, links: unique, untrustedDistanceEdgeIds, leaks };
}
