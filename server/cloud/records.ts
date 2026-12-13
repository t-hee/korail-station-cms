import type { DeepReadonly, DraftEnvelope } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { readJson, type StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';
import { canonical, jsonBytes, sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { parseInputRecordRef } from '../../src/domain/editor/inputRecords.ts';
import { record } from './proofs.ts';
import { anchorMediaKey, type TrustAnchors } from './anchors.ts';

/**
 * 5단계 서버 내부 기록(managed-data-contract 11절).
 * - 관리자 신원은 서버 인증 결과(Access subject)만, 시각은 서버 시각만 씁니다. 클라이언트가 보낸 이름·시각은 쓰지 않습니다.
 * - 수행하지 않은 현장 확인·검증·승인은 기록하지 않습니다. 기존 검증·승인 이력은 바꾸거나 지우지 않습니다.
 * - 공개 문서와 공개 API에는 이 기록을 넣지 않습니다.
 */
type Data = DeepReadonly<DraftEnvelope>['data'];
type AssetRow = Data['assets'][number];

/** 게시 최종 확인 문구의 버전 식별자입니다. 문구를 바꾸면 버전을 올립니다. */
export const CONFIRMATION_VERSION = 'cms-publish-confirmation-1';

const utf8 = (value: string) => new TextEncoder().encode(value);
const hashName = async (value: string) => sha256(utf8(value));

/** 사진 사용 권한 확인은 자산 ID·revision·파일 해시에 묶습니다. 파일이 바뀌면 이전 확인을 쓰지 않습니다. */
export const mediaKey = (asset: Pick<AssetRow, 'id' | 'revision' | 'contentHash'>) => `${asset.id}:${asset.revision}:${asset.contentHash}`;
const mediaLedgerKey = async (stationRoot: string, key: string) => `${stationRoot}/operations/media-rights/${await hashName(key)}.json`;

export interface MediaRights {
  /** 사용 불가로 표시된 자산(rejected). 어떤 확인으로도 공개하지 않습니다. */
  rejected: AssetRow[];
  /**
   * 서버 기록으로 이전 사용 승인을 확인할 수 없는 자산. 게시 최종 확인(확인란 하나)에 함께 넣습니다.
   * 승인 대기(pending) 자산과, 초안 ZIP에만 승인(approved)으로 적혀 있고 서버 기록이 없는 자산이 들어갑니다.
   */
  pending: AssetRow[];
  /** pending 가운데 초안에는 승인으로 적혀 있지만 서버 기록이 없는 자산(6-A). 이전 승인 이력으로 보지 않습니다. */
  unrecorded: AssetRow[];
}

/**
 * 공개 사본에 들어갈 자산의 사용 권한 상태를 나눕니다(6-A).
 * - 초안의 승인(approved) 값만으로 기존 승인을 믿지 않습니다. 서버가 저장한 기존 공개본·기존 운영본의 사진 승인 검토 기록
 *   (anchors.ts)이나 게시 최종 확인 기록에 같은 ID·revision·파일 해시가 있을 때만 다시 묻지 않습니다.
 * - 승인 대기 자산도 게시 최종 확인 기록(ID·revision·해시 일치)이 있으면 다시 묻지 않습니다.
 * - 그 밖의 자산은 새 자료로 보고 게시 최종 확인에 넣습니다. 사용 불가(rejected)는 게시를 막습니다.
 */
export async function mediaRights(bucket: StationBucket, stationRoot: string, assets: readonly AssetRow[],
  anchors: () => Promise<TrustAnchors>): Promise<MediaRights> {
  const rejected = assets.filter(asset => asset.usageApproval.status === 'rejected');
  const pending: AssetRow[] = [];
  const unrecorded: AssetRow[] = [];
  for (const asset of assets) {
    const status = asset.usageApproval.status;
    if (status === 'rejected') continue;
    if (status === 'approved' && (await anchors()).approvedMedia.has(anchorMediaKey(asset))) continue;
    const saved = await readJson(bucket, await mediaLedgerKey(stationRoot, mediaKey(asset)));
    if (record(saved?.value) && saved.value.key === mediaKey(asset)) continue;
    pending.push(asset);
    if (status === 'approved') unrecorded.push(asset);
  }
  return { rejected, pending, unrecorded };
}

/** 관리자가 게시 최종 확인에서 실제로 확인한 자산만 기록합니다. 같은 자산의 첫 확인 기록을 덮어쓰지 않습니다. */
export async function recordMediaConfirmation(bucket: StationBucket, stationRoot: string, assets: readonly AssetRow[],
  entry: { actor: string; recordedAt: string; publicationRevision: string }) {
  for (const asset of assets) {
    const key = mediaKey(asset);
    await bucket.put(await mediaLedgerKey(stationRoot, key), jsonBytes({
      kind: 'media-rights-confirmation', key, assetId: asset.id, revision: asset.revision, contentHash: asset.contentHash, assetKind: asset.kind,
      confirmedBy: entry.actor, confirmedAt: entry.recordedAt, publicationRevision: entry.publicationRevision, confirmationVersion: CONFIRMATION_VERSION,
    }), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
  }
}

/** 클라이언트가 보여 준 확인 대상과 서버가 계산한 대상이 정확히 같은지 봅니다(그사이 바뀌었으면 다시 확인). */
export function sameMediaSet(confirmed: unknown, pending: readonly AssetRow[]): boolean {
  if (!Array.isArray(confirmed) || !confirmed.every(value => typeof value === 'string')) return false;
  const expected = pending.map(mediaKey).sort();
  const actual = [...new Set(confirmed as string[])].sort();
  return actual.length === confirmed.length && canonical(actual) === canonical(expected);
}

export interface InputReference { ref: string; kind: 'distance' | 'scale'; targetId: string; ownerId: string }

/**
 * CMS가 만든 거리·축척 입력 행위 참조(`cms-input.*`)를 모읍니다. 참조 안의 대상 ID가 실제 위치와 맞는 것만 받습니다.
 * - 실측 거리(survey): `cms-input.distance.<구간 ID>`
 * - 축척 거리(scaledMap)와 층 축척: `cms-input.scale.<층 ID>`(구간 출발 지점의 층)
 */
export function inputReferences(data: Data): InputReference[] {
  const found = new Map<string, InputReference>();
  const floorOf = new Map(data.nodes.map(node => [node.id, node.floorId]));
  const add = (ref: string | null, kind: InputReference['kind'], targetId: string | undefined, ownerId: string) => {
    const parsed = parseInputRecordRef(ref);
    if (ref && parsed && parsed.kind === kind && targetId && parsed.targetId === targetId && !found.has(ref)) found.set(ref, { ref, kind, targetId, ownerId });
  };
  for (const floor of data.floors) add(floor.scaleEvidenceRef, 'scale', floor.id, floor.id);
  for (const edge of data.edges) {
    const distance = edge.distanceMeters;
    if (distance?.source === 'survey') add(distance.evidenceRef, 'distance', edge.id, edge.id);
    if (distance?.source === 'scaledMap') add(distance.evidenceRef, 'scale', floorOf.get(edge.fromNodeId), edge.id);
  }
  return [...found.values()];
}

const inputKey = async (stationRoot: string, ref: string) => `${stationRoot}/operations/inputs/${await hashName(ref)}.json`;

/** 참조 안 revision과 대상 revision을 같은 규칙(inputRecordRef)으로 맞춘 뒤 끝 숫자를 비교합니다. */
function revisionNumber(revision: string): { prefix: string; n: bigint } | null {
  const safe = revision.replace(/[^A-Za-z0-9-]/g, '-').slice(-24) || 'r';
  const m = /^(.*?)(\d+)$/.exec(safe);
  return m ? { prefix: m[1]!, n: BigInt(m[2]!) } : null;
}

/**
 * 이번 저장에서 실제로 일어난 입력인지 봅니다(6-A). CMS 도메인 명령은 입력 때 대상 revision을 올리고 그 revision을 참조에 넣습니다.
 * - 참조 revision은 직전 서버 초안의 대상 revision보다 크고, 이번 초안의 대상 revision보다 크지 않아야 합니다.
 *   (같은 대상의 이전 revision 참조를 다시 쓰거나 다른 자료에서 옮겨 온 참조는 받지 않습니다.)
 * - 입력 시각이 서버 시각보다 10분 넘게 앞서면 받지 않습니다.
 */
function witnessed(refRevision: string, refAt: string, previous: string | null, current: string, now: string): boolean {
  const ref = revisionNumber(refRevision), cur = revisionNumber(current);
  if (!ref || !cur || ref.prefix !== cur.prefix || ref.n > cur.n) return false;
  if (!(Date.parse(refAt) <= Date.parse(now) + 10 * 60_000)) return false;
  if (previous === null) return true;
  const prev = revisionNumber(previous);
  return Boolean(prev && prev.prefix === ref.prefix && prev.n < ref.n);
}

/**
 * 클라우드 저장 때 이번 저장에서 처음 생긴 입력 행위 참조에 로그인 관리자·서버 시각·입력 값을 붙여 기록합니다(managed-data-contract 12.8·12.11).
 * - 이 기록은 관리자가 CMS에서 그 값을 입력했다는 사실만 뜻하며 현장 확인이나 검증이 아닙니다. verification을 바꾸지 않습니다.
 * - 형식만 맞는 참조는 기록하지 않습니다: 대상 ID·revision 흐름·입력 시각이 이번 저장의 실제 변경과 맞아야 합니다(witnessed).
 * - 입력 값(실측 m 또는 층 축척)을 함께 남겨, 나중에 같은 참조로 값만 바꾼 초안을 신뢰하지 않게 합니다.
 * 기록하지 않은 참조의 거리는 공개 사본에서 신뢰 거리로 쓰지 않습니다(무단위, 권장사항 표시). 초안 저장은 막지 않습니다.
 */
export async function recordInputs(bucket: StationBucket, stationRoot: string, previous: Data | null, next: Data,
  entry: { actor: string; recordedAt: string; draftRevision: string }) {
  const known = new Set(previous ? inputReferences(previous).map(item => item.ref) : []);
  const created: string[] = [];
  const write = async (ref: string, body: Record<string, unknown>) => {
    const written = await bucket.put(await inputKey(stationRoot, ref), jsonBytes({ kind: 'cms-input', ref, ...body,
      recordedBy: entry.actor, recordedAt: entry.recordedAt, draftRevision: entry.draftRevision }),
    { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
    if (written) created.push(ref);
  };
  for (const floor of next.floors) {
    const ref = floor.scaleEvidenceRef;
    const parsed = parseInputRecordRef(ref);
    if (!ref || known.has(ref) || !parsed || parsed.kind !== 'scale' || parsed.targetId !== floor.id || floor.metersPerUnit === null) continue;
    const before = previous?.floors.find(row => row.id === floor.id);
    if (!witnessed(parsed.revision, parsed.recordedAt, before?.revision ?? null, floor.revision, entry.recordedAt)) continue;
    await write(ref, { inputKind: 'scale', targetId: floor.id, ownerId: floor.id, metersPerUnit: floor.metersPerUnit });
  }
  for (const edge of next.edges) {
    const distance = edge.distanceMeters;
    const ref = distance?.source === 'survey' ? distance.evidenceRef : null;
    const parsed = parseInputRecordRef(ref);
    if (!ref || known.has(ref) || !parsed || parsed.kind !== 'distance' || parsed.targetId !== edge.id) continue;
    const before = previous?.edges.find(row => row.id === edge.id);
    if (!witnessed(parsed.revision, parsed.recordedAt, before?.revision ?? null, edge.revision, entry.recordedAt)) continue;
    await write(ref, { inputKind: 'distance', targetId: edge.id, ownerId: edge.id, value: distance!.value, source: 'survey' });
  }
  return created;
}

export interface InputRecordValue { ref: string; inputKind: 'distance' | 'scale'; targetId: string; value?: number; metersPerUnit?: number }

/** 서버가 기록한 입력 행위를 읽습니다. 입력 값이 없는 기록(5단계 형식)은 값을 대조할 수 없으므로 쓰지 않습니다. */
export async function inputRecord(bucket: StationBucket, stationRoot: string, ref: string): Promise<InputRecordValue | null> {
  const saved = await readJson(bucket, await inputKey(stationRoot, ref));
  const value = saved?.value;
  if (!record(value) || value.ref !== ref || typeof value.recordedBy !== 'string' || typeof value.targetId !== 'string') return null;
  if (value.inputKind === 'distance' && typeof value.value === 'number') return { ref, inputKind: 'distance', targetId: value.targetId, value: value.value };
  if (value.inputKind === 'scale' && typeof value.metersPerUnit === 'number') return { ref, inputKind: 'scale', targetId: value.targetId, metersPerUnit: value.metersPerUnit };
  return null;
}

/**
 * 같은 자산 ID의 파일이 바뀌었는데 이전 파일의 사용 승인을 그대로 들고 온 초안을 찾습니다.
 * 바뀐 파일은 이전 파일의 승인·해시를 다시 쓰지 않습니다.
 */
export function staleApprovals(previous: Data, next: Data): string[] {
  const before = new Map(previous.assets.map(asset => [asset.id, asset]));
  return next.assets.filter(asset => {
    const old = before.get(asset.id);
    return old && asset.usageApproval.status === 'approved' && old.contentHash !== asset.contentHash;
  }).map(asset => asset.id);
}

type ChangeKind = 'station' | 'floor' | 'node' | 'edge' | 'destination' | 'qr' | 'menu' | 'category' | 'asset';
export interface ChangeSummary {
  first: boolean;
  added: { kind: ChangeKind; id: string }[];
  changed: { kind: ChangeKind; id: string }[];
  removed: { kind: ChangeKind; id: string }[];
}

const HISTORY_KEYS = new Set(['revision', 'verification', 'developmentOnly', 'usageApproval']);
function content(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(content);
  if (!record(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !HISTORY_KEYS.has(key)).map(([key, child]) => [key, content(child)]));
}

/** 현재 공개본과 게시할 공개 사본의 내용 차이(검토 이력 필드 제외)입니다. 최종 확인 화면과 감사 기록에 씁니다. */
export function changeSummary(previous: Data | null, next: Data, limit = 200): ChangeSummary {
  const summary: ChangeSummary = { first: previous === null, added: [], changed: [], removed: [] };
  const groups: [ChangeKind, (data: Data) => readonly { id: string }[]][] = [
    ['station', data => [data.station]], ['floor', data => data.floors], ['node', data => data.nodes], ['edge', data => data.edges],
    ['destination', data => data.destinations], ['qr', data => data.qrLocations], ['menu', data => data.navigationEntries],
    ['category', data => data.categories], ['asset', data => data.assets],
  ];
  const push = (list: ChangeSummary['added'], kind: ChangeKind, id: string) => { if (list.length < limit) list.push({ kind, id }); };
  for (const [kind, rows] of groups) {
    const before = new Map((previous ? rows(previous) : []).map(row => [row.id, canonical(content(row))]));
    for (const row of rows(next)) {
      const old = before.get(row.id);
      if (old === undefined) { if (previous) push(summary.added, kind, row.id); }
      else if (old !== canonical(content(row))) push(summary.changed, kind, row.id);
      before.delete(row.id);
    }
    for (const id of before.keys()) push(summary.removed, kind, id);
  }
  return summary;
}
