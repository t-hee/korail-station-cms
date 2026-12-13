import { describe, expect, it } from 'vitest';
import { loadTestDraftUnchecked } from '../../src/data/testStation';
import { describePatch, loadRouteFixtures, previewFixtureCase } from '../../src/preview/fixturePreview';

const file = loadRouteFixtures();
const data = () => loadTestDraftUnchecked().data;
const kase = (id: string) => file.cases.find((c) => c.id === id)!;

describe('E단계 합성 fixture 미리보기 (경로 탐색 아님)', () => {
  it('fixture 파일은 1.1 draft-preview 8건', () => {
    expect(file.context.purpose).toBe('draft-preview');
    expect(file.cases.map((c) => c.id)).toEqual(['shortest', 'avoidStairs', 'stepFree', 'same-node', 'closed-lift', 'unknown-qr', 'inactive-qr', 'missing-distance']);
  });

  it.each([
    ['shortest', 15, ['TEST-E001', 'TEST-E002', 'TEST-E003', 'TEST-E004']],
    ['avoidStairs', 17, ['TEST-E001', 'TEST-E005', 'TEST-E006', 'TEST-E007']],
    ['stepFree', 26, ['TEST-E001', 'TEST-E008', 'TEST-E009', 'TEST-E010']],
  ])('%s: TEST 초안과 연결·프로필·비용이 맞아 단계로 표시된다', (id, cost, edgeIds) => {
    const r = previewFixtureCase(data(), kase(id));
    expect(r.kind).toBe('route');
    if (r.kind !== 'route') return;
    expect(r.cost).toBe(cost);
    expect(r.steps.map((s) => s.edge.id)).toEqual(edgeIds);
    expect(r.floorIds).toEqual(['TEST-F001', 'TEST-F002']);
    expect(r.steps.filter((s) => s.toFloorId).length).toBe(1); // 층을 넘는 구간은 1개
    expect(r.steps.every((s) => s.incomplete.length === 0)).toBe(true);
  });

  it.each([
    ['same-node', 'same-node'],
    ['closed-lift', 'no-route'],
    ['unknown-qr', 'invalid-query'],
    ['inactive-qr', 'inactive-origin'],
    ['missing-distance', 'missing-cost'],
  ])('%s: 기대 실패 코드(%s)를 안전한 문구로 보여 주고 다른 경로로 대체하지 않는다', (id, code) => {
    const r = previewFixtureCase(data(), kase(id));
    expect(r).toMatchObject({ kind: 'failure', code });
  });

  it('가정(patch)을 설명한다', () => {
    expect(describePatch(kase('closed-lift').patch!)).toContain('TEST-E009');
    expect(describePatch(kase('inactive-qr').patch!)).toContain('inactive');
    expect(describePatch(kase('missing-distance').patch!)).toContain('null');
  });

  it('초안을 고쳐 fixture와 맞지 않으면 경로를 표시하지 않는다 (안전한 실패)', () => {
    const d = data();
    d.edges.find((e) => e.id === 'TEST-E006')!.kind = 'stairs';
    const r = previewFixtureCase(d, kase('avoidStairs'));
    expect(r.kind).toBe('mismatch');
    if (r.kind === 'mismatch') expect(r.problems.join()).toMatch(/계단/);

    const d2 = data();
    d2.edges.find((e) => e.id === 'TEST-E002')!.distanceMeters!.value = 9;
    expect(previewFixtureCase(d2, kase('shortest')).kind).toBe('mismatch');

    const d3 = data();
    d3.edges = d3.edges.filter((e) => e.id !== 'TEST-E009');
    expect(previewFixtureCase(d3, kase('stepFree')).kind).toBe('mismatch');
  });

  it('다른 역(DJN)에는 TEST fixture를 적용하지 않는다', () => {
    const d = data();
    d.station.id = 'DJN';
    expect(previewFixtureCase(d, kase('shortest')).kind).toBe('mismatch');
  });

  it('사진이 빠진 단계는 글 안내 단계로 표시하고 미완성으로 보지 않는다(managed 선택 항목)', () => {
    const d = data();
    d.edges.find((e) => e.id === 'TEST-E002')!.guide.photo = null;
    const r = previewFixtureCase(d, kase('shortest'));
    if (r.kind !== 'route') throw new Error();
    expect(r.steps[1]!.incomplete).toEqual([]);
    expect(r.steps[1]!.textOnly).toBe(true);
    expect(r.steps[0]!.textOnly).toBe(false);
  });

  it('안내 문구 한·영이 비면 사진과 상관없이 미완성이다', () => {
    const d = data();
    const edge = d.edges.find((e) => e.id === 'TEST-E002')!;
    edge.guide.photo = null;
    edge.guide.instruction = { ko: '', en: 'Go' };
    const r = previewFixtureCase(d, kase('shortest'));
    if (r.kind !== 'route') throw new Error();
    expect(r.steps[1]!.incomplete).toContain('안내 문구');
  });
});
