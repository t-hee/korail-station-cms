import { describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { DraftEnvelope } from '../../src/contract';
import { releaseFixture as fixture, djnPilotFixture } from '../fixtures/releaseFixture';
import { releaseRoot } from '../../server/cloud/release';
import { pilotPublicationData } from '../../server/cloud/pilotPublication';
import { seedPilotPublication } from '../fixtures/pilotSeed';
import { DJN_PLACEHOLDER } from '../../vendor/mobile-station/packages/station-core/src/pilot.ts';
import { authenticate } from '../../vendor/mobile-station/server/cloud/auth.ts';
import { sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { findDjnPilotRoute, findManagedRoute, findRoute, validateDjnPilotPublished, validatePublishedDataset, type PackageFile } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { act, admin, host, publicPath, save, setup, visitor, visitorOrigin, type Harness } from '../fixtures/releaseHarness';

const fieldCheck = (draft: DraftEnvelope) => ({
  observedAt: '2026-12-09T00:50:00.000Z', validUntil: '2026-12-09T02:00:00.000Z',
  evidenceRef: 'LAB-private-passage-review',
  edges: draft.data.edges.map((e, i) => ({ id: e.id, status: i ? 'open' : 'closed' })),
});
// 5단계: 승인 코드 없이 게시 최종 확인 한 번(운영 공개 + 새로 추가·변경된 사진의 사용 권한)만 보냅니다.
const approval = (revision: string, expected: string | null, media: string[] = []) =>
  ({ revision, expectedPublishedRevision: expected, confirmOperationalApproval: true, confirmation: { version: 'cms-publish-confirmation-1', media } });
// 관리자가 통행 상태 화면에서 저장하는 형식입니다(근거 코드·유효 시간 없음).
const passage = (draft: DraftEnvelope) => ({ edges: fieldCheck(draft).edges.map(({ id, status }) => ({ id, status })) });

/**
 * 통행 상태를 저장하고 사전 검사를 통과시킨 뒤, 게시 최종 확인에 넣을 사진 목록을 돌려줍니다.
 * 6-A: 이 합성 자료의 사진 승인은 초안 ZIP에만 적혀 있고 서버 기록(기존 공개본·확인 기록)이 없으므로,
 * 첫 게시에서는 관리자가 게시 최종 확인 한 번으로 함께 확인합니다.
 */
async function confirm(h: Harness, revision: string, draft: DraftEnvelope, base = admin) {
  const saved = await h.call(act(revision, 'passage', base)).then(r => r.json()) as { etag: string | null };
  expect((await h.call(act(revision, 'passage', base), 'PUT', passage(draft), saved.etag)).status).toBe(200);
  const checked = await h.call(act(revision, 'validate', base), 'POST', {});
  const json = await checked.json() as { mediaToConfirm: { key: string }[] };
  expect(json, JSON.stringify(json)).toMatchObject({ publicationReady: true, mediaReady: true, controlReady: true });
  return json.mediaToConfirm.map(item => item.key);
}

describe('CMS 실역사 저장 및 게시 계약', () => {
  it('지정 환경, 호스트, 실제 역사 설정만 허용하며 이전 TEST 공간을 변경하지 않습니다', async () => {
    const h = setup();
    for (const env of [{ ...h.env, STATION_CLOUD_ENV: 'staging-preview' }, { ...h.env, STATION_RELEASE_STATION_ID: 'TEST' }, { ...h.env, STATION_CONTROL_MAX_MINUTES: '' }, { ...h.env, STATION_CLOUD_ENABLED: 'false' }]) {
      expect((await h.call(admin + 'draft', 'PUT', fixture().zip, null, { configuration: env })).status).toBe(503);
    }
    expect((await h.call(admin + 'current', 'GET', undefined, undefined, { hostname: 'https://alternate.example' })).status).toBe(503);
    expect((await h.call('/api/admin/stations/TEST/draft', 'PUT', fixture().zip, null)).status).toBe(404);
    expect((await h.call(admin + 'draft', 'PUT', fixture(d => { d.data.assets[0]!.source = 'synthetic'; }).zip, null)).status).toBe(422);
    expect(h.bucket.writes).toBe(0);
  });

  it('Access와 쓰기·게시 권한을 분리하고 origin을 확인합니다', async () => {
    const h = setup();
    const zip = fixture().zip;
    for (const [role, origin, status] of [['none', host, 401], ['reader', host, 403], ['publisher', visitorOrigin, 403]] as const) {
      expect((await h.call(admin + 'draft', 'PUT', zip, null, { role, origin })).status).toBe(status);
    }
    const rev = await save(h);
    expect((await h.call(act(rev, 'passage'), 'PUT', passage(fixture().draft), null, { role: 'editor' })).status).toBe(403);
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null), undefined, { role: 'editor' })).status).toBe(403);
    expect((await h.call(admin + 'current', 'GET', undefined, undefined, { role: 'none' })).status).toBe(401);
  });

  it('불변 원본 ZIP 복원·미게시 비공개·동시 저장 CAS를 검증합니다', async () => {
    const h = setup();
    const original = fixture();
    const first = await save(h, original.zip);
    const archived = await h.call(act(first, 'package'));
    expect(new Uint8Array(await archived.arrayBuffer())).toEqual(original.zip);
    for (const path of [visitor + 'current', publicPath(first, 'manifest'), publicPath(first, 'station'), publicPath(first, 'assets/LAB-A101'), publicPath(first, 'package')]) {
      expect((await h.call(path, 'GET', undefined, undefined, { role: 'none' })).status).toBe(404);
    }
    const a = fixture(d => { d.revision = 'LAB-concurrent-one'; });
    const b = fixture(d => { d.revision = 'LAB-concurrent-two'; });
    const results = await Promise.all([h.call(admin + 'draft', 'PUT', a.zip, first), h.call(admin + 'draft', 'PUT', b.zip, first)]);
    expect(results.map(response => response.status).sort()).toEqual([201, 409]);
    expect([...h.bucket.entries.keys()].every(k => k.startsWith(releaseRoot('LAB')))).toBe(true);
  });

  it.each(['bad-hash', 'missing-photo', 'malformed'] as const)('실패한 초안 저장에서 기존 포인터를 보존합니다 · %s', async scenario => {
    const h = setup();
    const first = await save(h);
    const corrupted = scenario === 'malformed' ? Uint8Array.of(0, 1) : fixture((d, files) => {
      const asset = d.data.assets[0]!;
      if (scenario === 'bad-hash') asset.contentHash = '0'.repeat(64);
      if (scenario === 'missing-photo') delete files[d.data.assets.find(a => a.kind === 'guidePhoto')!.path];
    }).zip;
    expect((await h.call(admin + 'draft', 'PUT', corrupted, first)).status).toBe(422);
    expect(await h.call(admin + 'current').then(r => r.json())).toMatchObject({ revision: first });
  });

  it('기존 승인 필드에 기록이 없는 자료를 저장하고 게시 최종 확인 한 번으로 공개합니다', async () => {
    const h = setup();
    const candidate = fixture(d => {
      for (const asset of d.data.assets) {
        asset.usageApproval = { status: 'pending', evidenceRef: null };
        asset.verification = { status: 'unverified', evidence: null };
      }
      d.data.station.verification = { status: 'unverified', evidence: null };
    });
    const revision = await save(h, candidate.zip);
    const edges = candidate.draft.data.edges.map(edge => ({ id: edge.id, status: 'open' }));
    expect((await h.call(act(revision, 'passage'), 'PUT', { edges }, null)).status).toBe(200);
    const checked = await h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json()) as { publicationReady: boolean; mediaToConfirm: { key: string }[] };
    expect(checked.publicationReady).toBe(true);
    expect(checked.mediaToConfirm).toHaveLength(candidate.draft.data.assets.length);
    const keys = checked.mediaToConfirm.map(item => item.key);
    expect((await h.call(act(revision, 'publish'), 'POST', { revision, expectedPublishedRevision: null, confirmOperationalApproval: true })).status).toBe(400);
    expect((await h.call(act(revision, 'publish'), 'POST', approval(revision, null, keys.slice(1)))).status).toBe(409);
    expect((await h.call(publicPath(revision, 'station'))).status).toBe(404);
    expect((await h.call(act(revision, 'publish'), 'POST', approval(revision, null, keys))).status).toBe(201);
    expect((await h.call(publicPath(revision, 'station'))).status).toBe(200);
    // 확인한 사진은 같은 ID·revision·해시로 다시 묻지 않습니다.
    expect(await h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json())).toMatchObject({ mediaToConfirm: [] });
  });

  it('수동 검증 상태만으로 막지 않고 게시 스위치·권한은 그대로 확인합니다', async () => {
    const h = setup();
    const wrong = fixture(d => { d.data.nodes[0]!.verification = { status: 'unverified', evidence: null }; });
    const rev = await save(h, wrong.zip);
    const media = await confirm(h, rev, wrong.draft);
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null, media), undefined, { configuration: { ...h.env, STATION_PUBLISH_ENABLED: 'false' } })).status).toBe(403);
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null, media), undefined, { role: 'editor' })).status).toBe(403);
    expect((await h.call(act(rev, 'publish'), 'POST', { ...approval(rev, null, media), confirmation: { version: 'old', media } })).status).toBe(400);
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null, media))).status).toBe(201);
  });

  it('승인 코드 기반 미디어 검토와 근거 코드 기반 통행 확인은 정규 게시에서 받지 않고, 통행 상태 형식은 검사합니다', async () => {
    const h = setup();
    const { draft, zip } = fixture();
    const rev = await save(h, zip);
    expect((await h.call(act(rev, 'media-review'), 'PUT', {}, null)).status).toBe(404);
    expect((await h.call(act(rev, 'control-review'), 'PUT', fieldCheck(draft), null)).status).toBe(404);
    const rows = passage(draft).edges;
    for (const bad of [{ edges: [] }, { edges: rows.map(() => rows[0]) }, { edges: rows.map(row => ({ ...row, status: 'maybe' })) }, { edges: rows.slice(1) }]) {
      expect((await h.call(act(rev, 'passage'), 'PUT', bad, null)).status).toBe(422);
    }
  });

  it('실제 loader 호환 문서, 무인증 공개, 승인 정보 격리와 통행 상태 유지을 확인합니다', async () => {
    const h = setup();
    const { draft, zip } = fixture();
    const rev = await save(h, zip);
    const media = await confirm(h, rev, draft);
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null, media))).status).toBe(201);
    const current = await h.call(visitor + 'current', 'GET', undefined, undefined, { origin: visitorOrigin, role: 'none' });
    expect(current.status).toBe(200);
    expect(current.headers.get('Access-Control-Allow-Origin')).toBe(visitorOrigin);
    expect(current.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(current.headers.get('Cache-Control')).toBe('no-store');
    expect((await h.call(visitor + 'current', 'GET', undefined, undefined, { origin: 'https://unlisted.example', role: 'none' })).headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(await current.json()).toMatchObject({ revision: rev });
    const manifest = await h.call(publicPath(rev, 'manifest')).then(r => r.json()) as { documentHash: string };
    const document = new Uint8Array(await (await h.call(publicPath(rev, 'station'))).arrayBuffer());
    expect(await sha256(document)).toBe(manifest.documentHash);
    for (const internal of ['LAB-private-actor', 'cms-publish-confirmation']) expect(Buffer.from(document).toString()).not.toContain(internal);
    const files: PackageFile[] = [];
    for (const asset of draft.data.assets) {
      const reply = await h.call(publicPath(rev, `assets/${asset.id}`), 'GET', undefined, undefined, { role: 'none' });
      expect(reply.status).toBe(200);
      const bytes = new Uint8Array(await reply.arrayBuffer());
      files.push({ path: asset.path, mimeType: asset.mimeType, contentHash: await sha256(bytes), byteLength: bytes.byteLength });
    }
    const checked = validatePublishedDataset(JSON.parse(Buffer.from(document).toString()), files);
    expect(checked.ok).toBe(true);
    for (const path of [publicPath(rev, 'package'), publicPath(rev, 'media-review'), publicPath(rev, 'approval'), publicPath(rev, 'passage')]) {
      expect((await h.call(path, 'GET', undefined, undefined, { role: 'none' })).status).toBe(404);
    }
    const control = await h.call(publicPath(rev, 'control')).then(r => r.json());
    expect(control).toEqual({ status: 'fresh', closedEdgeIds: [draft.data.edges[0]!.id] });
    h.setNow('2026-12-09T03:00:00.000Z');
    expect(await h.call(publicPath(rev, 'control')).then(r => r.json())).toEqual(control);
    if (checked.ok) {
      const dataset = checked.value.dataset;
      const query = { stationId: 'LAB', publicationVersion: rev, origin: { kind: 'qr' as const, qrId: 'LAB-QR001' },
        destinationId: 'LAB-D001', profile: 'shortest' as const };
      const routing = { purpose: 'operational', publicationTrusted: true, engineVersion: dataset.engineVersion } as const;
      // cms-managed-1은 모바일과 같은 findManagedRoute로만 탐색한다. 기존 findRoute는 managed 문서를 거부해야 한다.
      expect(dataset.engineVersion).toBe('station-core-1.1-cms-managed-1');
      expect(findRoute(dataset, query, { ...routing, closure: { status: 'fresh', closedEdgeIds: [] } }).ok).toBe(false);
      expect(findManagedRoute(dataset, query, { ...routing, closure: { status: 'fresh', closedEdgeIds: [] } }).ok).toBe(true);
      expect(findManagedRoute(dataset, query, { ...routing, closure: control })).toMatchObject({ ok: false, error: { code: 'no-route' } });
      expect(findManagedRoute(dataset, query, { ...routing, closure: { status: 'unavailable' } }))
        .toMatchObject({ ok: false, error: { code: 'closure-status-unavailable' } });
    }
    h.setNow('2026-12-09T05:00:00.000Z');
    expect((await h.call(publicPath(rev, 'assets/LAB-A101'))).status).toBe(200);
  });

  it('게시 실패·충돌 후 기존 공개본을 보존하고 검증된 이전 revision을 복구합니다', async () => {
    const h = setup();
    const firstFixture = fixture();
    const first = await save(h, firstFixture.zip);
    const media = await confirm(h, first, firstFixture.draft);
    expect((await h.call(act(first, 'publish'), 'POST', approval(first, null, media))).status).toBe(201);
    const secondFixture = fixture(d => { d.revision = 'LAB-second'; });
    const second = await save(h, secondFixture.zip, first);
    // 첫 게시에서 확인한 같은 사진(ID·revision·해시)은 다시 묻지 않습니다.
    expect(await confirm(h, second, secondFixture.draft)).toEqual([]);
    expect((await h.call(act(first, 'publish'), 'POST', approval(first, first))).status).toBe(409);
    h.bucket.failure = '/published/current.json';
    expect((await h.call(act(second, 'publish'), 'POST', approval(second, first))).status).toBe(503);
    expect(await h.call(visitor + 'current').then(r => r.json())).toMatchObject({ revision: first });
    expect((await h.call(publicPath(second, 'station'))).status).toBe(404);
    h.bucket.failure = '';
    h.setNow('2026-12-09T01:01:00.000Z');
    expect((await h.call(act(second, 'publish'), 'POST', approval(second, first))).status).toBe(201);
    expect((await h.call(act(first, 'rollback'), 'POST', approval(first, first))).status).toBe(409);
    expect((await h.call(act(first, 'rollback'), 'POST', approval(first, second))).status).toBe(201);
    expect(await h.call(visitor + 'current').then(r => r.json())).toMatchObject({ revision: first });
    expect((await h.call(publicPath(second, 'station'))).status).toBe(200);
    expect((await h.call(visitor + 'current')).status).toBe(200);
    expect((await h.call(act(first, 'end'), 'POST', {})).status).toBe(200);
    expect((await h.call(visitor + 'current')).status).toBe(404);
    expect((await h.call(publicPath(first, 'assets/LAB-A101'))).status).toBe(404);
  });

  it('같은 revision을 동시에 게시하거나 재요청해도 공개 포인터는 최초 한 번만 확정합니다', async () => {
    const h = setup();
    const sample = fixture();
    const revision = await save(h, sample.zip);
    const media = await confirm(h, revision, sample.draft);
    const send = () => h.call(act(revision, 'publish'), 'POST', approval(revision, null, media));
    const responses = await Promise.all([send(), send()]);
    const committed = responses.find(result => result.status === 201)!;
    expect(responses.map(result => result.status).sort()).toEqual([200, 201]);
    const pointer = await committed.json();
    expect(await responses.find(result => result.status === 200)!.json()).toMatchObject({ revision, updatedAt: pointer.updatedAt });
    const written = h.bucket.writes;
    h.setNow('2026-12-09T01:02:00.000Z');
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ revision, updatedAt: pointer.updatedAt });
    expect(h.bucket.writes).toBe(written);
    expect(await h.call(admin + 'release').then(result => result.json())).toMatchObject({ publishedRevision: revision });
  });

  it('게시 revision의 통행 변경만 로그인 없는 조회에 반영하고 권한·충돌을 확인합니다', async () => {
    const h = setup();
    const { draft, zip } = fixture();
    const revision = await save(h, zip);
    const media = await confirm(h, revision, draft);
    expect((await h.call(act(revision, 'publish'), 'POST', approval(revision, null, media))).status).toBe(201);

    const readControl = (rev: string) => h.call(publicPath(rev, 'control'), 'GET', undefined, undefined,
      { role: 'none', origin: visitorOrigin });
    const initial = await readControl(revision);
    expect(initial.headers.get('Cache-Control')).toBe('no-store');
    expect(await initial.json()).toEqual({ status: 'fresh', closedEdgeIds: [draft.data.edges[0]!.id] });

    const checkPath = act(revision, 'passage');
    const { etag } = await h.call(checkPath).then(r => r.json()) as { etag: string };
    const restricted = draft.data.edges[1]!.id;
    const updated = { edges: draft.data.edges.map(edge => ({ id: edge.id, status: edge.id === restricted ? 'closed' : 'open' })) };
    expect((await h.call(checkPath, 'PUT', updated, etag, { role: 'none' })).status).toBe(401);
    expect((await h.call(checkPath, 'PUT', updated, etag, { role: 'editor' })).status).toBe(403);
    expect((await h.call(checkPath, 'PUT', updated, 'stale-etag')).status).toBe(409);
    const changed = await h.call(checkPath, 'PUT', updated, etag);
    expect(changed.status).toBe(200);
    expect(await readControl(revision).then(r => r.json())).toEqual({ status: 'fresh', closedEdgeIds: [restricted] });

    const next = fixture(d => { d.revision = 'LAB-unpublished-control'; });
    const nextRevision = await save(h, next.zip, revision);
    await confirm(h, nextRevision, next.draft);
    expect((await readControl(nextRevision)).status).toBe(404);
    expect(await h.call(visitor + 'current', 'GET', undefined, undefined, { role: 'none' }).then(r => r.json()))
      .toMatchObject({ revision });
  });

  it('재사용한 Access 검증기는 실제 서명·audience·역 권한을 확인합니다', async () => {
    const pair = await generateKeyPair('RS256');
    const publicKey = await exportJWK(pair.publicKey);
    const access = { STATION_CLOUD_ENABLED: 'true', STATION_ACCESS_TEAM: 'mock.cloudflareaccess.com', STATION_ACCESS_AUD: 'LAB-audience',
      STATION_ADMIN_ROLES: JSON.stringify({ laboratory: { stations: ['LAB'], canWrite: true, canPublish: false } }) };
    const verifiedFetch: typeof fetch = async () => Response.json({ keys: [{ ...publicKey, kid: 'LAB-key' }] });
    const claim = new SignJWT({ type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: 'LAB-key' }).setSubject('laboratory')
      .setIssuer('https://mock.cloudflareaccess.com').setAudience('LAB-audience').setIssuedAt().setExpirationTime('5m');
    const assertion = await claim.sign(pair.privateKey);
    const request = new Request('https://cms.example.org/api/admin/stations/LAB/current', { headers: { 'Cf-Access-Jwt-Assertion': assertion } });
    expect(await authenticate(request, access, 'LAB', verifiedFetch)).toMatchObject({ canWrite: true, canPublish: false });
    expect(await authenticate(request, access, 'TEST', verifiedFetch)).toBeNull();
    expect(await authenticate(request, { ...access, STATION_ACCESS_AUD: 'other-audience' }, 'LAB', verifiedFetch)).toBeNull();
  });
});

it('DJN 설정은 한 역사만 열며 TEST와 다른 역사 초안은 저장하지 않습니다', async () => {
  const h = setup();
  const configuration = {
    ...h.env, STATION_RELEASE_HOSTNAME: 'cms.example.invalid', STATION_RELEASE_STATION_ID: 'DJN',
    STATION_PUBLIC_MOBILE_ORIGIN: 'https://mobile.example.invalid',
  };
  const options = { configuration, hostname: 'https://cms.example.invalid', origin: 'https://cms.example.invalid' };
  expect((await h.call('/api/admin/stations/DJN/release', 'GET', undefined, undefined, options)).status).toBe(200);
  expect((await h.call('/api/admin/stations/TEST/draft', 'PUT', fixture().zip, null, options)).status).toBe(404);
  expect((await h.call('/api/admin/stations/DJN/draft', 'PUT', fixture().zip, null, options)).status).toBe(422);
  expect((await h.call('/api/stations/DJN/current', 'GET', undefined, undefined, options)).status).toBe(404);
  expect(h.bucket.writes).toBe(0);
});

describe('기간 한정 DJN 시험 공급(합성 자료)', () => {
  const pilotAdmin = '/api/admin/stations/DJN/pilot/';
  const pilotPublic = '/api/stations/DJN/pilot/';
  async function prepare(h: Harness, candidate = djnPilotFixture()) {
    const put = await h.call(pilotAdmin + 'draft', 'PUT', candidate.zip, null);
    expect(put.status).toBe(201);
    const { pointer: { revision } } = await put.json() as { pointer: { revision: string } };
    const endpoint = pilotAdmin + `revisions/${revision}/`;
    const observed = fieldCheck(candidate.draft);
    expect((await h.call(endpoint + 'control-review', 'PUT', { ...observed,
      edges: observed.edges.map(edge => ({ ...edge, status: 'open' })) }, null)).status).toBe(200);
    return { endpoint, revision, candidate };
  }

  // 5-H: 시범은 이미 게시한 revision의 기간 갱신·종료만 합니다. 아래 검사는 운영본 형식의 기존 시범 공개본을 미리 넣고 수행합니다.
  const seed = (h: Harness, candidate: ReturnType<typeof djnPilotFixture>, revision: string, pilotUntil = '2026-12-09T01:45:00.000Z') =>
    seedPilotPublication(h.bucket, candidate.draft, candidate.files, revision, { publishedAt: '2026-12-09T00:55:00.000Z', pilotUntil });

  it('새 시범 revision은 사전 검사·게시 모두 거부하고 아무것도 쓰지 않습니다(새 자료는 정규 게시)', async () => {
    const h = setup(true);
    const { revision, endpoint } = await prepare(h);
    const writes = h.bucket.writes;
    expect((await h.call(endpoint + 'publish', 'POST', approval(revision, null), undefined, { role: 'editor' })).status).toBe(403);
    for (const command of ['validate', 'publish']) {
      const reply = await h.call(endpoint + command, 'POST', command === 'validate' ? {} : approval(revision, null));
      expect([reply.status, await reply.json()]).toEqual([409, { errorCode: 'pilot-revision-closed' }]);
    }
    expect(h.bucket.writes).toBe(writes);
    expect((await h.call(pilotPublic + 'current')).status).toBe(404);
  });

  it('기존 시범 공개본은 별도 포인터·만료를 따르고 누락/추정 비용을 소비해도 미터값을 반환하지 않습니다', async () => {
    const h = setup(true);
    const { revision, endpoint, candidate } = await prepare(h);
    expect((await h.call(pilotPublic + 'current')).status).toBe(404);
    await seed(h, candidate, revision);
    const validation = await h.call(endpoint + 'validate', 'POST', {}).then(r => r.json());
    expect(validation, JSON.stringify(validation)).toMatchObject({ publicationReady: true, pathsReady: true, pixelReady: true, existingPublication: true });
    expect(await h.call(pilotPublic + 'current').then(r => r.json())).toMatchObject({ revision });
    expect(await h.call('/api/stations/DJN/current').then(r => r.json())).toEqual({ errorCode: 'no-current-version' });
    expect((await h.call('/api/admin/stations/DJN/current')).status).toBe(404);
    const base = pilotPublic + `revisions/${revision}/`;
    expect(await h.call(base + 'manifest').then(r => r.json())).toMatchObject({ pilotUntil: '2026-12-09T01:45:00.000Z' });
    const published: unknown = await h.call(base + 'station').then(r => r.json());
    const files = candidate.draft.data.assets.map(({ path, contentHash, byteLength, mimeType }) => ({ path, contentHash, byteLength, mimeType }));
    expect(validatePublishedDataset(published, files).ok).toBe(false);
    const accepted = validateDjnPilotPublished(published, files);
    if (!accepted.ok) throw Error(JSON.stringify(accepted));
    const query = { stationId: 'DJN', publicationVersion: revision, origin: { kind: 'qr' as const, qrId: 'DJN-QR001' }, destinationId: 'DJN-D001', profile: 'shortest' as const };
    const context = { purpose: 'operational' as const, engineVersion: accepted.value.dataset.engineVersion, publicationTrusted: true as const,
      closure: { status: 'fresh' as const, closedEdgeIds: [] } };
    expect(findRoute(accepted.value.dataset, query, context).ok).toBe(false);
    expect(findDjnPilotRoute(accepted.value.dataset, query, context)).toMatchObject({ ok: true, value: { cost: null } });
    expect(findDjnPilotRoute(accepted.value.dataset, query, { ...context, closure: { status: 'unavailable' } })).toMatchObject({ ok: false, error: { code: 'closure-status-unavailable' } });
    expect(findDjnPilotRoute(accepted.value.dataset, { ...query, destinationId: 'DJN-D999' }, context).ok).toBe(false);
    expect((await h.call(base + 'package')).status).toBe(404);
    h.setNow('2026-12-09T01:46:00.000Z');
    h.env.STATION_DJN_PILOT_UNTIL = '2026-12-09T02:30:00.000Z';
    expect((await h.call(pilotPublic + 'current')).status).toBe(404);
    expect((await h.call(base + 'station')).status).toBe(404);
  });

  // 2026-12-10 16시: D004 고정 제외를 해제했으므로(E079 등록·현장 확인 완료) 기대값을 '목적지·메뉴 보존'으로 바꿉니다.
  // 임시 사진 제외·원본 불변·실제 사진 보존 검사는 그대로입니다.
  it('공개 투영에서만 임시 사진을 제외하고 목적지·메뉴·기존 검증 및 실제 사진을 보존합니다', () => {
    const data = djnPilotFixture().draft.data;
    const edge = data.edges[0]!;
    const ref = edge.guide.photo!;
    const placeholder = data.assets.find(asset => asset.id === ref.assetId)!;
    placeholder.contentHash = DJN_PLACEHOLDER;
    data.destinations.push({ ...data.destinations[0]!, id: 'DJN-D004', arrivalPhoto: null });
    const menu = data.navigationEntries.find(entry => entry.target.kind === 'destinations')!;
    if (menu.target.kind !== 'destinations') throw Error('fixture navigation');
    menu.target.destinationIds.push('DJN-D004');
    const before = structuredClone(data);
    const result = pilotPublicationData(data);
    expect(data).toEqual(before);
    expect(result.edges[0]!.guide).toEqual({ ...edge.guide, photo: null, arrow: null });
    expect(result.assets).toEqual(data.assets.filter(asset => asset.id !== placeholder.id));
    expect(result.destinations.map(destination => destination.id)).toEqual(['DJN-D001', 'DJN-D004']);
    expect(result.navigationEntries.find(entry => entry.id === menu.id)!.target).toMatchObject({ destinationIds: ['DJN-D001', 'DJN-D004'] });
  });

  it('시험 게시의 예전 통행 갱신 API 검사는 유지합니다', async () => {
    const h = setup(true);
    const { endpoint, candidate } = await prepare(h);
    expect((await h.call(endpoint + 'media-review', 'PUT', {}, null)).status).toBe(404);
    const control = await h.call(endpoint + 'control-review').then(r => r.json()) as { etag: string };
    const review = fieldCheck(candidate.draft);
    const closed = await h.call(endpoint + 'control-review', 'PUT', review, control.etag);
    expect(closed.status).toBe(200);
    const { etag } = await closed.json() as { etag: string };
    expect((await h.call(endpoint + 'control-review', 'PUT', { ...review, validUntil: '2026-12-09T02:01:00.000Z' }, etag)).status).toBe(422);
    const reopen = { ...review, edges: review.edges.map(edge => ({ ...edge, status: 'open' })) };
    const rejected = await h.call(endpoint + 'control-review', 'PUT', reopen, etag);
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toMatchObject({ errorCode: 'control-reconfirmation-required' });
    expect((await h.call(endpoint + 'control-review', 'PUT', { ...reopen, reconfirmedAll: true }, etag)).status).toBe(200);
  });

  it('시험 통행 확인은 이전 만료 시각 이후에도 차단 목록을 유지하고 새 구간 상태를 반영합니다', async () => {
    const h = setup(true);
    h.env.STATION_DJN_PILOT_UNTIL = '2026-12-09T06:00:00.000Z';
    const { endpoint, revision, candidate } = await prepare(h);
    const control = await h.call(endpoint + 'control-review').then(r => r.json()) as { etag: string };
    const closedId = candidate.draft.data.edges.at(-1)!.id;
    const short = { ...fieldCheck(candidate.draft), validUntil: '2026-12-09T01:20:00.000Z',
      edges: candidate.draft.data.edges.map(edge => ({ id: edge.id, status: edge.id === closedId ? 'closed' : 'open' })) };
    expect((await h.call(endpoint + 'control-review', 'PUT', short, control.etag)).status).toBe(200);
    await seed(h, candidate, revision, '2026-12-09T06:00:00.000Z');
    const readControl = () => h.call(pilotPublic + `revisions/${revision}/control`).then(r => r.json());
    h.setNow('2026-12-09T01:19:59.999Z');
    expect(await readControl()).toEqual({ status: 'fresh', closedEdgeIds: [closedId] });
    h.setNow('2026-12-09T02:21:00.000Z');
    expect(await readControl()).toEqual({ status: 'fresh', closedEdgeIds: [closedId] });
    const saved = await h.call(endpoint + 'passage').then(r => r.json());
    const change = { edges: candidate.draft.data.edges.map(edge => ({
      id: edge.id, status: edge.id === closedId ? 'unknown' : 'open',
    })) };
    expect((await h.call(endpoint + 'passage', 'PUT', change, saved.etag, { role: 'reader' })).status).toBe(403);
    expect((await h.call(endpoint + 'passage', 'PUT', change, 'stale')).status).toBe(409);
    expect((await h.call(endpoint + 'passage', 'PUT', change, saved.etag)).status).toBe(200);
    expect(await readControl()).toEqual({ status: 'fresh', closedEdgeIds: [closedId] });
  });

  it('만료된 시험 revision을 관리자가 읽고 승인 후 같은 자료로 공개 기간을 갱신합니다', async () => {
    const h = setup(true);
    const { endpoint, revision, candidate } = await prepare(h);
    await seed(h, candidate, revision);
    const publicRevision = pilotPublic + `revisions/${revision}/`;
    const before = await h.call(publicRevision + 'station').then(r => r.text());
    const originalAssets = [...h.bucket.entries].filter(([key]) => key.includes('/published/revisions/'));
    h.setNow('2026-12-09T02:01:00.000Z');

    expect(await h.call(pilotPublic + 'current').then(r => r.json())).toEqual({ errorCode: 'pilot-unavailable' });
    expect((await h.call(pilotAdmin + 'release', 'GET', undefined, undefined, { role: 'none' })).status).toBe(401);
    expect(await h.call(pilotAdmin + 'release', 'GET', undefined, undefined, { role: 'reader' }).then(r => r.json()))
      .toMatchObject({ publishedRevision: revision, publishedPilotUntil: '2026-12-09T01:45:00.000Z', pilotUntil: null, pilotWindowActive: false });
    expect(await h.call(pilotAdmin + 'current').then(r => r.json())).toMatchObject({ revision });
    expect((await h.call(endpoint + 'package')).status).toBe(200);
    expect(await h.call(endpoint + 'validate', 'POST', {}).then(r => r.json()))
      .toMatchObject({ publicationReady: true, mediaReady: true, controlReady: true });
    expect((await h.call(endpoint + 'publish', 'POST', approval(revision, revision))).status).toBe(400);
    expect((await h.call('/api/admin/stations/DJN/current')).status).toBe(404);

    const deadline = '2026-12-09T03:00:00.000Z';
    h.env.STATION_DJN_PILOT_UNTIL = deadline;
    expect((await h.call(publicRevision + 'station')).status).toBe(404);
    expect((await h.call(endpoint + 'publish', 'POST', approval(revision, revision))).status).toBe(409);
    const approved = { ...approval(revision, revision), approvalRef: undefined, approvedPilotUntil: deadline,
      expectedPublishedPilotUntil: '2026-12-09T01:45:00.000Z' };
    expect((await h.call(endpoint + 'publish', 'POST', approved, undefined, { role: 'editor' })).status).toBe(403);
    expect((await h.call(endpoint + 'publish', 'POST', approved)).status).toBe(201);
    expect((await h.call(endpoint + 'publish', 'POST', approved)).status).toBe(200);
    expect(await h.call(publicRevision + 'manifest').then(r => r.json())).toMatchObject({ pilotUntil: deadline });
    expect(await h.call(publicRevision + 'station').then(r => r.text())).toBe(before);
    expect([...h.bucket.entries].filter(([key]) => key.includes('/published/revisions/'))).toEqual(originalAssets);
    expect((await h.call(endpoint + 'end', 'POST', { expectedPublishedPilotUntil: deadline })).status).toBe(200);
    expect((await h.call(pilotPublic + 'current')).status).toBe(404);
    expect((await h.call('/api/stations/DJN/current')).status).toBe(404);
  });

  it('갱신 때 통행 차단으로 연결이 끊기거나 승인 스위치가 꺼지면 각각 차단하고 기존 포인터를 건드리지 않습니다', async () => {
    const h = setup(true);
    const { revision, endpoint, candidate } = await prepare(h);
    await seed(h, candidate, revision);
    const before = await h.call(pilotPublic + 'current').then(r => r.text());
    const saved = await h.call(endpoint + 'control-review').then(r => r.json()) as { etag: string };
    const qrNode = candidate.draft.data.qrLocations[0]!.nodeId;
    const cut = { ...fieldCheck(candidate.draft), edges: candidate.draft.data.edges.map(e => ({ id: e.id, status: e.fromNodeId === qrNode ? 'closed' : 'open' })) };
    expect((await h.call(endpoint + 'control-review', 'PUT', cut, saved.etag)).status).toBe(200);
    expect(await h.call(endpoint + 'validate', 'POST', {}).then(r => r.json())).toMatchObject({ publicationReady: false, pathsReady: false });
    const renewal = { ...approval(revision, revision), approvedPilotUntil: '2026-12-09T01:45:00.000Z', expectedPublishedPilotUntil: '2026-12-09T01:45:00.000Z' };
    expect((await h.call(endpoint + 'publish', 'POST', renewal)).status).toBe(409);
    h.env.STATION_DJN_PILOT_PUBLISH_ENABLED = 'false';
    expect((await h.call(endpoint + 'publish', 'POST', renewal)).status).toBe(403);
    expect(await h.call(pilotPublic + 'current').then(r => r.text())).toBe(before);
  });
});
