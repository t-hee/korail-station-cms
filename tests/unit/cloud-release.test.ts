import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { DraftEnvelope } from '../../src/contract';
import { releaseFixture as fixture, djnPilotFixture } from '../fixtures/releaseFixture';
import { recordReview } from '../../src/domain/editor/reviews';
import { emptyMeta } from '../../src/domain/editor/state';
import { createReleaseHandler, releaseRoot } from '../../server/cloud/release';
import { pilotPublicationData } from '../../server/cloud/pilotPublication';
import { DJN_PLACEHOLDER } from '../../vendor/mobile-station/packages/station-core/src/pilot.ts';
import type { ReleaseEnv } from '../../server/cloud/config';
import { authenticate } from '../../vendor/mobile-station/server/cloud/auth.ts';
import type { StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';
import { jsonBytes, sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { DJN_PILOT_ENGINE, findDjnPilotRoute, findRoute, validateDjnPilotPublished, validatePublishedDataset, type PackageFile } from '../../vendor/mobile-station/packages/station-core/src/index.ts';

const clock = '2026-12-09T01:00:00.000Z';
const host = 'http://cms.local';
const visitorOrigin = 'http://mobile.local';
const admin = '/api/admin/stations/LAB/';
const visitor = '/api/stations/LAB/';
class Bucket implements StationBucket {
  readonly entries = new Map<string, { etag: string; bytes: Uint8Array }>();
  failure = '';
  writes = 0;

  async get(key: string) {
    const item = this.entries.get(key);
    return item ? { etag: item.etag, arrayBuffer: async () => Uint8Array.from(item.bytes).buffer } : null;
  }

  async put(key: string, bytes: Uint8Array, { onlyIf }: { onlyIf: { etagMatches?: string; etagDoesNotMatch?: string } }) {
    if (this.failure && key.endsWith(this.failure)) throw Error('synthetic-storage-error');
    const existing = this.entries.get(key);
    if (onlyIf.etagDoesNotMatch === '*' && existing) return null;
    if (onlyIf.etagMatches !== undefined && existing?.etag !== onlyIf.etagMatches) return null;
    const etag = `mock-${++this.writes}`;
    this.entries.set(key, { etag, bytes: Uint8Array.from(bytes) });
    return { etag };
  }
}

function setup(pilot = false) {
  const bucket = new Bucket();
  const env: ReleaseEnv = {
    STATION_CLOUD_ENABLED: 'true', STATION_CLOUD_ENV: 'real-station-release', STATION_RELEASE_HOSTNAME: 'cms.local',
    STATION_RELEASE_STATION_ID: pilot ? 'DJN' : 'LAB', STATION_RELEASE_DATA: bucket, STATION_PUBLIC_MOBILE_ORIGIN: visitorOrigin,
    STATION_CONTROL_MAX_MINUTES: '90', STATION_PUBLISH_ENABLED: pilot ? 'false' : 'true',
    ...(pilot ? { STATION_DJN_PILOT_PUBLISH_ENABLED: 'true', STATION_DJN_PILOT_UNTIL: '2026-12-09T01:45:00.000Z' } : {}),
  };
  let now = new Date(clock);
  const handler = createReleaseHandler({ localHarness: true, now: () => now, authenticate: async request => {
    const role = request.headers.get('X-Synthetic-Role');
    if (role === 'none') return null;
    return { subject: 'LAB-private-actor', canWrite: role !== 'reader', canPublish: role === 'publisher' };
  } });
  function call(path: string, method = 'GET', body?: Uint8Array | object, expected?: string | null,
    options: { role?: string; origin?: string; configuration?: ReleaseEnv; hostname?: string } = {}) {
    const headers = new Headers({ 'X-Synthetic-Role': options.role ?? 'publisher', 'Origin': options.origin ?? host, 'X-Station-Intent': 'cloud-save' });
    if (method !== 'GET') headers.set('Content-Type', body instanceof Uint8Array ? 'application/zip' : 'application/json');
    if (expected === null) headers.set('If-None-Match', '*');
    if (expected) headers.set('If-Match', `"${expected}"`);
    const request = new Request((options.hostname ?? host) + path, { method, headers,
      ...(body ? { body: body instanceof Uint8Array ? Uint8Array.from(body) : JSON.stringify(body) } : {}) });
    return handler({ request, env: options.configuration ?? env });
  }
  return { call, bucket, env, setNow: (value: string) => { now = new Date(value); } };
}

type Harness = ReturnType<typeof setup>;
async function save(h: Harness, zip = fixture().zip, expected: string | null = null) {
  const result = await h.call(admin + 'draft', 'PUT', zip, expected);
  const value = await result.json() as { pointer?: { revision: string }; errorCode?: string };
  expect(result.status, JSON.stringify(value)).toBe(201);
  return value.pointer!.revision;
}
const act = (rev: string, name: string) => admin + `revisions/${rev}/${name}`;
const publicPath = (rev: string, name: string) => visitor + `revisions/${rev}/${name}`;
const approvedMedia = { authorityRef: 'LAB-private-holder', approvalRef: 'LAB-private-approval',
  validFrom: '2026-12-09T00:00:00.000Z', validUntil: '2026-12-09T05:00:00.000Z', browserDecoded: true, publicContentReviewed: true };
const fieldCheck = (draft: DraftEnvelope) => ({
  observedAt: '2026-12-09T00:50:00.000Z', validUntil: '2026-12-09T02:00:00.000Z',
  evidenceRef: 'LAB-private-passage-review',
  edges: draft.data.edges.map((e, i) => ({ id: e.id, status: i ? 'open' : 'closed' })),
});
const approval = (revision: string, expected: string | null) =>
  ({ revision, expectedPublishedRevision: expected, confirmOperationalApproval: true, approvalRef: 'LAB-private-publish' });

async function confirm(h: Harness, revision: string, draft: DraftEnvelope) {
  expect((await h.call(act(revision, 'media-review'), 'PUT', approvedMedia, null)).status).toBe(200);
  expect((await h.call(act(revision, 'control-review'), 'PUT', fieldCheck(draft), null)).status).toBe(200);
  const checked = await h.call(act(revision, 'validate'), 'POST', {});
  const json = await checked.json();
  expect(json, JSON.stringify(json)).toMatchObject({ publicationReady: true, mediaReady: true, controlReady: true });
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
    expect((await h.call(act(rev, 'media-review'), 'PUT', approvedMedia, null, { role: 'editor' })).status).toBe(403);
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

  it.each(['rights', 'bad-hash', 'missing-photo', 'malformed'] as const)('실패한 초안 저장에서 기존 포인터를 보존합니다 · %s', async scenario => {
    const h = setup();
    const first = await save(h);
    const corrupted = scenario === 'malformed' ? Uint8Array.of(0, 1) : fixture((d, files) => {
      const asset = d.data.assets[0]!;
      if (scenario === 'rights') asset.usageApproval = { status: 'pending', evidenceRef: null };
      if (scenario === 'bad-hash') asset.contentHash = '0'.repeat(64);
      if (scenario === 'missing-photo') delete files[d.data.assets.find(a => a.kind === 'guidePhoto')!.path];
    }).zip;
    expect((await h.call(admin + 'draft', 'PUT', corrupted, first)).status).toBe(422);
    expect(await h.call(admin + 'current').then(r => r.json())).toMatchObject({ revision: first });
  });

  it('준비 미완료, CF 게시 스위치 및 비공개 근거 코드가 있는 공개 후보를 차단합니다', async () => {
    const h = setup();
    const wrong = fixture(d => { d.data.nodes[0]!.verification = { status: 'unverified', evidence: null }; });
    const rev = await save(h, wrong.zip);
    const validation = await h.call(act(rev, 'validate'), 'POST', {});
    expect(await validation.json()).toMatchObject({ publicationReady: false });
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null))).status).toBe(409);
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null), undefined, { configuration: { ...h.env, STATION_PUBLISH_ENABLED: 'false' } })).status).toBe(403);
    const h2 = setup();
    const privateData = fixture(d => { d.data.floors[0]!.scaleEvidenceRef = 'private link to an original drawing'; });
    const second = await save(h2, privateData.zip);
    expect((await h2.call(act(second, 'media-review'), 'PUT', approvedMedia, null)).status).toBe(422);
  });

  it('누락·중복·기한 초과 통행 확인과 확인되지 않은 미디어를 거부합니다', async () => {
    const h = setup();
    const { draft, zip } = fixture();
    const rev = await save(h, zip);
    const proof = fieldCheck(draft);
    for (const bad of [{ ...proof, edges: [] }, { ...proof, edges: proof.edges.map(() => proof.edges[0]) },
      { ...proof, validUntil: '2026-12-09T04:00:00.000Z' }, { ...proof, observedAt: '2026-12-09T01:01:00.000Z' }]) {
      expect((await h.call(act(rev, 'control-review'), 'PUT', bad, null)).status).toBe(422);
    }
    expect((await h.call(act(rev, 'media-review'), 'PUT', { ...approvedMedia, browserDecoded: false }, null)).status).toBe(422);
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null))).status).toBe(409);
  });

  it('실제 loader 호환 문서, 무인증 공개, 승인 정보 격리와 오래된 통행 확인의 안내 차단을 확인합니다', async () => {
    const h = setup();
    const { draft, zip } = fixture();
    const rev = await save(h, zip);
    await confirm(h, rev, draft);
    expect((await h.call(act(rev, 'publish'), 'POST', approval(rev, null))).status).toBe(201);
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
    for (const internal of ['LAB-private-actor', 'LAB-private-holder', 'LAB-private-publish']) expect(Buffer.from(document).toString()).not.toContain(internal);
    const files: PackageFile[] = [];
    for (const asset of draft.data.assets) {
      const reply = await h.call(publicPath(rev, `assets/${asset.id}`), 'GET', undefined, undefined, { role: 'none' });
      expect(reply.status).toBe(200);
      const bytes = new Uint8Array(await reply.arrayBuffer());
      files.push({ path: asset.path, mimeType: asset.mimeType, contentHash: await sha256(bytes), byteLength: bytes.byteLength });
    }
    const checked = validatePublishedDataset(JSON.parse(Buffer.from(document).toString()), files);
    expect(checked.ok).toBe(true);
    for (const path of [publicPath(rev, 'package'), publicPath(rev, 'media-review'), publicPath(rev, 'approval')]) {
      expect((await h.call(path, 'GET', undefined, undefined, { role: 'none' })).status).toBe(404);
    }
    const control = await h.call(publicPath(rev, 'control')).then(r => r.json());
    expect(control).toEqual({ status: 'fresh', closedEdgeIds: [draft.data.edges[0]!.id] });
    h.setNow('2026-12-09T03:00:00.000Z');
    expect(await h.call(publicPath(rev, 'control')).then(r => r.json())).toEqual({ status: 'unavailable' });
    if (checked.ok) {
      const dataset = checked.value.dataset;
      const query = { stationId: 'LAB', publicationVersion: rev, origin: { kind: 'qr' as const, qrId: 'LAB-QR001' },
        destinationId: 'LAB-D001', profile: 'shortest' as const };
      const routing = { purpose: 'operational', publicationTrusted: true, engineVersion: dataset.engineVersion } as const;
      expect(findRoute(dataset, query, { ...routing, closure: { status: 'fresh', closedEdgeIds: [] } }).ok).toBe(true);
      expect(findRoute(dataset, query, { ...routing, closure: control })).toMatchObject({ ok: false, error: { code: 'no-route' } });
      expect(findRoute(dataset, query, { ...routing, closure: { status: 'unavailable' } }))
        .toMatchObject({ ok: false, error: { code: 'closure-status-unavailable' } });
    }
    h.setNow('2026-12-09T05:00:00.000Z');
    expect((await h.call(publicPath(rev, 'assets/LAB-A101'))).status).toBe(404);
  });

  it('게시 실패·충돌 후 기존 공개본을 보존하고 검증된 이전 revision을 복구합니다', async () => {
    const h = setup();
    const firstFixture = fixture();
    const first = await save(h, firstFixture.zip);
    await confirm(h, first, firstFixture.draft);
    expect((await h.call(act(first, 'publish'), 'POST', approval(first, null))).status).toBe(201);
    const secondFixture = fixture(d => { d.revision = 'LAB-second'; });
    const second = await save(h, secondFixture.zip, first);
    await confirm(h, second, secondFixture.draft);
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
    const mediaReceipt = await h.call(act(first, 'media-review')).then(r => r.json()) as { etag: string };
    expect((await h.call(act(first, 'media-review'), 'PUT', { revoke: true, evidenceRef: 'LAB-withdrawn' }, null)).status).toBe(409);
    expect((await h.call(act(first, 'media-review'), 'PUT', { revoke: true, evidenceRef: 'LAB-withdrawn' }, mediaReceipt.etag)).status).toBe(200);
    expect((await h.call(visitor + 'current')).status).toBe(404);
    expect((await h.call(publicPath(first, 'assets/LAB-A101'))).status).toBe(404);
  });

  it('같은 revision을 동시에 게시하거나 재요청해도 공개 포인터는 최초 한 번만 확정합니다', async () => {
    const h = setup();
    const sample = fixture();
    const revision = await save(h, sample.zip);
    await confirm(h, revision, sample.draft);
    const send = () => h.call(act(revision, 'publish'), 'POST', approval(revision, null));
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

  it('게시 revision의 통행 변경과 철회만 로그인 없는 조회에 반영합니다', async () => {
    const h = setup();
    const { draft, zip } = fixture();
    const revision = await save(h, zip);
    await confirm(h, revision, draft);
    expect((await h.call(act(revision, 'publish'), 'POST', approval(revision, null))).status).toBe(201);

    const readControl = (rev: string) => h.call(publicPath(rev, 'control'), 'GET', undefined, undefined,
      { role: 'none', origin: visitorOrigin });
    const initial = await readControl(revision);
    expect(initial.headers.get('Cache-Control')).toBe('no-store');
    expect(await initial.json()).toEqual({ status: 'fresh', closedEdgeIds: [draft.data.edges[0]!.id] });

    const checkPath = act(revision, 'control-review');
    const { etag } = await h.call(checkPath).then(r => r.json()) as { etag: string };
    const updated = fieldCheck(draft);
    const restricted = updated.edges[1]!;
    updated.edges = updated.edges.map(edge => ({ ...edge, status: edge.id === restricted.id ? 'closed' : 'open' }));
    expect((await h.call(checkPath, 'PUT', updated, etag, { role: 'none' })).status).toBe(401);
    expect((await h.call(checkPath, 'PUT', updated, etag, { role: 'editor' })).status).toBe(403);
    const changed = await h.call(checkPath, 'PUT', updated, etag);
    expect(changed.status).toBe(200);
    expect(await readControl(revision).then(r => r.json())).toEqual({ status: 'fresh', closedEdgeIds: [restricted.id] });

    const next = fixture(d => { d.revision = 'LAB-unpublished-control'; });
    const nextRevision = await save(h, next.zip, revision);
    await confirm(h, nextRevision, next.draft);
    expect((await readControl(nextRevision)).status).toBe(404);

    const revoked = { revoke: true, evidenceRef: 'LAB-control-withdrawn' };
    expect((await h.call(checkPath, 'PUT', revoked, etag)).status).toBe(409);
    const { etag: newEtag } = await changed.json() as { etag: string };
    expect((await h.call(checkPath, 'PUT', revoked, newEtag)).status).toBe(200);
    expect(await readControl(revision).then(r => r.json())).toEqual({ status: 'unavailable' });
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

it('로컬 검증 기록은 현재 자료 revision에 결합되며 승인 근거를 임의 생성하지 않습니다', () => {
  const draft = fixture().draft;
  const ws = { draft, files: new Map<string, Blob>(), meta: emptyMeta() };
  const asset = draft.data.assets[0]!;
  const proof = { reference: 'LAB-reviewed', verifiedAt: '2026-12-09T00:00:00Z', mediaApproval: 'LAB-approved', eligible: true };
  expect(recordReview(ws, `asset:${asset.id}`, 'outdated', proof, new Date(clock)).ok).toBe(false);
  expect(recordReview(ws, `asset:${asset.id}`, asset.revision, { ...proof, reference: 'scan private document' }, new Date(clock)).ok).toBe(false);
  const checked = recordReview(ws, `asset:${asset.id}`, asset.revision, proof, new Date(clock));
  expect(checked.ok).toBe(true);
  if (!checked.ok) return;
  expect(checked.value.draft.revision).not.toBe(draft.revision);
  expect(checked.value.draft.data.assets[0]).toMatchObject({
    revision: asset.revision, usageApproval: { status: 'approved', evidenceRef: 'LAB-approved' },
    verification: { status: 'verified', evidence: { revision: asset.revision, reference: 'LAB-reviewed' } },
  });
});

it.each([
  { kind: 'QR', suffix: 'qr', expected: '위치 설명 영어' },
  { kind: '목적지', suffix: 'destination', expected: '목적지 설명 영어' },
])('$kind 필수 설명 공백은 초안 저장과 검증 기록을 구분합니다', ({ suffix, expected }) => {
  const draft = fixture().draft;
  const row = suffix === 'qr' ? draft.data.qrLocations[0]! : draft.data.destinations[0]!;
  row.description.en = '   ';
  const ws = { draft, files: new Map<string, Blob>(), meta: emptyMeta() };
  const proof = { reference: 'LAB-reviewed', verifiedAt: '2026-12-09T00:00:00Z', mediaApproval: null, eligible: false };
  expect(recordReview(ws, `${suffix}:${row.id}`, row.revision, proof, new Date(clock)))
    .toMatchObject({ ok: false, message: expect.stringContaining(expected) });
  expect(row.description.en).toBe('   ');
  row.description.en = 'Synthetic verified description';
  expect(recordReview(ws, `${suffix}:${row.id}`, row.revision, proof, new Date(clock)).ok).toBe(true);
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
    expect((await h.call(endpoint + 'media-review', 'PUT', approvedMedia, null)).status).toBe(200);
    const observed = fieldCheck(candidate.draft);
    expect((await h.call(endpoint + 'control-review', 'PUT', { ...observed,
      edges: observed.edges.map(edge => ({ ...edge, status: 'open' })) }, null)).status).toBe(200);
    return { endpoint, revision, candidate };
  }

  it('별도 승인·포인터·만료를 적용하고 누락/추정 비용을 소비해도 미터값을 반환하지 않습니다', async () => {
    const h = setup(true);
    const { revision, endpoint, candidate } = await prepare(h);
    expect((await h.call(pilotPublic + 'current')).status).toBe(404);
    expect((await h.call(endpoint + 'publish', 'POST', approval(revision, null), undefined, { role: 'editor' })).status).toBe(403);
    const validation = await h.call(endpoint + 'validate', 'POST', {}).then(r => r.json());
    expect(validation, JSON.stringify(validation)).toMatchObject({ publicationReady: true, pathsReady: true, pixelReady: true });
    expect((await h.call(endpoint + 'publish', 'POST', approval(revision, null))).status).toBe(201);
    expect((await h.call('/api/stations/DJN/current')).status).toBe(404);
    expect((await h.call('/api/admin/stations/DJN/current')).status).toBe(404);
    const base = pilotPublic + `revisions/${revision}/`;
    expect(await h.call(base + 'manifest').then(r => r.json())).toMatchObject({ pilotUntil: '2026-12-09T01:45:00.000Z' });
    const published: unknown = await h.call(base + 'station').then(r => r.json());
    const files = candidate.draft.data.assets.map(({ path, contentHash, byteLength, mimeType }) => ({ path, contentHash, byteLength, mimeType }));
    expect(validatePublishedDataset(published, files).ok).toBe(false);
    const accepted = validateDjnPilotPublished(published, files);
    if (!accepted.ok) throw Error(JSON.stringify(accepted));
    const query = { stationId: 'DJN', publicationVersion: revision, origin: { kind: 'qr' as const, qrId: 'DJN-QR001' }, destinationId: 'DJN-D001', profile: 'shortest' as const };
    const context = { purpose: 'operational' as const, engineVersion: DJN_PILOT_ENGINE, publicationTrusted: true as const,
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

  // 2026-12-10 운영 결정: 시험 통행 확인은 입력 만료로 강제 만료하지 않으므로 입력 만료 연장·차단 추가는 바로 반영하고,
  // 차단 해제(closed→open)만 전 구간 재확인을 요구하도록 기대값을 바꿉니다. 미디어 해시 검사는 그대로입니다.
  it('기존 미디어가 현재 공개 자산을 같은 해시로 모두 보장해야 하며 통행 차단 해제는 전 구간 재확인을 요구합니다', async () => {
    const h = setup(true);
    const { endpoint, revision, candidate } = await prepare(h);
    const mediaKey = `${releaseRoot('DJN')}/pilot/operations/${revision}/media.json`;
    const entry = h.bucket.entries.get(mediaKey)!;
    const parsed = JSON.parse(new TextDecoder().decode(entry.bytes));
    const modified = { ...parsed, assets: parsed.assets.slice(1) };
    h.bucket.entries.set(mediaKey, { ...entry, bytes: jsonBytes(modified) });
    expect(await h.call(endpoint + 'validate', 'POST', {}).then(r => r.json())).toMatchObject({ mediaReady: false });
    h.bucket.entries.set(mediaKey, entry);
    expect(await h.call(endpoint + 'validate', 'POST', {}).then(r => r.json())).toMatchObject({ mediaReady: true });
    const control = await h.call(endpoint + 'control-review').then(r => r.json()) as { etag: string };
    const review = fieldCheck(candidate.draft);
    const extended = await h.call(endpoint + 'control-review', 'PUT', { ...review, validUntil: '2026-12-09T02:01:00.000Z' }, control.etag);
    expect(extended.status).toBe(200);
    const { etag } = await extended.json() as { etag: string };
    const reopen = { ...review, edges: review.edges.map(edge => ({ ...edge, status: 'open' })) };
    const rejected = await h.call(endpoint + 'control-review', 'PUT', reopen, etag);
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toMatchObject({ errorCode: 'control-reconfirmation-required' });
    expect((await h.call(endpoint + 'control-review', 'PUT', { ...reopen, reconfirmedAll: true }, etag)).status).toBe(200);
  });

  it('시험 통행 확인은 입력 만료가 아니라 관찰 시각 기준 최대 유효 시간과 시험 종료로만 만료하고 차단 목록은 그대로 공급합니다', async () => {
    const h = setup(true);
    h.env.STATION_DJN_PILOT_UNTIL = '2026-12-09T06:00:00.000Z';
    const { endpoint, revision, candidate } = await prepare(h);
    const control = await h.call(endpoint + 'control-review').then(r => r.json()) as { etag: string };
    const closedId = candidate.draft.data.edges.at(-1)!.id;
    const short = { ...fieldCheck(candidate.draft), validUntil: '2026-12-09T01:20:00.000Z',
      edges: candidate.draft.data.edges.map(edge => ({ id: edge.id, status: edge.id === closedId ? 'closed' : 'open' })) };
    expect((await h.call(endpoint + 'control-review', 'PUT', short, control.etag)).status).toBe(200);
    expect((await h.call(endpoint + 'publish', 'POST', approval(revision, null))).status).toBe(201);
    const readControl = () => h.call(pilotPublic + `revisions/${revision}/control`).then(r => r.json());
    h.setNow('2026-12-09T02:00:00.000Z'); // 입력 만료(01:20) 이후, 관찰(00:50) 후 70분
    expect(await readControl()).toEqual({ status: 'fresh', closedEdgeIds: [closedId] });
    h.setNow('2026-12-09T02:21:00.000Z'); // 관찰 후 91분 > STATION_CONTROL_MAX_MINUTES(90)
    expect(await readControl()).toEqual({ status: 'unavailable' });
  });

  it('연결 단절과 승인 스위치 누락을 각각 차단하고 기존 포인터를 건드리지 않습니다', async () => {
    const h = setup(true);
    const broken = djnPilotFixture();
    broken.draft.data.edges.filter(e => e.fromNodeId === broken.draft.data.qrLocations[0]!.nodeId).forEach(e => { e.status = 'closed'; });
    broken.zip = zipSync({ 'station.json': jsonBytes(broken.draft), ...broken.files });
    const { revision, endpoint } = await prepare(h, broken);
    expect(await h.call(endpoint + 'validate', 'POST', {}).then(r => r.json())).toMatchObject({ publicationReady: false, pathsReady: false });
    expect((await h.call(endpoint + 'publish', 'POST', approval(revision, null))).status).toBe(409);
    h.env.STATION_DJN_PILOT_PUBLISH_ENABLED = 'false';
    expect((await h.call(endpoint + 'publish', 'POST', approval(revision, null))).status).toBe(403);
    expect((await h.call(pilotPublic + 'current')).status).toBe(404);
  });
});
