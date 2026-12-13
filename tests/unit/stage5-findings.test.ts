import { describe, expect, it } from 'vitest';
import type { DraftEnvelope } from '../../src/contract';
import { managedFixture, textOnlyFixture } from '../fixtures/releaseFixture';
import { act, admin, anonymous, publicPath, save, setup, type Harness } from '../fixtures/releaseHarness';

// 5-F: 게시 차단 오류와 권장사항 분리. 합성 LAB 자료만 씁니다.
// 합성 위상: QR001(N001)에서 D001(N009)까지 계단·에스컬레이터·엘리베이터 세 갈래, D002는 QR과 같은 노드입니다.
const VERSION = 'cms-publish-confirmation-1';
type Finding = { severity: 'blocker' | 'recommendation'; code: string; target: { kind: string; id: string } | null; path?: string;
  route?: { qrId: string; destinationId: string }; destinationIds?: string[] };
type Check = { publicationReady: boolean; findings: Finding[]; blockerCount: number; recommendationCount: number; mediaToConfirm: { key: string }[] };

async function passage(h: Harness, revision: string, draft: DraftEnvelope, closed: string[] = []) {
  const edges = draft.data.edges.map(edge => ({ id: edge.id, status: closed.includes(edge.id) ? 'closed' : 'open' }));
  expect((await h.call(act(revision, 'passage'), 'PUT', { edges }, null)).status).toBe(200);
}

async function check(h: Harness, revision: string) {
  const reply = await h.call(act(revision, 'validate'), 'POST', {});
  expect(reply.status).toBe(200);
  return reply.json() as Promise<Check>;
}

async function publishStatus(h: Harness, revision: string, checked: Check, expected: string | null = null) {
  const reply = await h.call(act(revision, 'publish'), 'POST', { revision, expectedPublishedRevision: expected, confirmOperationalApproval: true,
    confirmation: { version: VERSION, media: checked.mediaToConfirm.map(item => item.key) } });
  return { status: reply.status, body: await reply.json() as { errorCode?: string } };
}

const codes = (checked: Check, severity: Finding['severity']) => [...new Set(checked.findings.filter(f => f.severity === severity).map(f => f.code))];

describe('5-F 게시 차단 오류와 권장사항', () => {
  it('선택 정보(사진·화살표·지도·축척·거리·소요 시간·랜드마크)가 없어도 권장사항만 보이고 게시됩니다', async () => {
    const arrowless = managedFixture(d => { d.data.edges[0]!.guide.arrow = null; });
    for (const fixture of [arrowless, textOnlyFixture()]) {
      const h = setup();
      const revision = await save(h, fixture.zip);
      await passage(h, revision, fixture.draft);
      const checked = await check(h, revision);
      expect(checked.blockerCount, JSON.stringify(checked.findings)).toBe(0);
      expect(checked.publicationReady).toBe(true);
      expect(checked.recommendationCount).toBe(checked.findings.length);
      expect(codes(checked, 'recommendation')).toEqual(expect.arrayContaining(['distance.missing', 'distance.unitless', 'guide.landmark-missing']));
      const photoless = fixture.draft.data.assets.length === 0;
      expect(codes(checked, 'recommendation')).toEqual(expect.arrayContaining(photoless
        ? ['floor.map-missing', 'guide.photo-missing'] : ['floor.scale-missing', 'guide.arrow-missing']));
      // 대상이 구간·층으로 표시됩니다.
      expect(checked.findings.find(f => f.code === 'distance.missing')?.target).toEqual({ kind: 'edge', id: 'LAB-E001' });
      // 사전 검사 통과 → 같은 입력의 실제 게시도 통과합니다.
      expect((await publishStatus(h, revision, checked)).status).toBe(201);
    }
  });

  it('모든 구간을 열어도 이어지지 않으면 차단 오류(QR·목적지 표시)이며, 초안 저장은 막지 않고 게시는 같은 이유로 거부합니다', async () => {
    const h = setup();
    const isolated = managedFixture(d => { d.data.edges = d.data.edges.filter(edge => edge.id !== 'LAB-E001' && edge.id !== 'LAB-E011'); });
    const revision = await save(h, isolated.zip);
    await passage(h, revision, isolated.draft);
    const checked = await check(h, revision);
    expect(checked.publicationReady).toBe(false);
    expect(checked.findings.filter(f => f.severity === 'blocker')).toEqual([
      { severity: 'blocker', code: 'route.disconnected', target: { kind: 'qr', id: 'LAB-QR001' }, route: { qrId: 'LAB-QR001', destinationId: 'LAB-D001' } },
    ]);
    // QR 위치가 곧 목적지(D002)인 조합은 경로가 필요 없으므로 오류가 아닙니다.
    expect(checked.findings.some(f => f.route?.destinationId === 'LAB-D002')).toBe(false);
    expect(await publishStatus(h, revision, checked)).toEqual({ status: 409, body: { errorCode: 'publication-not-ready' } });
  });

  it('현재 통행 제한(초안 통행 상태·통행 기록) 때문에만 갈 수 없으면 권장사항이고 게시를 막지 않습니다', async () => {
    const h = setup();
    // 초안에서 첫 구간을 폐쇄로 둔 경우
    const closedInDraft = managedFixture(d => { d.data.edges.find(edge => edge.id === 'LAB-E001')!.status = 'closed'; });
    const first = await save(h, closedInDraft.zip);
    await passage(h, first, closedInDraft.draft);
    const checked = await check(h, first);
    expect(checked.blockerCount, JSON.stringify(checked.findings)).toBe(0);
    expect(checked.findings).toContainEqual({ severity: 'recommendation', code: 'route.unavailable-now', target: { kind: 'qr', id: 'LAB-QR001' },
      route: { qrId: 'LAB-QR001', destinationId: 'LAB-D001' } });
    expect((await publishStatus(h, first, checked)).status).toBe(201);
  });

  it('통행 기록에서 세 갈래 중 둘만 막으면 표시하지 않고, 셋 다 막아도 구조 단절이 아니라 권장사항입니다', async () => {
    const h = setup();
    const fixture = managedFixture();
    const revision = await save(h, fixture.zip);
    await passage(h, revision, fixture.draft, ['LAB-E003', 'LAB-E006']);
    expect((await check(h, revision)).findings.some(f => f.code === 'route.unavailable-now')).toBe(false);
    const h2 = setup();
    const revision2 = await save(h2, fixture.zip);
    await passage(h2, revision2, fixture.draft, ['LAB-E003', 'LAB-E006', 'LAB-E009']);
    const checked = await check(h2, revision2);
    expect(checked.blockerCount).toBe(0);
    expect(checked.findings.filter(f => f.code === 'route.unavailable-now').map(f => f.route)).toEqual([{ qrId: 'LAB-QR001', destinationId: 'LAB-D001' }]);
  });

  it('모바일이 인식하지 못하는 UUID 시설 메뉴는 실제 연결 관계로 권장사항을 보이고, 메뉴를 지우거나 다른 유형에 잇지 않습니다', async () => {
    const h = setup();
    const uuidOnly = 'cms-facilities-0b0e4c1a-1111-4222-8333-944455556666';
    const covered = 'cms-facilities-0b0e4c1a-1111-4222-8333-944455557777';
    const fixture = managedFixture(d => {
      const base = d.data.navigationEntries[0]!;
      d.data.navigationEntries.push(
        { ...base, id: uuidOnly, order: 10, legacyMobileDestinationId: null, target: { kind: 'destinations', destinationIds: ['LAB-D002'] } },
        { ...base, id: covered, order: 11, legacyMobileDestinationId: null, target: { kind: 'destinations', destinationIds: ['LAB-D001'] } },
      );
    });
    const revision = await save(h, fixture.zip);
    await passage(h, revision, fixture.draft);
    const checked = await check(h, revision);
    expect(checked.blockerCount).toBe(0);
    expect(checked.findings.filter(f => f.code === 'menu.unrecognized')).toEqual([
      { severity: 'recommendation', code: 'menu.unrecognized', target: { kind: 'menu', id: uuidOnly }, destinationIds: ['LAB-D002'] },
      { severity: 'recommendation', code: 'menu.unrecognized', target: { kind: 'menu', id: covered }, destinationIds: [] },
    ].sort((a, b) => a.target.id < b.target.id ? -1 : 1));
    expect((await publishStatus(h, revision, checked)).status).toBe(201);
    const published = await h.call(publicPath(revision, 'station'), 'GET', undefined, undefined, anonymous).then(r => r.json()) as DraftEnvelope;
    expect(published.data.navigationEntries.map(entry => entry.id)).toEqual(fixture.draft.data.navigationEntries.map(entry => entry.id));
  });

  it('실제 오류(필수 한영 설명 누락, 합성 자산, 메뉴 대상 없음)는 권장사항으로 낮추지 않고 대상과 원인을 보입니다', async () => {
    // 합성 자산은 초안 저장에서 이미 거부되므로(클라우드에 올라가지 않음) 게시 검사까지 오지 않습니다.
    const synthetic = managedFixture(d => { d.data.assets[0]!.source = 'synthetic'; });
    const rejected = await setup().call(admin + 'draft', 'PUT', synthetic.zip, null);
    expect(rejected.status).toBe(422);
    const cases: [string, (d: DraftEnvelope) => void, Finding][] = [
      ['description', d => { d.data.destinations[0]!.description.en = ' '; },
        { severity: 'blocker', code: 'approval.text', target: { kind: 'destination', id: 'LAB-D001' }, path: '/data/destinations/0/description/en' }],
      ['leak', d => { d.data.destinations[0]!.description.ko = '합성 cms-input.distance.LAB-E001.r1.20261212T000000Z 참조'; },
        { severity: 'blocker', code: 'public-copy.internal-reference', target: { kind: 'destination', id: 'LAB-D001' }, path: '/data/destinations/0/description/ko' }],
      ['menu', d => { const entry = d.data.navigationEntries[0]!; entry.target = { kind: 'destinations', destinationIds: [] }; },
        { severity: 'blocker', code: 'approval.target-empty', target: { kind: 'menu', id: 'restrooms-nursing' }, path: '/data/navigationEntries/0/target/destinationIds' }],
    ];
    for (const [, edit, expected] of cases) {
      const h = setup();
      const fixture = managedFixture(edit);
      const revision = await save(h, fixture.zip);
      await passage(h, revision, fixture.draft);
      const checked = await check(h, revision);
      expect(checked.publicationReady).toBe(false);
      expect(checked.findings).toContainEqual(expected);
      // 검사 결과에는 대상과 위치만 있고 문제가 된 값은 담지 않습니다.
      expect(JSON.stringify(checked)).not.toContain('cms-input.distance.LAB-E001');
      // 오류가 있어도 선택 정보 권장사항은 함께 보입니다.
      expect(checked.findings.some(f => f.severity === 'recommendation')).toBe(true);
      expect(await publishStatus(h, revision, checked)).toEqual({ status: 409, body: { errorCode: 'publication-not-ready' } });
    }
  });

  it('차단 오류가 먼저, 같은 묶음 안에서는 코드·대상 ASCII 순서로 정렬합니다', async () => {
    const h = setup();
    const fixture = managedFixture(d => { d.data.destinations[0]!.description.en = ''; });
    const revision = await save(h, fixture.zip);
    await passage(h, revision, fixture.draft);
    const { findings } = await check(h, revision);
    const firstRecommendation = findings.findIndex(f => f.severity === 'recommendation');
    expect(findings.slice(0, firstRecommendation).every(f => f.severity === 'blocker')).toBe(true);
    expect(findings.slice(firstRecommendation).every(f => f.severity === 'recommendation')).toBe(true);
    const keys = findings.map(f => [f.severity === 'blocker' ? '0' : '1', f.code, f.target?.kind ?? '', f.target?.id ?? ''].join(' '));
    expect(keys).toEqual([...keys].sort());
  });
});
