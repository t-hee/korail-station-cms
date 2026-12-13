import { describe, expect, it } from 'vitest';
import {
  addEdge,
  addFloorWithMap,
  addNode,
  createStation,
  deleteEdge,
  deleteNode,
  editorConsistencyProblems,
  moveNode,
  setEdgeMidpoints,
  setFloorScale,
  updateEdge,
  updateEdgeGuideText,
  updateNode,
} from '../../src/domain/editor/commands';
import type { CommandResult, StationWorkspace } from '../../src/domain/editor/state';
import { bumpRevision } from '../../src/domain/revision';
import { isObjectId, nextObjectId } from '../../src/domain/ids';

function must<T>(r: CommandResult<T>): T {
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

const MPU = 0.133;
const EVIDENCE = 'SYNTHETIC-SCALE-EVIDENCE-001';

function djn3F(): StationWorkspace {
  const ws = must(createStation('DJN', { ko: '대전역', en: 'Daejeon Station' }));
  return must(
    addFloorWithMap(ws, 3, { ko: '3층 맞이방', en: 'Floor 3 Concourse' }, {
      bytes: new Blob(['<svg/>']),
      contentHash: 'a'.repeat(64),
      byteLength: 6,
      viewBox: { minX: 0, minY: 0, width: 1400, height: 680 },
      width: 1400,
      height: 680,
    }),
  );
}

describe('ID 발급', () => {
  it('역 ID 규칙', () => {
    expect(createStation('DJN', { ko: '', en: '' }).ok).toBe(true);
    expect(createStation('DJ', { ko: '', en: '' }).ok).toBe(true);
    expect(createStation('djn', { ko: '', en: '' }).ok).toBe(false);
    expect(createStation('1DJN', { ko: '', en: '' }).ok).toBe(false);
  });

  it('층·자산 ID와 계약 형식', () => {
    const ws = djn3F();
    expect(ws.draft.data.floors[0]!.id).toBe('DJN-F003');
    expect(ws.draft.data.assets[0]!.id).toBe('DJN-A001');
    expect(ws.draft.data.assets[0]!.path).toBe('assets/DJN-A001.svg');
    expect(ws.files.has('assets/DJN-A001.svg')).toBe(true);
    expect(ws.draft.schemaVersion).toBe('1.1');
  });

  it('삭제한 ID는 재사용하지 않는다', () => {
    let ws = djn3F();
    const a = must(addNode(ws, 'DJN-F003', { x: 10, y: 10 }));
    ws = must(deleteNode(a.ws, a.nodeId));
    const b = must(addNode(ws, 'DJN-F003', { x: 20, y: 20 }));
    expect(a.nodeId).toBe('DJN-N001');
    expect(b.nodeId).toBe('DJN-N002');
  });

  it('앞자리 0을 보존하고 기존 최댓값 다음 번호를 발급한다', () => {
    expect(nextObjectId('TEST', 'N', ['TEST-N009', 'TEST-N0010'], 0).id).toBe('TEST-N011');
    expect(isObjectId('DJN-N001', 'N', 'DJN')).toBe(true);
    expect(isObjectId('DJN-N001', 'N', 'TEST')).toBe(false);
  });

  it('revision 갱신 규칙', () => {
    expect(bumpRevision('r1')).toBe('r2');
    expect(bumpRevision('DJN-A001-r9')).toBe('DJN-A001-r10');
    expect(bumpRevision('abc')).toBe('abc-r2');
  });
});

describe('지점·구간 편집', () => {
  it('지점은 평면도 범위 안에만 만들 수 있고 좌표는 정밀도 정책으로 저장된다', () => {
    const ws = djn3F();
    expect(addNode(ws, 'DJN-F003', { x: 1500, y: 10 }).ok).toBe(false);
    const r = must(addNode(ws, 'DJN-F003', { x: 412.3456, y: 238.001 }));
    const n = r.ws.draft.data.nodes[0]!;
    expect(n.point).toEqual({ x: 412.35, y: 238 });
    expect(n.roles).toEqual([]);
    expect(n.developmentOnly).toBe(true);
    expect(n.verification.status).toBe('unverified');
  });

  function twoNodes() {
    let ws = djn3F();
    const a = must(addNode(ws, 'DJN-F003', { x: 100, y: 300 }));
    ws = a.ws;
    const b = must(addNode(ws, 'DJN-F003', { x: 400, y: 300 }));
    return { ws: b.ws, a: a.nodeId, b: b.nodeId };
  }

  it('양방향 구간은 독립 ID 두 개와 상호 참조로 만들고 geometry 끝점이 노드와 같다', () => {
    const { ws, a, b } = twoNodes();
    const r = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: true }));
    const [e1, e2] = r.ws.draft.data.edges;
    expect(r.edgeIds).toEqual(['DJN-E001', 'DJN-E002']);
    expect(e1!.reverseEdgeId).toBe(e2!.id);
    expect(e2!.reverseEdgeId).toBe(e1!.id);
    expect(e2!.geometry).toEqual([{ x: 400, y: 300 }, { x: 100, y: 300 }]);
    expect(e1!.guide.photo).toBeNull();
    expect(e1!.distanceMeters).toBeNull(); // 축척 근거 없음
    expect(editorConsistencyProblems(r.ws.draft.data)).toEqual([]);
  });

  it('같은 지점·같은 방향 중복 구간은 거부한다', () => {
    const { ws, a, b } = twoNodes();
    expect(addEdge(ws, a, a, { kind: 'walkway', withReverse: false }).ok).toBe(false);
    const r = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: false }));
    expect(addEdge(r.ws, a, b, { kind: 'walkway', withReverse: false }).ok).toBe(false);
    // 나중에 반대 방향을 만들면 기존 구간과 자동으로 상호 연결
    const r2 = must(addEdge(r.ws, b, a, { kind: 'walkway', withReverse: false }));
    expect(r2.ws.draft.data.edges[0]!.reverseEdgeId).toBe(r2.edgeIds[0]);
    expect(editorConsistencyProblems(r2.ws.draft.data)).toEqual([]);
  });

  it('축척을 등록하면 거리가 scaledMap으로 자동 계산되고 근거가 붙는다', () => {
    const { ws, a, b } = twoNodes();
    let w = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: true })).ws;
    // 4단계: 근거 코드 없이 축척만 넣으면 축척 설정 행위의 내부 기록 참조가 붙습니다.
    const auto = must(setFloorScale(w, 'DJN-F003', MPU, null, new Date('2026-12-12T00:00:00Z')));
    const ref = auto.draft.data.floors[0]!.scaleEvidenceRef;
    expect(ref).toMatch(/^cms-input\.scale\.DJN-F003\.r\d+\.20261212T000000Z$/);
    for (const e of auto.draft.data.edges) expect(e.distanceMeters).toEqual({ value: 39.9, source: 'scaledMap', evidenceRef: ref });
    // 같은 축척을 다시 저장하면 참조를 새로 만들지 않습니다.
    expect(setFloorScale(auto, 'DJN-F003', MPU, null, new Date('2026-12-13T00:00:00Z'))).toMatchObject({ ok: true, value: auto });
    w = must(setFloorScale(w, 'DJN-F003', MPU, EVIDENCE));
    for (const e of w.draft.data.edges) {
      expect(e.distanceMeters).toEqual({ value: 39.9, source: 'scaledMap', evidenceRef: EVIDENCE });
    }
    // 축척을 등록한 뒤 새로 만든 구간도 자동 계산
    const c = must(addNode(w, 'DJN-F003', { x: 400, y: 400 }));
    const r = must(addEdge(c.ws, b, c.nodeId, { kind: 'walkway', withReverse: false }));
    expect(r.ws.draft.data.edges.at(-1)!.distanceMeters?.value).toBe(13.3);
  });

  it('지점 이동 시 연결 구간 끝점·거리가 갱신되고 검증·revision이 무효화된다', () => {
    const { ws, a, b } = twoNodes();
    let w = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: true })).ws;
    w = must(setFloorScale(w, 'DJN-F003', MPU, EVIDENCE));
    const before = w.draft.data.edges[0]!;
    const draftRev = w.draft.revision;
    w = must(moveNode(w, b, { x: 700, y: 300 }));
    const after = w.draft.data.edges[0]!;
    expect(after.geometry.at(-1)).toEqual({ x: 700, y: 300 });
    expect(w.draft.data.edges[1]!.geometry[0]).toEqual({ x: 700, y: 300 });
    expect(after.distanceMeters?.value).toBe(79.8);
    expect(after.revision).not.toBe(before.revision);
    expect(w.draft.revision).not.toBe(draftRev);
    expect(editorConsistencyProblems(w.draft.data)).toEqual([]);
  });

  it('같은 위치로 이동하거나 같은 값으로 수정하면 revision이 바뀌지 않는다', () => {
    const { ws, a } = twoNodes();
    expect(must(moveNode(ws, a, { x: 100, y: 300 }))).toBe(ws);
    expect(must(updateNode(ws, a, { roles: [] }))).toBe(ws);
  });

  it('참조된 지점은 삭제할 수 없고 참조 목록을 알려 준다', () => {
    const { ws, a, b } = twoNodes();
    const w = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: true })).ws;
    const r = deleteNode(w, a);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.references).toEqual(['DJN-E001', 'DJN-E002']);
  });

  it('구간 삭제 시 반대 방향 참조를 끊는다', () => {
    const { ws, a, b } = twoNodes();
    let w = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: true })).ws;
    w = must(deleteEdge(w, 'DJN-E001'));
    expect(w.draft.data.edges).toHaveLength(1);
    expect(w.draft.data.edges[0]!.reverseEdgeId).toBeNull();
    expect(editorConsistencyProblems(w.draft.data)).toEqual([]);
  });

  it('종류 변경: 계단·에스컬레이터는 stepFree=true 불가, 종류를 바꾸면 기본값 재설정', () => {
    const { ws, a, b } = twoNodes();
    let w = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: false })).ws;
    expect(w.draft.data.edges[0]!.stepFree).toBe(true);
    w = must(updateEdge(w, 'DJN-E001', { kind: 'escalator' }));
    expect(w.draft.data.edges[0]!.stepFree).toBe(false);
    expect(updateEdge(w, 'DJN-E001', { stepFree: true }).ok).toBe(false);
    w = must(updateEdge(w, 'DJN-E001', { status: 'closed' }));
    expect(w.draft.data.edges[0]!.status).toBe('closed');
  });

  it('중간점 편집: 끝점 유지, 범위 검사, 거리 재계산', () => {
    const { ws, a, b } = twoNodes();
    let w = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: false })).ws;
    w = must(setFloorScale(w, 'DJN-F003', 1, EVIDENCE));
    w = must(setEdgeMidpoints(w, 'DJN-E001', [{ x: 100, y: 200 }, { x: 400, y: 200 }]));
    const e = w.draft.data.edges[0]!;
    expect(e.geometry).toEqual([{ x: 100, y: 300 }, { x: 100, y: 200 }, { x: 400, y: 200 }, { x: 400, y: 300 }]);
    expect(e.distanceMeters?.value).toBe(500);
    expect(setEdgeMidpoints(w, 'DJN-E001', [{ x: -1, y: 0 }]).ok).toBe(false);
  });

  it('안내 문구 변경은 guide 검증을 무효화하고 requiredPhoto는 한국어 문자열이다', () => {
    const { ws, a, b } = twoNodes();
    let w = must(addEdge(ws, a, b, { kind: 'walkway', withReverse: false })).ws;
    const rev = w.draft.data.edges[0]!.guide.revision;
    w = must(updateEdgeGuideText(w, 'DJN-E001', { landmark: { ko: '편의점', en: 'Convenience store' }, requiredPhoto: '편의점을 정면에 두고 눈높이로 세로 촬영' }));
    const g = w.draft.data.edges[0]!.guide;
    expect(g.revision).not.toBe(rev);
    expect(typeof g.requiredPhoto).toBe('string');
    expect(g.landmark?.ko).toBe('편의점');
  });
});
