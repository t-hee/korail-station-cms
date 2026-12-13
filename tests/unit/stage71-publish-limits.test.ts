import { describe, expect, it } from 'vitest';
import { managedFixture } from '../fixtures/releaseFixture';
import { grayPng, sha256Hex } from '../fixtures/syntheticPng';
import { act, admin, anonymous, clock, host, publicPath, save, setup, storedText, visitor, type Harness } from '../fixtures/releaseHarness';
import { PUBLISH_BODY_LIMIT, PUBLISH_BODY_RESERVE, createReleaseHandler, releaseRoot } from '../../server/cloud/release';
import { MOBILE_PIXEL_LIMIT, publicationPixels } from '../../server/cloud/pixels';
import { findingTitle, parseFindings } from '../../src/cloud/findingLabels';
import type { DraftEnvelope } from '../../src/contract';

// 7-1 후속: 게시 최종 확인 본문 한도와 정규 게시의 모바일 화소 한도(합성 LAB 자료, 메모리 저장소).
const VERSION = 'cms-publish-confirmation-1';
const root = releaseRoot('LAB');
type Asset = DraftEnvelope['data']['assets'][number];
type Check = {
  publicationReady: boolean; mediaToConfirm: { key: string }[];
  findings: { severity: string; code: string; target: { kind: string; id: string } | null; measure?: { value: number; limit: number; unit: string } }[];
  pixels: { total: number; limit: number; unverifiedAssetIds: string[] }; confirmationSize: { bytes: number; limit: number };
};

const sha = sha256Hex;

type Extra = { width: number; height: number; shade?: number; bytes?: Uint8Array; recorded?: { width: number; height: number } };
/** 관리자가 새로 넣은 사진처럼 사용 승인 대기(pending)인 합성 사진을 더합니다. 참조가 없어도 공개 자료에 들어갑니다. */
function withAssets(extras: readonly Extra[], edit?: (draft: DraftEnvelope, files: Record<string, Uint8Array>) => void) {
  return managedFixture((draft, files) => {
    extras.forEach((extra, index) => {
      const id = `LAB-A${1000 + index}`;
      const path = `assets/${id}.png`;
      const bytes = extra.bytes ?? grayPng(extra.width, extra.height, extra.shade ?? index % 256);
      files[path] = bytes;
      draft.data.assets.push({ id, kind: 'guidePhoto', path, mimeType: 'image/png', contentHash: sha(bytes), byteLength: bytes.byteLength,
        width: extra.recorded?.width ?? extra.width, height: extra.recorded?.height ?? extra.height, source: 'provided',
        usageApproval: { status: 'pending', evidenceRef: null }, revision: `${id}-r1`, developmentOnly: true,
        verification: { status: 'unverified', evidence: null } } as Asset);
    });
    edit?.(draft, files);
  });
}
/** 기본 합성 자료(15개 자산 중 사진 13장) + 1×1 사진으로 게시 최종 확인 대상을 정확히 count건으로 맞춥니다. */
const confirmations = (count: number, edit?: (draft: DraftEnvelope) => void) =>
  withAssets(Array.from({ length: count - 15 }, () => ({ width: 1, height: 1 })), edit);

const validate = (h: Harness, revision: string) => h.call(act(revision, 'validate'), 'POST', {}).then(r => r.json()) as Promise<Check>;
const publishBody = (revision: string, expected: string | null, media: readonly string[]) =>
  ({ revision, expectedPublishedRevision: expected, confirmOperationalApproval: true, confirmation: { version: VERSION, media } });
const snapshot = (h: Harness) => [...h.bucket.entries].map(([key, { etag }]) => `${key} ${etag}`).sort();
const ledger = (h: Harness) => storedText(h, key => key.includes('/operations/media-rights/'));
const current = (h: Harness) => h.call(visitor + 'current', 'GET', undefined, undefined, anonymous);
const rasterPixels = (draft: DraftEnvelope) => draft.data.assets.filter(asset => asset.mimeType !== 'image/svg+xml')
  .reduce((sum, asset) => sum + (asset.width ?? 0) * (asset.height ?? 0), 0);

/** 같은 저장소를 쓰는 두 번째 처리기로 원문 본문(공백 채움·잘린 JSON·스트림)을 보냅니다. */
function raw(h: Harness) {
  const handler = createReleaseHandler({ localHarness: true, now: () => new Date(clock), authenticate: async request => {
    const role = request.headers.get('X-Synthetic-Role');
    return role === 'none' ? null : { subject: 'LAB-private-actor', canWrite: role !== 'reader', canPublish: role === 'publisher' };
  } });
  return (path: string, body: BodyInit, headers: Record<string, string> = {}) => handler({ env: h.env, request: new Request(host + path, {
    method: 'POST', body, duplex: 'half',
    headers: { 'X-Synthetic-Role': 'publisher', Origin: host, 'X-Station-Intent': 'cloud-save', 'Content-Type': 'application/json', ...headers },
  } as RequestInit) });
}

describe('7-1 게시 최종 확인 본문 한도', () => {
  it('확인 89·97·98건과 앞으로 늘어날 600건을 관리자 확인 한 번으로 게시하고, 확인 기록을 건마다 남깁니다', async () => {
    for (const count of [89, 97, 98, 600]) {
      const h = setup();
      const revision = await save(h, confirmations(count).zip);
      const checked = await validate(h, revision);
      expect(checked.publicationReady, JSON.stringify(checked.findings.filter(f => f.severity === 'blocker'))).toBe(true);
      expect(checked.mediaToConfirm).toHaveLength(count);
      const body = publishBody(revision, null, checked.mediaToConfirm.map(item => item.key));
      const size = Buffer.byteLength(JSON.stringify(body));
      // 이전 한도(8KiB)로는 97건부터 이 요청이 400 invalid-json으로 거부됐습니다.
      if (count >= 97) expect(size).toBeGreaterThan(8192);
      expect(size).toBeLessThanOrEqual(PUBLISH_BODY_LIMIT);
      expect(checked.confirmationSize).toEqual({ bytes: Buffer.byteLength(JSON.stringify(body.confirmation.media)) + PUBLISH_BODY_RESERVE, limit: PUBLISH_BODY_LIMIT });
      const result = await h.call(act(revision, 'publish'), 'POST', body);
      expect(result.status, await result.clone().text()).toBe(201);
      expect(await current(h).then(r => r.json())).toMatchObject({ revision });
      const records = ledger(h).map(row => JSON.parse(row.text) as { key: string; confirmedBy: string; publicationRevision: string });
      expect(records.map(row => row.key).sort()).toEqual(body.confirmation.media.slice().sort());
      expect(records.every(row => row.confirmedBy === 'LAB-private-actor' && row.publicationRevision === revision)).toBe(true);
      const audit = storedText(h, key => key.includes(`/operations/${revision}/audit/`)).map(row => JSON.parse(row.text) as { kind?: string; confirmation?: { media: unknown[] } });
      expect(audit.find(row => row.kind === 'publication')?.confirmation?.media).toHaveLength(count);
    }
  }, 60_000);

  it('본문은 정확히 64KiB까지 받고 1바이트라도 넘으면 기존 규약대로 400 invalid-json입니다. 거부된 요청은 아무것도 바꾸지 않습니다', async () => {
    const h = setup();
    const revision = await save(h, confirmations(98).zip);
    const checked = await validate(h, revision);
    const text = JSON.stringify(publishBody(revision, null, checked.mediaToConfirm.map(item => item.key)));
    const padded = (bytes: number) => text + ' '.repeat(bytes - Buffer.byteLength(text));
    const send = raw(h);
    const before = snapshot(h);
    const over = await send(act(revision, 'publish'), padded(PUBLISH_BODY_LIMIT + 1));
    expect([over.status, await over.json()]).toEqual([400, { errorCode: 'invalid-json' }]);
    expect(snapshot(h)).toEqual(before);
    expect(ledger(h)).toEqual([]);
    expect((await current(h)).status).toBe(404);
    const exact = await send(act(revision, 'publish'), padded(PUBLISH_BODY_LIMIT));
    expect(exact.status, await exact.clone().text()).toBe(201);
    expect(ledger(h)).toHaveLength(98);
  });

  it('Content-Length가 없거나 실제와 달라도 실제로 받은 바이트로 한도를 지키고, 넘는 즉시 더 읽지 않습니다', async () => {
    const h = setup();
    const revision = await save(h, confirmations(98).zip);
    await validate(h, revision);
    const send = raw(h);
    const piece = new Uint8Array(8 * 1024).fill(32);
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= 1024 * 1024) { controller.close(); return; }
        pulled += piece.byteLength;
        controller.enqueue(piece);
      },
    }, { highWaterMark: 0 });
    const streamed = await send(act(revision, 'publish'), stream);
    expect([streamed.status, await streamed.json()]).toEqual([400, { errorCode: 'invalid-json' }]);
    expect(pulled).toBeLessThanOrEqual(PUBLISH_BODY_LIMIT + 2 * piece.byteLength);
    // 헤더가 작다고 말해도 실제 본문 크기로 판단합니다.
    const lying = await send(act(revision, 'publish'), ' '.repeat(PUBLISH_BODY_LIMIT + 10), { 'Content-Length': '100' });
    expect([lying.status, await lying.json()]).toEqual([400, { errorCode: 'invalid-json' }]);
    expect(ledger(h)).toEqual([]);
    expect((await current(h)).status).toBe(404);
  });

  it('비정상 JSON, 중복·누락·추가 확인, 다른 revision·해시의 확인은 게시하지 않고 기록도 남기지 않습니다', async () => {
    const h = setup();
    const revision = await save(h, confirmations(98).zip);
    const keys = (await validate(h, revision)).mediaToConfirm.map(item => item.key);
    const send = raw(h);
    const before = snapshot(h);
    const malformed = await send(act(revision, 'publish'), JSON.stringify(publishBody(revision, null, keys)).slice(0, -2));
    expect([malformed.status, await malformed.json()]).toEqual([400, { errorCode: 'invalid-json' }]);
    const notObject = await send(act(revision, 'publish'), JSON.stringify(keys));
    expect([notObject.status, await notObject.json()]).toEqual([400, { errorCode: 'invalid-json' }]);
    const [first = '', second = ''] = keys;
    const [id = '', assetRevision = '', hash = ''] = first.split(':');
    const cases: [string, readonly unknown[]][] = [
      ['중복', [first, ...keys.slice(1, -1), first]],
      ['중복 추가', [...keys, second]],
      ['누락', keys.slice(1)],
      ['다른 revision', [`${id}:${assetRevision.replace(/-r1$/, '-r2')}:${hash}`, ...keys.slice(1)]],
      ['다른 해시', [`${id}:${assetRevision}:${'0'.repeat(64)}`, ...keys.slice(1)]],
      ['없는 사진', [...keys.slice(1), 'LAB-A9999:LAB-A9999-r1:' + 'f'.repeat(64)]],
      ['문자열이 아닌 항목', [...keys.slice(1), 1]],
    ];
    for (const [name, media] of cases) {
      const result = await h.call(act(revision, 'publish'), 'POST', publishBody(revision, null, media as string[]));
      expect([name, result.status, await result.json()]).toEqual([name, 409, { errorCode: 'confirmation-outdated' }]);
    }
    const noVersion = await h.call(act(revision, 'publish'), 'POST', { ...publishBody(revision, null, keys), confirmation: { media: keys } });
    expect([noVersion.status, await noVersion.json()]).toEqual([400, { errorCode: 'confirmation-required' }]);
    const noApproval = await h.call(act(revision, 'publish'), 'POST', { ...publishBody(revision, null, keys), confirmOperationalApproval: false });
    expect([noApproval.status, await noApproval.json()]).toEqual([400, { errorCode: 'approval-required' }]);
    expect(snapshot(h)).toEqual(before);
    expect(ledger(h)).toEqual([]);
    expect((await current(h)).status).toBe(404);
  });

  it('게시 권한·쓰기 권한·출처·작업 표시가 없으면 본문 크기와 관계없이 거부합니다', async () => {
    const h = setup();
    const revision = await save(h, confirmations(98).zip);
    const keys = (await validate(h, revision)).mediaToConfirm.map(item => item.key);
    const big = JSON.stringify(publishBody(revision, null, keys)) + ' '.repeat(PUBLISH_BODY_LIMIT);
    const send = raw(h);
    const before = snapshot(h);
    const denied: [string, Record<string, string>, number, string][] = [
      ['로그인 없음', { 'X-Synthetic-Role': 'none' }, 401, 'admin-required'],
      ['읽기 전용', { 'X-Synthetic-Role': 'reader' }, 403, 'write-not-authorized'],
      ['게시 권한 없음', { 'X-Synthetic-Role': 'editor' }, 403, 'publication-not-authorized'],
      ['다른 출처', { Origin: 'http://elsewhere.local' }, 403, 'origin-denied'],
      ['작업 표시 없음', { 'X-Station-Intent': 'other' }, 403, 'origin-denied'],
    ];
    for (const [name, headers, status, errorCode] of denied) {
      for (const body of [big, JSON.stringify(publishBody(revision, null, keys))]) {
        const result = await send(act(revision, 'publish'), body, headers);
        expect([name, result.status, await result.json()]).toEqual([name, status, { errorCode }]);
      }
    }
    expect(snapshot(h)).toEqual(before);
    expect(ledger(h)).toEqual([]);
  });

  it('확인 목록이 본문 한도에 들어가지 않으면 사전 검사에서 막고(게시 400이 아님) 한 번에 보낼 크기를 알려 줍니다', async () => {
    const h = setup();
    const revision = await save(h, confirmations(760).zip);
    const checked = await validate(h, revision);
    expect(checked.publicationReady).toBe(false);
    const finding = checked.findings.find(f => f.code === 'publication.confirmation-too-large');
    expect(finding).toMatchObject({ severity: 'blocker', target: { kind: 'document', id: 'LAB' }, measure: { limit: PUBLISH_BODY_LIMIT, unit: 'bytes' } });
    expect(finding!.measure!.value).toBe(checked.confirmationSize.bytes);
    expect(finding!.measure!.value).toBeGreaterThan(PUBLISH_BODY_LIMIT);
    const result = await h.call(act(revision, 'publish'), 'POST', publishBody(revision, null, checked.mediaToConfirm.map(item => item.key)));
    expect([result.status, await result.json()]).toEqual([409, { errorCode: 'publication-not-ready' }]);
    expect(ledger(h)).toEqual([]);
  }, 30_000);

  it('복구(rollback)도 같은 본문 한도와 같은 확인 검사를 씁니다', async () => {
    const h = setup();
    const r1 = await save(h, confirmations(98).zip);
    const first = await validate(h, r1);
    expect((await h.call(act(r1, 'publish'), 'POST', publishBody(r1, null, first.mediaToConfirm.map(item => item.key)))).status).toBe(201);
    const second = confirmations(98, d => { d.data.station.name.en = 'Synthetic lab two'; d.data.station.revision = 'r2'; });
    const r2 = await save(h, second.zip, r1);
    const next = await validate(h, r2);
    expect(next.mediaToConfirm).toEqual([]);
    expect((await h.call(act(r2, 'publish'), 'POST', publishBody(r2, r1, []))).status).toBe(201);
    const back = await validate(h, r1);
    expect(back.mediaToConfirm).toEqual([]);
    const padded = JSON.stringify(publishBody(r1, r2, []));
    const send = raw(h);
    const over = await send(act(r1, 'rollback'), padded + ' '.repeat(PUBLISH_BODY_LIMIT + 1 - Buffer.byteLength(padded)));
    expect([over.status, await over.json()]).toEqual([400, { errorCode: 'invalid-json' }]);
    expect(await current(h).then(r => r.json())).toMatchObject({ revision: r2 });
    const restored = await send(act(r1, 'rollback'), padded + ' '.repeat(PUBLISH_BODY_LIMIT - Buffer.byteLength(padded)));
    expect(restored.status, await restored.clone().text()).toBe(201);
    expect(await current(h).then(r => r.json())).toMatchObject({ revision: r1 });
  }, 30_000);
});

describe('7-1 정규 게시 모바일 화소 한도', () => {
  const base = rasterPixels(managedFixture().draft);
  // 기본 합성 자료의 사진 13장(640×480) = 3,993,600화소. 4000×4000 세 장과 3200×3752 한 장을 더하면 정확히 64,000,000화소입니다.
  const atLimit: Extra[] = [{ width: 4000, height: 4000 }, { width: 4000, height: 4000, shade: 1 }, { width: 4000, height: 4000, shade: 2 }, { width: 3200, height: 3752 }];

  it('합성 자료의 화소 합계를 모바일 기준으로 계산해 사전 검사 응답에 돌려줍니다(차단 없음)', async () => {
    expect(base).toBe(3_993_600);
    const h = setup();
    const revision = await save(h, withAssets([{ width: 4000, height: 4000 }]).zip);
    const checked = await validate(h, revision);
    expect(checked.pixels).toEqual({ total: base + 16_000_000, limit: MOBILE_PIXEL_LIMIT, unverifiedAssetIds: [] });
    expect(checked.findings.filter(f => f.code.startsWith('publication.pixel'))).toEqual([]);
    expect(checked.publicationReady).toBe(true);
  });

  it('모바일과 같은 경계: 정확히 64,000,000화소는 게시하고, 1화소라도 넘으면 사전 검사와 게시를 모두 막고 현재 화소 수를 알려 줍니다', async () => {
    const h = setup();
    const exact = withAssets(atLimit);
    expect(rasterPixels(exact.draft)).toBe(MOBILE_PIXEL_LIMIT);
    const r1 = await save(h, exact.zip);
    const ok = await validate(h, r1);
    expect(ok.pixels.total).toBe(MOBILE_PIXEL_LIMIT);
    expect(ok.publicationReady, JSON.stringify(ok.findings.filter(f => f.severity === 'blocker'))).toBe(true);

    const h2 = setup();
    const over = withAssets([...atLimit, { width: 1, height: 1 }]);
    const r2 = await save(h2, over.zip);
    const blocked = await validate(h2, r2);
    expect(blocked.pixels.total).toBe(MOBILE_PIXEL_LIMIT + 1);
    expect(blocked.publicationReady).toBe(false);
    expect(blocked.findings.filter(f => f.code === 'publication.pixel-limit')).toEqual([{ severity: 'blocker', code: 'publication.pixel-limit',
      target: { kind: 'document', id: 'LAB' }, measure: { value: MOBILE_PIXEL_LIMIT + 1, limit: MOBILE_PIXEL_LIMIT, unit: 'pixels' } }]);
    const view = parseFindings(blocked.findings).find(f => f.code === 'publication.pixel-limit')!;
    expect(findingTitle(view)).toContain('(현재 64,000,001화소 / 한도 64,000,000화소)');
    const denied = await h2.call(act(r2, 'publish'), 'POST', publishBody(r2, null, blocked.mediaToConfirm.map(item => item.key)));
    expect([denied.status, await denied.json()]).toEqual([409, { errorCode: 'publication-not-ready' }]);
    expect((await current(h2)).status).toBe(404);
    expect(ledger(h2)).toEqual([]);

    const done = await h.call(act(r1, 'publish'), 'POST', publishBody(r1, null, ok.mediaToConfirm.map(item => item.key)));
    expect(done.status, await done.clone().text()).toBe(201);
  }, 30_000);

  it('SVG 약도는 MIME으로 빼고, 바이트가 같아도 다른 자산이면 모바일처럼 각각 셉니다. 한 자산을 두 곳에서 참조하는 자료는 저장되지 않습니다', async () => {
    const h = setup();
    const plain = managedFixture();
    // 계약상 floorMap은 SVG만, 나머지 사진은 PNG·JPEG·WebP만 됩니다. SVG 약도 2개(문서상 1000×600)는 합계에 들어가지 않습니다.
    expect(plain.draft.data.assets.filter(asset => asset.mimeType === 'image/svg+xml').map(asset => [asset.kind, asset.width, asset.height]))
      .toEqual([['floorMap', 1000, 600], ['floorMap', 1000, 600]]);
    const shared = plain.files['assets/LAB-A101.png']!;
    const revision = await save(h, withAssets([{ width: 640, height: 480, bytes: shared }]).zip);
    const checked = await validate(h, revision);
    expect(checked.pixels).toEqual({ total: base + 307_200, limit: MOBILE_PIXEL_LIMIT, unverifiedAssetIds: [] });
    // 같은 사진을 두 구간이 함께 쓰는 자료는 계약 검사에서 거부되므로, 참조 수에 따라 화소가 달라지는 경우가 없습니다.
    const twice = managedFixture(d => { d.data.edges[1]!.guide.photo = { ...d.data.edges[0]!.guide.photo! }; });
    const rejected = await h.call(admin + 'draft', 'PUT', twice.zip, revision);
    expect([rejected.status, await rejected.json()]).toEqual([422, { errorCode: 'invalid-draft-or-assets' }]);
  });

  it('문서에 적힌 크기만으로는 한도를 피할 수 없습니다(헤더와 다르면 저장 거부, 파일·해시·크기가 다르면 확인 불가)', async () => {
    const h = setup();
    const spoofed = withAssets([{ width: 4000, height: 4000, recorded: { width: 1, height: 1 } }]);
    const rejected = await h.call(admin + 'draft', 'PUT', spoofed.zip, null);
    expect([rejected.status, await rejected.json()]).toEqual([422, { errorCode: 'invalid-draft-or-assets' }]);

    const png = grayPng(4000, 4000);
    const row = { id: 'LAB-A1', path: 'assets/LAB-A1.png', mimeType: 'image/png', contentHash: sha(png), byteLength: png.byteLength, width: 4000, height: 4000 };
    const file = { path: row.path, contentHash: row.contentHash, byteLength: row.byteLength, mimeType: 'image/png' };
    const contents = new Map([[row.path, png]]);
    expect(publicationPixels([row], [file], contents)).toEqual({ total: 16_000_000, limit: MOBILE_PIXEL_LIMIT, unverifiedAssetIds: [] });
    for (const changed of [{ ...row, width: 1, height: 1 }, { ...row, contentHash: '0'.repeat(64) }, { ...row, byteLength: 1 }, { ...row, mimeType: 'image/webp' }]) {
      expect(publicationPixels([changed], [file], contents)).toEqual({ total: 0, limit: MOBILE_PIXEL_LIMIT, unverifiedAssetIds: ['LAB-A1'] });
    }
    expect(publicationPixels([row], [], contents).unverifiedAssetIds).toEqual(['LAB-A1']);
    expect(publicationPixels([row], [file], new Map()).unverifiedAssetIds).toEqual(['LAB-A1']);
    expect(publicationPixels([{ ...row, mimeType: 'image/svg+xml' }], [], new Map()).total).toBe(0);
  });

  it('화소를 넘는 새 revision은 막고, 기존 공개본·공개 포인터·확인 기록은 그대로 둡니다', async () => {
    const h = setup();
    const first = managedFixture();
    const r1 = await save(h, first.zip);
    const one = await validate(h, r1);
    expect((await h.call(act(r1, 'publish'), 'POST', publishBody(r1, null, one.mediaToConfirm.map(item => item.key)))).status).toBe(201);
    const publishedBefore = snapshot(h).filter(key => key.includes('/published/'));
    const ledgerBefore = ledger(h);
    const r2 = await save(h, withAssets([...atLimit, { width: 1, height: 1 }]).zip, r1);
    const blocked = await validate(h, r2);
    expect(blocked.findings.map(f => f.code)).toContain('publication.pixel-limit');
    const denied = await h.call(act(r2, 'publish'), 'POST', publishBody(r2, r1, blocked.mediaToConfirm.map(item => item.key)));
    expect([denied.status, await denied.json()]).toEqual([409, { errorCode: 'publication-not-ready' }]);
    expect(await current(h).then(r => r.json())).toMatchObject({ revision: r1 });
    expect(snapshot(h).filter(key => key.includes('/published/'))).toEqual(publishedBefore);
    expect(snapshot(h).some(key => key.includes(`/published/revisions/${r2}/`))).toBe(false);
    expect(ledger(h)).toEqual(ledgerBefore);
    expect((await h.call(publicPath(r1, 'station'), 'GET', undefined, undefined, anonymous)).status).toBe(200);
  }, 30_000);

  it('파일 누락·해시 불일치 검사는 그대로입니다', async () => {
    const h = setup();
    const missing = managedFixture((_, files) => { delete files['assets/LAB-A101.png']; });
    const rejected = await h.call(admin + 'draft', 'PUT', missing.zip, null);
    expect([rejected.status, await rejected.json()]).toEqual([422, { errorCode: 'invalid-draft-or-assets' }]);

    const r1 = await save(h, managedFixture().zip);
    const one = await validate(h, r1);
    expect((await h.call(act(r1, 'publish'), 'POST', publishBody(r1, null, one.mediaToConfirm.map(item => item.key)))).status).toBe(201);
    const next = managedFixture(d => { d.data.station.name.en = 'Synthetic lab two'; d.data.station.revision = 'r2'; });
    const r2 = await save(h, next.zip, r1);
    expect((await h.call(act(r2, 'publish'), 'POST', publishBody(r2, r1, []))).status).toBe(201);
    // 공개 사진 바이트가 바뀌면 복구하지 않습니다.
    const assetKey = `${root}/published/revisions/${r1}/assets/LAB-A101.png`;
    const stored = h.bucket.entries.get(assetKey)!;
    h.bucket.entries.set(assetKey, { etag: stored.etag, bytes: grayPng(640, 480, 9) });
    const rollback = await h.call(act(r1, 'rollback'), 'POST', publishBody(r1, r2, []));
    expect([rollback.status, await rollback.json()]).toEqual([503, { errorCode: 'storage-integrity' }]);
    expect(await current(h).then(r => r.json())).toMatchObject({ revision: r2 });
    // 저장된 초안 패키지가 바뀌면 사전 검사부터 거부합니다.
    const packageKey = `${root}/draft/revisions/${r2}/package.zip`;
    h.bucket.entries.set(packageKey, { etag: 'tampered', bytes: missing.zip });
    const check = await h.call(act(r2, 'validate'), 'POST', {});
    expect([check.status, await check.json()]).toEqual([503, { errorCode: 'storage-integrity' }]);
  });
});

describe('7-1 한도 차단 문구', () => {
  it('현재 값과 한도를 세 자리 쉼표로 함께 보여 주고, 숫자가 아닌 값은 무시합니다', () => {
    const [pixels, bytes, broken, unit] = parseFindings([
      { severity: 'blocker', code: 'publication.pixel-limit', target: { kind: 'document', id: 'LAB' }, measure: { value: 70_123_456, limit: 64_000_000, unit: 'pixels' } },
      { severity: 'blocker', code: 'publication.confirmation-too-large', target: { kind: 'document', id: 'LAB' }, measure: { value: 70_000, limit: 65_536, unit: 'bytes' } },
      { severity: 'blocker', code: 'publication.pixel-limit', target: null, measure: { value: 1.5, limit: 2, unit: 'pixels' } },
      { severity: 'blocker', code: 'publication.pixel-limit', target: null, measure: { value: 1, limit: 2, unit: 'px' } },
    ]);
    expect(findingTitle(pixels!)).toBe('사진 화소 합계가 모바일 한도를 넘어 모바일이 공개 자료를 불러오지 못합니다. 사진 크기를 줄이거나 사진 수를 줄이세요. (현재 70,123,456화소 / 한도 64,000,000화소)');
    expect(findingTitle(bytes!)).toBe('새로 확인할 사진이 너무 많아 게시 최종 확인을 한 번에 보낼 수 없습니다. 새 사진을 나눠 여러 번 게시하세요. (현재 70,000바이트 / 한도 65,536바이트)');
    expect([broken!.measure, unit!.measure]).toEqual([null, null]);
    expect(findingTitle(parseFindings([{ severity: 'blocker', code: 'publication.pixel-unverified', target: { kind: 'asset', id: 'LAB-A1' } }])[0]!))
      .toBe('사진 파일의 실제 크기를 확인하지 못해 모바일 화소 한도를 검사할 수 없습니다. 사진을 다시 넣으세요.');
  });
});
