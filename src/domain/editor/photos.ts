import type { Arrow, Asset, DirectedEdge, LocalizedText, PhotoRef } from '../../contract';
import { dropOrphanAssets } from './assets';
import { nextObjectId } from '../ids';
import { assetRevision, bumpRevision } from '../revision';
import { fail, ok, type CommandResult, type Data, type StationWorkspace } from './state';
import { altForPhoto } from './guideText';

export interface PhotoInput {
  bytes: Blob;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  ext: string;
  width: number;
  height: number;
  contentHash: string;
  byteLength: number;
}

const unverified = { status: 'unverified', evidence: null } as const;

function commit(ws: StationWorkspace, data: Data, meta = ws.meta, files = ws.files): StationWorkspace {
  return { draft: { ...ws.draft, revision: bumpRevision(ws.draft.revision), data }, files, meta };
}

/** 안내(guide) 내용 변경: guide revision 갱신 + guide 검증 무효화. 구간(DirectedEdge) 자체의 revision·검증은 바꾸지 않습니다. */
function touchGuide(edge: DirectedEdge, guidePatch: Partial<DirectedEdge['guide']>): DirectedEdge {
  const guide = { ...edge.guide, ...guidePatch, revision: bumpRevision(edge.guide.revision), verification: { ...unverified } };
  return { ...edge, guide };
}

function newPhotoAsset(ws: StationWorkspace, photo: PhotoInput, kind: 'guidePhoto' | 'arrivalPhoto', previous?: Asset) {
  const data = ws.draft.data;
  const stationId = data.station.id;
  const issued = nextObjectId(stationId, 'A', data.assets.map((a) => a.id), ws.meta.issuedMax.A);
  const assetId = previous?.id ?? issued.id;
  const asset: Asset = {
    id: assetId,
    path: `assets/${assetId}.${photo.ext}`,
    contentHash: photo.contentHash,
    byteLength: photo.byteLength,
    source: 'provided',
    usageApproval: { status: 'pending', evidenceRef: null },
    kind,
    mimeType: photo.mimeType,
    width: photo.width,
    height: photo.height,
    revision: previous ? bumpRevision(previous.revision) : assetRevision(assetId),
    developmentOnly: true,
    verification: { ...unverified },
  };
  const files = new Map(ws.files);
  if (previous) files.delete(previous.path);
  files.set(asset.path, photo.bytes);
  const meta = previous ? ws.meta : { ...ws.meta, issuedMax: { ...ws.meta.issuedMax, A: issued.issuedMax } };
  return { asset, files, meta };
}

function retainedPhoto(data: Data, existing: Asset | undefined, retainId: boolean | undefined) {
  if (!retainId || !existing) return undefined;
  const id = existing.id;
  const count = data.edges.reduce((n, e) => n + Number(e.guide.photo?.assetId === id) + Number(e.guide.stepMap?.assetId === id), 0)
    + data.destinations.filter(d => d.arrivalPhoto?.assetId === id).length
    + data.qrLocations.filter(q => q.photo?.assetId === id).length
    + data.floors.filter(f => f.mapAssetId === id).length;
  return count === 1 ? existing : undefined;
}

function updatedPhotoAssets(data: Data, asset: Asset, retained?: Asset) {
  return retained ? data.assets.map(a => a.id === retained.id ? asset : a) : [...data.assets, asset];
}

/**
 * 구간 안내 사진을 연결하거나 교체합니다.
 * - 새 사진은 새 guidePhoto Asset(source=provided, 사용 승인 pending, 개발용, 미검증)으로 등록합니다.
 * - 교체 시 guide revision 갱신·검증 무효화, 화살표는 이전 사진 기준이므로 제거(keepArrow와 같은 비율이면 유지).
 * - alt: 기존 alt의 비지 않은 언어는 보존하고(직접 고친 값 포함), 빈 언어는 그 언어의 안내 문구로 채웁니다(altForPhoto).
 * - 같은 바이트(해시 동일)면 아무것도 바꾸지 않습니다.
 */
export function attachEdgePhoto(ws: StationWorkspace, edgeId: string, photo: PhotoInput, options: { retainId?: boolean; keepArrow?: boolean } = {}): CommandResult<{ ws: StationWorkspace; assetId: string; replaced: boolean; arrowRemoved: boolean }> {
  const data = ws.draft.data;
  const edge = data.edges.find((e) => e.id === edgeId);
  if (!edge) return fail('구간을 찾을 수 없습니다.');
  const current = edge.guide.photo ? data.assets.find((a) => a.id === edge.guide.photo!.assetId) : undefined;
  if (current && current.contentHash === photo.contentHash) return ok({ ws, assetId: current.id, replaced: false, arrowRemoved: false });

  const retained = retainedPhoto(data, current, options.retainId);
  const { asset, files, meta } = newPhotoAsset(ws, photo, 'guidePhoto', retained);
  const assetId = asset.id;
  const ref: PhotoRef = { assetId, assetRevision: asset.revision, alt: altForPhoto(edge.guide.photo?.alt, edge.guide.instruction) };
  const existingArrow = edge.guide.arrow;
  const sameFrame = current?.width && current.height &&
    Math.abs((photo.width * current.height) / (photo.height * current.width) - 1) <= 0.01;
  const arrow = options.keepArrow && sameFrame && existingArrow
    ? { ...existingArrow, photoRevision: asset.revision } : null;
  const arrowRemoved = existingArrow !== null && arrow === null;
  const nextEdge = touchGuide(edge, { photo: ref, arrow });
  let next: Data = { ...data, assets: updatedPhotoAssets(data, asset, retained), edges: data.edges.map((e) => (e.id === edgeId ? nextEdge : e)) };
  if (current && !retained) next = dropOrphanAssets(next, files, [current.id]);
  return ok({ ws: commit(ws, next, meta, files), assetId, replaced: current !== undefined, arrowRemoved });
}

export function detachEdgePhoto(ws: StationWorkspace, edgeId: string): CommandResult {
  const data = ws.draft.data;
  const edge = data.edges.find((e) => e.id === edgeId);
  if (!edge) return fail('구간을 찾을 수 없습니다.');
  if (!edge.guide.photo) return ok(ws);
  const files = new Map(ws.files);
  let next: Data = { ...data, edges: data.edges.map((e) => (e.id === edgeId ? touchGuide(e, { photo: null, arrow: null }) : e)) };
  next = dropOrphanAssets(next, files, [edge.guide.photo.assetId]);
  return ok(commit(ws, next, ws.meta, files));
}

/** 목적지 도착 사진은 구간 사진과 구분하며 저장 시 기존 목적지 검증을 무효화합니다. alt의 빈 언어는 목적지 이름으로 채웁니다. */
export function attachArrivalPhoto(ws: StationWorkspace, destinationId: string, photo: PhotoInput, retainId = false): CommandResult {
  const data = ws.draft.data;
  const destination = data.destinations.find(item => item.id === destinationId);
  if (!destination) return fail('목적지를 찾을 수 없습니다.');
  const previous = destination.arrivalPhoto;
  if (previous && data.assets.find(asset => asset.id === previous.assetId)?.contentHash === photo.contentHash) return ok(ws);
  const retained = retainedPhoto(data, data.assets.find(a => a.id === previous?.assetId), retainId);
  const { asset, files, meta } = newPhotoAsset(ws, photo, 'arrivalPhoto', retained);
  const ref = { assetId: asset.id, assetRevision: asset.revision, alt: altForPhoto(previous?.alt, destination.name) };
  const destinations = data.destinations.map(item => item === destination ? {
    ...item, arrivalPhoto: ref, revision: bumpRevision(item.revision), verification: { ...unverified },
  } : item);
  // ID를 유지하는 교체는 같은 자산 항목을 바꿉니다(이전에는 같은 ID가 두 번 추가될 수 있었습니다).
  const next = { ...data, destinations, assets: updatedPhotoAssets(data, asset, retained) };
  return ok(commit(ws, previous && !retained ? dropOrphanAssets(next, files, [previous.assetId]) : next, meta, files));
}

export function updateArrivalPhoto(ws: StationWorkspace, destinationId: string, alt: LocalizedText | null): CommandResult {
  const data = ws.draft.data;
  const destination = data.destinations.find(item => item.id === destinationId);
  const photo = destination?.arrivalPhoto;
  if (!photo) return fail('사진이 연결된 목적지가 아닙니다.');
  if (alt && photo.alt.ko === alt.ko && photo.alt.en === alt.en) return ok(ws);
  const destinations = data.destinations.map(item => item === destination ? {
    ...item, arrivalPhoto: alt ? { ...photo, alt } : null, revision: bumpRevision(item.revision), verification: { ...unverified },
  } : item);
  const files = new Map(ws.files);
  const next = { ...data, destinations };
  return ok(commit(ws, alt ? next : dropOrphanAssets(next, files, [photo.assetId]), ws.meta, files));
}

/** 사진 대체텍스트(한영) 직접 수정. 사진을 붙일 때 안내 문구로 채운 값을 관리자가 고칠 때 씁니다. 고친 값은 이후 문구 수정으로 덮어쓰지 않습니다. */
export function setEdgePhotoAlt(ws: StationWorkspace, edgeId: string, alt: LocalizedText): CommandResult {
  const data = ws.draft.data;
  const edge = data.edges.find((e) => e.id === edgeId);
  if (!edge?.guide.photo) return fail('사진이 연결된 구간이 아닙니다.');
  const cur = edge.guide.photo.alt;
  if (cur.ko === alt.ko && cur.en === alt.en) return ok(ws);
  const nextEdge = touchGuide(edge, { photo: { ...edge.guide.photo, alt: { ko: alt.ko, en: alt.en } } });
  return ok(commit(ws, { ...data, edges: data.edges.map((e) => (e.id === edgeId ? nextEdge : e)) }));
}

/** 사진 위 화살표: x/y는 0~1, rotation은 0 이상 360 미만(위 0°, 시계 방향). 현재 사진 revision에 결합합니다. */
export function setEdgeArrow(ws: StationWorkspace, edgeId: string, arrow: { x: number; y: number; rotation: number } | null): CommandResult {
  const data = ws.draft.data;
  const edge = data.edges.find((e) => e.id === edgeId);
  if (!edge) return fail('구간을 찾을 수 없습니다.');
  let next: Arrow | null = null;
  if (arrow) {
    if (!edge.guide.photo) return fail('화살표는 사진이 있어야 넣을 수 있습니다.');
    const { x, y } = arrow;
    if (![x, y, arrow.rotation].every(Number.isFinite) || x < 0 || x > 1 || y < 0 || y > 1) return fail('화살표 위치는 사진 안이어야 합니다.');
    const rotation = ((Math.round(arrow.rotation) % 360) + 360) % 360;
    const r3 = (n: number) => Math.round(n * 1000) / 1000;
    next = { x: r3(x), y: r3(y), rotation, photoRevision: edge.guide.photo.assetRevision };
  }
  const cur = edge.guide.arrow;
  if (cur === next || (cur && next && cur.x === next.x && cur.y === next.y && cur.rotation === next.rotation && cur.photoRevision === next.photoRevision)) return ok(ws);
  const nextEdge = touchGuide(edge, { arrow: next });
  return ok(commit(ws, { ...data, edges: data.edges.map((e) => (e.id === edgeId ? nextEdge : e)) }));
}

/** 사진 최적화 기준: 긴 변 1600px 이하 WebP. 업로드 최적화와 일괄 최적화가 같은 값을 씁니다. */
export const PHOTO_MAX_SIDE = 1600;
const OPTIMIZABLE_KINDS: ReadonlySet<Asset['kind']> = new Set(['guidePhoto', 'originPhoto', 'arrivalPhoto']);

export interface PhotoOptimizationSkip { assetId: string; reason: string }
export interface OptimizedPhoto { assetId: string; sourceHash: string; photo: PhotoInput }

/** 최적화가 필요한 사진: 안내·출발·도착 사진 중 긴 변이 1600px를 넘거나 WebP가 아닌 것. 층 지도·단계 지도는 제외합니다. */
export function needsPhotoOptimization(asset: Asset): asset is Asset & { width: number; height: number } {
  return asset.kind !== 'floorMap' && OPTIMIZABLE_KINDS.has(asset.kind)
    && (Math.max(asset.width, asset.height) > PHOTO_MAX_SIDE || asset.mimeType !== 'image/webp');
}

/** 검증·승인 기록이 걸린 사진은 바이트를 바꾸지 않습니다. 기록을 지우거나 새 바이트에 옮겨 붙이지 않기 위해서입니다. */
function optimizationBlocker(ws: StationWorkspace, asset: Asset): string | null {
  const data = ws.draft.data;
  const id = asset.id;
  if (asset.usageApproval.status === 'approved') return '사용 승인 기록이 있어 원본을 유지합니다.';
  const verifiedOwner = data.edges.some(e => e.guide.photo?.assetId === id && e.guide.verification.status === 'verified')
    || data.destinations.some(d => d.arrivalPhoto?.assetId === id && d.verification.status === 'verified')
    || data.qrLocations.some(q => q.photo?.assetId === id && q.verification.status === 'verified');
  if (asset.verification.status === 'verified' || verifiedOwner) return '검증 기록이 있어 원본을 유지합니다.';
  if (!ws.files.has(asset.path)) return '이 브라우저에 파일이 없어 원본을 유지합니다.';
  return null;
}

/** 일괄 최적화 대상과 원본을 유지할 사진(사유 포함)을 나눕니다. 이미 기준에 맞는 사진은 어느 쪽에도 넣지 않습니다. */
export function photoOptimizationTargets(ws: StationWorkspace): { targets: Asset[]; skipped: PhotoOptimizationSkip[] } {
  const targets: Asset[] = [];
  const skipped: PhotoOptimizationSkip[] = [];
  for (const asset of ws.draft.data.assets) {
    if (!needsPhotoOptimization(asset)) continue;
    const reason = optimizationBlocker(ws, asset);
    if (reason) skipped.push({ assetId: asset.id, reason });
    else targets.push(asset);
  }
  return { targets, skipped };
}

/**
 * 브라우저에서 만든 최적화 파일로 저장된 사진을 바꿉니다.
 * - 사진 ID·사용 승인·검증·출처·개발용 표시는 그대로 둡니다. 경로·MIME·확장자·크기·해시·용량은 새 파일에 맞춥니다(assets/<ID>.<ext>).
 * - 5단계: 파일 바이트가 바뀌면 자산 내용이 바뀐 것이므로 자산 revision을 올립니다. 서버는 같은 revision에 다른 내용을
 *   받지 않고(reused-record-revision), 사용 권한 확인은 ID·revision·해시에 묶이므로 이전 파일의 확인을 새 파일이 쓰지 않습니다.
 *   사진을 쓰는 구간 안내·목적지·QR 위치의 사진 참조(assetRevision)를 새 revision으로 맞추고, 그 레코드 revision도 올립니다.
 *   구도는 같으므로(비율 1% 이내) 이전 사진에 맞춰 둔 화살표는 photoRevision만 새 revision으로 맞춰 유지합니다.
 *   대상은 승인·검증 기록이 없는 사진뿐이라 지워지는 검증 기록은 없습니다.
 * - 시작할 때와 해시가 다르거나, 용량이 줄지 않거나, 가로세로 비율이 1% 넘게 달라지면(EXIF 회전 등) 원본을 유지합니다.
 * 최적화는 사용 권한 확인이나 현장 검증이 아니므로 어떤 상태도 승인·검증으로 바꾸지 않습니다.
 */
export function applyOptimizedPhotos(ws: StationWorkspace, results: readonly OptimizedPhoto[]): CommandResult<{
  ws: StationWorkspace; optimized: string[]; skipped: PhotoOptimizationSkip[]; bytesBefore: number; bytesAfter: number;
}> {
  const data = ws.draft.data;
  const files = new Map(ws.files);
  const replaced = new Map<string, Asset>();
  const skipped: PhotoOptimizationSkip[] = [];
  let bytesBefore = 0;
  let bytesAfter = 0;
  for (const { assetId, sourceHash, photo } of results) {
    const asset = data.assets.find(a => a.id === assetId);
    const skip = (reason: string) => skipped.push({ assetId, reason });
    if (!asset || replaced.has(assetId)) { skip('사진 자산을 찾을 수 없습니다.'); continue; }
    if (asset.contentHash !== sourceHash) { skip('최적화하는 동안 사진이 바뀌어 원본을 유지합니다.'); continue; }
    if (!needsPhotoOptimization(asset)) { skip('이미 최적화 기준에 맞습니다.'); continue; }
    const blocker = optimizationBlocker(ws, asset);
    if (blocker) { skip(blocker); continue; }
    if (Math.max(photo.width, photo.height) > PHOTO_MAX_SIDE) { skip('최적화 결과가 기준 크기를 넘어 원본을 유지합니다.'); continue; }
    if (photo.byteLength >= asset.byteLength) { skip('최적화해도 용량이 줄지 않아 원본을 유지합니다.'); continue; }
    if (Math.abs((photo.width * asset.height) / (photo.height * asset.width) - 1) > 0.01) {
      skip('사진 방향 정보가 있어 원본을 유지합니다. 사진을 다시 올리면 방향을 적용합니다.');
      continue;
    }
    const next = { ...asset, path: `assets/${asset.id}.${photo.ext}`, mimeType: photo.mimeType, width: photo.width, height: photo.height,
      contentHash: photo.contentHash, byteLength: photo.byteLength, revision: bumpRevision(asset.revision) } as Asset;
    files.delete(asset.path);
    files.set(next.path, photo.bytes);
    replaced.set(assetId, next);
    bytesBefore += asset.byteLength;
    bytesAfter += photo.byteLength;
  }
  const optimized = [...replaced.keys()];
  if (!optimized.length) return ok({ ws, optimized, skipped, bytesBefore, bytesAfter });
  const previous = new Map(data.assets.map(a => [a.id, a]));
  const ref = (photo: PhotoRef | null) => {
    const asset = photo && replaced.get(photo.assetId);
    return photo && asset ? { ...photo, assetRevision: asset.revision } : photo;
  };
  const edges = data.edges.map(edge => {
    const asset = edge.guide.photo && replaced.get(edge.guide.photo.assetId);
    if (!asset) return edge;
    const arrow = edge.guide.arrow;
    const bound = arrow && arrow.photoRevision === previous.get(asset.id)!.revision ? { ...arrow, photoRevision: asset.revision } : arrow;
    return touchGuide(edge, { photo: ref(edge.guide.photo), arrow: bound });
  });
  const destinations = data.destinations.map(item => item.arrivalPhoto && replaced.has(item.arrivalPhoto.assetId)
    ? { ...item, arrivalPhoto: ref(item.arrivalPhoto), revision: bumpRevision(item.revision), verification: { ...unverified } } : item);
  const qrLocations = data.qrLocations.map(item => item.photo && replaced.has(item.photo.assetId)
    ? { ...item, photo: ref(item.photo), revision: bumpRevision(item.revision), verification: { ...unverified } } : item);
  const next: Data = { ...data, edges, destinations, qrLocations, assets: data.assets.map(a => replaced.get(a.id) ?? a) };
  return ok({ ws: commit(ws, next, ws.meta, files), optimized, skipped, bytesBefore, bytesAfter });
}
