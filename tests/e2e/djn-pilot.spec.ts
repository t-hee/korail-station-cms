import { expect, test } from '@playwright/test';
import { zipSync } from 'fflate';
import { djnPilotFixture } from '../fixtures/releaseFixture';
import { createReleaseHandler } from '../../server/cloud/release';
import type { ReleaseEnv } from '../../server/cloud/config';
import type { StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';
import { jsonBytes } from '../../vendor/mobile-station/src/cloud/protocol.ts';
import { bumpRevision } from '../../src/domain/revision';
import type { RasterInspection } from '../../src/exchange/rasterFile';

const cmsBrowser = 'http://127.0.0.1:49222';
const mobileBrowser = 'http://127.0.0.1:49223';
const cmsHost = 'http://cms.local';
const mobileHost = 'http://mobile.local';
const admin = '/api/admin/stations/DJN/pilot/';
const visitor = '/api/stations/DJN/pilot/';

test('카메라 JPEG는 EXIF 회전 후 1600px WebP가 되며 원본은 보존됩니다', async ({ page }) => {
  await page.goto(cmsBrowser);
  const outcome = await page.evaluate(async ({ moduleUrl }) => {
    const { prepareStationPhoto } = await import(moduleUrl) as {
      prepareStationPhoto: (file: File, station: string) => Promise<RasterInspection>;
    };
    const canvas = document.createElement('canvas');
    canvas.width = 2200;
    canvas.height = 1100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1642a0';
    ctx.fillRect(0, 0, 2200, 1100);
    const jpg = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/jpeg', 0.95));
    const bytes = new Uint8Array(await jpg.arrayBuffer());
    // 합성 EXIF orientation=6. 실제 사진·개인정보는 사용하지 않습니다.
    const orientation = new Uint8Array([255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8,
      0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
    const original = new File([bytes.slice(0, 2), orientation, bytes.slice(2)], 'fixture.jpg', { type: 'image/jpeg' });
    const optimized = await prepareStationPhoto(original, 'DJN');
    return optimized.ok ? { width: optimized.width, height: optimized.height,
      mime: optimized.mimeType, sha256: optimized.contentHash, sourceMime: original.type } : optimized;
  }, { moduleUrl: '/src/exchange/pilotPhoto.ts' });
  expect(outcome).toMatchObject({ width: 800, height: 1600, mime: 'image/webp', sha256: expect.stringMatching(/^[a-f0-9]{64}$/), sourceMime: 'image/jpeg' });
});

test('CMS 게시 revision을 모바일에서 소비하고 통제·교체·만료를 그대로 반영합니다', async ({ page }) => {
  const entries = new Map<string, { etag: string; bytes: Uint8Array<ArrayBuffer> }>();
  let writes = 0;
  const bucket: StationBucket = {
    async get(key) {
      const row = entries.get(key);
      return row ? { etag: row.etag, arrayBuffer: async () => row.bytes.slice().buffer } : null;
    },
    async put(key, bytes, { onlyIf }) {
      const current = entries.get(key);
      if (onlyIf.etagMatches !== undefined && onlyIf.etagMatches !== current?.etag || (onlyIf.etagDoesNotMatch === '*' && current)) return null;
      const etag = String(++writes);
      entries.set(key, { etag, bytes: Uint8Array.from(bytes) });
      return { etag };
    },
  };
  const at = Date.now();
  const date = (offset: number) => new Date(at + offset).toISOString();
  let now = date(0);
  const env: ReleaseEnv = { STATION_CLOUD_ENABLED: 'true', STATION_CLOUD_ENV: 'real-station-release',
    STATION_RELEASE_HOSTNAME: 'cms.local', STATION_RELEASE_STATION_ID: 'DJN', STATION_RELEASE_DATA: bucket,
    STATION_PUBLIC_MOBILE_ORIGIN: mobileHost, STATION_CONTROL_MAX_MINUTES: '30',
    STATION_PUBLISH_ENABLED: 'false', STATION_DJN_PILOT_PUBLISH_ENABLED: 'true', STATION_DJN_PILOT_UNTIL: date(15 * 60_000) };
  const service = createReleaseHandler({ localHarness: true, now: () => new Date(now),
    authenticate: async () => ({ subject: 'SYNTHETIC', canWrite: true, canPublish: true }) });
  async function command(path: string, method = 'GET', body?: Uint8Array | object, match?: string | null) {
    const headers = new Headers({ Origin: cmsHost, 'X-Station-Intent': 'cloud-save' });
    if (match !== undefined) headers.set(match === null ? 'If-None-Match' : 'If-Match', match === null ? '*' : `"${match}"`);
    if (body) headers.set('Content-Type', body instanceof Uint8Array ? 'application/zip' : 'application/json');
    return service({ request: new Request(cmsHost + admin + path, { method, headers,
      ...(body ? { body: body instanceof Uint8Array ? Uint8Array.from(body) : JSON.stringify(body) } : {}) }), env });
  }
  const candidate = djnPilotFixture();
  const textStep = candidate.draft.data.edges[0]!.guide;
  textStep.photo = null;
  textStep.arrow = null;
  textStep.instruction = { ko: '검증한 통로로 직진하세요.', en: 'Go straight through the verified passage.' };
  candidate.zip = zipSync({ 'station.json': jsonBytes(candidate.draft), ...candidate.files });
  const passage = { observedAt: date(-60_000), validUntil: date(10 * 60_000), evidenceRef: 'QA-TEST-control',
    edges: candidate.draft.data.edges.map(edge => ({ id: edge.id, status: 'open' })) };
  async function publish(zip: Uint8Array, previous: string | null) {
    const saved = await command('draft', 'PUT', zip, previous);
    expect(saved.status).toBe(201);
    const { pointer: { revision } } = await saved.json();
    const root = `revisions/${revision}/`;
    expect((await command(root + 'media-review', 'PUT', { authorityRef: 'QA-TEST-holder', approvalRef: 'QA-TEST-rights',
      validFrom: date(-60_000), validUntil: date(12 * 60_000), browserDecoded: true, publicContentReviewed: true }, null)).status).toBe(200);
    expect((await command(root + 'control-review', 'PUT', passage, null)).status).toBe(200);
    const approved = await command(root + 'publish', 'POST', { revision, expectedPublishedRevision: previous,
      confirmOperationalApproval: true, approvalRef: 'QA-TEST-publish' });
    expect(approved.status, await approved.text()).toBe(201);
    return revision as string;
  }
  const revision = await publish(candidate.zip, null);
  // 공개 준비와 무관하게 현재 서버 초안과 기존 통행 확인을 다시 쓸 수 있습니다.
  await page.route(cmsBrowser + '/api/admin/stations/DJN/**', async route => {
    const browserRequest = route.request();
    const pathname = new URL(browserRequest.url()).pathname;
    if (!pathname.startsWith(admin)) return route.fulfill({ status: 404 });
    const headers = new Headers(browserRequest.headers());
    headers.set('Origin', cmsHost);
    const body = browserRequest.postDataBuffer();
    const result = await service({ request: new Request(cmsHost + pathname, {
      method: browserRequest.method(), headers, ...(body ? { body: Uint8Array.from(body) } : {}),
    }), env });
    await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: Buffer.from(await result.arrayBuffer()) });
  });
  const originalWrites = writes;
  async function openSavedPilot() {
    await page.getByRole('navigation', { name: '관리자 화면' }).getByRole('button', { name: '백업·클라우드' }).click();
    const console = page.getByRole('region', { name: 'DJN 시험 게시' });
    await console.getByRole('button', { name: '서버 초안과 공개 revision 확인' }).click();
    await expect(console.getByRole('status')).toContainText('게시 사전 검사를 통과했습니다');
    await console.getByText('현장 통행 확인 · 기존 유효 기록 적용', { exact: true }).click();
    await expect(console.getByLabel('현장 통행 확인 근거 코드')).toHaveValue('QA-TEST-control');
    await expect(console.locator('select[name="DJN-E001"]')).toHaveValue('open');
    expect(writes).toBe(originalWrites);
  }
  await page.goto(cmsBrowser);
  await openSavedPilot();
  await page.reload();
  await openSavedPilot();

  const hits: string[] = [];
  await page.route(cmsBrowser + '/api/**', async intercepted => {
    const path = new URL(intercepted.request().url()).pathname;
    hits.push(path);
    const result = await service({ request: new Request(cmsHost + path, { headers: { Origin: mobileHost } }), env });
    expect(result.headers.get('Access-Control-Allow-Origin')).toBe(mobileHost);
    const headers = Object.fromEntries(result.headers);
    headers['access-control-allow-origin'] = mobileBrowser;
    await intercepted.fulfill({ status: result.status, headers, body: Buffer.from(await result.arrayBuffer()) });
  });
  await page.goto(mobileBrowser + '/?origin=DJN-QR001&lang=ko');
  await expect(page.getByRole('main')).toContainText('편의시설 찾기');
  const url = mobileBrowser + '/navigation?lang=ko&origin=DJN-QR001&destination=DJN-D001&profile=shortest';
  await page.goto(url);
  const guide = page.getByTestId('cloud-published-guide');
  await expect(guide).toHaveAttribute('data-version', revision);
  await expect(guide).toContainText('길안내 현장 시험 중');
  await expect(guide).not.toContainText(/\d+\s*m\b/);
  await page.getByRole('link', { name: '길 안내 시작하기' }).click();
  await expect(guide).toHaveAttribute('data-screen', 'guide');
  await expect(guide.getByTestId('nav-guide')).toHaveAttribute('data-view', 'text');
  await expect(guide).toContainText('검증한 통로로 직진하세요.');
  await expect(guide.locator('.nav-guide-photo')).toHaveCount(0);
  await page.goto(url + '&screen=guide&step=2');
  await expect(guide.getByTestId('nav-guide')).toHaveAttribute('data-view', 'photo');
  await expect(guide.locator('.nav-guide-photo img').first()).toBeVisible();
  expect(hits.some(path => path.startsWith(visitor) && path.includes('/assets/'))).toBe(true);
  const prior = await command(`revisions/${revision}/control-review`).then(r => r.json());
  expect((await command(`revisions/${revision}/control-review`, 'PUT', { ...passage,
    edges: passage.edges.map((edge, i) => ({ ...edge, status: i === 0 ? 'closed' : 'open' })) }, prior.etag)).status).toBe(200);
  await page.goto(url + '&screen=guide&step=2');
  await expect(guide).toHaveCount(0);
  await expect(page.getByRole('main')).toContainText('안내');
  candidate.draft.revision = bumpRevision(candidate.draft.revision);
  const second = await publish(zipSync({ 'station.json': jsonBytes(candidate.draft), ...candidate.files }), revision);
  await page.goto(url);
  await expect(guide).toHaveAttribute('data-version', second);
  await page.goto(url.replace('DJN-D001', 'DJN-D002'));
  await expect(guide).toHaveCount(0);
  now = date(16 * 60_000);
  await page.goto(url);
  await expect(guide).toHaveCount(0);
  expect(hits.every(path => path.startsWith(visitor))).toBe(true);
});
