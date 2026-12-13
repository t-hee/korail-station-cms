// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { addEdge, addFloorWithMap, addNode, createStation, saveDestination, updateEdge, updateEdgeGuideText, updateNode } from '../../src/domain/editor/commands';
import { attachArrivalPhoto, attachEdgePhoto, detachEdgePhoto, setEdgeArrow, setEdgePhotoAlt, type PhotoInput } from '../../src/domain/editor/photos';
import { exportStationZip, importStationZip } from '../../src/exchange/stationZip';
import type { CommandResult, StationWorkspace } from '../../src/domain/editor/state';
import { guideMissing, legacyGuideText } from '../../src/domain/guideStatus';
import { edgeDone } from '../../src/ui/admin/data/routeView';
import type { DirectedEdge } from '../../src/contract';

function must<T>(r: CommandResult<T>): T {
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

/** 합성 역(SYN) 한 층에 양방향 구간 하나를 만듭니다. */
function synthetic(): StationWorkspace {
  let ws = must(createStation('SYN', { ko: '합성역', en: 'Synthetic' }));
  ws = must(addFloorWithMap(ws, 1, { ko: '1층', en: 'F1' }, { bytes: new Blob(['x']), contentHash: 'e'.repeat(64), byteLength: 1, viewBox: { minX: 0, minY: 0, width: 100, height: 100 }, width: 100, height: 100 }));
  const a = must(addNode(ws, 'SYN-F001', { x: 10, y: 10 }));
  const b = must(addNode(a.ws, 'SYN-F001', { x: 90, y: 10 }));
  return must(addEdge(b.ws, a.nodeId, b.nodeId, { kind: 'walkway', withReverse: true })).ws;
}

const withGuide = (edge: DirectedEdge, guide: Partial<DirectedEdge['guide']>): DirectedEdge => ({ ...edge, guide: { ...edge.guide, ...guide } });

describe('구간 안내 입력 항목(4-B)', () => {
  it('직접 입력은 안내 문구 한·영뿐이며 사진이 없어도 완료로 봅니다', () => {
    const edge = synthetic().draft.data.edges[0]!;
    expect(guideMissing(edge)).toEqual(['안내 문구(한영)']);
    expect(edgeDone(edge)).toBe(false);
    const text = withGuide(edge, { instruction: { ko: '합성 안내', en: 'Synthetic guide' } });
    expect(text.guide.photo).toBeNull();
    expect(guideMissing(text)).toEqual([]);
    expect(edgeDone(text)).toBe(true);
  });

  it('이미 있는 사진 설명·랜드마크가 한쪽 언어만 비면 알려 줍니다', () => {
    const edge = withGuide(synthetic().draft.data.edges[0]!, {
      instruction: { ko: '합성 안내', en: 'Synthetic guide' },
      photo: { assetId: 'SYN-A009', assetRevision: 'SYN-A009-r1', alt: { ko: '합성 사진', en: '' } },
      landmark: { ko: '', en: 'Synthetic sign' },
    });
    expect(guideMissing(edge)).toEqual(['사진 설명(한영)', '랜드마크(한영)']);
  });

  it('입력란을 없앤 기존 제목·촬영 요구가 문구와 다르면 보존 사실만 보여 줍니다', () => {
    const base = synthetic().draft.data.edges[0]!;
    const same = withGuide(base, { instruction: { ko: '합성 안내', en: 'Synthetic guide' }, title: { ko: '합성 안내', en: 'Synthetic guide' }, requiredPhoto: '합성 안내' });
    expect(legacyGuideText(same)).toEqual([]);
    const legacy = withGuide(same, { title: { ko: '기존 합성 제목', en: 'Synthetic guide' }, requiredPhoto: '기존 합성 촬영 요구' });
    const lines = legacyGuideText(legacy);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('기존 합성 제목');
    expect(lines[1]).toContain('기존 합성 촬영 요구');
    expect(legacy.guide.title.ko).toBe('기존 합성 제목');
  });
});

const photo = (hash: string): PhotoInput => ({
  bytes: new Blob([hash]), mimeType: 'image/jpeg', ext: 'jpg', width: 1080, height: 1920, contentHash: hash.padEnd(64, '0'), byteLength: hash.length,
});
const guideOf = (ws: StationWorkspace, id: string) => ws.draft.data.edges.find(e => e.id === id)!.guide;
const KO = '합성 안내: 통로를 따라 이동';
const EN = 'Synthetic guide: follow the corridor';

describe('안내 문구에서 계약 키 자동 생성(4-C)', () => {
  it('새 구간은 안내 문구만으로 제목·촬영 요구를 채우고 랜드마크는 null입니다', () => {
    let ws = synthetic();
    const id = ws.draft.data.edges[0]!.id;
    expect(guideOf(ws, id)).toMatchObject({ landmark: null, direction: null, photo: null, arrow: null, requiredPhoto: '' });
    ws = must(updateEdgeGuideText(ws, id, { instruction: { ko: KO, en: '' } }));
    expect(guideOf(ws, id)).toMatchObject({ title: { ko: KO, en: '' }, requiredPhoto: KO, landmark: null });
    ws = must(updateEdgeGuideText(ws, id, { instruction: { ko: KO, en: EN } }));
    expect(guideOf(ws, id)).toMatchObject({ title: { ko: KO, en: EN }, instruction: { ko: KO, en: EN }, requiredPhoto: KO, landmark: null });
    expect(guideOf(ws, id).verification.status).toBe('unverified');
    // 반대 방향 구간은 자기 문구를 따로 받습니다(복사하지 않음).
    const reverse = ws.draft.data.edges[1]!;
    expect(reverse.guide.instruction).toEqual({ ko: '', en: '' });
    expect(ws.draft.data.edges.map(e => e.distanceMeters?.source ?? null)).toEqual([null, null]);
    expect(ws.draft.data.edges.map(e => e.estimatedSeconds)).toEqual([null, null]);
  });

  it('기존 구간을 열거나 다른 필드를 고쳐도 안내 값은 바뀌지 않고, 바꾼 언어만 맞춥니다', async () => {
    const imported = await importStationZip(new Uint8Array(readFileSync('contract/v1.1/mock-station.zip')));
    if (!imported.ok) throw new Error(imported.problems.join());
    let ws = imported.ws;
    const before = guideOf(ws, 'TEST-E001');
    expect(before.title).not.toEqual(before.instruction);
    // 같은 문구 저장과 구간 속성 수정은 안내를 건드리지 않습니다.
    expect(updateEdgeGuideText(ws, 'TEST-E001', { instruction: { ...before.instruction } })).toMatchObject({ ok: true, value: ws });
    ws = must(updateEdge(ws, 'TEST-E001', { kind: 'ramp' }));
    expect(guideOf(ws, 'TEST-E001')).toEqual(before);
    // 영어 문구만 고치면 영어 제목·영어 alt만 맞추고 한국어 제목·촬영 요구·직접 쓴 한국어 alt는 보존합니다.
    ws = must(updateEdgeGuideText(ws, 'TEST-E001', { instruction: { ko: before.instruction.ko, en: EN } }));
    const after = guideOf(ws, 'TEST-E001');
    expect(after.title).toEqual({ ko: before.title.ko, en: EN });
    expect(after.requiredPhoto).toBe(before.requiredPhoto);
    expect(after.photo!.alt).toEqual(before.photo!.alt);
    expect(after.landmark).toEqual(before.landmark);
    expect(after.photo!.assetId).toBe(before.photo!.assetId);
    expect(after.revision).not.toBe(before.revision);
    // 한국어 문구를 고치면 한국어 제목과 촬영 요구를 맞춥니다.
    ws = must(updateEdgeGuideText(ws, 'TEST-E001', { instruction: { ko: KO, en: EN } }));
    expect(guideOf(ws, 'TEST-E001')).toMatchObject({ title: { ko: KO, en: EN }, requiredPhoto: KO });
    expect(ws.draft.data.edges.map(e => e.id)).toEqual(imported.ws.draft.data.edges.map(e => e.id));
  });

  it('사진 alt는 안내 문구로 채우고, 자동값만 문구를 따르며 직접 고친 값은 보존합니다', () => {
    let ws = synthetic();
    const id = ws.draft.data.edges[0]!.id;
    ws = must(updateEdgeGuideText(ws, id, { instruction: { ko: KO, en: EN } }));
    ws = must(attachEdgePhoto(ws, id, photo('a1'))).ws;
    expect(guideOf(ws, id).photo!.alt).toEqual({ ko: KO, en: EN });
    ws = must(updateEdgeGuideText(ws, id, { instruction: { ko: '합성 안내 수정', en: EN } }));
    expect(guideOf(ws, id).photo!.alt).toEqual({ ko: '합성 안내 수정', en: EN });
    ws = must(setEdgePhotoAlt(ws, id, { ko: '합성 사진 직접 설명', en: EN }));
    ws = must(updateEdgeGuideText(ws, id, { instruction: { ko: '합성 안내 재수정', en: 'Synthetic guide revised' } }));
    expect(guideOf(ws, id).photo!.alt).toEqual({ ko: '합성 사진 직접 설명', en: 'Synthetic guide revised' });
    // 사진을 바꿔도 직접 쓴 alt는 보존합니다.
    ws = must(setEdgeArrow(ws, id, { x: 0.5, y: 0.5, rotation: 0 }));
    const replaced = must(attachEdgePhoto(ws, id, photo('b2')));
    expect(replaced.arrowRemoved).toBe(true);
    ws = replaced.ws;
    expect(guideOf(ws, id).photo!.alt).toEqual({ ko: '합성 사진 직접 설명', en: 'Synthetic guide revised' });
    expect(guideOf(ws, id).arrow).toBeNull();
    // 사진을 빼면 사진·화살표·고아 자산이 함께 정리되고, 문구는 남습니다.
    ws = must(detachEdgePhoto(ws, id));
    expect(guideOf(ws, id)).toMatchObject({ photo: null, arrow: null, instruction: { ko: '합성 안내 재수정', en: 'Synthetic guide revised' } });
    expect(ws.draft.data.assets.filter(a => a.kind === 'guidePhoto')).toEqual([]);
    expect(guideMissing(ws.draft.data.edges[0]!)).toEqual([]);
  });

  it('기존 사진의 빈 alt만 채우고 랜드마크는 문구를 고쳐도 그대로 둡니다', () => {
    let ws = synthetic();
    const id = ws.draft.data.edges[0]!.id;
    ws = must(attachEdgePhoto(ws, id, photo('c3'))).ws;
    expect(guideOf(ws, id).photo!.alt).toEqual({ ko: '', en: '' });
    ws = must(updateEdgeGuideText(ws, id, { landmark: { ko: '합성 표지', en: 'Synthetic sign' } }));
    ws = must(updateEdgeGuideText(ws, id, { instruction: { ko: KO, en: EN } }));
    expect(guideOf(ws, id)).toMatchObject({ photo: { alt: { ko: KO, en: EN } }, landmark: { ko: '합성 표지', en: 'Synthetic sign' } });
    ws = must(updateEdgeGuideText(ws, id, { landmark: null }));
    expect(guideOf(ws, id).landmark).toBeNull();
  });

  it('도착 사진 alt는 목적지 이름으로 채우고 자동값만 이름을 따릅니다', () => {
    let ws = synthetic();
    const nodeId = ws.draft.data.nodes[1]!.id;
    ws = must(updateNode(ws, nodeId, { roles: ['destination'] }));
    ws = must(saveDestination(ws, null, { nodeId, name: { ko: '합성 목적지', en: 'Synthetic destination' }, description: { ko: '설명', en: 'description' }, platformNumber: null }));
    const destinationId = ws.draft.data.destinations[0]!.id;
    ws = must(attachArrivalPhoto(ws, destinationId, photo('d4')));
    expect(ws.draft.data.destinations[0]!.arrivalPhoto!.alt).toEqual({ ko: '합성 목적지', en: 'Synthetic destination' });
    ws = must(saveDestination(ws, destinationId, { nodeId, name: { ko: '합성 목적지 2', en: 'Synthetic destination' }, description: { ko: '설명', en: 'description' }, platformNumber: null }));
    expect(ws.draft.data.destinations[0]!.arrivalPhoto!.alt).toEqual({ ko: '합성 목적지 2', en: 'Synthetic destination' });
  });

  it('ZIP 왕복은 자동 생성 규칙을 다시 적용하지 않습니다', async () => {
    const imported = await importStationZip(new Uint8Array(readFileSync('contract/v1.1/mock-station.zip')));
    if (!imported.ok) throw new Error(imported.problems.join());
    const ws = must(updateEdgeGuideText(imported.ws, 'TEST-E002', { instruction: { ko: KO, en: EN } }));
    const again = await importStationZip(await exportStationZip(ws));
    if (!again.ok) throw new Error(again.problems.join());
    expect(again.ws.draft).toEqual(ws.draft);
    expect(guideOf(again.ws, 'TEST-E001')).toEqual(guideOf(imported.ws, 'TEST-E001'));
    expect(guideOf(again.ws, 'TEST-E002')).toMatchObject({ title: { ko: KO, en: EN }, requiredPhoto: KO });
  });
});
