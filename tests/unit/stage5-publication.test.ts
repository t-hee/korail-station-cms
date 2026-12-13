import { describe, expect, it } from 'vitest';
import { managedFixture, releaseFixture } from '../fixtures/releaseFixture';
import { act, admin, anonymous, clock, publicPath, save, setup, storedText, visitor, type Harness } from '../fixtures/releaseHarness';
import { seedRegularPublication } from '../fixtures/pilotSeed';
import { createReleaseHandler, releaseRoot } from '../../server/cloud/release';

// 5-H: 정규 cms-managed-1 게시·종료·복구(합성 LAB 자료, 메모리 저장소).
const VERSION = 'cms-publish-confirmation-1';
const pointerKey = `${releaseRoot('LAB')}/published/current.json`;
const markerKey = `${releaseRoot('LAB')}/published/published-marker.json`;

async function publish(h: Harness, revision: string, expected: string | null, command = 'publish') {
  const checked = await h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json()) as { publicationReady: boolean; mediaToConfirm: { key: string }[] };
  expect(checked.publicationReady, JSON.stringify(checked)).toBe(true);
  return h.call(act(revision, command), 'POST', { revision, expectedPublishedRevision: expected, confirmOperationalApproval: true,
    confirmation: { version: VERSION, media: checked.mediaToConfirm.map(item => item.key) } });
}
const current = (h: Harness) => h.call(visitor + 'current', 'GET', undefined, undefined, anonymous);
const status = (h: Harness) => h.call(admin + 'release').then(r => r.json()) as Promise<{ publishedRevision: string | null; publishedActive: boolean; publicationEnded: boolean; history: string[] }>;

describe('5-H 정규 게시·종료·복구', () => {
  it('한 번도 게시하지 않으면 no-current-version, 게시를 내리면 publication-ended이며 종료 상태는 재시작 후에도 유지됩니다', async () => {
    const h = setup();
    expect([(await current(h)).status, await current(h).then(r => r.json())]).toEqual([404, { errorCode: 'no-current-version' }]);
    const draft = managedFixture();
    const revision = await save(h, draft.zip);
    expect((await publish(h, revision, null)).status).toBe(201);
    // 코드 재배포 없이 다음 조회부터 새 revision을 받습니다.
    expect(await current(h).then(r => r.json())).toMatchObject({ revision });
    const station = await h.call(publicPath(revision, 'station'), 'GET', undefined, undefined, anonymous).then(r => r.json()) as { engineVersion: string };
    expect(station.engineVersion).toBe('station-core-1.1-cms-managed-1');
    expect(h.bucket.entries.has(markerKey)).toBe(true);

    expect((await h.call(act(revision, 'end'), 'POST', {}, undefined, { role: 'editor' })).status).toBe(403);
    expect((await h.call(act(revision, 'end'), 'POST', {})).status).toBe(200);
    expect([(await current(h)).status, await current(h).then(r => r.json())]).toEqual([404, { errorCode: 'publication-ended' }]);
    expect((await h.call(publicPath(revision, 'station'), 'GET', undefined, undefined, anonymous)).status).toBe(404);
    expect(await status(h)).toMatchObject({ publishedRevision: revision, publishedActive: false, publicationEnded: true });
    // 다시 종료해도 상태만 돌려주고 감사 기록을 더 만들지 않습니다.
    const audits = storedText(h, key => key.includes('/audit/')).length;
    expect((await h.call(act(revision, 'end'), 'POST', {})).status).toBe(200);
    expect(storedText(h, key => key.includes('/audit/')).length).toBe(audits);
    const ended = storedText(h, key => key.includes('/audit/')).map(row => JSON.parse(row.text) as { kind?: string; actor?: string; recordedAt?: string });
    expect(ended.find(row => row.kind === 'publication-end')).toMatchObject({ actor: 'LAB-private-actor', recordedAt: clock });

    // 같은 저장소를 새 서버 인스턴스로 읽어도(재시작) 종료 상태입니다.
    const restarted = createReleaseHandler({ localHarness: true, now: () => new Date(clock), authenticate: async () => null });
    const reply = await restarted({ request: new Request('http://cms.local' + visitor + 'current', { headers: { Origin: 'http://mobile.local' } }), env: h.env });
    expect([reply.status, await reply.json()]).toEqual([404, { errorCode: 'publication-ended' }]);
  });

  it('게시 기록이 있는데 포인터가 없으면 미게시로 단정하지 않고(503), 표시 이전 기존 포인터도 관리자 조회 때 게시 기록을 남깁니다', async () => {
    const h = setup();
    const legacy = releaseFixture();
    const legacyRevision = 'a'.repeat(64);
    await seedRegularPublication(h.bucket, 'LAB', legacy.draft, legacy.files, legacyRevision, '2026-12-01T00:00:00.000Z');
    expect(h.bucket.entries.has(markerKey)).toBe(false);
    expect((await h.call(admin + 'release', 'GET', undefined, undefined, { role: 'reader' })).status).toBe(200);
    expect(h.bucket.entries.has(markerKey)).toBe(false);
    await status(h);
    expect(h.bucket.entries.has(markerKey)).toBe(true);
    h.bucket.entries.delete(pointerKey);
    expect([(await current(h)).status, await current(h).then(r => r.json())]).toEqual([503, { errorCode: 'storage-integrity' }]);
  });

  it('종료 후 관리자가 같은 revision을 다시 게시하거나 이전 revision을 복구할 수 있습니다', async () => {
    const h = setup();
    const first = managedFixture();
    const r1 = await save(h, first.zip);
    expect((await publish(h, r1, null)).status).toBe(201);
    const second = managedFixture(d => { d.data.station.name.en = 'Synthetic lab two'; d.data.station.revision = 'r2'; });
    const r2 = await save(h, second.zip, r1);
    expect((await publish(h, r2, r1)).status).toBe(201);
    expect((await h.call(act(r2, 'end'), 'POST', {})).status).toBe(200);
    expect((await publish(h, r2, r2)).status).toBe(201);
    expect(await current(h).then(r => r.json())).toMatchObject({ revision: r2 });
    expect(await status(h)).toMatchObject({ publishedActive: true, publicationEnded: false });
    expect((await h.call(act(r2, 'end'), 'POST', {})).status).toBe(200);
    expect((await publish(h, r1, r2, 'rollback')).status).toBe(201);
    expect(await current(h).then(r => r.json())).toMatchObject({ revision: r1 });
    expect(await status(h)).toMatchObject({ publishedRevision: r1, publishedActive: true, history: [r2] });
  });

  it('기존 cloud-1 공개본 복구는 엔진·자산·문서 바이트를 그대로 두고 복구 행위만 기록합니다', async () => {
    const h = setup();
    // 운영본처럼 저장한 초안 revision을 그대로 cloud-1로 게시해 둔 상태를 만듭니다.
    const legacy = releaseFixture();
    const r0 = await save(h, legacy.zip);
    const bytes = await seedRegularPublication(h.bucket, 'LAB', legacy.draft, legacy.files, r0, '2026-12-01T00:00:00.000Z');
    // 운영본이 남긴 시간 창 형식 통행 기록도 그대로 읽습니다(시간 만료 없음).
    h.bucket.entries.set(`${releaseRoot('LAB')}/operations/${r0}/control.json`, { etag: 'legacy', bytes: new TextEncoder().encode(JSON.stringify({
      revision: r0, observedAt: '2026-12-01T00:00:00.000Z', validUntil: '2026-12-01T01:00:00.000Z', evidenceRef: 'LAB-private-passage-review',
      edgeCount: legacy.draft.data.edges.length, closedEdgeIds: ['LAB-E003'], actor: 'LAB-private-actor', recordedAt: '2026-12-01T00:00:00.000Z' })) });
    const stored = () => [...h.bucket.entries].filter(([key]) => key.includes(`/published/revisions/${r0}/`)).map(([key, value]) => [key, value.etag]);
    const before = stored();
    const next = releaseFixture(d => { d.data.station.name.en = 'Synthetic lab two'; d.data.station.revision = 'r2'; d.data.station.verification = { status: 'unverified', evidence: null }; });
    const r2 = await save(h, next.zip, r0);
    expect((await publish(h, r2, r0)).status).toBe(201);
    expect(await h.call(publicPath(r2, 'control'), 'GET', undefined, undefined, anonymous).then(r => r.json())).toEqual({ status: 'fresh', closedEdgeIds: ['LAB-E003'] });

    const check = await h.call(act(r0, 'validate'), 'POST', {}).then(r => r.json()) as { engineVersion: string; existingPublication: boolean; passage: { source: string; basedOn: string } };
    expect(check).toMatchObject({ engineVersion: 'station-core-1.1-cloud-1', existingPublication: true, passage: { source: 'inherited', basedOn: r2 } });
    expect((await publish(h, r0, r2, 'rollback')).status).toBe(201);
    expect(await current(h).then(r => r.json())).toMatchObject({ revision: r0 });
    expect(stored()).toEqual(before);
    expect(Buffer.from(h.bucket.entries.get(`${releaseRoot('LAB')}/published/revisions/${r0}/station.json`)!.bytes)).toEqual(Buffer.from(bytes));
    // 복구 후에도 지금 적용 중이던 폐쇄 상태가 사라지지 않습니다.
    expect(await h.call(publicPath(r0, 'control'), 'GET', undefined, undefined, anonymous).then(r => r.json())).toEqual({ status: 'fresh', closedEdgeIds: ['LAB-E003'] });
    const audit = storedText(h, key => key.includes(`/operations/${r0}/audit/`)).map(row => JSON.parse(row.text) as { kind?: string; command?: string; engineVersion?: string; actor?: string });
    expect(audit.find(row => row.command === 'rollback' && row.kind === 'publication')).toMatchObject({ engineVersion: 'station-core-1.1-cloud-1', actor: 'LAB-private-actor' });
  });

  it('복구는 게시 권한·이력·충돌을 검사합니다', async () => {
    const h = setup();
    const first = managedFixture();
    const r1 = await save(h, first.zip);
    expect((await publish(h, r1, null)).status).toBe(201);
    const second = managedFixture(d => { d.data.station.name.en = 'Synthetic lab two'; d.data.station.revision = 'r2'; });
    const r2 = await save(h, second.zip, r1);
    // 게시한 적 없는 revision은 복구 대상이 아닙니다.
    const notInHistory = await h.call(act(r2, 'rollback'), 'POST', { revision: r2, expectedPublishedRevision: r1, confirmOperationalApproval: true,
      confirmation: { version: VERSION, media: [] } });
    expect(notInHistory.status).toBe(409);
    expect((await publish(h, r2, r1)).status).toBe(201);
    expect((await h.call(act(r1, 'rollback'), 'POST', {}, undefined, { role: 'editor' })).status).toBe(403);
    // 기대한 현재 revision이 다르면(동시 게시) 복구하지 않습니다.
    expect((await publish(h, r1, r1, 'rollback')).status).toBe(409);
    expect(await current(h).then(r => r.json())).toMatchObject({ revision: r2 });
    expect((await publish(h, r1, r2, 'rollback')).status).toBe(201);
    const audit = storedText(h, key => key.includes(`/operations/${r1}/audit/`)).map(row => JSON.parse(row.text) as { kind?: string; command?: string; engineVersion?: string });
    expect(audit.filter(row => row.kind === 'publication').map(row => row.command)).toEqual(expect.arrayContaining(['publish', 'rollback']));
  });
});
