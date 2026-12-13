import { expect, test } from '@playwright/test';
import { managedFixture } from '../fixtures/releaseFixture';
import { grayPng, sha256Hex } from '../fixtures/syntheticPng';
import { createReleaseHandler } from '../../server/cloud/release';
import type { ReleaseEnv } from '../../server/cloud/config';
import type { DraftEnvelope } from '../../src/contract';
import type { StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';

// 7-1 후속: 정규 게시 사전 검사의 모바일 화소 한도 차단이 관리자 화면에 원인·현재 화소 수와 함께 보이고,
// 한도에 맞춘 다음 초안은 최종 확인 한 번으로 게시되는지 실제 서버 처리기와 메모리 저장소로 확인합니다(합성 자료만 사용).
const cmsHost = 'http://cms.local';
test.use({ viewport: { width: 1440, height: 2400 } });

type Asset = DraftEnvelope['data']['assets'][number];
/** 사용 승인 대기(pending)인 합성 회색 사진을 더한 DJN 합성 초안입니다. sizes 순서대로 DJN-A1000부터 ID를 붙입니다. */
function withPhotos(sizes: readonly { width: number; height: number; revision?: string }[]) {
  return managedFixture((draft, files) => {
    sizes.forEach(({ width, height, revision }, index) => {
      const id = `DJN-A${1000 + index}`;
      const path = `assets/${id}.png`;
      const bytes = grayPng(width, height, 40 + index);
      files[path] = bytes;
      draft.data.assets.push({ id, kind: 'guidePhoto', path, mimeType: 'image/png', contentHash: sha256Hex(bytes), byteLength: bytes.byteLength,
        width, height, source: 'provided', usageApproval: { status: 'pending', evidenceRef: null }, revision: revision ?? `${id}-r1`,
        developmentOnly: true, verification: { status: 'unverified', evidence: null } } as Asset);
    });
  }, 'DJN');
}
const rasterPixels = (draft: DraftEnvelope) => draft.data.assets.filter(asset => asset.mimeType !== 'image/svg+xml')
  .reduce((sum, asset) => sum + (asset.width ?? 0) * (asset.height ?? 0), 0);

test('정규 게시: 모바일 화소 한도를 넘으면 원인과 현재 화소 수를 보이고 게시를 막으며, 한도에 맞춘 초안은 최종 확인 한 번으로 게시합니다', async ({ page }) => {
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
  const env: ReleaseEnv = { STATION_CLOUD_ENABLED: 'true', STATION_CLOUD_ENV: 'real-station-release', STATION_RELEASE_HOSTNAME: 'cms.local',
    STATION_RELEASE_STATION_ID: 'DJN', STATION_RELEASE_DATA: bucket, STATION_PUBLIC_MOBILE_ORIGIN: 'http://mobile.local',
    STATION_CONTROL_MAX_MINUTES: '30', STATION_PUBLISH_ENABLED: 'true' };
  const service = createReleaseHandler({ localHarness: true, authenticate: async () => ({ subject: 'SYNTHETIC-ADMIN', canWrite: true, canPublish: true }) });
  const call = async (path: string, method = 'GET', body?: Uint8Array, match?: string | null) => {
    const headers = new Headers({ Origin: cmsHost, 'X-Station-Intent': 'cloud-save' });
    if (match !== undefined) headers.set(match === null ? 'If-None-Match' : 'If-Match', match === null ? '*' : `"${match}"`);
    if (body) headers.set('Content-Type', 'application/zip');
    return service({ request: new Request(cmsHost + path, { method, headers, ...(body ? { body: Uint8Array.from(body) } : {}) }), env });
  };
  await page.route('**/api/admin/stations/DJN/**', async route => {
    const request = route.request();
    const headers = new Headers(request.headers());
    headers.set('Origin', cmsHost);
    const body = request.postDataBuffer();
    const result = await service({ request: new Request(cmsHost + new URL(request.url()).pathname, {
      method: request.method(), headers, ...(body ? { body: Uint8Array.from(body) } : {}) }), env });
    await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: Buffer.from(await result.arrayBuffer()) });
  });
  page.on('dialog', dialog => void dialog.accept());
  const ledger = () => [...entries.keys()].filter(key => key.includes('/operations/media-rights/'));

  // 1. 한도 초과 초안: 기본 합성 사진 + 4000×4000 네 장(64,000,000화소 + 기본분)
  const over = withPhotos([{ width: 4000, height: 4000 }, { width: 4000, height: 4000 }, { width: 4000, height: 4000 }, { width: 4000, height: 4000 }]);
  const overPixels = rasterPixels(over.draft);
  expect(overPixels).toBe(67_993_600);
  expect((await call('/api/admin/stations/DJN/draft', 'PUT', over.zip, null)).status).toBe(201);
  const first = await call('/api/admin/stations/DJN/current').then(r => r.json()) as { revision: string };

  await page.goto('/');
  await page.getByRole('navigation', { name: '관리자 화면' }).getByRole('button', { name: '백업·클라우드' }).click();
  const panel = page.getByLabel('실제 역사 게시');
  await panel.getByRole('button', { name: '서버 초안과 공개 revision 확인' }).click();
  await expect(panel.getByRole('status')).toContainText('미충족 항목을 확인하세요');
  const errors = panel.getByLabel('게시 전에 고칠 오류');
  await expect(errors).toContainText('게시 전에 고칠 오류 1건');
  await expect(errors).toContainText('사진 화소 합계가 모바일 한도를 넘어 모바일이 공개 자료를 불러오지 못합니다.');
  await expect(errors).toContainText('(현재 67,993,600화소 / 한도 64,000,000화소)');
  await expect(errors).toContainText('자료 전체 DJN');
  await expect(panel.getByRole('button', { name: '선택한 revision 게시' })).toBeDisabled();
  expect((await call('/api/stations/DJN/current')).status).toBe(404);
  expect(ledger()).toEqual([]);

  // 2. 마지막 사진을 3200×3752로 줄인 초안: 합계가 한도와 같으면(64,000,000화소) 모바일과 같게 통과합니다.
  const fixed = withPhotos([{ width: 4000, height: 4000 }, { width: 4000, height: 4000 }, { width: 4000, height: 4000 },
    { width: 3200, height: 3752, revision: 'DJN-A1003-r2' }]);
  expect(rasterPixels(fixed.draft)).toBe(64_000_000);
  expect((await call('/api/admin/stations/DJN/draft', 'PUT', fixed.zip, first.revision)).status).toBe(201);
  await panel.getByRole('button', { name: '서버 초안과 공개 revision 확인' }).click();
  await expect(panel.getByRole('status')).toContainText('게시 사전 검사를 통과했습니다');
  await expect(panel.getByLabel('게시 사전 검사 결과')).toContainText('게시를 막는 오류가 없습니다.');
  await expect(panel.getByRole('checkbox')).toHaveCount(1);
  await panel.getByLabel('공개해도 되는 사진만 포함했고, 선택한 revision의 운영 공개를 승인합니다.').check();
  await panel.getByRole('button', { name: '선택한 revision 게시' }).click();
  await expect(panel.getByRole('status')).toHaveText(/^공개 revision [0-9a-f]{64} 게시 완료$/u);
  const pointer = await call('/api/stations/DJN/current').then(r => r.json()) as { revision: string };
  const draftPointer = await call('/api/admin/stations/DJN/current').then(r => r.json()) as { revision: string };
  expect(pointer.revision).toBe(draftPointer.revision);
  // 최종 확인 한 번으로 이 초안의 확인 대상 사진(기본 13장 + 합성 4장 + 지도 등 승인 대기 자산) 기록이 모두 남습니다.
  expect(ledger().length).toBe(fixed.draft.data.assets.length);
});
