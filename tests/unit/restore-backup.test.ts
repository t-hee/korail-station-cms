// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { addEdge, addFloorWithMap, addNode, createStation, deleteEdge, updateEdgeGuideText } from '../../src/domain/editor/commands';
import type { CommandResult, StationWorkspace } from '../../src/domain/editor/state';
import { exportStationZip, importStationZip, keepIssuedNumbers } from '../../src/exchange/stationZip';
import { openRepository } from '../../src/storage/indexedDbRepository';
import { readWorkState, writeWorkState } from '../../src/ui/workspace/workState';

function must<T>(r: CommandResult<T>): T {
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

/** 층 지도 자산을 뗀 합성 역: 구간 E001·E002를 만든 뒤 E002를 지웁니다. */
function withDeletedEdge(): StationWorkspace {
  let ws = must(createStation('SYN', { ko: '합성역', en: 'Synthetic' }));
  ws = must(addFloorWithMap(ws, 1, { ko: '1층', en: 'F1' }, { bytes: new Blob(['x']), contentHash: 'e'.repeat(64), byteLength: 1, viewBox: { minX: 0, minY: 0, width: 100, height: 100 }, width: 100, height: 100 }));
  const a = must(addNode(ws, 'SYN-F001', { x: 10, y: 10 }));
  const b = must(addNode(a.ws, 'SYN-F001', { x: 90, y: 10 }));
  ws = must(addEdge(b.ws, a.nodeId, b.nodeId, { kind: 'walkway', withReverse: true })).ws;
  ws = must(updateEdgeGuideText(ws, 'SYN-E001', { instruction: { ko: '합성 안내', en: 'Synthetic guide' } }));
  ws = must(deleteEdge(ws, 'SYN-E002'));
  const data = ws.draft.data;
  return { ...ws, files: new Map(), draft: { ...ws.draft, data: { ...data, assets: [], floors: data.floors.map(f => ({ ...f, mapAssetId: null, viewBox: null })) } } };
}

describe('ZIP 가져오기와 ID 발급(4-F)', () => {
  it('같은 역을 다시 가져오면 이 브라우저의 발급 기록을 이어받아 지운 ID를 다시 쓰지 않습니다', async () => {
    const previous = withDeletedEdge();
    expect(previous.meta.issuedMax.E).toBe(2);
    expect(previous.draft.data.edges.map(e => e.id)).toEqual(['SYN-E001']);
    const imported = await importStationZip(await exportStationZip(previous));
    if (!imported.ok) throw new Error(imported.problems.join());
    // ZIP에는 발급 기록이 없어 지금 있는 ID에서 다시 계산합니다(구조상 한계).
    expect(imported.ws.meta.issuedMax.E).toBe(1);
    const kept = keepIssuedNumbers(imported.ws, previous);
    expect(kept.meta.issuedMax.E).toBe(2);
    expect(kept.draft).toBe(imported.ws.draft);
    const [from, to] = kept.draft.data.nodes.map(n => n.id);
    expect(must(addEdge(kept, to!, from!, { kind: 'walkway', withReverse: false })).edgeIds).toEqual(['SYN-E003']);
    // 다른 역이거나 기존 작업공간이 없으면 그대로입니다.
    expect(keepIssuedNumbers(imported.ws)).toBe(imported.ws);
    expect(keepIssuedNumbers(imported.ws, { ...previous, draft: { ...previous.draft, data: { ...previous.draft.data, station: { ...previous.draft.data.station, id: 'OTHER' } } } })).toBe(imported.ws);
  });

  it('IndexedDB에 거듭 저장·복원해도 초안과 발급 기록이 바뀌지 않습니다', async () => {
    const ws = withDeletedEdge();
    const factory = new IDBFactory();
    await (await openRepository(factory, 'restore')).save(ws);
    const first = await (await openRepository(factory, 'restore')).load('SYN');
    await (await openRepository(factory, 'restore')).save(first!, ws);
    const second = await (await openRepository(factory, 'restore')).load('SYN');
    expect(second?.draft).toEqual(ws.draft);
    expect(second?.meta).toEqual(ws.meta);
  });
});

describe('마지막 작업 위치(4-F)', () => {
  beforeEach(() => localStorage.clear());

  it('역별로 기록하고 형식이 틀린 값은 무시합니다', () => {
    expect(readWorkState('SYN')).toBeNull();
    writeWorkState('SYN', { panel: 'route', floorId: 'SYN-F001', menu: null, route: { nodeId: null, edgeId: 'SYN-E001' } });
    writeWorkState('LABX', { panel: 'facilities', floorId: null, menu: { group: 'facilities', id: 'dining' }, route: null });
    expect(readWorkState('SYN')).toEqual({ panel: 'route', floorId: 'SYN-F001', menu: null, route: { nodeId: null, edgeId: 'SYN-E001' } });
    expect(readWorkState('LABX')?.menu).toEqual({ group: 'facilities', id: 'dining' });
    localStorage.setItem('korail-station-cms:work-state', '{"SYN":{"panel":3}}');
    expect(readWorkState('SYN')).toBeNull();
    localStorage.setItem('korail-station-cms:work-state', 'not json');
    expect(readWorkState('SYN')).toBeNull();
    writeWorkState('SYN', { panel: 'home', floorId: null, menu: null, route: null });
    expect(readWorkState('SYN')?.panel).toBe('home');
  });

  it('최근 20개 역까지만 남깁니다', () => {
    for (let i = 0; i < 25; i++) writeWorkState(`S${i}`, { panel: 'home', floorId: null, menu: null, route: null });
    expect(readWorkState('S0')).toBeNull();
    expect(readWorkState('S5')).not.toBeNull();
    expect(readWorkState('S24')).not.toBeNull();
  });
});
