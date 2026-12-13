import { describe, expect, it } from 'vitest';
import {
  addEdge, addFloorWithMap, addNode, createStation, deleteCategory, deleteDestination, deleteEdge, deleteNode, deleteQr,
  saveCategory, saveDestination, saveDestinationMenu, saveQr, setSurveyDistance, updateNode,
} from '../../src/domain/editor/commands';
import type { CommandResult } from '../../src/domain/editor/state';
import { draftProblems } from '../../src/exchange/stationZip';
import { edgeDone } from '../../src/ui/admin/data/routeView';

function value<T>(result: CommandResult<T>): T {
  if (!result.ok) throw Error(result.message);
  return result.value;
}
const name = { ko: '합성 시나리오', en: 'Synthetic scenario' };

function setup() {
  const ws = value(createStation('QA', name));
  const map = { bytes: new Blob(), contentHash: '1'.repeat(64), byteLength: 0, width: 100, height: 100, viewBox: { minX: 0, minY: 0, width: 100, height: 100 } };
  const first = value(addFloorWithMap(ws, 1, name, map));
  const second = value(addFloorWithMap(first, 2, name, map));
  const start = value(addNode(second, 'QA-F001', { x: 20, y: 30 }));
  const end = value(addNode(start.ws, 'QA-F002', { x: 40, y: 50 }));
  return { ws: value(updateNode(end.ws, start.nodeId, { roles: ['qr', 'destination'] })), startId: start.nodeId, endId: end.nodeId };
}

describe('공용 작업공간 등록 명령', () => {
  it('같은 지점에 QR 두 개를 연결하고 canonical·legacy 충돌과 다른 역 참조를 막습니다', () => {
    const { ws, startId } = setup();
    const fields = { id: 'QA-A', nodeId: startId, label: name, description: name, signName: null, status: 'inactive' } as const;
    const one = value(saveQr(ws, null, fields));
    const two = value(saveQr(one, null, { ...fields, id: 'QA-B' }));
    expect(two.draft.data.qrLocations.map(q => q.nodeId)).toEqual([startId, startId]);
    expect(saveQr(two, null, fields).ok).toBe(false);
    expect(saveQr(two, 'QA-B', fields).ok).toBe(false);
    expect(saveQr(two, null, { ...fields, id: 'QA-C', nodeId: 'OTHER-N001' }).ok).toBe(false);
    const newId = value(saveQr(two, 'QA-A', { ...fields, id: 'QA-C' }));
    expect(newId.draft.data.qrLocations.map(q => q.id)).toEqual(['QA-C', 'QA-B']);
    const qrs = newId.draft.data.qrLocations.map(q => q.id === 'QA-B' ? { ...q, legacyOriginIds: ['QA-OLD'] } : q);
    const withLegacy = { ...newId, draft: { ...newId.draft, data: { ...newId.draft.data, qrLocations: qrs } } };
    expect(saveQr(withLegacy, null, { ...fields, id: 'QA-OLD' }).ok).toBe(false);
    expect(saveQr(withLegacy, 'QA-B', { ...fields, id: 'QA-OLD' }).ok).toBe(false);
    expect(updateNode(two, startId, { roles: [] }).ok).toBe(false);
    expect(deleteNode(two, startId).ok).toBe(false);
    expect(value(deleteQr(two, 'QA-A')).draft.data.qrLocations).toHaveLength(1);
  });

  it('목적지와 메뉴 참조를 보호하며 초안을 온전히 유지합니다', () => {
    const { ws, startId, endId } = setup();
    const fields = { nodeId: startId, name, description: name, platformNumber: null };
    expect(saveDestination(ws, null, { ...fields, nodeId: endId }).ok).toBe(false);
    const one = value(saveDestination(ws, null, fields));
    const two = value(saveDestination(one, null, fields));
    const category = value(saveCategory(two, 'facilities', name, false));
    const menu = value(saveDestinationMenu(category, {
      id: 'synthetic-menu', categoryId: 'facilities', name, legacyMobileDestinationId: null, destinationIds: ['QA-D001', 'QA-D002'],
    }, false));
    expect(draftProblems(menu.draft)).toEqual([]);
    expect(deleteDestination(menu, 'QA-D002')).toMatchObject({ ok: false, references: ['synthetic-menu'] });
    expect(deleteCategory(menu, 'facilities')).toMatchObject({ ok: false, references: ['synthetic-menu'] });
    expect(deleteNode(menu, startId).ok).toBe(false);
    expect(menu.draft.data.destinations).toHaveLength(2);
  });

  it('층간 단방향의 실제 실측값만 입력하며 역방향은 독립적으로 유지합니다', () => {
    const { ws, startId, endId } = setup();
    const first = value(addEdge(ws, startId, endId, { kind: 'stairs', withReverse: false })).ws;
    const [edge] = first.draft.data.edges;
    expect(edge).toMatchObject({ geometry: [], distanceMeters: null, reverseEdgeId: null });
    expect(edgeDone(edge!)).toBe(false);
    expect(setSurveyDistance(first, edge!.id, 1.0005, '합성 근거').ok).toBe(false);
    // 4단계: 근거 코드 없이 m 값만 넣으면 입력 행위의 내부 기록 참조가 붙고, 같은 값을 다시 넣으면 그대로 둡니다.
    const auto = value(setSurveyDistance(first, edge!.id, 12, '', new Date('2026-12-12T01:02:03Z')));
    expect(auto.draft.data.edges[0]!.distanceMeters).toEqual({ source: 'survey', value: 12,
      evidenceRef: expect.stringMatching(/^cms-input\.distance\.QA-E001\.r\d+\.20261212T010203Z$/) as unknown as string });
    expect(setSurveyDistance(auto, edge!.id, 12, undefined, new Date('2026-12-13T00:00:00Z'))).toMatchObject({ ok: true, value: auto });
    expect(setSurveyDistance(first, edge!.id, 0, '').ok).toBe(false);
    const measured = value(setSurveyDistance(first, edge!.id, 8.123, '합성 근거'));
    expect(measured.draft.data.edges[0]!.distanceMeters).toEqual({ source: 'survey', value: 8.123, evidenceRef: '합성 근거' });
    const both = value(addEdge(measured, endId, startId, { kind: 'stairs', withReverse: false })).ws;
    expect(both.draft.data.edges[1]!.distanceMeters).toBeNull();
    const remaining = value(deleteEdge(both, edge!.id));
    expect(remaining.draft.data.edges).toHaveLength(1);
    expect(remaining.draft.data.edges[0]).toMatchObject({ fromNodeId: endId, reverseEdgeId: null });
  });
});
