import { zipSync, strToU8, type Zippable } from 'fflate';
import type { Asset, DraftEnvelope, PhotoRef } from '../contract';
import { emptyMeta, type EditorMeta, type StationWorkspace } from '../domain/editor/state';
import { editorConsistencyProblems } from '../domain/editor/commands';
import { isObjectId, isQrId, isSlug, isStationId, objectIdNumber, type ObjectIdKind } from '../domain/ids';
import { floorMapMetadataMatches } from '../domain/svg/svgRoot';
import { sha256Hex } from '../lib/sha256';
import { sniffRaster } from './rasterFile';
import { inspectSvgFile } from './svgFile';
import { readZipSafely, type ZipLimits, DEFAULT_LIMITS } from './safeZip';

// ───────────────────────── 내보내기 ─────────────────────────

/** 결정적 ZIP을 위해 고정 시각을 씁니다. */
const FIXED_MTIME = new Date(Date.UTC(2026, 0, 1));

/**
 * 역사 ZIP: 루트에 station.json(DraftEnvelope 1.1)과 assets/<Asset.id>.<ext>만 넣습니다.
 * 파일 바이트가 없으면 resolve로 가져오고(예: TEST 번들), 끝내 없으면 실패합니다.
 */
export async function exportStationZip(ws: StationWorkspace, resolve?: (asset: Asset) => Promise<Uint8Array | null>): Promise<Uint8Array> {
  const entries: Zippable = { 'station.json': [strToU8(JSON.stringify(ws.draft, null, 2)), { level: 6, mtime: FIXED_MTIME }] };
  for (const a of ws.draft.data.assets) {
    const blob = ws.files.get(a.path);
    const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : resolve ? await resolve(a) : null;
    if (!bytes) throw new Error(`파일이 없습니다: ${a.path}`);
    if ((await sha256Hex(bytes)) !== a.contentHash) throw new Error(`파일 해시가 메타데이터와 다릅니다: ${a.path}`);
    entries[a.path] = [bytes, { level: a.kind === 'floorMap' ? 6 : 0, mtime: FIXED_MTIME }];
  }
  return zipSync(entries);
}

/** 진단용 JSON 단독 내보내기 (파일 미포함, 가져오기용이 아님). */
export function exportDiagnosticJson(ws: StationWorkspace): string {
  return JSON.stringify(ws.draft, null, 2);
}

// ───────────────────────── 가져오기 ─────────────────────────

export type ImportResult = { ok: true; ws: StationWorkspace; summary: { stationId: string; floors: number; nodes: number; edges: number; assets: number } } | { ok: false; problems: string[] };

const MIME_EXT: Record<string, readonly string[]> = {
  'image/svg+xml': ['svg'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
};

/**
 * 역사 ZIP 가져오기. 하나라도 문제가 있으면 아무것도 바꾸지 않고 문제 목록을 돌려줍니다.
 * 여기의 구조·참조 검사는 CMS 편집에 필요한 최소 검사이며 공통 validator(ValidateDataset)를 대신하지 않습니다.
 */
export async function importStationZip(zip: Uint8Array, opts: { parser?: DOMParser; limits?: ZipLimits; decode?: (blob: Blob) => Promise<{ width: number; height: number }> } = {}): Promise<ImportResult> {
  const read = readZipSafely(zip, opts.limits ?? DEFAULT_LIMITS);
  if (!read.ok) return read;
  const files = read.files;
  const json = files.get('station.json');
  if (!json) return { ok: false, problems: ['station.json이 없습니다.'] };

  let draft: unknown;
  try {
    draft = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    return { ok: false, problems: ['station.json을 읽을 수 없습니다(JSON/UTF-8 오류).'] };
  }
  const problems = draftProblems(draft);
  if (problems.length) return { ok: false, problems };
  const d = draft as DraftEnvelope;

  // 파일 ↔ Asset 1:1 대조
  const expected = new Set(d.data.assets.map((a) => a.path));
  for (const path of files.keys()) if (path !== 'station.json' && !expected.has(path)) problems.push(`참조되지 않는 파일: ${path}`);
  const blobs = new Map<string, Blob>();
  for (const a of d.data.assets) {
    const bytes = files.get(a.path);
    if (!bytes) {
      problems.push(`파일 없음: ${a.path}`);
      continue;
    }
    const m = /^assets\/([^/]+)\.([a-z0-9]+)$/.exec(a.path);
    if (!m || m[1] !== a.id || !MIME_EXT[a.mimeType]?.includes(m[2]!)) {
      problems.push(`파일 경로가 Asset ID·형식과 맞지 않습니다: ${a.path}`);
      continue;
    }
    if (bytes.length !== a.byteLength) problems.push(`파일 길이 불일치: ${a.path}`);
    if ((await sha256Hex(bytes)) !== a.contentHash) problems.push(`파일 해시 불일치: ${a.path}`);
    if (a.kind === 'floorMap') {
      const svg = await inspectSvgFile(new Blob([bytes as Uint8Array<ArrayBuffer>]), opts.parser);
      if (!svg.ok) problems.push(...svg.problems.map((p) => `${a.path}: ${p}`));
      else {
        for (const f of d.data.floors.filter((x) => x.mapAssetId === a.id)) {
          if (!floorMapMetadataMatches(svg.root, { width: a.width, height: a.height }, f.viewBox)) problems.push(`${f.id}: 평면도 viewBox/크기가 메타데이터와 다릅니다.`);
        }
      }
    } else {
      const info = sniffRaster(bytes);
      if (!info || info.mimeType !== a.mimeType) problems.push(`실제 형식이 선언과 다릅니다: ${a.path}`);
      else if (info.width !== a.width || info.height !== a.height) problems.push(`이미지 크기 불일치: ${a.path}`);
      else if (opts.decode) {
        try {
          const dec = await opts.decode(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: a.mimeType }));
          if (dec.width !== info.width || dec.height !== info.height) problems.push(`디코딩 크기 불일치: ${a.path}`);
        } catch {
          problems.push(`이미지를 디코딩할 수 없습니다: ${a.path}`);
        }
      }
    }
    blobs.set(a.path, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: a.mimeType }));
  }
  if (problems.length) return { ok: false, problems: [...new Set(problems)] };

  // ZIP(계약 v1.1 폐쇄 스키마)에는 발급 기록(issuedMax)을 담을 자리가 없어 지금 있는 ID에서 다시 계산합니다.
  // 같은 역의 기존 작업공간이 이 브라우저에 있으면 가져오기 확정 때 keepIssuedNumbers로 기존 기록을 이어받습니다.
  const meta: EditorMeta = emptyMeta();
  const bump = (kind: ObjectIdKind, ids: readonly string[]) => {
    for (const id of ids) meta.issuedMax[kind] = Math.max(meta.issuedMax[kind], objectIdNumber(id) ?? 0);
  };
  bump('F', d.data.floors.map((x) => x.id));
  bump('N', d.data.nodes.map((x) => x.id));
  bump('E', d.data.edges.map((x) => x.id));
  bump('D', d.data.destinations.map((x) => x.id));
  bump('A', d.data.assets.map((x) => x.id));
  return {
    ok: true,
    ws: { draft: d, files: blobs, meta },
    summary: { stationId: d.data.station.id, floors: d.data.floors.length, nodes: d.data.nodes.length, edges: d.data.edges.length, assets: d.data.assets.length },
  };
}

/**
 * 같은 역의 기존 작업공간을 가져온 ZIP으로 바꿀 때, 지금까지 발급한 최대 번호를 종류별로 이어받습니다.
 * 기존 ID는 바꾸지 않고, 이 브라우저에서 지운 ID 번호가 다음 발급에서 다시 쓰이는 일만 막습니다.
 * 다른 브라우저의 발급 기록은 ZIP에 없으므로 알 수 없습니다(구조상 한계, 작업 기록에 남김).
 */
export function keepIssuedNumbers(incoming: StationWorkspace, previous?: StationWorkspace): StationWorkspace {
  if (!previous || previous.draft.data.station.id !== incoming.draft.data.station.id) return incoming;
  const issuedMax = { ...incoming.meta.issuedMax };
  for (const kind of Object.keys(issuedMax) as ObjectIdKind[]) issuedMax[kind] = Math.max(issuedMax[kind], previous.meta.issuedMax[kind] ?? 0);
  return { ...incoming, meta: { ...incoming.meta, issuedMax } };
}

// ───────────────────────── 최소 구조 검사 ─────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown) => isObj(v) && typeof v.ko === 'string' && typeof v.en === 'string' && Object.keys(v).length === 2;

const COLLECTIONS = ['categories', 'navigationEntries', 'floors', 'nodes', 'edges', 'destinations', 'qrLocations', 'assets'] as const;

function checkDraftShape(v: unknown): string[] {
  if (!isObj(v)) return ['station.json 최상위가 객체가 아닙니다.'];
  if (v.kind !== 'draft') return ['초안(draft)만 가져올 수 있습니다. 게시본(published)은 CMS에서 가져오지 않습니다.'];
  if (v.schemaVersion !== '1.1') return [`계약 버전 ${String(v.schemaVersion)}은(는) 가져올 수 없습니다. 1.1만 지원하며 1.0은 자동 변환하지 않습니다.`];
  const out: string[] = [];
  const extra = Object.keys(v).filter((k) => !['kind', 'schemaVersion', 'revision', 'data'].includes(k));
  if (extra.length) out.push('정의되지 않은 최상위 필드가 있습니다.');
  if (typeof v.revision !== 'string' || v.revision === '') out.push('revision이 없습니다.');
  if (!isObj(v.data)) return [...out, 'data가 없습니다.'];
  const data = v.data;
  const dataExtra = Object.keys(data).filter((k) => k !== 'station' && !(COLLECTIONS as readonly string[]).includes(k));
  if (dataExtra.length) out.push('data에 정의되지 않은 필드가 있습니다.');
  if (!isObj(data.station) || typeof data.station.id !== 'string' || !isText(data.station.name)) out.push('station 형식 오류');
  for (const c of COLLECTIONS) if (!Array.isArray(data[c])) out.push(`${c} 목록이 없습니다.`);
  if (out.length) return out;
  const reviewable = (r: Record<string, unknown>) =>
    typeof r.revision === 'string' && r.revision !== '' && typeof r.developmentOnly === 'boolean' && isObj(r.verification) && (r.verification.status === 'unverified' || r.verification.status === 'verified');
  const finite = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
  const point = (p: unknown) => isObj(p) && finite(p.x) && finite(p.y);
  for (const category of data.categories as unknown[]) {
    if (!isObj(category) || typeof category.id !== 'string' || !isText(category.name)) out.push('categories 항목 형식 오류');
  }
  for (const entry of data.navigationEntries as unknown[]) {
    if (!isObj(entry) || typeof entry.id !== 'string' || typeof entry.categoryId !== 'string' || !isText(entry.name) ||
      !isObj(entry.target) || !['destinations', 'tool', 'content', 'pending'].includes(String(entry.target.kind)) ||
      (entry.target.kind === 'destinations' && (!Array.isArray(entry.target.destinationIds) ||
        !entry.target.destinationIds.every(id => typeof id === 'string')))) out.push('navigationEntries 항목 형식 오류');
  }
  for (const qr of data.qrLocations as unknown[]) {
    if (!isObj(qr) || typeof qr.id !== 'string' || typeof qr.nodeId !== 'string' || !isText(qr.label) ||
      !Array.isArray(qr.legacyOriginIds) || !qr.legacyOriginIds.every(id => typeof id === 'string') ||
      !reviewable(qr)) out.push('qrLocations 항목 형식 오류');
  }
  for (const destination of data.destinations as unknown[]) {
    if (!isObj(destination) || typeof destination.id !== 'string' || typeof destination.nodeId !== 'string' ||
      !isText(destination.name) || !reviewable(destination)) out.push('destinations 항목 형식 오류');
  }
  for (const f of data.floors as unknown[]) if (!isObj(f) || typeof f.id !== 'string' || !isText(f.name) || !reviewable(f)) out.push('floors 항목 형식 오류');
  for (const n of data.nodes as unknown[]) if (!isObj(n) || typeof n.id !== 'string' || typeof n.floorId !== 'string' || !isText(n.name) || !point(n.point) || !Array.isArray(n.roles) || !reviewable(n)) out.push('nodes 항목 형식 오류');
  for (const e of data.edges as unknown[]) {
    if (!isObj(e) || typeof e.id !== 'string' || typeof e.fromNodeId !== 'string' || typeof e.toNodeId !== 'string' || !Array.isArray(e.geometry) || !e.geometry.every(point) || !isObj(e.guide) || !reviewable(e) || !reviewable(e.guide)) {
      out.push('edges 항목 형식 오류');
      continue;
    }
    const g = e.guide;
    if (!isText(g.title) || !isText(g.instruction) || typeof g.requiredPhoto !== 'string') out.push(`edges 안내 형식 오류: ${e.id}`);
  }
  for (const a of data.assets as unknown[]) {
    if (!isObj(a) || typeof a.id !== 'string' || typeof a.path !== 'string' || typeof a.contentHash !== 'string' || !/^[0-9a-f]{64}$/.test(a.contentHash) || !Number.isSafeInteger(a.byteLength) || !reviewable(a)) out.push('assets 항목 형식 오류');
  }
  return [...new Set(out)];
}

/** 초안 형태와 참조만 검사합니다. 필수 게시 정보가 비어 있는 초안은 저장할 수 있습니다. */
export function draftProblems(input: unknown): string[] {
  const shape = checkDraftShape(input);
  if (shape.length) return shape;
  const draft = input as DraftEnvelope;
  return [...checkIdsAndRefs(draft), ...editorConsistencyProblems(draft.data)];
}

function checkIdsAndRefs(d: DraftEnvelope): string[] {
  const out: string[] = [];
  const data = d.data;
  const sid = data.station.id;
  if (!isStationId(sid)) return [`역 ID 형식 오류: ${sid}`];
  const check = (ids: readonly string[], kind: ObjectIdKind, label: string) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (!isObjectId(id, kind, sid)) out.push(`${label} ID 형식/역 접두 오류: ${id}`);
      if (seen.has(id)) out.push(`${label} ID 중복: ${id}`);
      seen.add(id);
    }
    return seen;
  };
  const floors = check(data.floors.map((x) => x.id), 'F', '층');
  const nodes = check(data.nodes.map((x) => x.id), 'N', '지점');
  const edges = check(data.edges.map((x) => x.id), 'E', '구간');
  check(data.destinations.map((x) => x.id), 'D', '목적지');
  const assets = new Map(data.assets.map((a) => [a.id, a]));
  check(data.assets.map((x) => x.id), 'A', '자산');
  const categoryIds = new Set<string>();
  for (const c of data.categories) {
    if (!isSlug(c.id) || categoryIds.has(c.id)) out.push(`카테고리 ID 형식 또는 중복: ${c.id}`);
    categoryIds.add(c.id);
  }
  const entryIds = new Set<string>();
  const destinations = new Set(data.destinations.map(x => x.id));
  for (const entry of data.navigationEntries) {
    if (!isSlug(entry.id) || entryIds.has(entry.id)) out.push(`메뉴 ID 형식 또는 중복: ${entry.id}`);
    entryIds.add(entry.id);
    if (!categoryIds.has(entry.categoryId)) out.push(`${entry.id}: 카테고리 참조 오류`);
    if (entry.target.kind === 'destinations' && (entry.target.destinationIds.some(id => !destinations.has(id)) ||
      new Set(entry.target.destinationIds).size !== entry.target.destinationIds.length)) out.push(`${entry.id}: 목적지 참조 오류`);
  }
  const qrIds = new Set<string>();
  for (const q of data.qrLocations) {
    for (const id of [q.id, ...q.legacyOriginIds]) {
      if (!isQrId(id) || qrIds.has(id)) out.push(`QR ID 형식 또는 중복: ${id}`);
      qrIds.add(id);
    }
  }
  for (const f of data.floors) if (f.mapAssetId !== null && assets.get(f.mapAssetId)?.kind !== 'floorMap') out.push(`${f.id}: 평면도 참조 오류`);
  for (const n of data.nodes) if (!floors.has(n.floorId)) out.push(`${n.id}: 층 참조 오류`);
  for (const e of data.edges) {
    if (!nodes.has(e.fromNodeId) || !nodes.has(e.toNodeId)) out.push(`${e.id}: 지점 참조 오류`);
    if (e.reverseEdgeId !== null && !edges.has(e.reverseEdgeId)) out.push(`${e.id}: 반대 방향 참조 오류`);
  }
  const photoRef = (owner: string, ref: PhotoRef | null, kinds: readonly Asset['kind'][]) => {
    if (!ref) return;
    const a = assets.get(ref.assetId);
    if (!a || !kinds.includes(a.kind)) out.push(`${owner}: 사진 참조 오류`);
    else if (a.revision !== ref.assetRevision) out.push(`${owner}: 사진 revision 불일치`);
  };
  for (const e of data.edges) {
    photoRef(e.id, e.guide.photo, ['guidePhoto']);
    photoRef(e.id, e.guide.stepMap, ['stepMap']);
    if (e.guide.arrow && (!e.guide.photo || e.guide.arrow.photoRevision !== e.guide.photo.assetRevision)) out.push(`${e.id}: 화살표 사진 revision 불일치`);
  }
  for (const x of data.destinations) {
    if (!nodes.has(x.nodeId)) out.push(`${x.id}: 지점 참조 오류`);
    photoRef(x.id, x.arrivalPhoto, ['arrivalPhoto']);
  }
  for (const q of data.qrLocations) {
    if (!nodes.has(q.nodeId)) out.push(`${q.id}: 지점 참조 오류`);
    photoRef(q.id, q.photo, ['originPhoto']);
  }
  return out;
}
