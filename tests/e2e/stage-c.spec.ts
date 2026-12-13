import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'cms-e2e-c-'));
const svg = join(dir, 'floor.svg');
writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1400 680" width="1400" height="680"><rect x="20" y="150" width="1190" height="400" fill="#eef"/></svg>');
const photoA = join(dir, 'a.png');
copyFileSync('contract/v1.1/assets/TEST-A101.png', photoA);
const photoB = join(dir, 'b.png');
copyFileSync('contract/v1.1/assets/TEST-A102.png', photoB);
const photoC = join(dir, 'c.png');
copyFileSync('contract/v1.1/assets/TEST-A103.png', photoC);
const wrongExt = join(dir, 'QAS-E001.jpg');
writeFileSync(wrongExt, readFileSync('contract/v1.1/assets/TEST-A104.png'));

async function clickMap(page: Page, x: number, y: number) {
  const box = (await page.locator('img.map-image').boundingBox())!;
  await page.mouse.click(box.x + (x / 1400) * box.width, box.y + (y / 680) * box.height);
}

test('사진 연결·화살표·교체·지점에서 방향별 사진, 새로고침 후 복원', async ({ page }) => {
  await page.goto('/?editor=compat');
  await expect(page.getByRole('status').filter({ hasText: '이 브라우저에 저장됨' })).toBeVisible();
  await page.getByRole('button', { name: '+ 새 역사' }).click();
  await page.getByLabel('역 ID').fill('QAS');
  await page.getByLabel('역 이름 한국어').fill('시험역');
  await page.getByRole('button', { name: '만들기' }).click();
  await page.getByRole('button', { name: '+ 평면도로 층 추가' }).click();
  await page.locator('input[name="map"]').setInputFiles(svg);
  await page.getByRole('button', { name: '추가', exact: true }).click();
  await page.getByRole('button', { name: '지점 추가 (N)' }).click();
  await clickMap(page, 200, 300);
  await clickMap(page, 500, 300);
  await page.getByRole('button', { name: '구간 잇기 (E)' }).click();
  await page.getByLabel('반대 방향도 만들기').check();
  await page.locator('[data-node-id="QAS-N001"]').click();
  await page.locator('[data-node-id="QAS-N002"]').click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '선택·이동 (V)' }).click();
  await page.locator('.edge-item', { hasText: 'QAS-E001' }).click();

  const panel = page.getByLabel('구간 사진');
  await expect(panel).toContainText('사진 없음');
  // 4단계: 사진은 선택 항목이라 미완성 사유가 아니며, 비어 있는 안내 문구만 미완성으로 표시합니다.
  await expect(page.getByLabel('구간 편집')).toContainText('미완성: 안내 문구(한영)');
  await expect(page.getByLabel('구간 편집').locator('.missing')).not.toContainText('사진');

  // 확장자와 실제 형식이 다르면 거부
  await panel.locator('input[type="file"]').setInputFiles(wrongExt);
  await expect(page.getByRole('alert')).toContainText('확장자');

  await panel.locator('input[type="file"]').setInputFiles(photoA);
  await expect(panel.locator('img')).toBeVisible();
  await expect.poll(() => panel.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(640);
  await panel.getByLabel('한국어').fill('편의점 앞 통로');
  await panel.getByLabel('English').fill('Corridor in front of the store');
  await panel.getByLabel('English').blur();

  await panel.getByRole('button', { name: '화살표 넣기' }).click();
  const frame = panel.locator('.photo-frame');
  const fb = (await frame.boundingBox())!;
  await page.mouse.click(fb.x + fb.width * 0.5, fb.y + fb.height * 0.4);
  await expect(panel.locator('.photo-arrow')).toBeVisible();

  // 교체 → 화살표 제거 안내, alt 유지
  await panel.locator('input[type="file"]').setInputFiles(photoB);
  await expect(page.getByRole('status').filter({ hasText: '화살표를 지웠습니다' })).toBeVisible();
  await expect(panel.locator('.photo-arrow')).toHaveCount(0);
  await expect(panel.getByLabel('한국어')).toHaveValue('편의점 앞 통로');

  // 지점 패널에서 반대 방향(QAS-N002 → QAS-N001) 사진 넣기
  await page.locator('[data-node-id="QAS-N002"]').click();
  await page.getByLabel('이 지점에서 출발하는 구간 사진').locator('input[type="file"]').setInputFiles(photoC);
  await expect(page.getByLabel('이 지점에서 출발하는 구간 사진').locator('img')).toHaveCount(1);
  await expect(page.locator('.edge-item', { hasText: 'QAS-E002' })).toContainText('미완성');

  // 지도 위 사진 표시와 지점별 사진 목록
  await expect(page.locator('.map-photo-marker')).toHaveCount(2);
  await page.locator('[data-photo-edge-id="QAS-E001"]').hover();
  await expect(page.locator('.map-photo-preview img')).toBeVisible();
  await page.locator('[data-node-id="QAS-N001"]').click();
  const out = page.getByLabel('이 지점에서 출발하는 구간 사진');
  await expect(out.locator('img')).toHaveCount(1);
  await expect.poll(() => out.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(640);
  await expect(page.getByLabel('이 지점으로 들어오는 구간 사진').locator('img')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/stage-c-node-photos.png' });
  await out.getByRole('button').first().click();
  await expect(page.getByLabel('구간 편집')).toContainText('QAS-E001');

  await expect(page.getByRole('status').filter({ hasText: /이 브라우저에 저장됨 / })).toBeVisible();
  await page.waitForTimeout(600);

  // 새로고침 → 복원
  await page.reload();
  await expect(page.getByRole('combobox', { name: '역사' })).toHaveValue('QAS');
  await expect(page.locator('.map-node')).toHaveCount(2);
  await page.locator('.edge-item', { hasText: 'QAS-E001' }).click();
  const p2 = page.getByLabel('구간 사진');
  await expect.poll(() => p2.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(640);
  await expect(p2.getByLabel('한국어')).toHaveValue('편의점 앞 통로');
  await page.screenshot({ path: 'test-results/stage-c-photo.png' });

  // 역 격리: TEST는 그대로
  await page.getByRole('combobox', { name: '역사' }).selectOption('TEST');
  await expect(page.locator('.map-node')).toHaveCount(5);
});
