import { describe, expect, it } from 'vitest';
import type { DraftEnvelope } from '../../src/contract';
import { managedFixture } from '../fixtures/releaseFixture';
import { act, anonymous, publicPath, save, setup, storedText, type Harness } from '../fixtures/releaseHarness';
import { releaseRoot } from '../../server/cloud/release';
import { findManagedRoute, validatePublishedDataset, type PackageFile } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';

// 5-G: 통행 상태 승계와 시간 만료 제거(정규 managed). 합성 LAB 자료만 씁니다.
// 합성 위상: QR001(N001)→N002에서 D001(N009)까지 세 갈래(E002-E003-E004 계단, E005-E006-E007 에스컬레이터, E008-E009-E010 엘리베이터).
const VERSION = 'cms-publish-confirmation-1';
type Passage = { source: string; basedOn: string | null; closedEdgeIds?: string[]; unknownEdgeIds?: string[]; inheritedEdgeIds: string[]; defaultedEdgeIds: string[] };
type Check = { publicationReady: boolean; passage: Passage; findings: { severity: string; code: string }[]; mediaToConfirm: { key: string }[] };
const control = (revision: string) => `${releaseRoot('LAB')}/operations/${revision}/control.json`;

async function check(h: Harness, revision: string) {
  return h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json()) as Promise<Check>;
}

async function publish(h: Harness, revision: string, expected: string | null, command = 'publish') {
  const checked = await check(h, revision);
  expect(checked.publicationReady, JSON.stringify(checked.findings.filter(f => f.severity === 'blocker'))).toBe(true);
  const reply = await h.call(act(revision, command), 'POST', { revision, expectedPublishedRevision: expected, confirmOperationalApproval: true,
    confirmation: { version: VERSION, media: checked.mediaToConfirm.map(item => item.key) } });
  expect(reply.status, await reply.clone().text()).toBe(201);
  return checked;
}

async function setPassage(h: Harness, revision: string, draft: DraftEnvelope, states: Record<string, string>) {
  const saved = await h.call(act(revision, 'passage')).then(r => r.json()) as { etag: string | null };
  const edges = draft.data.edges.map(edge => ({ id: edge.id, status: states[edge.id] ?? 'open' }));
  const reply = await h.call(act(revision, 'passage'), 'PUT', { edges }, saved.etag);
  expect(reply.status).toBe(200);
}

/** 모바일 3단계처럼 경로 계산 때 공개 `/control`을 새로 읽어 closed·unknown을 뺍니다. */
async function mobileRoute(h: Harness, revision: string) {
  const document = await h.call(publicPath(revision, 'station'), 'GET', undefined, undefined, anonymous).then(r => r.json()) as { data: DraftEnvelope['data'] };
  const files: PackageFile[] = [];
  for (const asset of document.data.assets) {
    const bytes = new Uint8Array(await (await h.call(publicPath(revision, `assets/${asset.id}`), 'GET', undefined, undefined, anonymous)).arrayBuffer());
    files.push({ path: asset.path, mimeType: asset.mimeType, contentHash: await sha256(bytes), byteLength: bytes.byteLength });
  }
  const validated = validatePublishedDataset(document, files);
  if (!validated.ok) throw Error(JSON.stringify(validated.error));
  const closure = await h.call(publicPath(revision, 'control'), 'GET', undefined, undefined, anonymous).then(r => r.json()) as { status: string; closedEdgeIds?: string[] };
  if (closure.status !== 'fresh') return { error: 'closure-status-unavailable' };
  const route = findManagedRoute(validated.value.dataset, { stationId: 'LAB', publicationVersion: revision, origin: { kind: 'qr', qrId: 'LAB-QR001' }, destinationId: 'LAB-D001', profile: 'shortest' },
    { purpose: 'operational', engineVersion: 'station-core-1.1-cms-managed-1', publicationTrusted: true, closure: { status: 'fresh', closedEdgeIds: closure.closedEdgeIds! } });
  return route.ok ? { edges: route.value.edgeIds } : { error: route.error.code };
}

const edited = (edit: (d: DraftEnvelope) => void) => managedFixture(d => { d.data.station.name.en = 'Synthetic lab two'; d.data.station.revision = 'r2'; edit(d); });

describe('5-G 통행 상태 승계', () => {
  it('첫 게시는 관리자가 초안에 정한 구간 상태를 쓰고, 그 사실을 기록합니다(수동 근거 입력 없음)', async () => {
    const h = setup();
    const first = managedFixture(d => { d.data.edges.find(e => e.id === 'LAB-E003')!.status = 'closed'; d.data.edges.find(e => e.id === 'LAB-E006')!.status = 'unknown'; });
    const revision = await save(h, first.zip);
    const checked = await publish(h, revision, null);
    expect(checked.passage).toMatchObject({ source: 'draft-status', basedOn: null, closedEdgeIds: ['LAB-E003'], unknownEdgeIds: ['LAB-E006'] });
    expect(await h.call(publicPath(revision, 'control'), 'GET', undefined, undefined, anonymous).then(r => r.json()))
      .toEqual({ status: 'fresh', closedEdgeIds: ['LAB-E003', 'LAB-E006'] });
    expect(await mobileRoute(h, revision)).toEqual({ edges: ['LAB-E001', 'LAB-E008', 'LAB-E009', 'LAB-E010'] });
    const audit = storedText(h, key => key.includes(`/operations/${revision}/audit/`)).map(row => JSON.parse(row.text) as { kind: string; entry?: { source: string; actor: string } });
    expect(audit.find(row => row.kind === 'passage')?.entry).toMatchObject({ source: 'draft-status', actor: 'LAB-private-actor' });
  });

  it('바뀌지 않은 구간은 공개 중인 상태(통행 가능·폐쇄·확인 필요)를 그대로 이어받습니다', async () => {
    const h = setup();
    const first = managedFixture();
    const r1 = await save(h, first.zip);
    await setPassage(h, r1, first.draft, { 'LAB-E003': 'closed', 'LAB-E006': 'unknown' });
    await publish(h, r1, null);
    const r2 = await save(h, edited(() => undefined).zip, r1);
    const checked = await check(h, r2);
    expect(checked.passage).toMatchObject({ source: 'inherited', basedOn: r1, closedEdgeIds: ['LAB-E003'], unknownEdgeIds: ['LAB-E006'], defaultedEdgeIds: [] });
    expect(checked.passage.inheritedEdgeIds).toHaveLength(first.draft.data.edges.length);
    await publish(h, r2, r1);
    expect(await h.call(publicPath(r2, 'control'), 'GET', undefined, undefined, anonymous).then(r => r.json()))
      .toEqual({ status: 'fresh', closedEdgeIds: ['LAB-E003', 'LAB-E006'] });
  });

  it('새 구간은 초안 상태, 의미가 바뀐 구간은 이전 상태를 복사하지 않고 초안 상태, 삭제된 구간은 새 기록에 넣지 않습니다', async () => {
    const h = setup();
    const first = managedFixture();
    const r1 = await save(h, first.zip);
    await setPassage(h, r1, first.draft, { 'LAB-E005': 'closed', 'LAB-E010': 'closed' });
    await publish(h, r1, null);
    const second = edited(d => {
      const moved = d.data.edges.find(e => e.id === 'LAB-E005')!;
      moved.geometry = [moved.geometry[0]!, { x: 500, y: 220 }, moved.geometry[1]!];
      moved.revision = 'r2';
      const removed = d.data.edges.find(e => e.id === 'LAB-E010')!;
      d.data.edges = d.data.edges.filter(e => e !== removed);
      d.data.edges.push({ ...structuredClone(removed), id: 'LAB-E012', status: 'unknown' });
    });
    const r2 = await save(h, second.zip, r1);
    const checked = await check(h, r2);
    expect(checked.passage).toMatchObject({ source: 'inherited', closedEdgeIds: [], unknownEdgeIds: ['LAB-E012'], defaultedEdgeIds: ['LAB-E005', 'LAB-E012'] });
    expect(checked.passage.inheritedEdgeIds).not.toContain('LAB-E010');
    await publish(h, r2, r1);
    const saved = JSON.parse(storedText(h, key => key === control(r2))[0]!.text) as { edgeCount: number; closedEdgeIds: string[] };
    expect(saved).toMatchObject({ edgeCount: second.draft.data.edges.length, closedEdgeIds: [] });
  });

  it('이전 게시의 통행 기록이 없으면(누락·철회) 통행 가능으로 바꾸지 않고 차단하며, 관리자가 정해 저장하면 게시됩니다', async () => {
    for (const damage of ['missing', 'revoked'] as const) {
      const h = setup();
      const first = managedFixture();
      const r1 = await save(h, first.zip);
      await publish(h, r1, null);
      const entry = h.bucket.entries.get(control(r1))!;
      if (damage === 'missing') h.bucket.entries.delete(control(r1));
      else h.bucket.entries.set(control(r1), { ...entry, bytes: new TextEncoder().encode(JSON.stringify({ ...JSON.parse(Buffer.from(entry.bytes).toString()), revoked: true })) });
      const second = edited(() => undefined);
      const r2 = await save(h, second.zip, r1);
      const blocked = await check(h, r2);
      expect(blocked.publicationReady).toBe(false);
      expect(blocked.passage).toMatchObject({ source: 'missing', basedOn: r1 });
      expect(blocked.findings).toContainEqual(expect.objectContaining({ severity: 'blocker', code: 'passage.unavailable' }));
      const proposal = await h.call(act(r2, 'passage')).then(r => r.json()) as { review: unknown; proposal: { source: string; states: unknown } };
      expect(proposal).toMatchObject({ review: null, proposal: { source: 'missing', states: null } });
      await setPassage(h, r2, second.draft, { 'LAB-E003': 'closed' });
      expect((await check(h, r2)).passage).toMatchObject({ source: 'own', closedEdgeIds: ['LAB-E003'] });
      await publish(h, r2, r1);
    }
  });

  it('시간이 지나도 managed 통행 기록은 만료되지 않고, 예전 시간 창 형식 기록도 그대로 이어받습니다', async () => {
    const h = setup();
    const first = managedFixture();
    const r1 = await save(h, first.zip);
    await setPassage(h, r1, first.draft, { 'LAB-E003': 'closed' });
    await publish(h, r1, null);
    // 예전 정규 기록처럼 관찰·만료 시각이 지난 항목으로 바꿔도 내용(폐쇄 목록)은 그대로 씁니다.
    const entry = h.bucket.entries.get(control(r1))!;
    const legacy = { ...JSON.parse(Buffer.from(entry.bytes).toString()), observedAt: '2026-12-09T00:00:00.000Z', validUntil: '2026-12-09T01:00:00.000Z' };
    h.bucket.entries.set(control(r1), { ...entry, bytes: new TextEncoder().encode(JSON.stringify(legacy)) });
    h.setNow('2027-01-20T01:00:00.000Z');
    expect(await h.call(publicPath(r1, 'control'), 'GET', undefined, undefined, anonymous).then(r => r.json()))
      .toEqual({ status: 'fresh', closedEdgeIds: ['LAB-E003'] });
    expect(await mobileRoute(h, r1)).toEqual({ edges: ['LAB-E001', 'LAB-E005', 'LAB-E006', 'LAB-E007'] });
    const r2 = await save(h, edited(() => undefined).zip, r1);
    expect((await check(h, r2)).passage).toMatchObject({ source: 'inherited', closedEdgeIds: ['LAB-E003'] });
  });

  it('공개 중 통행 상태를 바꾸면 모바일의 다음 경로 계산에 바로 반영되고, 조회 실패를 통행 가능으로 바꾸지 않습니다', async () => {
    const h = setup();
    const first = managedFixture();
    const r1 = await save(h, first.zip);
    await publish(h, r1, null);
    expect(await mobileRoute(h, r1)).toEqual({ edges: ['LAB-E001', 'LAB-E002', 'LAB-E003', 'LAB-E004'] });
    await setPassage(h, r1, first.draft, { 'LAB-E003': 'closed', 'LAB-E006': 'unknown', 'LAB-E009': 'closed' });
    expect(await mobileRoute(h, r1)).toEqual({ error: 'no-route' });
    await setPassage(h, r1, first.draft, { 'LAB-E003': 'closed' });
    expect(await mobileRoute(h, r1)).toEqual({ edges: ['LAB-E001', 'LAB-E005', 'LAB-E006', 'LAB-E007'] });
    h.bucket.entries.delete(control(r1));
    expect(await mobileRoute(h, r1)).toEqual({ error: 'closure-status-unavailable' });
  });

  it('복구는 지금 공개본의 통행 상태를 이어받고, 지금 공개본에 없는 구간은 확인 필요로 둡니다', async () => {
    const h = setup();
    const first = managedFixture();
    const r1 = await save(h, first.zip);
    await setPassage(h, r1, first.draft, { 'LAB-E010': 'closed' });
    await publish(h, r1, null);
    const second = edited(d => { d.data.edges = d.data.edges.filter(e => e.id !== 'LAB-E010'); d.data.edges.push({ ...structuredClone(first.draft.data.edges.find(e => e.id === 'LAB-E010')!), id: 'LAB-E012' }); });
    const r2 = await save(h, second.zip, r1);
    await publish(h, r2, r1);
    await setPassage(h, r2, second.draft, { 'LAB-E003': 'closed' });
    const restored = await check(h, r1);
    expect(restored.passage).toMatchObject({ source: 'inherited', basedOn: r2, closedEdgeIds: ['LAB-E003'], unknownEdgeIds: ['LAB-E010'], defaultedEdgeIds: ['LAB-E010'] });
    await publish(h, r1, r2, 'rollback');
    expect(await h.call(publicPath(r1, 'control'), 'GET', undefined, undefined, anonymous).then(r => r.json()))
      .toEqual({ status: 'fresh', closedEdgeIds: ['LAB-E003', 'LAB-E010'] });
  });
});
