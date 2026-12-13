// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Asset } from '../../src/contract';
import { addEdge, addFloorWithMap, addNode, createStation, saveDestination, updateNode } from '../../src/domain/editor/commands';
import {
  applyOptimizedPhotos, attachArrivalPhoto, attachEdgePhoto, needsPhotoOptimization, photoOptimizationTargets,
  setEdgeArrow, setEdgePhotoAlt, type PhotoInput,
} from '../../src/domain/editor/photos';
import type { CommandResult, StationWorkspace } from '../../src/domain/editor/state';
import { draftProblems, exportStationZip, importStationZip } from '../../src/exchange/stationZip';
import { sha256Hex } from '../../src/lib/sha256';
import { openRepository } from '../../src/storage/indexedDbRepository';

function must<T>(r: CommandResult<T>): T {
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

const PNG = new Uint8Array(readFileSync('contract/v1.1/assets/TEST-A101.png')); // 합성 640×480 PNG

async function input(bytes: Uint8Array, mimeType: PhotoInput['mimeType'], ext: string, width: number, height: number): Promise<PhotoInput> {
  return { bytes: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }), mimeType, ext, width, height, contentHash: await sha256Hex(bytes), byteLength: bytes.byteLength };
}

/** 헤더만 있는 합성 WebP(VP8X). 형식·크기 판별과 ZIP 검사에 충분하고 실제 사진이 아닙니다. */
function webp(width: number, height: number, salt = 0): Uint8Array {
  const b = new Uint8Array(30);
  b.set([...'RIFF'].map(c => c.charCodeAt(0)), 0);
  b.set([...'WEBPVP8X'].map(c => c.charCodeAt(0)), 8);
  const w = width - 1;
  const h = height - 1;
  b.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 24);
  b[20] = salt;
  return b;
}

/** 구간 2개(서로 반대 방향)와 PNG 사진·화살표·대체텍스트가 있는 합성 역. 두 구간이 같은 사진 자산을 함께 씁니다. */
async function station(): Promise<StationWorkspace> {
  let ws = must(createStation('SYN', { ko: '합성역', en: 'Synthetic' }));
  ws = must(addFloorWithMap(ws, 1, { ko: '1층', en: 'F1' }, { bytes: new Blob(['x']), contentHash: 'e'.repeat(64), byteLength: 1, viewBox: { minX: 0, minY: 0, width: 100, height: 100 }, width: 100, height: 100 }));
  const a = must(addNode(ws, 'SYN-F001', { x: 10, y: 10 }, { ko: '출발', en: 'Start' }));
  const b = must(addNode(a.ws, 'SYN-F001', { x: 90, y: 10 }, { ko: '도착', en: 'End' }));
  ws = must(addEdge(b.ws, a.nodeId, b.nodeId, { kind: 'walkway', withReverse: true })).ws;
  ws = must(attachEdgePhoto(ws, 'SYN-E001', await input(PNG, 'image/png', 'png', 640, 480))).ws;
  ws = must(setEdgePhotoAlt(ws, 'SYN-E001', { ko: '합성 사진', en: 'Synthetic photo' }));
  ws = must(setEdgeArrow(ws, 'SYN-E001', { x: 0.4, y: 0.6, rotation: 90 }));
  const shared = ws.draft.data.edges[0]!.guide.photo;
  const data = ws.draft.data;
  // 층 지도 파일 대신 null 지도(계약 허용)로 두어 ZIP 왕복에 합성 바이트만 남깁니다.
  return { ...ws, files: new Map([...ws.files].filter(([path]) => !path.endsWith('.svg'))), draft: { ...ws.draft, data: {
    ...data,
    assets: data.assets.filter(asset => asset.kind !== 'floorMap'),
    floors: data.floors.map(f => ({ ...f, mapAssetId: null, viewBox: null })),
    edges: data.edges.map(e => e.id === 'SYN-E002' ? { ...e, guide: { ...e.guide, photo: shared } } : e),
  } } };
}

const patchAsset = (ws: StationWorkspace, id: string, patch: Partial<Asset>): StationWorkspace => ({ ...ws, draft: { ...ws.draft, data: {
  ...ws.draft.data, assets: ws.draft.data.assets.map(a => a.id === id ? { ...a, ...patch } as Asset : a),
} } });

describe('사진 일괄 최적화(4-G)', () => {
  it('대상은 1600px 초과이거나 WebP가 아닌 안내·출발·도착 사진이며 지도류는 제외합니다', () => {
    const base = { kind: 'guidePhoto', mimeType: 'image/webp', width: 1600, height: 1200 } as Asset;
    expect(needsPhotoOptimization(base)).toBe(false);
    expect(needsPhotoOptimization({ ...base, width: 1601 } as Asset)).toBe(true);
    expect(needsPhotoOptimization({ ...base, mimeType: 'image/jpeg' } as Asset)).toBe(true);
    expect(needsPhotoOptimization({ ...base, kind: 'arrivalPhoto', mimeType: 'image/png' } as Asset)).toBe(true);
    expect(needsPhotoOptimization({ ...base, kind: 'originPhoto', height: 4000 } as Asset)).toBe(true);
    expect(needsPhotoOptimization({ ...base, kind: 'stepMap', mimeType: 'image/png' } as Asset)).toBe(false);
    expect(needsPhotoOptimization({ ...base, kind: 'floorMap', mimeType: 'image/svg+xml', width: null, height: null } as unknown as Asset)).toBe(false);
  });

  it('파일을 바꾸면 사진 revision을 올리고 참조·화살표를 맞추며 ID·대체텍스트·공유 참조·승인·검증 상태는 유지하고 ZIP·IndexedDB로 복원됩니다', async () => {
    const ws = await station();
    const [asset] = ws.draft.data.assets;
    expect(photoOptimizationTargets(ws)).toEqual({ targets: [asset], skipped: [] });
    const optimized = webp(640, 480);
    const result = must(applyOptimizedPhotos(ws, [{ assetId: asset!.id, sourceHash: asset!.contentHash, photo: await input(optimized, 'image/webp', 'webp', 640, 480) }]));
    expect(result).toMatchObject({ optimized: [asset!.id], skipped: [], bytesBefore: PNG.byteLength, bytesAfter: 30 });
    const next = result.ws;
    const after = next.draft.data.assets[0]!;
    // 5단계: 파일이 바뀌면 자산 revision을 올립니다(서버는 같은 revision의 다른 내용을 받지 않고, 사용 권한 확인은 ID·revision·해시에 묶임).
    expect(after.revision).not.toBe(asset!.revision);
    expect(after).toEqual({ ...asset, path: `assets/${asset!.id}.webp`, mimeType: 'image/webp', width: 640, height: 480,
      contentHash: await sha256Hex(optimized), byteLength: 30, revision: after.revision });
    expect(after).toMatchObject({ usageApproval: { status: 'pending', evidenceRef: null }, verification: { status: 'unverified' } });
    // 사진 참조는 새 revision을 가리키고, 같은 구도이므로 화살표는 photoRevision만 맞춰 유지합니다. 대체텍스트·공유 참조는 그대로입니다.
    expect(next.draft.data.edges.every(e => e.guide.photo?.assetId === asset!.id && e.guide.photo.assetRevision === after.revision)).toBe(true);
    expect(next.draft.data.edges.map(e => e.guide.photo?.alt)).toEqual(ws.draft.data.edges.map(e => e.guide.photo?.alt));
    expect(next.draft.data.edges[0]!.guide.arrow).toEqual({ ...ws.draft.data.edges[0]!.guide.arrow, photoRevision: after.revision });
    expect(next.draft.data.edges.every((e, i) => e.guide.revision !== ws.draft.data.edges[i]!.guide.revision)).toBe(true);
    // 구간 자체(연결·거리·통행 상태)는 바뀌지 않습니다.
    const withoutGuide = (edges: typeof ws.draft.data.edges) => edges.map(edge => ({ ...edge, guide: null }));
    expect(withoutGuide(next.draft.data.edges)).toEqual(withoutGuide(ws.draft.data.edges));
    expect(next.draft.revision).not.toBe(ws.draft.revision);
    expect([...next.files.keys()]).toEqual([after.path]);
    expect(ws.files.has(asset!.path)).toBe(true); // 이전 작업본(백업 ZIP의 원본)은 바뀌지 않습니다.
    expect(draftProblems(next.draft)).toEqual([]);
    expect(photoOptimizationTargets(next).targets).toEqual([]);

    const again = await importStationZip(await exportStationZip(next));
    if (!again.ok) throw new Error(again.problems.join());
    expect(again.ws.draft).toEqual(next.draft);
    const factory = new IDBFactory();
    await (await openRepository(factory, 'optimize')).save(next);
    const restored = await (await openRepository(factory, 'optimize')).load('SYN');
    expect(restored?.draft).toEqual(next.draft);
    // jsdom의 fake-indexeddb는 Blob 메서드를 보존하지 않아 바이트 비교는 위 ZIP 왕복(해시 검사)으로 대신합니다.
    expect([...restored!.files.keys()]).toEqual([after.path]);
  });

  it('승인·검증 기록, 파일 없음, 용량 증가, 비율 변화, 도중 변경은 원본을 그대로 둡니다', async () => {
    const ws = await station();
    const asset = ws.draft.data.assets[0]!;
    const id = asset.id;
    const small = await input(webp(640, 480), 'image/webp', 'webp', 640, 480);
    const run = (target: StationWorkspace, photo = small, sourceHash = asset.contentHash) => must(applyOptimizedPhotos(target, [{ assetId: id, sourceHash, photo }]));

    const approved = patchAsset(ws, id, { usageApproval: { status: 'approved', evidenceRef: 'SYN-approval' } });
    expect(photoOptimizationTargets(approved)).toEqual({ targets: [], skipped: [{ assetId: id, reason: '사용 승인 기록이 있어 원본을 유지합니다.' }] });
    expect(run(approved).ws).toBe(approved);
    const verifiedAsset = patchAsset(ws, id, { verification: { status: 'verified', evidence: { reference: 'SYN-check', verifiedAt: '2026-12-12T00:00:00Z', revision: asset.revision } } });
    expect(photoOptimizationTargets(verifiedAsset).skipped[0]?.reason).toBe('검증 기록이 있어 원본을 유지합니다.');
    const verifiedGuide: StationWorkspace = { ...ws, draft: { ...ws.draft, data: { ...ws.draft.data, edges: ws.draft.data.edges.map((e, i) => i === 1
      ? { ...e, guide: { ...e.guide, verification: { status: 'verified', evidence: { reference: 'SYN-check', verifiedAt: '2026-12-12T00:00:00Z', revision: e.guide.revision } } } } : e) } } };
    expect(photoOptimizationTargets(verifiedGuide).skipped[0]?.reason).toBe('검증 기록이 있어 원본을 유지합니다.');
    expect(run(verifiedGuide).ws).toBe(verifiedGuide);
    const missing = { ...ws, files: new Map() };
    expect(photoOptimizationTargets(missing).skipped[0]?.reason).toBe('이 브라우저에 파일이 없어 원본을 유지합니다.');

    const larger = await input(webp(640, 480), 'image/webp', 'webp', 640, 480);
    const bigger = run(ws, { ...larger, byteLength: PNG.byteLength });
    expect(bigger).toMatchObject({ ws, optimized: [], skipped: [{ assetId: id, reason: '최적화해도 용량이 줄지 않아 원본을 유지합니다.' }] });
    const rotated = await input(webp(480, 640), 'image/webp', 'webp', 480, 640);
    expect(run(ws, rotated).skipped[0]?.reason).toContain('방향 정보');
    expect(run(ws, small, 'f'.repeat(64)).skipped[0]?.reason).toBe('최적화하는 동안 사진이 바뀌어 원본을 유지합니다.');
    const oversize = await input(webp(2000, 1500), 'image/webp', 'webp', 2000, 1500);
    expect(run(ws, oversize).skipped[0]?.reason).toContain('기준 크기');
  });
});

it('도착 사진 교체에서 ID를 유지하면 자산이 한 번만 남고 이전 파일을 정리합니다(4-G 버그 수정)', async () => {
  let ws = await station();
  ws = must(updateNode(ws, 'SYN-N002', { roles: ['destination'] }));
  ws = must(saveDestination(ws, null, { nodeId: 'SYN-N002', name: { ko: '합성 목적지', en: 'Synthetic destination' }, description: { ko: '', en: '' }, platformNumber: null }));
  const destinationId = ws.draft.data.destinations[0]!.id;
  const first = must(attachArrivalPhoto(ws, destinationId, await input(PNG, 'image/png', 'png', 640, 480), true));
  const ref = first.draft.data.destinations[0]!.arrivalPhoto!;
  const second = must(attachArrivalPhoto(first, destinationId, await input(webp(640, 480, 1), 'image/webp', 'webp', 640, 480), true));
  const ids = second.draft.data.assets.map(a => a.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(second.draft.data.destinations[0]!.arrivalPhoto).toMatchObject({ assetId: ref.assetId, alt: ref.alt, assetRevision: `${ref.assetId}-r2` });
  expect(second.files.has(`assets/${ref.assetId}.png`)).toBe(false);
  expect(second.files.has(`assets/${ref.assetId}.webp`)).toBe(true);
  expect(draftProblems(second.draft)).toEqual([]);
});
