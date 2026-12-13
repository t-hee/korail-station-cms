import { describe, expect, it } from 'vitest';
import type { DraftEnvelope } from '../../src/contract';
import { ADMIN_INPUT_AT, adminMeasured, managedFixture, releaseFixture } from '../fixtures/releaseFixture';
import { seedRegularPublication } from '../fixtures/pilotSeed';
import { bumpRevision } from '../../src/domain/revision';
import { act, anonymous, publicPath, save, setup, storedText, visitor, type Harness } from '../fixtures/releaseHarness';
import { releaseRoot } from '../../server/cloud/release';
import { findManagedRoute, validatePublishedDataset, type PackageFile } from '../../vendor/mobile-station/packages/station-core/src/index.ts';
import { sha256 } from '../../vendor/mobile-station/src/cloud/protocol.ts';

// 5-E: 공개 사본 정리와 신뢰 거리. 합성 자료만 쓰며 실제 도면·근거 문자열을 넣지 않습니다.
const VERSION = 'cms-publish-confirmation-1';
const body = (revision: string, expected: string | null, media: string[] = []) =>
  ({ revision, expectedPublishedRevision: expected, confirmOperationalApproval: true, confirmation: { version: VERSION, media } });
type Check = { publicationReady: boolean; mediaToConfirm: { key: string }[]; contentHash: string; publicCopyReady: boolean;
  publicCopyLeaks: { path: string; reason: string }[]; untrustedDistanceEdgeIds: string[]; existingPublication: boolean; mediaUnrecordedApproval: string[] };

/** 기존 운영본(585b62a)이 정규 게시로 남긴 cloud-1 공개본을 서버 저장소에 미리 둡니다(6-A 신뢰 기준). */
async function seedLegacy(h: Harness, legacy: ReturnType<typeof releaseFixture>) {
  const revision = await sha256(new TextEncoder().encode('LAB-legacy-cloud-1'));
  await seedRegularPublication(h.bucket, 'LAB', legacy.draft, legacy.files, revision, '2026-12-01T00:00:00.000Z');
  return revision;
}

async function publish(h: Harness, revision: string, draft: DraftEnvelope, expected: string | null = null) {
  const saved = await h.call(act(revision, 'passage')).then(r => r.json()) as { etag: string | null };
  if (!saved.etag) expect((await h.call(act(revision, 'passage'), 'PUT', { edges: draft.data.edges.map(edge => ({ id: edge.id, status: 'open' })) }, null)).status).toBe(200);
  const checked = await h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json()) as Check;
  expect(checked.publicationReady, JSON.stringify(checked)).toBe(true);
  const result = await h.call(act(revision, 'publish'), 'POST', body(revision, expected, checked.mediaToConfirm.map(item => item.key)));
  expect(result.status, await result.clone().text()).toBe(201);
  return checked;
}

async function readPublished(h: Harness, revision: string) {
  const bytes = new Uint8Array(await (await h.call(publicPath(revision, 'station'), 'GET', undefined, undefined, anonymous)).arrayBuffer());
  const document = JSON.parse(Buffer.from(bytes).toString()) as { engineVersion: string; contentHash: string; data: DraftEnvelope['data'] };
  const files: PackageFile[] = [];
  for (const asset of document.data.assets) {
    const reply = new Uint8Array(await (await h.call(publicPath(revision, `assets/${asset.id}`), 'GET', undefined, undefined, anonymous)).arrayBuffer());
    files.push({ path: asset.path, mimeType: asset.mimeType, contentHash: await sha256(reply), byteLength: reply.byteLength });
  }
  const checked = validatePublishedDataset(document, files);
  if (!checked.ok) throw Error(JSON.stringify(checked.error));
  return { bytes, text: Buffer.from(bytes).toString(), document, dataset: checked.value.dataset };
}

function route(dataset: Parameters<typeof findManagedRoute>[0], revision: string) {
  const result = findManagedRoute(dataset, { stationId: 'LAB', publicationVersion: revision, origin: { kind: 'qr', qrId: 'LAB-QR001' }, destinationId: 'LAB-D001', profile: 'shortest' },
    { purpose: 'operational', engineVersion: 'station-core-1.1-cms-managed-1', publicationTrusted: true, closure: { status: 'fresh', closedEdgeIds: [] } });
  if (!result.ok) throw Error(JSON.stringify(result.error));
  return result.value;
}

/** 형식만 CMS 입력 기록 참조처럼 맞춘 문자열입니다(6-A에서 신뢰하지 않아야 하는 값). */
const inputRef = (kind: 'distance' | 'scale', target: string, rev = 'r2') => `cms-input.${kind}.${target}.${rev}.20261209T000000Z`;
const measuredEverywhere = (d: DraftEnvelope) => adminMeasured(d);

describe('5-E 공개 사본과 신뢰 거리', () => {
  it('기존 공개본에서 검증된 실측 거리는 불투명 토큰으로 바꿔 m 단위로 남기고 원래 근거·축척·승인 문자열을 공개하지 않습니다', async () => {
    const h = setup();
    const legacy = releaseFixture();
    const before = await seedLegacy(h, legacy);
    const revision = await save(h, legacy.zip);
    const checked = await publish(h, revision, legacy.draft, before);
    // 서버의 기존 공개본과 ID·revision·파일 해시가 같은 승인 사진은 다시 묻지 않습니다.
    expect(checked).toMatchObject({ mediaToConfirm: [], mediaUnrecordedApproval: [], untrustedDistanceEdgeIds: [] });
    const { text, document, dataset } = await readPublished(h, revision);
    for (const internal of ['LAB-survey', 'LAB-field-check', 'LAB-rights-', 'LAB-scale-reference', 'LAB-time']) expect(text).not.toContain(internal);
    expect(document.data.floors.every(floor => floor.metersPerUnit === null && floor.scaleEvidenceRef === null)).toBe(true);
    expect(document.data.edges.every(edge => edge.distanceMeters !== null && /^cms-[a-f0-9]{32}$/.test(edge.distanceMeters.evidenceRef!))).toBe(true);
    expect(document.data.assets.every(asset => asset.usageApproval.status === 'approved' && /^cms-[a-f0-9]{32}$/.test(asset.usageApproval.evidenceRef!))).toBe(true);
    expect(route(dataset, revision).cost).toMatchObject({ unit: 'm' });
    const manifest = await h.call(publicPath(revision, 'manifest')).then(r => r.text());
    for (const internal of ['LAB-survey', 'LAB-private-actor', 'operations/', 'draft/']) expect(manifest).not.toContain(internal);
  });

  it('CMS 실측·축척 입력 기록이 있는 거리는 m 단위로 남고 토큰이 서버 입력 기록과 감사 기록으로 이어집니다', async () => {
    const h = setup();
    const measured = managedFixture(measuredEverywhere);
    const revision = await save(h, measured.zip);
    await publish(h, revision, measured.draft);
    const { text, document, dataset } = await readPublished(h, revision);
    expect(text).not.toContain('cms-input.');
    expect(route(dataset, revision).cost).toMatchObject({ unit: 'm' });
    const audit = storedText(h, key => key.includes('/audit/')).map(item => JSON.parse(item.text) as { kind?: string; internalReferences?: { token: string; field: string; original: string }[] })
      .find(entry => entry.kind === 'publication')!;
    const edge = document.data.edges.find(row => row.distanceMeters?.source === 'survey')!;
    const link = audit.internalReferences!.find(item => item.token === edge.distanceMeters!.evidenceRef)!;
    const original = measured.draft.data.edges.find(row => row.id === edge.id)!.distanceMeters!.evidenceRef;
    expect(original).toMatch(new RegExp(`^cms-input\\.distance\\.${edge.id}\\.`));
    expect(link).toMatchObject({ field: `edges/${edge.id}/distanceMeters`, original });
    const records = storedText(h, key => key.startsWith(`${releaseRoot('LAB')}/operations/inputs/`)).map(item => JSON.parse(item.text) as { ref: string });
    expect(records.map(item => item.ref)).toContain(link.original);
  });

  it.each([
    ['근거를 확인할 수 없는 실측값', (d: DraftEnvelope) => { for (const edge of d.data.edges) edge.distanceMeters = { value: 5, source: 'survey', evidenceRef: 'free text measurement note' }; }],
    ['다른 구간의 입력 참조를 옮겨 붙인 값', (d: DraftEnvelope) => { measuredEverywhere(d); const e = d.data.edges.find(row => row.distanceMeters?.source === 'survey')!; e.distanceMeters = { value: 7.5, source: 'survey', evidenceRef: inputRef('distance', 'LAB-E999') }; }],
    ['형식만 맞춘 입력 참조(대상 revision을 올리지 않음)', (d: DraftEnvelope) => { for (const edge of d.data.edges) edge.distanceMeters = { value: 7.5, source: 'survey', evidenceRef: inputRef('distance', edge.id, `${edge.revision}9`) }; }],
    ['입력 시각이 서버 시각보다 앞선 참조', (d: DraftEnvelope) => adminMeasured(d, new Date('2026-12-10T00:00:00.000Z'))],
    ['ZIP에만 검증 상태를 적은 기존 형식 근거', (d: DraftEnvelope) => { for (const edge of d.data.edges) { edge.distanceMeters = { value: 5, source: 'survey', evidenceRef: 'LAB-survey-note' };
      edge.verification = { status: 'verified', evidence: { reference: 'LAB-field-check', verifiedAt: '2026-12-09T00:00:00Z', revision: edge.revision } }; } }],
    ['추정값', (d: DraftEnvelope) => { for (const edge of d.data.edges) edge.distanceMeters = { value: 5, source: 'estimate', evidenceRef: 'estimate' }; }],
    ['일부만 있는 거리', (d: DraftEnvelope) => { measuredEverywhere(d); d.data.edges[0]!.distanceMeters = null; }],
    ['거리 없음', () => undefined],
  ] as const)('%s은 공개하지 않고 문서 전체를 무단위로 둡니다', async (_name, edit) => {
    const h = setup();
    const candidate = managedFixture(edit);
    const revision = await save(h, candidate.zip);
    const checked = await publish(h, revision, candidate.draft);
    expect(checked.untrustedDistanceEdgeIds.length).toBeGreaterThan(0);
    const { dataset, text } = await readPublished(h, revision);
    expect(route(dataset, revision).cost).toBeNull();
    for (const internal of ['free text measurement note', 'cms-input.', 'LAB-survey-note']) expect(text).not.toContain(internal);
  });

  it('초안 ZIP에만 적힌 승인·검증 상태는 이전 이력으로 보지 않습니다: 사진은 최종 확인에 넣고 거리는 무단위로 둡니다', async () => {
    const h = setup();
    const legacy = releaseFixture();
    const revision = await save(h, legacy.zip);
    const checked = await publish(h, revision, legacy.draft);
    expect(checked.mediaToConfirm.map(item => item.key).sort()).toEqual(legacy.draft.data.assets.map(a => `${a.id}:${a.revision}:${a.contentHash}`).sort());
    expect(checked.mediaUnrecordedApproval.sort()).toEqual(legacy.draft.data.assets.map(a => a.id).sort());
    expect(checked.untrustedDistanceEdgeIds.length).toBeGreaterThan(0);
    const { dataset } = await readPublished(h, revision);
    expect(route(dataset, revision).cost).toBeNull();
    // 최종 확인 뒤에는 같은 사진을 다시 묻지 않습니다(ID·revision·파일 해시에 묶인 서버 확인 기록).
    expect(await h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json())).toMatchObject({ mediaToConfirm: [], mediaUnrecordedApproval: [] });
  });

  it('서버에 기록된 입력 참조라도 값만 바꾸면 신뢰하지 않고, 정상 입력으로 다시 넣으면 신뢰합니다', async () => {
    const h = setup();
    const first = managedFixture(measuredEverywhere);
    const one = await save(h, first.zip);
    const target = first.draft.data.edges.find(edge => edge.distanceMeters?.source === 'survey')!;
    const tampered = managedFixture(d => {
      d.data = structuredClone(first.draft.data);
      const edge = d.data.edges.find(row => row.id === target.id)!;
      edge.distanceMeters = { ...edge.distanceMeters!, value: 99 };
      edge.revision = bumpRevision(edge.revision);
    });
    const two = await save(h, tampered.zip, one);
    expect((await publish(h, two, tampered.draft)).untrustedDistanceEdgeIds).toEqual([target.id]);
    expect(route((await readPublished(h, two)).dataset, two).cost).toBeNull();
    const retyped = managedFixture(d => {
      d.data = structuredClone(tampered.draft.data);
      d.revision = 'LAB-stage6-retyped';
      const edge = d.data.edges.find(row => row.id === target.id)!;
      edge.distanceMeters = null;
      adminMeasured(d, new Date(ADMIN_INPUT_AT.getTime() + 60_000), 8.25);
    });
    const three = await save(h, retyped.zip, two);
    const checked = await publish(h, three, retyped.draft, two);
    expect(checked.untrustedDistanceEdgeIds).toEqual([]);
    expect(route((await readPublished(h, three)).dataset, three).cost).toMatchObject({ unit: 'm' });
  });

  it.each([
    ['음수 거리', -5], ['0 거리', 0], ['소수 넷째 자리 거리', 1.2345], ['안전 정수를 넘는 거리', 1e16],
  ] as const)('잘못된 거리 값(%s)은 계약 검사에서 초안 저장을 거부하고 아무것도 기록하지 않습니다', async (_name, value) => {
    const h = setup();
    const candidate = managedFixture(d => { adminMeasured(d); const edge = d.data.edges.find(row => row.distanceMeters?.source === 'survey')!; edge.distanceMeters = { ...edge.distanceMeters!, value }; });
    const result = await h.call('/api/admin/stations/LAB/draft', 'PUT', candidate.zip, null);
    expect(result.status).toBe(422);
    expect(await result.json()).toEqual({ errorCode: 'invalid-draft-or-assets' });
    expect(h.bucket.writes).toBe(0);
  });

  it('원래 내부 근거 참조나 입력 기록 참조를 공개 문구에 옮겨 적으면 게시하지 않습니다', async () => {
    const h = setup();
    const before = releaseFixture();
    const anchor = await seedLegacy(h, before);
    const leaky = releaseFixture(d => { d.data.destinations[0]!.description.ko = '안내 참고 LAB-survey'; });
    const revision = await save(h, leaky.zip);
    expect((await h.call(act(revision, 'passage'), 'PUT', { edges: leaky.draft.data.edges.map(edge => ({ id: edge.id, status: 'open' })) }, null)).status).toBe(200);
    const checked = await h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json()) as Check;
    expect(checked).toMatchObject({ publicationReady: false, publicCopyReady: false });
    expect(checked.publicCopyLeaks).toEqual([{ path: '/data/destinations/0/description/ko', reason: '원래 내부 근거 참조' }]);
    const input = managedFixture(d => { adminMeasured(d); d.data.destinations[0]!.description.en = d.data.edges.find(e => e.distanceMeters?.source === 'survey')!.distanceMeters!.evidenceRef!; });
    const h2 = setup();
    const rev2 = await save(h2, input.zip);
    expect((await h2.call(act(rev2, 'passage'), 'PUT', { edges: input.draft.data.edges.map(edge => ({ id: edge.id, status: 'open' })) }, null)).status).toBe(200);
    const second = await h2.call(act(rev2, 'validate'), 'POST', {}).then(r => r.json()) as Check;
    expect(second.publicationReady).toBe(false);
    expect(second.publicCopyLeaks.map(leak => leak.path)).toEqual(['/data/destinations/0/description/en']);
    expect(anchor).toMatch(/^[a-f0-9]{64}$/);
  });

  it('공개 문구에 내부 도면 번호처럼 보이는 문자열이 있으면 원인과 위치를 보여 주고 게시하지 않습니다', async () => {
    const h = setup();
    const leaky = managedFixture(d => { d.data.destinations[0]!.description.ko = '합성 도면 Z1234567-001 기준 위치'; });
    const revision = await save(h, leaky.zip);
    expect((await h.call(act(revision, 'passage'), 'PUT', { edges: leaky.draft.data.edges.map(edge => ({ id: edge.id, status: 'open' })) }, null)).status).toBe(200);
    const checked = await h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json()) as Check;
    expect(checked).toMatchObject({ publicationReady: false, publicCopyReady: false });
    expect(checked.publicCopyLeaks).toEqual([{ path: '/data/destinations/0/description/ko', reason: '내부 도면 번호처럼 보이는 문자열' }]);
    const failed = await h.call(act(revision, 'publish'), 'POST', body(revision, null, checked.mediaToConfirm.map(item => item.key)));
    expect(failed.status).toBe(409);
    // 오류 응답에는 오류 코드만 있습니다.
    expect(await failed.json()).toEqual({ errorCode: 'publication-not-ready' });
  });

  it('기존 축척 근거 문자열은 공개 사본에서 지우고 초안은 그대로 둡니다', async () => {
    const h = setup();
    const scaled = managedFixture(d => { d.data.floors[0]!.metersPerUnit = 0.1; d.data.floors[0]!.scaleEvidenceRef = 'Z7654321-002 synthetic plan comparison'; });
    const revision = await save(h, scaled.zip);
    await publish(h, revision, scaled.draft);
    const { text, document } = await readPublished(h, revision);
    expect(text).not.toContain('Z7654321');
    expect(document.data.floors[0]).toMatchObject({ metersPerUnit: null, scaleEvidenceRef: null });
    const draft = await h.call(act(revision, 'station')).then(r => r.json()) as DraftEnvelope;
    expect(draft.data.floors[0]).toMatchObject({ metersPerUnit: 0.1, scaleEvidenceRef: 'Z7654321-002 synthetic plan comparison' });
  });

  it('사전 검사와 게시의 내용 해시가 같고, 같은 revision 재게시·복구는 저장된 공개 문서와 자산을 바꾸지 않습니다', async () => {
    const h = setup();
    const first = managedFixture(measuredEverywhere);
    const one = await save(h, first.zip);
    const checked = await publish(h, one, first.draft);
    const published = await readPublished(h, one);
    expect(published.document.contentHash).toBe(checked.contentHash);
    const snapshot = new Map([...h.bucket.entries].filter(([key]) => key.includes(`/published/revisions/${one}/`)).map(([key, value]) => [key, value.etag]));
    expect(snapshot.size).toBeGreaterThan(2);
    const again = await h.call(act(one, 'validate'), 'POST', {}).then(r => r.json()) as Check;
    expect(again).toMatchObject({ existingPublication: true, contentHash: checked.contentHash });

    const second = managedFixture(d => { measuredEverywhere(d); d.revision = 'LAB-stage5-second'; d.data.station.name.ko = `${d.data.station.name.ko} 2`; d.data.station.revision = `${d.data.station.revision}-next`; });
    const two = await save(h, second.zip, one);
    await publish(h, two, second.draft, one);
    h.setNow('2026-12-09T03:00:00.000Z');
    const rollback = await h.call(act(one, 'rollback'), 'POST', body(one, two));
    expect(rollback.status, await rollback.clone().text()).toBe(201);
    expect(await h.call(visitor + 'current').then(r => r.json())).toMatchObject({ revision: one });
    const restored = await readPublished(h, one);
    expect(restored.bytes).toEqual(published.bytes);
    for (const [key, etag] of snapshot) expect(h.bucket.entries.get(key)?.etag).toBe(etag);
  });

  it('사진 파일을 바꾸면 새 revision이어야 저장되고, 이전 공개 revision의 사진 파일은 덮어쓰지 않습니다', async () => {
    const h = setup();
    const first = managedFixture();
    const one = await save(h, first.zip);
    await publish(h, one, first.draft);
    const asset = first.draft.data.assets[2]!;
    const oldKey = [...h.bucket.entries.keys()].find(key => key.includes(`/published/revisions/${one}/`) && key.endsWith(asset.path))!;
    const oldEtag = h.bucket.entries.get(oldKey)!.etag;
    const swap = (bump: boolean) => managedFixture((d, files) => {
      d.revision = bump ? 'LAB-stage5-optimized' : 'LAB-stage5-same-revision';
      const target = d.data.assets[2]!;
      const other = d.data.assets[3]!;
      files[target.path] = files[other.path]!;
      target.contentHash = other.contentHash;
      target.byteLength = other.byteLength;
      if (!bump) return;
      target.revision = `${target.revision}-next`;
      for (const edge of d.data.edges) if (edge.guide.photo?.assetId === target.id) {
        edge.guide = { ...edge.guide, photo: { ...edge.guide.photo, assetRevision: target.revision }, arrow: null, revision: `${edge.guide.revision}-next` };
      }
    });
    // 같은 revision에 다른 파일은 서버가 받지 않습니다(4-G의 revision 유지 방식이 5단계에서 바뀐 이유).
    const reused = await h.call('/api/admin/stations/LAB/draft', 'PUT', swap(false).zip, one);
    expect(await reused.json()).toEqual({ errorCode: 'invalid-record-revision' });
    const next = swap(true);
    const two = await save(h, next.zip, one);
    const checked = await publish(h, two, next.draft, one);
    expect(checked.mediaToConfirm.map(item => item.key)).toEqual([`${asset.id}:${asset.revision}-next:${first.draft.data.assets[3]!.contentHash}`]);
    expect(h.bucket.entries.get(oldKey)!.etag).toBe(oldEtag);
    const oldBytes = new Uint8Array(await (await h.call(publicPath(one, `assets/${asset.id}`))).arrayBuffer());
    expect(await sha256(oldBytes)).toBe(asset.contentHash);
  });
});
