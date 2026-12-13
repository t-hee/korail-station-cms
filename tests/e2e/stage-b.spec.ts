import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 실제 시험역 평면도 대신 같은 좌표계(1400×680)의 합성 SVG를 씁니다. QAS_3F_SVG가 있으면 그 파일을 씁니다. */
function floorSvgPath(): string {
  if (process.env.QAS_3F_SVG) return process.env.QAS_3F_SVG;
  const dir = mkdtempSync(join(tmpdir(), 'cms-e2e-'));
  const p = join(dir, 'synthetic-3f.svg');
  writeFileSync(
    p,
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1400 680" width="1400" height="680"><rect x="20" y="150" width="1190" height="400" fill="#eef"/></svg>',
  );
  return p;
}

async function clickMap(page: Page, x: number, y: number) {
  // 지도 좌표(x,y)를 화면 좌표로: img 위치/크기로 환산
  const img = page.locator('img.map-image');
  const box = (await img.boundingBox())!;
  await page.mouse.click(box.x + (x / 1400) * box.width, box.y + (y / 680) * box.height);
}

test('새 역사 → 평면도 층 추가 → 축척 → 지점·구간 편집', async ({ page }) => {
  await page.goto('/?editor=compat');
  await page.getByRole('button', { name: '+ 새 역사' }).click();
  await page.getByLabel('역 ID').fill('QAS');
  await page.getByLabel('역 이름 한국어').fill('시험역');
  await page.getByLabel('역 이름 영어').fill('Daejeon');
  await page.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByText('왼쪽에서 "평면도로 층 추가"')).toBeVisible();

  // 위험 SVG는 거부
  await page.getByRole('button', { name: '+ 평면도로 층 추가' }).click();
  const dir = mkdtempSync(join(tmpdir(), 'cms-e2e-bad-'));
  const bad = join(dir, 'bad.svg');
  writeFileSync(bad, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script></svg>');
  await page.locator('input[name="map"]').setInputFiles(bad);
  await page.getByRole('button', { name: '추가', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('허용하지 않는 요소');

  await page.locator('input[name="map"]').setInputFiles(floorSvgPath());
  await page.getByRole('button', { name: '추가', exact: true }).click();
  await expect(page.getByRole('button', { name: /3층.*QAS-F003/ })).toBeVisible();
  await expect(page.locator('img.map-image')).toBeVisible();
  await expect.poll(() => page.locator('img.map-image').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

  await page.getByLabel('지도 1단위 = ? m').fill('0.133');
  await expect(page.getByLabel('축척 근거')).toHaveCount(0);
  await page.getByRole('button', { name: '축척 저장' }).click();

  // 지점 3개
  await page.getByRole('button', { name: '지점 추가 (N)' }).click();
  await clickMap(page, 200, 300);
  await clickMap(page, 500, 300);
  await clickMap(page, 500, 500);
  await expect(page.locator('.map-node')).toHaveCount(3);

  // 구간 잇기: N001 → N002 → N003 (반대 방향 포함 → 4개)
  await page.getByRole('button', { name: '구간 잇기 (E)' }).click();
  await page.getByLabel('반대 방향도 만들기').check();
  await page.locator('[data-node-id="QAS-N001"]').click();
  await page.locator('[data-node-id="QAS-N002"]').click();
  await page.locator('[data-node-id="QAS-N003"]').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.edge-item')).toHaveCount(4);

  // 구간 선택 → 거리 자동 계산 확인 (300단위 × 0.133 ≈ 39.9m, 화면 클릭 오차 허용)
  await page.getByRole('button', { name: '선택·이동 (V)' }).click();
  await page.locator('.edge-item', { hasText: 'QAS-E001' }).click();
  await expect(page.getByLabel('구간 편집')).toContainText('축척 자동 계산');
  const dist = Number((await page.getByLabel('구간 편집').getByText(/ m/).first().textContent())!.match(/([\d.]+) m/)![1]);
  expect(dist).toBeGreaterThan(38);
  expect(dist).toBeLessThan(42);
  await expect(page.getByLabel('구간 편집')).toContainText('QAS-E002'); // 반대 방향

  // 참조된 지점 삭제 차단
  await page.locator('[data-node-id="QAS-N002"]').click();
  await page.getByRole('button', { name: '지점 삭제' }).click();
  await expect(page.getByRole('alert')).toContainText('삭제할 수 없습니다');

  // 지점 드래그 이동 → 연결 구간 거리 갱신
  const n3 = page.locator('[data-node-id="QAS-N003"]');
  const b = (await n3.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.locator('[data-node-id="QAS-N003"]').click();
  const x = Number(await page.getByLabel('지점 편집').getByLabel('x').inputValue());
  expect(x).toBeGreaterThan(520);

  // 이름·역할 입력
  await page.getByLabel('지점 편집').getByLabel('한국어').fill('편의점 앞');
  await page.getByLabel('지점 편집').getByLabel('English').fill('In front of convenience store');
  await page.getByLabel('지점 편집').getByLabel('English').blur();
  await expect(page.locator('.map-node-label', { hasText: '편의점 앞' })).toBeVisible();
  await page.screenshot({ path: 'test-results/stage-b-djn.png' });

  // 역 격리: TEST로 바꾸면 TEST 데이터만 보임
  await page.getByRole('combobox', { name: '역사' }).selectOption('TEST');
  await expect(page.locator('.map-node')).toHaveCount(5);
  await page.getByRole('combobox', { name: '역사' }).selectOption('QAS');
  await expect(page.locator('.map-node')).toHaveCount(3);
});
