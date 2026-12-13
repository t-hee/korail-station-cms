import { expect, test, type Page } from '@playwright/test';

async function clickMap(page: Page, x: number, y: number) {
  const box = (await page.locator('img.map-image').boundingBox())!;
  await page.mouse.click(box.x + (x / 1400) * box.width, box.y + (y / 680) * box.height);
}

test('처음 열면 대전역 3층 지도가 들어 있고(축척은 비어 있음) 축척을 넣으면 바로 지점·구간을 만들 수 있다', async ({ page }) => {
  await page.goto('/?editor=compat');
  await expect(page.getByRole('status').filter({ hasText: '이 브라우저에 저장됨' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '역사' })).toHaveValue('DJN');
  await expect(page.getByLabel('층과 구간')).toContainText('DJN-F003');
  await expect.poll(() => page.locator('img.map-image').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1400);
  // 5단계: 내부 도면에서 옮긴 축척·근거는 기본 데이터에 넣지 않는다. 합성 축척을 관리자가 직접 입력한다.
  await expect(page.getByLabel('지도 1단위 = ? m')).toHaveValue('');
  await page.getByLabel('지도 1단위 = ? m').fill('0.25');
  await page.getByRole('button', { name: '축척 저장' }).click();
  await expect(page.getByLabel('지도 1단위 = ? m')).toHaveValue('0.25');

  await page.getByRole('button', { name: '지점 추가 (N)' }).click();
  await clickMap(page, 175, 300);
  await clickMap(page, 475, 300);
  await page.getByRole('button', { name: '구간 잇기 (E)' }).click();
  await page.getByLabel('반대 방향도 만들기').check();
  await page.locator('[data-node-id="DJN-N001"]').click();
  await page.locator('[data-node-id="DJN-N002"]').click();
  await page.keyboard.press('Escape');
  // 300단위 × 0.25 = 75m 자동 계산
  await expect(page.getByLabel('구간 편집')).toContainText('75');

  // 새로고침해도 지도·지점 유지, 지도가 다시 덮어써지지 않음
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByRole('combobox', { name: '역사' })).toHaveValue('DJN');
  await expect(page.locator('[data-node-id]')).toHaveCount(2);
});

test('지점 패널에서 가는 방향별로 사진을 넣고 바꿀 수 있다', async ({ page }) => {
  await page.goto('/?editor=compat');
  await expect(page.getByRole('combobox', { name: '역사' })).toHaveValue('DJN');
  await page.getByRole('button', { name: '지점 추가 (N)' }).click();
  await clickMap(page, 175, 300);
  await clickMap(page, 475, 300);
  await clickMap(page, 475, 450);
  // 구간이 없으면 안내
  await page.getByRole('button', { name: '선택·이동 (V)' }).click();
  await page.locator('[data-node-id="DJN-N001"]').click();
  await expect(page.getByLabel('이 지점에서 출발하는 구간 사진')).toContainText('먼저 「구간 잇기」');

  await page.getByRole('button', { name: '구간 잇기 (E)' }).click();
  await page.getByLabel('반대 방향도 만들기').check();
  await page.locator('[data-node-id="DJN-N001"]').click();
  await page.locator('[data-node-id="DJN-N002"]').click();
  await page.locator('[data-node-id="DJN-N003"]').click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '선택·이동 (V)' }).click();

  // N002에서 나가는 방향: N001 쪽(반대 방향), N003 쪽
  await page.locator('[data-node-id="DJN-N002"]').click();
  const out = page.getByLabel('이 지점에서 출발하는 구간 사진');
  await expect(out.locator('li')).toHaveCount(2);
  const toN003 = out.locator('li', { hasText: 'DJN-N003' });
  await toN003.locator('input[type="file"]').setInputFiles('contract/v1.1/assets/TEST-A101.png');
  await expect(toN003.locator('img')).toBeVisible();
  await expect(toN003).toContainText('사진 바꾸기');
  const toN001 = out.locator('li', { hasText: 'DJN-N001' });
  await expect(toN001).toContainText('사진 없음');
  // 바꾸기
  await toN003.locator('input[type="file"]').setInputFiles('contract/v1.1/assets/TEST-A102.png');
  await expect.poll(() => toN003.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  // 지도에 카메라 표시 1개, 구간 편집 화면에도 같은 사진
  await expect(page.locator('.map-photo-marker')).toHaveCount(1);
  await toN003.locator('.node-photo').click();
  await expect(page.getByLabel('구간 사진').locator('img')).toBeVisible();
});
