// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { addFloorWithMap, addNode, createStation, deleteNavigationEntry, saveCategory, saveDestination, saveDestinationMenu, updateNode } from '../../src/domain/editor/commands';
import type { CommandResult, StationWorkspace } from '../../src/domain/editor/state';
import { FACILITY_TYPES } from '../../src/domain/facilityTypes';
import { draftProblems, exportStationZip, importStationZip } from '../../src/exchange/stationZip';
import { createSidebarMenu, stationMenus } from '../../src/ui/admin/LiveMenuList';

function must<T>(r: CommandResult<T>): T {
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

const LEGACY_UUID = 'cms-facilities-00000000-0000-4000-8000-000000000001';

/** 합성 역: 목적지 2곳과, 예전 CMS가 만든 UUID 편의시설 메뉴 하나(목적지 1곳 연결)를 둡니다. */
function synthetic(): StationWorkspace {
  let ws = must(createStation('SYN', { ko: '합성역', en: 'Synthetic' }));
  ws = must(addFloorWithMap(ws, 1, { ko: '1층', en: 'F1' }, { bytes: new Blob(['x']), contentHash: 'e'.repeat(64), byteLength: 1, viewBox: { minX: 0, minY: 0, width: 100, height: 100 }, width: 100, height: 100 }));
  for (const [i, x] of [10, 90].entries()) {
    const added = must(addNode(ws, 'SYN-F001', { x, y: 10 }));
    ws = must(updateNode(added.ws, added.nodeId, { roles: ['destination'] }));
    ws = must(saveDestination(ws, null, { nodeId: added.nodeId, name: { ko: `합성 지점 ${i + 1}`, en: `Synthetic point ${i + 1}` }, description: { ko: '설명', en: 'description' }, platformNumber: null }));
  }
  ws = must(saveCategory(ws, 'facilities', { ko: '편의시설', en: 'Facilities' }, false));
  ws = must(saveDestinationMenu(ws, { id: LEGACY_UUID, categoryId: 'facilities', name: { ko: '합성 예전 메뉴', en: '' }, legacyMobileDestinationId: null, destinationIds: ['SYN-D001'] }, false));
  const data = ws.draft.data;
  return { ...ws, files: new Map(), draft: { ...ws.draft, data: { ...data, assets: [], floors: data.floors.map(f => ({ ...f, mapAssetId: null, viewBox: null })) } } };
}

describe('편의시설 메뉴 고정 slug(4-E)', () => {
  it('CMS 유형 목록은 모바일 고정 slug 11개와 같습니다', () => {
    expect(FACILITY_TYPES.map(type => type.id)).toEqual(['restrooms', 'nursing-room', 'luggage-lockers', 'elevators', 'pharmacy', 'atm',
      'drinking-water', 'nearby-qr', 'lost-property', 'cafe', 'dining']);
    expect(FACILITY_TYPES.every(type => type.ko && type.en)).toBe(true);
  });

  it('종류를 고르면 slug를 ID로 쓰고, 같은 종류는 다시 만들지 않습니다', () => {
    const ws = synthetic();
    const created = createSidebarMenu(ws, 'facilities', '카페', 'cafe');
    const next = must(created.result);
    expect(created.id).toBe('cafe');
    expect(next.draft.data.navigationEntries.find(e => e.id === 'cafe')).toMatchObject({
      categoryId: 'facilities', name: { ko: '카페', en: 'Cafe' }, legacyMobileDestinationId: null, target: { kind: 'destinations', destinationIds: [] },
    });
    expect(createSidebarMenu(next, 'facilities', '카페 2', 'cafe').result).toMatchObject({ ok: false });
    expect(createSidebarMenu(next, 'facilities', '합성 분류').result).toMatchObject({ ok: false });
    expect(createSidebarMenu(next, 'facilities', '합성 분류', 'coffee-shop').result).toMatchObject({ ok: false });
    // 교통수단·출입구는 기존처럼 CMS 레코드 ID를 씁니다.
    expect(createSidebarMenu(next, 'transport', '합성 버스', 'bus').id).toMatch(/^cms-transport-bus-[0-9a-f-]{36}$/);
  });

  it('기존 UUID 메뉴는 ID·이름·연결을 바꾸지 않고, slug 메뉴와 함께 ZIP으로 복원됩니다', async () => {
    let ws = synthetic();
    ws = must(createSidebarMenu(ws, 'facilities', '', 'dining').result);
    expect(ws.draft.data.navigationEntries.find(e => e.id === 'dining')?.name).toEqual({ ko: '식당', en: 'Dining' });
    // 같은 목적지를 slug 메뉴에 연결해도 예전 UUID 메뉴는 그대로입니다.
    ws = must(saveDestinationMenu(ws, { id: 'dining', categoryId: 'facilities', name: { ko: '식당', en: 'Dining' }, legacyMobileDestinationId: null, destinationIds: ['SYN-D001', 'SYN-D002'] }, true));
    const legacy = ws.draft.data.navigationEntries.find(e => e.id === LEGACY_UUID);
    expect(legacy).toMatchObject({ name: { ko: '합성 예전 메뉴', en: '' }, target: { kind: 'destinations', destinationIds: ['SYN-D001'] } });
    expect(stationMenus(ws.draft.data, 'facilities').map(e => e.id)).toEqual([LEGACY_UUID, 'dining']);
    expect(draftProblems(ws.draft)).toEqual([]);
    const again = await importStationZip(await exportStationZip(ws));
    if (!again.ok) throw new Error(again.problems.join());
    expect(again.ws.draft).toEqual(ws.draft);
    // slug 메뉴를 지워도 목적지와 UUID 메뉴는 남고, 같은 slug를 다시 만들 수 있습니다.
    const removed = must(deleteNavigationEntry(again.ws, 'dining'));
    expect(removed.draft.data.destinations).toHaveLength(2);
    expect(removed.draft.data.navigationEntries.map(e => e.id)).toEqual([LEGACY_UUID]);
    expect(createSidebarMenu(removed, 'facilities', '식당', 'dining').result.ok).toBe(true);
  });
});
