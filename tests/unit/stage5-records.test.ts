import { describe, expect, it } from 'vitest';
import type { DraftEnvelope } from '../../src/contract';
import { ADMIN_INPUT_AT, managedFixture, releaseFixture } from '../fixtures/releaseFixture';
import { seedRegularPublication } from '../fixtures/pilotSeed';
import { setSurveyDistance } from '../../src/domain/editor/commands';
import { emptyMeta } from '../../src/domain/editor/state';
import { bumpRevision } from '../../src/domain/revision';
import { sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { act, publicPath, save, setup, storedText, type Harness } from '../fixtures/releaseHarness';
import { releaseRoot } from '../../server/cloud/release';

// 5-D: 게시 최종 확인 한 번과 서버 내부 기록. 합성 자료·메모리 R2·합성 인증만 씁니다.
const VERSION = 'cms-publish-confirmation-1';
const body = (revision: string, expected: string | null, media: string[] = [], extra: object = {}) =>
  ({ revision, expectedPublishedRevision: expected, confirmOperationalApproval: true, confirmation: { version: VERSION, media }, ...extra });

async function openAll(h: Harness, revision: string, draft: DraftEnvelope) {
  const saved = await h.call(act(revision, 'passage')).then(r => r.json()) as { etag: string | null };
  expect((await h.call(act(revision, 'passage'), 'PUT', { edges: draft.data.edges.map(edge => ({ id: edge.id, status: 'open' })) }, saved.etag)).status).toBe(200);
}
async function check(h: Harness, revision: string) {
  return await h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json()) as {
    publicationReady: boolean; mediaReady: boolean; mediaToConfirm: { key: string; id: string }[]; mediaRejected: string[]; contentHash: string };
}
const audits = (h: Harness) => storedText(h, key => key.includes('/audit/')).map(item => JSON.parse(item.text) as Record<string, unknown>);

describe('5-D 게시 최종 확인과 서버 내부 기록', () => {
  it('게시 기록은 서버 인증 신원·서버 시각·역·revision·명령·확인한 사진의 ID·revision·해시를 남기고 요청 본문의 이름·시각을 쓰지 않습니다', async () => {
    const h = setup();
    const candidate = managedFixture();
    const revision = await save(h, candidate.zip);
    await openAll(h, revision, candidate.draft);
    const checked = await check(h, revision);
    expect(checked.publicationReady).toBe(true);
    h.setSubject('LAB-synthetic-publisher');
    h.setNow('2026-12-09T01:30:00.000Z');
    const keys = checked.mediaToConfirm.map(item => item.key);
    const forged = { actor: 'forged-name', recordedAt: '1999-01-01T00:00:00.000Z', confirmedBy: 'forged-name' };
    expect((await h.call(act(revision, 'publish'), 'POST', body(revision, null, keys, forged))).status).toBe(201);
    const publication = audits(h).find(entry => entry.kind === 'publication')!;
    expect(publication).toMatchObject({ command: 'publish', actor: 'LAB-synthetic-publisher', recordedAt: '2026-12-09T01:30:00.000Z', station: 'LAB', revision,
      expected: null, engineVersion: 'station-core-1.1-cms-managed-1', contentHash: checked.contentHash,
      confirmation: { version: VERSION, operationalApproval: true } });
    const media = (publication.confirmation as { media: { id: string; revision: string; contentHash: string }[] }).media;
    expect(media.map(item => `${item.id}:${item.revision}:${item.contentHash}`).sort()).toEqual([...keys].sort());
    expect(JSON.stringify(audits(h))).not.toContain('forged-name');
    expect(JSON.stringify(audits(h))).not.toContain('1999-01-01');
    const ledger = storedText(h, key => key.includes('/operations/media-rights/')).map(item => JSON.parse(item.text) as Record<string, unknown>);
    expect(ledger).toHaveLength(keys.length);
    expect(ledger.every(entry => entry.confirmedBy === 'LAB-synthetic-publisher' && entry.confirmedAt === '2026-12-09T01:30:00.000Z' && entry.publicationRevision === revision)).toBe(true);
    // 공개 문서에는 승인으로 바꾸어 적지 않습니다(위조 없음). 내부 기록도 공개 경로로 나가지 않습니다.
    const published = await h.call(publicPath(revision, 'station')).then(r => r.json()) as DraftEnvelope;
    expect(published.data.assets.every(asset => asset.usageApproval.status === 'pending')).toBe(true);
    expect(published.data.edges.every(edge => edge.guide.verification.status === 'unverified')).toBe(true);
    expect(JSON.stringify(published)).not.toContain('LAB-synthetic-publisher');
  });

  it('사용 불가(rejected) 사진은 확인을 보내도 공개하지 않고 자동 승인하지 않습니다', async () => {
    const h = setup();
    const rejected = managedFixture(d => { d.data.assets[2]!.usageApproval = { status: 'rejected', evidenceRef: null }; });
    const revision = await save(h, rejected.zip);
    await openAll(h, revision, rejected.draft);
    const checked = await check(h, revision);
    expect(checked).toMatchObject({ publicationReady: false, mediaReady: false, mediaRejected: [rejected.draft.data.assets[2]!.id] });
    const asset = rejected.draft.data.assets[2]!;
    const keys = [...checked.mediaToConfirm.map(item => item.key), `${asset.id}:${asset.revision}:${asset.contentHash}`];
    expect((await h.call(act(revision, 'publish'), 'POST', body(revision, null, keys))).status).toBe(409);
    expect((await h.call(publicPath(revision, 'station'))).status).toBe(404);
    expect(storedText(h, key => key.includes('/operations/media-rights/'))).toHaveLength(0);
  });

  it('확인한 사진은 다음 revision에서 다시 묻지 않고, 파일이 바뀐 사진만 다시 확인합니다', async () => {
    const h = setup();
    const first = managedFixture();
    const one = await save(h, first.zip);
    await openAll(h, one, first.draft);
    const keys = (await check(h, one)).mediaToConfirm.map(item => item.key);
    expect((await h.call(act(one, 'publish'), 'POST', body(one, null, keys))).status).toBe(201);
    const photo = first.draft.data.assets[2]!;
    const changed = managedFixture((d, files) => {
      d.revision = 'LAB-stage5-changed-photo';
      const asset = d.data.assets[2]!;
      const other = d.data.assets[3]!;
      files[asset.path] = files[other.path]!;
      asset.contentHash = other.contentHash;
      asset.byteLength = other.byteLength;
      asset.revision = `${asset.revision}-next`;
      for (const edge of d.data.edges) if (edge.guide.photo?.assetId === asset.id) {
        edge.guide = { ...edge.guide, photo: { ...edge.guide.photo, assetRevision: asset.revision }, arrow: null, revision: `${edge.guide.revision}-next` };
      }
    });
    const two = await save(h, changed.zip, one);
    await openAll(h, two, changed.draft);
    const again = await check(h, two);
    expect(again.mediaToConfirm.map(item => item.id)).toEqual([photo.id]);
    // 보여 준 목록과 서버 목록이 다르면(예: 오래된 화면) 게시하지 않습니다.
    expect((await h.call(act(two, 'publish'), 'POST', body(two, one, keys))).status).toBe(409);
    expect((await h.call(act(two, 'publish'), 'POST', body(two, one, again.mediaToConfirm.map(item => item.key)))).status).toBe(201);
  });

  it('파일이 바뀌었는데 이전 사용 승인을 그대로 들고 온 초안은 저장하지 않습니다', async () => {
    const h = setup();
    const approved = releaseFixture();
    const one = await save(h, approved.zip);
    const stale = releaseFixture((d, files) => {
      d.revision = 'LAB-stage5-stale-approval';
      const asset = d.data.assets[2]!;
      const other = d.data.assets[3]!;
      files[asset.path] = files[other.path]!;
      asset.contentHash = other.contentHash;
      asset.byteLength = other.byteLength;
      asset.revision = `${asset.revision}-next`;
      // CMS 편집처럼 바뀐 레코드의 검증은 미확인으로 돌리고, 사용 승인만 이전 값을 들고 온 경우입니다.
      asset.verification = { status: 'unverified', evidence: null };
      for (const edge of d.data.edges) if (edge.guide.photo?.assetId === asset.id) {
        edge.guide = { ...edge.guide, photo: { ...edge.guide.photo, assetRevision: asset.revision }, arrow: null, revision: `${edge.guide.revision}-next`,
          verification: { status: 'unverified', evidence: null } };
      }
    });
    const result = await h.call('/api/admin/stations/LAB/draft', 'PUT', stale.zip, one);
    expect(result.status).toBe(422);
    expect(await result.json()).toMatchObject({ errorCode: 'stale-media-approval' });
  });

  it('이번 저장에서 실제로 입력된 거리 참조만 로그인 관리자·서버 시각·입력 값으로 기록하고 검증 상태를 만들지 않습니다', async () => {
    const h = setup();
    // 관리자가 CMS 편집기의 실측 거리 명령으로 12.5m를 입력합니다(명령이 구간 revision을 올리고 참조를 만듭니다).
    const measured = managedFixture(d => {
      const result = setSurveyDistance({ draft: d, files: new Map(), meta: emptyMeta() }, d.data.edges[0]!.id, 12.5, undefined, ADMIN_INPUT_AT);
      if (!result.ok) throw Error(result.message);
      d.data = result.value.draft.data;
    });
    const ref = measured.draft.data.edges[0]!.distanceMeters!.evidenceRef!;
    expect(ref).toBe(`cms-input.distance.LAB-E001.${measured.draft.data.edges[0]!.revision}.20261209T003000Z`);
    h.setSubject('LAB-synthetic-editor');
    h.setNow('2026-12-09T02:00:00.000Z');
    const revision = await save(h, measured.zip);
    const records = storedText(h, key => key.startsWith(`${releaseRoot('LAB')}/operations/inputs/`)).map(item => JSON.parse(item.text) as Record<string, unknown>);
    expect(records).toEqual([{ kind: 'cms-input', ref, inputKind: 'distance', targetId: 'LAB-E001', ownerId: 'LAB-E001', value: 12.5, source: 'survey',
      recordedBy: 'LAB-synthetic-editor', recordedAt: '2026-12-09T02:00:00.000Z', draftRevision: revision }]);
    const stored = await h.call(act(revision, 'station')).then(r => r.json()) as DraftEnvelope;
    expect(stored.data.edges[0]!.verification).toEqual({ status: 'unverified', evidence: null });
    // 대상 ID가 다른 참조(다른 구간 참조를 옮겨 붙임), revision 흐름이 맞지 않는 참조, 서버 시각보다 앞선 참조는 기록하지 않습니다.
    const moved = managedFixture(d => {
      d.revision = 'LAB-stage5-moved-ref';
      d.data = structuredClone(measured.draft.data);
      const [, second, third, fourth] = d.data.edges;
      second!.distanceMeters = { value: 3, source: 'survey', evidenceRef: `cms-input.distance.LAB-E001.${second!.revision}9.20261209T010000Z` };
      second!.revision = `${second!.revision}-next`;
      // 직전 저장의 revision을 그대로 쓴 참조(이전 입력 기록 재사용)
      third!.distanceMeters = { value: 4, source: 'survey', evidenceRef: `cms-input.distance.${third!.id}.${third!.revision}.20261209T010000Z` };
      third!.revision = bumpRevision(third!.revision);
      const future = bumpRevision(fourth!.revision);
      fourth!.distanceMeters = { value: 5, source: 'survey', evidenceRef: `cms-input.distance.${fourth!.id}.${future}.20261210T000000Z` };
      fourth!.revision = future;
    });
    await save(h, moved.zip, revision);
    expect(storedText(h, key => key.includes('/operations/inputs/'))).toHaveLength(1);
  });

  it('기존 검증·승인 이력은 저장과 게시에서 바꾸거나 지우지 않습니다', async () => {
    const h = setup();
    const legacy = releaseFixture();
    // 기존 운영본이 같은 자료를 정규 게시로 남긴 상태입니다(서버 신뢰 기준).
    const before = await sha256(new TextEncoder().encode('LAB-legacy-cloud-1'));
    await seedRegularPublication(h.bucket, 'LAB', legacy.draft, legacy.files, before, '2026-12-01T00:00:00.000Z');
    const revision = await save(h, legacy.zip);
    const stored = await h.call(act(revision, 'station')).then(r => r.json()) as DraftEnvelope;
    expect(stored.data.edges.map(edge => edge.guide.verification)).toEqual(legacy.draft.data.edges.map(edge => edge.guide.verification));
    expect(stored.data.assets.map(asset => asset.usageApproval)).toEqual(legacy.draft.data.assets.map(asset => asset.usageApproval));
    await openAll(h, revision, legacy.draft);
    expect((await check(h, revision)).mediaToConfirm).toEqual([]);
    expect((await h.call(act(revision, 'publish'), 'POST', body(revision, before))).status).toBe(201);
    const after = await h.call(act(revision, 'station')).then(r => r.json()) as DraftEnvelope;
    expect(after).toEqual(stored);
  });
});
