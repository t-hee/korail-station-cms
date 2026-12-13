import {
  findManagedRoute, validatePublishedDataset, type DeepReadonly, type DraftEnvelope, type Issue, type PackageFile, type PublishedEnvelope, type Validated,
} from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { trustedDistances } from '../../vendor/mobile-station/packages/station-core/src/pilot.ts';
import { FACILITY_TYPES } from '../../src/domain/facilityTypes.ts';

/**
 * 5-F 게시 검사 결과(managed-data-contract 5절). 사전 검사(validate)와 실제 게시(publish)가 같은 함수로 만든 같은 목록을 씁니다.
 * - blocker: 게시를 막는 실제 오류. 대상과 원인 코드를 함께 돌려줍니다.
 * - recommendation: 선택 정보 누락·현재 통행 제한·모바일 미연결 메뉴. 게시를 막지 않습니다.
 * 값 자체(문구·근거 문자열)는 담지 않습니다. 대상 ID와 JSON 경로만 담습니다.
 */
type Data = DeepReadonly<DraftEnvelope>['data'];
export type FindingTarget = { kind: 'station' | 'category' | 'menu' | 'floor' | 'node' | 'edge' | 'destination' | 'qr' | 'asset' | 'document'; id: string };
export interface Finding {
  severity: 'blocker' | 'recommendation';
  code: string;
  target: FindingTarget | null;
  path?: string;
  route?: { qrId: string; destinationId: string };
  /** 모바일 미연결 메뉴: 모바일 시설 메뉴 어디에도 나오지 않는 목적지 ID */
  destinationIds?: string[];
  /** 한도 초과 차단 오류의 현재 값과 한도입니다(숫자만 담고 문구·근거 값은 담지 않음). */
  measure?: { value: number; limit: number; unit: 'pixels' | 'bytes' };
}

/** 자동 연결 검사를 하는 QR×목적지 조합의 상한입니다. 넘으면 연결을 확인할 수 없으므로 게시를 막습니다. */
export const ROUTE_CHECK_LIMIT = 2500;

const collections: Record<string, FindingTarget['kind']> = {
  categories: 'category', navigationEntries: 'menu', floors: 'floor', nodes: 'node', edges: 'edge',
  destinations: 'destination', qrLocations: 'qr', assets: 'asset',
};

function targetOf(path: string, recordId: string | undefined, data: Data | null): FindingTarget | null {
  const match = /^\/data\/([A-Za-z]+)(?:\/(\d+))?/.exec(path);
  if (!match) return recordId ? { kind: 'document', id: recordId } : null;
  const [, field = '', index] = match;
  if (field === 'station') return { kind: 'station', id: recordId ?? data?.station.id ?? '' };
  const kind = collections[field];
  if (!kind) return recordId ? { kind: 'document', id: recordId } : null;
  const rows = data ? (data as unknown as Record<string, readonly { id: string }[]>)[field] : undefined;
  const id = recordId ?? (index !== undefined ? rows?.[Number(index)]?.id : undefined);
  return id ? { kind, id } : null;
}

/** 모바일 검사기(validatePublishedDataset·validateDjnPilotPublished)의 오류는 차단 오류 그대로 옮깁니다(낮추지 않음). 경고는 권장사항입니다. */
export function issueFindings(issues: readonly Issue[], data: Data | null): Finding[] {
  return issues.map(issue => ({
    severity: issue.severity === 'error' ? 'blocker' as const : 'recommendation' as const,
    code: issue.code, target: targetOf(issue.path, issue.recordId, data), path: issue.path,
  }));
}

/** 공개 사본 경로(/data/...)로 대상 레코드를 찾은 차단 오류입니다. 값은 담지 않습니다. */
export function pathBlocker(code: string, path: string, data: Data): Finding {
  return blocker(code, targetOf(path, undefined, data), path);
}

export function blocker(code: string, target: FindingTarget | null = null, path?: string): Finding {
  return { severity: 'blocker', code, target, ...(path ? { path } : {}) };
}

/** 현재 값과 한도를 함께 알리는 한도 초과 차단 오류입니다. */
export function limitBlocker(code: string, target: FindingTarget, measure: NonNullable<Finding['measure']>): Finding {
  return { ...blocker(code, target), measure };
}

function recommendation(code: string, target: FindingTarget | null, extra: Partial<Finding> = {}): Finding {
  return { severity: 'recommendation', code, target, ...extra };
}

type Closure = { status: 'fresh'; closedEdgeIds: readonly string[] };

/**
 * QR×목적지 연결 검사. 자체 경로 탐색 없이 모바일 `findManagedRoute`만 씁니다.
 * 1. 모든 구간을 연 사본(정적 통행 상태 open, 통행 기록 없음)에서 길이 없으면 구조 단절 → 차단 오류.
 * 2. 실제 게시 문서와 현재 통행 상태에서만 길이 없으면 → 권장사항(지금 통행 제한 때문에 이용할 수 없음).
 * 같은 노드(QR 위치가 곧 목적지)는 경로가 필요 없으므로 통과입니다. 비활성 QR은 모바일이 안내를 시작하지 않으므로 검사하지 않습니다.
 */
export function routeFindings(dataset: Validated<PublishedEnvelope>, files: readonly PackageFile[], closure: Closure | null): Finding[] {
  const data = dataset.data;
  const qrs = data.qrLocations.filter(qr => qr.status === 'active');
  if (qrs.length * data.destinations.length > ROUTE_CHECK_LIMIT) return [blocker('route.check-limit', { kind: 'document', id: data.station.id })];
  const opened = validatePublishedDataset({ ...dataset, data: { ...data, edges: data.edges.map(edge => ({ ...edge, status: 'open' })) } }, files);
  if (!opened.ok) return [blocker('route.check-unavailable', { kind: 'document', id: data.station.id })];
  const findings: Finding[] = [];
  const query = (qrId: string, destinationId: string) =>
    ({ stationId: data.station.id, publicationVersion: dataset.publicationVersion, origin: { kind: 'qr' as const, qrId }, destinationId, profile: 'shortest' as const });
  const context = (closed: readonly string[]) =>
    ({ purpose: 'operational' as const, engineVersion: dataset.engineVersion, publicationTrusted: true as const, closure: { status: 'fresh' as const, closedEdgeIds: [...closed] } });
  for (const qr of qrs) {
    for (const destination of data.destinations) {
      const target: FindingTarget = { kind: 'qr', id: qr.id };
      const route = { qrId: qr.id, destinationId: destination.id };
      const structural = findManagedRoute(opened.value.dataset, query(qr.id, destination.id), context([]));
      if (!structural.ok && structural.error.code === 'same-node') continue;
      if (!structural.ok) {
        findings.push({ ...blocker(structural.error.code === 'no-route' ? 'route.disconnected' : `route.${structural.error.code}`, target), route });
        continue;
      }
      const now = findManagedRoute(dataset, query(qr.id, destination.id), context(closure?.closedEdgeIds ?? []));
      if (!now.ok && now.error.code !== 'same-node') findings.push(recommendation('route.unavailable-now', target, { route }));
    }
  }
  return findings;
}

/**
 * 모바일 시설 메뉴 규칙(모바일 34f3b46 `cmsFacilityCatalog`): `facilities` 분류의 목적지 메뉴 가운데 고정 slug와
 * 기존 화장실 호환 항목만 시설 메뉴로 씁니다. 그 밖의 항목(기존 UUID 메뉴)은 ID를 바꾸거나 다른 유형에 잇지 않고 권장사항만 보입니다.
 */
export function menuFindings(data: Data): Finding[] {
  const slugs = new Set(FACILITY_TYPES.map(type => type.id));
  const facilityMenus = data.navigationEntries.filter(entry => entry.categoryId === 'facilities' && entry.target.kind === 'destinations');
  const recognized = (entry: (typeof facilityMenus)[number]) => entry.target.kind === 'destinations' && (slugs.has(entry.id) ||
    (entry.id === 'restrooms-nursing' && entry.legacyMobileDestinationId === 'restrooms' && entry.target.destinationIds.length === 1));
  const shown = new Set(facilityMenus.filter(recognized).flatMap(entry => entry.target.kind === 'destinations' ? entry.target.destinationIds : []));
  return facilityMenus.filter(entry => !recognized(entry)).map(entry => {
    const ids = entry.target.kind === 'destinations' ? entry.target.destinationIds : [];
    return recommendation('menu.unrecognized', { kind: 'menu', id: entry.id }, { destinationIds: ids.filter(id => !shown.has(id)) });
  });
}

/**
 * 선택 정보 누락(managed-data-contract 5.2절). source는 관리자가 저장한 초안, published는 실제로 공개할 문서의 data입니다.
 * 거리·소요 시간은 공개 문서 기준(근거를 확인할 수 없어 뺀 값 포함), 축척은 초안 기준입니다(공개 문서는 축척을 비움).
 * 차단 오류가 있어 모바일 검사를 통과하지 못한 문서에도 같이 보여 주도록 검증 전 문서를 읽기만 합니다.
 * 무단위 판정은 모바일 `trustedDistances`(cms-managed-1의 `unitlessPublication` 기준)를 그대로 씁니다.
 */
export function optionalFindings(source: Data, published: Data): Finding[] {
  const findings: Finding[] = [];
  const shown = new Map(published.edges.map(edge => [edge.id, edge]));
  const unitless = !trustedDistances(published.edges);
  if (unitless) findings.push(recommendation('distance.unitless', { kind: 'document', id: published.station.id }));
  for (const floor of source.floors) {
    const target: FindingTarget = { kind: 'floor', id: floor.id };
    if (floor.mapAssetId === null) findings.push(recommendation('floor.map-missing', target));
    else if (floor.metersPerUnit === null) findings.push(recommendation('floor.scale-missing', target));
  }
  for (const edge of source.edges) {
    const target: FindingTarget = { kind: 'edge', id: edge.id };
    const guide = edge.guide;
    if (guide.photo === null) findings.push(recommendation('guide.photo-missing', target));
    else if (guide.arrow === null) findings.push(recommendation('guide.arrow-missing', target));
    if (guide.landmark === null) findings.push(recommendation('guide.landmark-missing', target));
    if (edge.status !== 'open') continue;
    const public_ = shown.get(edge.id);
    if (edge.distanceMeters === null) findings.push(recommendation('distance.missing', target));
    else if (!public_?.distanceMeters) findings.push(recommendation('distance.untrusted', target));
    if (!unitless && !public_?.estimatedSeconds) findings.push(recommendation('duration.missing', target));
  }
  return findings;
}

function order(a: Finding, b: Finding) {
  const key = (f: Finding) => [f.severity === 'blocker' ? '0' : '1', f.code, f.target?.kind ?? '', f.target?.id ?? '', f.route?.destinationId ?? '', f.path ?? ''].join('\u0000');
  const left = key(a), right = key(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(order);
}
