import { expect, test, type Locator } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { managedFixture } from '../fixtures/releaseFixture';
import { createReleaseHandler } from '../../server/cloud/release';
import type { ReleaseEnv } from '../../server/cloud/config';
import type { StationBucket } from '../../vendor/mobile-station/server/cloud/storage.ts';

// 5-I: 정규 게시 흐름(초안 저장 → 자동 검사 → 실제 오류 수정 → 최종 확인 한 번 → 게시)을 실제 서버 처리기와 메모리 저장소로 확인합니다.
// 합성 자료만 쓰고 운영 R2·Access를 쓰지 않습니다. CMS_SCREENSHOT_DIR가 있으면 사용성 확인용 화면을 그 폴더에 저장합니다.
const cmsHost = 'http://cms.local';
// 게시 카드 전체가 한 화면에 들어오도록 세로를 늘립니다(동작은 같습니다).
test.use({ viewport: { width: 1440, height: 2400 } });
const shots = process.env.CMS_SCREENSHOT_DIR;
async function shot(target: Locator, name: string) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await target.screenshot({ path: `${shots}/${name}.png` });
}

test('정규 게시: 초안 저장 후 자동 검사·최종 확인 한 번으로 게시하고, 다음 revision은 통행 상태를 이어받으며 오류만 고치면 됩니다', async ({ page }) => {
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

  // 1. 데이터 등록(합성 ZIP 가져오기) → 2. 클라우드 초안 저장
  const first = managedFixture(d => { d.data.edges.find(e => e.id === 'DJN-E003')!.status = 'closed'; }, 'DJN');
  await page.goto('/');
  await page.getByRole('navigation', { name: '관리자 화면' }).getByRole('button', { name: '백업·클라우드' }).click();
  await page.getByLabel('백업과 가져오기').locator('input[type=file]').setInputFiles({ name: 'synthetic.zip', mimeType: 'application/zip', buffer: Buffer.from(first.zip) });
  await page.getByRole('alertdialog', { name: '가져오기 확인' }).getByRole('button', { name: '덮어쓰고 가져오기' }).click();
  const cloud = page.getByTestId('cloud-sync-panel');
  await cloud.getByRole('button', { name: '클라우드에 저장' }).click();
  await expect(cloud.getByRole('status')).toContainText('클라우드에 저장했습니다. 아직 공개되지 않았습니다.');

  // 3. 자동 검사(버튼 한 번으로 불러오기와 검사까지) → 5. 최종 확인 한 번 → 6. 게시
  const panel = page.getByLabel('실제 역사 게시');
  await panel.getByRole('button', { name: '서버 초안과 공개 revision 확인' }).click();
  await expect(panel.getByRole('status')).toContainText('게시 사전 검사를 통과했습니다');
  const results = panel.getByLabel('게시 사전 검사 결과');
  await expect(results).toContainText('게시를 막는 오류가 없습니다.');
  await expect(results.getByLabel('선택 항목(권장)')).toContainText('거리 없음');
  await expect(results).toContainText('첫 게시라 초안의 구간 상태를 씁니다 (폐쇄 1');
  await expect(panel).toContainText('첫 정규 게시입니다.');
  await expect(panel).toContainText(/사용 권한 확인 기록이 없는 사진·지도 \d+장/);
  await expect(panel.getByRole('checkbox')).toHaveCount(1);
  await expect(panel).toContainText('아직 정규 게시 없음');
  await shot(panel, '01-first-publication-check');
  const publish = panel.getByRole('button', { name: '선택한 revision 게시' });
  await panel.getByLabel('공개해도 되는 사진만 포함했고, 선택한 revision의 운영 공개를 승인합니다.').check();
  await publish.click();
  await expect(panel.getByRole('status')).toHaveText(/^공개 revision [0-9a-f]{64} 게시 완료$/u);
  const firstPointer = await call('/api/stations/DJN/current').then(r => r.json()) as { revision: string };
  await expect.poll(async () => (await call('/api/stations/DJN/current').then(r => r.json()) as { revision: string }).revision).toBe(firstPointer.revision);

  // 기존 자료 수정: 다른 관리자가 목적지 설명 하나만 고쳐 저장한 초안 → 통행 상태는 이어받고 관계없는 자료 재확인 없음
  const second = managedFixture(d => {
    d.data.edges.find(e => e.id === 'DJN-E003')!.status = 'closed';
    const destination = d.data.destinations[0]!;
    destination.description = { ko: '합성 안내 데스크 옆', en: 'Next to the synthetic desk' };
    destination.revision = 'r2';
  }, 'DJN');
  expect((await call('/api/admin/stations/DJN/draft', 'PUT', second.zip, firstPointer.revision)).status).toBe(201);
  await panel.getByRole('button', { name: '서버 초안과 공개 revision 확인' }).click();
  await expect(panel.getByRole('status')).toContainText('게시 사전 검사를 통과했습니다');
  await expect(results).toContainText('공개 중인 revision에서 이어받음 (폐쇄 1');
  await expect(panel.getByLabel('지금 공개본과 달라지는 점')).toContainText('변경 1');
  await expect(panel).toContainText('공개 중');
  await shot(panel, '02-next-revision-inherits-passage');
  await panel.getByRole('checkbox').check();
  await panel.getByRole('button', { name: '선택한 revision 게시' }).click();
  await expect(panel.getByRole('status')).toHaveText(/^공개 revision [0-9a-f]{64} 게시 완료$/u);

  // 실제 오류: 필수 영어 설명을 비운 초안 → 대상·원인이 보이고 게시 버튼이 잠깁니다(권장사항은 막지 않음)
  const broken = managedFixture(d => {
    d.data.edges.find(e => e.id === 'DJN-E003')!.status = 'closed';
    const destination = d.data.destinations[0]!;
    destination.description = { ko: '합성 안내 데스크 옆', en: ' ' };
    destination.revision = 'r3';
  }, 'DJN');
  const secondPointer = await call('/api/admin/stations/DJN/current').then(r => r.json()) as { revision: string };
  expect((await call('/api/admin/stations/DJN/draft', 'PUT', broken.zip, secondPointer.revision)).status).toBe(201);
  await panel.getByRole('button', { name: '서버 초안과 공개 revision 확인' }).click();
  await expect(panel.getByRole('status')).toContainText('미충족 항목을 확인하세요');
  const errors = panel.getByLabel('게시 전에 고칠 오류');
  await expect(errors).toContainText('게시 전에 고칠 오류 1건');
  await expect(errors).toContainText('필수 한영 문구가 비어 있습니다.');
  await expect(errors).toContainText('목적지 DJN-D001 · 설명(영어)');
  await expect(panel.getByRole('button', { name: '선택한 revision 게시' })).toBeDisabled();
  await shot(panel, '03-real-error-blocks');

  // 공개 종료 → 상태 표시, 모바일 공개 응답은 publication-ended
  await panel.getByRole('button', { name: '운영 공개 종료' }).click();
  await expect(panel).toContainText('게시 종료됨');
  expect(await call('/api/stations/DJN/current').then(r => r.json())).toEqual({ errorCode: 'publication-ended' });
  await shot(panel, '04-publication-ended');
});
