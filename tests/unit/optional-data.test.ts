// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { addEdge, addFloorWithMap, addNode, createStation, setFloorScale, setSurveyDistance, updateEdge, updateEdgeGuideText } from '../../src/domain/editor/commands';
import { attachEdgePhoto, detachEdgePhoto, type PhotoInput } from '../../src/domain/editor/photos';
import type { CommandResult, StationWorkspace } from '../../src/domain/editor/state';
import { draftProblems, exportStationZip, importStationZip } from '../../src/exchange/stationZip';
import { openRepository } from '../../src/storage/indexedDbRepository';
import { sha256Hex } from '../../src/lib/sha256';

function must<T>(r: CommandResult<T>): T {
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

const KO = '합성 안내: 계단 쪽으로 이동';
const EN = 'Synthetic guide: walk toward the stairs';

/** 지도·축척·사진·거리·화살표가 모두 없는 합성 역: 층 지도 자산을 떼어 내 계약이 허용하는 null로 둡니다. */
function minimal(): StationWorkspace {
  let ws = must(createStation('SYN', { ko: '합성역', en: 'Synthetic' }));
  ws = must(addFloorWithMap(ws, 1, { ko: '1층', en: 'F1' }, { bytes: new Blob(['x']), contentHash: 'e'.repeat(64), byteLength: 1, viewBox: { minX: 0, minY: 0, width: 100, height: 100 }, width: 100, height: 100 }));
  const a = must(addNode(ws, 'SYN-F001', { x: 10, y: 10 }, { ko: '출발', en: 'Start' }));
  const b = must(addNode(a.ws, 'SYN-F001', { x: 90, y: 10 }, { ko: '도착', en: 'End' }));
  ws = must(addEdge(b.ws, a.nodeId, b.nodeId, { kind: 'walkway', withReverse: true })).ws;
  for (const edge of ws.draft.data.edges) ws = must(updateEdgeGuideText(ws, edge.id, { instruction: { ko: KO, en: EN } }));
  const data = ws.draft.data;
  return { ...ws, files: new Map(), draft: { ...ws.draft, data: { ...data, assets: [], floors: data.floors.map(f => ({ ...f, mapAssetId: null, viewBox: null })) } } };
}

async function photo(seed: string): Promise<PhotoInput> {
  const bytes = new TextEncoder().encode(seed);
  return { bytes: new Blob([bytes]), mimeType: 'image/jpeg', ext: 'jpg', width: 1080, height: 1920, contentHash: await sha256Hex(bytes), byteLength: bytes.length };
}

describe('선택 정보 없이 등록·저장(4-D)', () => {
  it('사진·거리·축척·화살표·층 지도가 없어도 초안 검사, ZIP 왕복, IndexedDB 복원이 됩니다', async () => {
    const ws = minimal();
    const edges = ws.draft.data.edges;
    expect(edges.every(e => e.guide.photo === null && e.guide.arrow === null && e.distanceMeters === null && e.estimatedSeconds === null)).toBe(true);
    expect(ws.draft.data.floors[0]).toMatchObject({ mapAssetId: null, metersPerUnit: null, scaleEvidenceRef: null });
    expect(draftProblems(ws.draft)).toEqual([]);
    const again = await importStationZip(await exportStationZip(ws));
    if (!again.ok) throw new Error(again.problems.join());
    expect(again.ws.draft).toEqual(ws.draft);
    const factory = new IDBFactory();
    await (await openRepository(factory, 'optional')).save(ws);
    const restored = await (await openRepository(factory, 'optional')).load('SYN');
    expect(restored?.draft).toEqual(ws.draft);
  });

  it('축척이 없으면 거리를 계산하지 않고, 실측값만 입력 기록 참조와 함께 넣습니다', () => {
    let ws = minimal();
    const [edge] = ws.draft.data.edges;
    // 층 지도·축척이 없으므로 거리를 계산하지 않고, 관리자가 넣은 실측값만 입력 기록 참조와 함께 남깁니다.
    ws = must(setSurveyDistance(ws, edge!.id, 15.5, undefined, new Date('2026-12-12T00:00:00Z')));
    expect(ws.draft.data.edges[0]!.distanceMeters).toEqual({ value: 15.5, source: 'survey', evidenceRef: expect.stringMatching(/^cms-input\.distance\.SYN-E001\./) as unknown as string });
    expect(ws.draft.data.edges[1]!.distanceMeters).toBeNull();
    // 실측값을 지우면 근거 있는 축척이 없으므로 null로 돌아갑니다.
    ws = must(setSurveyDistance(ws, edge!.id, null));
    expect(ws.draft.data.edges[0]!.distanceMeters).toBeNull();
  });

  it('기존 근거 문자열·소요 시간은 다른 편집으로 바뀌지 않고, 값을 바꿀 때만 새 기록 참조로 바뀝니다', () => {
    const base = minimal();
    const legacy: StationWorkspace = { ...base, draft: { ...base.draft, data: { ...base.draft.data, edges: base.draft.data.edges.map((e, i) => i ? e : {
      ...e, distanceMeters: { value: 12, source: 'survey' as const, evidenceRef: 'SYN-LEGACY-SURVEY' }, estimatedSeconds: { value: 30, source: 'estimate' as const, evidenceRef: null },
    }) } } };
    const id = legacy.draft.data.edges[0]!.id;
    let ws = must(updateEdge(legacy, id, { kind: 'ramp' }));
    ws = must(updateEdgeGuideText(ws, id, { instruction: { ko: '합성 안내 수정', en: EN } }));
    expect(setSurveyDistance(ws, id, 12)).toMatchObject({ ok: true, value: ws });
    expect(ws.draft.data.edges[0]).toMatchObject({ distanceMeters: { value: 12, evidenceRef: 'SYN-LEGACY-SURVEY' }, estimatedSeconds: { value: 30 } });
    ws = must(setSurveyDistance(ws, id, 12.5));
    expect(ws.draft.data.edges[0]!.distanceMeters!.evidenceRef).toMatch(/^cms-input\.distance\.SYN-E001\./);
    expect(ws.draft.data.edges[0]!.estimatedSeconds).toEqual({ value: 30, source: 'estimate', evidenceRef: null });
  });

  it('근거 없이 저장돼 있던 축척은 같은 값을 다시 저장해도 근거를 새로 만들지 않습니다', () => {
    const base = minimal();
    const legacy: StationWorkspace = { ...base, draft: { ...base.draft, data: { ...base.draft.data, floors: base.draft.data.floors.map(f => ({ ...f, metersPerUnit: 0.2 })) } } };
    expect(setFloorScale(legacy, 'SYN-F001', 0.2)).toMatchObject({ ok: true, value: legacy });
    const changed = must(setFloorScale(legacy, 'SYN-F001', 0.25));
    expect(changed.draft.data.floors[0]!.scaleEvidenceRef).toMatch(/^cms-input\.scale\.SYN-F001\./);
    expect(must(setFloorScale(changed, 'SYN-F001', null)).draft.data.floors[0]).toMatchObject({ metersPerUnit: null, scaleEvidenceRef: null });
  });

  it('사진을 빼면 화살표와 참조를 정리하되 다른 구간이 쓰는 공유 자산은 지우지 않습니다', async () => {
    let ws = minimal();
    const [first, second] = ws.draft.data.edges;
    ws = must(attachEdgePhoto(ws, first!.id, await photo('shared'))).ws;
    const ref = ws.draft.data.edges[0]!.guide.photo!;
    const shared: StationWorkspace = { ...ws, draft: { ...ws.draft, data: { ...ws.draft.data, edges: ws.draft.data.edges.map(e => e.id === second!.id ? { ...e, guide: { ...e.guide, photo: ref } } : e) } } };
    expect(draftProblems(shared.draft)).toEqual([]);
    const detached = must(detachEdgePhoto(shared, first!.id));
    expect(detached.draft.data.edges[0]!.guide).toMatchObject({ photo: null, arrow: null });
    expect(detached.draft.data.edges[1]!.guide.photo).toEqual(ref);
    expect(detached.draft.data.assets.map(a => a.id)).toEqual([ref.assetId]);
    expect(detached.files.size).toBe(1);
    const both = must(detachEdgePhoto(detached, second!.id));
    expect(both.draft.data.assets).toEqual([]);
    expect(both.files.size).toBe(0);
    expect(draftProblems(both.draft)).toEqual([]);
  });
});
