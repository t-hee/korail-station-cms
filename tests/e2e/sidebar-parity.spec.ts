import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import type { DraftEnvelope } from '../../src/contract';
import type { saveCategory, saveDestinationMenu } from '../../src/domain/editor/commands';
import type { openRepository } from '../../src/storage/indexedDbRepository';
import type { storeExporterFixture } from '../fixtures/exporter-station';

async function openFixture(page: Page) {
  await page.route('**/sidebar-fixture-host', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/sidebar-fixture-host');
  await page.evaluate(async () => {
    const fixturePath = '/tests/fixtures/exporter-station.ts';
    const editorPath = '/src/domain/editor/commands.ts';
    const repositoryPath = '/src/storage/indexedDbRepository.ts';
    const fixture = await import(/* @vite-ignore */ fixturePath) as { storeExporterFixture: typeof storeExporterFixture };
    const editor = await import(/* @vite-ignore */ editorPath) as { saveCategory: typeof saveCategory; saveDestinationMenu: typeof saveDestinationMenu };
    const storage = await import(/* @vite-ignore */ repositoryPath) as { openRepository: typeof openRepository };
    await fixture.storeExporterFixture('complete');
    const repository = await storage.openRepository();
    const initial = (await repository.load('LABX'))!;
    const category = editor.saveCategory(initial, 'exit', { ko: '나가는 곳', en: 'Exits' }, false);
    if (!category.ok) throw Error(category.message);
    const menu = editor.saveDestinationMenu(category.value, {
      id: 'city-bus', categoryId: 'exit', name: { ko: '시내버스', en: 'City bus' },
      destinationIds: ['LABX-D001'], legacyMobileDestinationId: null,
    }, false);
    if (!menu.ok) throw Error(menu.message);
    await repository.save(menu.value, initial);
  });
  await page.goto('/');
}

test('빈 하위 목록, 교통수단 유형, 메뉴 선택·이름 변경·순서·삭제가 저장과 ZIP에 유지됩니다', async ({ page, browser }) => {
  await openFixture(page);
  const sidebar = page.getByRole('navigation', { name: '관리자 화면' });
  const group = (name: string) => sidebar.locator('.live-menu-group').filter({ has: page.getByRole('button', { name, exact: true }) });
  const exit = group('출입구');
  const transport = group('교통수단');
  const facilities = group('편의시설 분류');

  const exitButton = exit.getByRole('button', { name: '출입구', exact: true });
  await exitButton.click();
  await expect(exitButton).toHaveAttribute('aria-expanded', 'true');
  await expect(exit.getByRole('button', { name: '추가', exact: true })).toBeVisible();
  await expect(exit.locator('.category-item__name')).toHaveCount(0);
  await exitButton.click();
  await expect(exitButton).toHaveAttribute('aria-expanded', 'false');
  await exitButton.click();
  await exit.getByRole('button', { name: '추가', exact: true }).click();
  await exit.getByRole('textbox', { name: '새 출입구 이름' }).fill('합성 출입구');
  await exit.getByRole('textbox', { name: '새 출입구 이름' }).press('Enter');
  await expect(page.getByRole('heading', { name: /합성 출입구/ })).toBeVisible();
  await expect(exit.locator('.category-item__count')).toHaveText('0');

  await transport.getByRole('button', { name: '교통수단', exact: true }).click();
  await expect(transport.getByRole('button', { name: '시내버스 1', exact: true })).toBeVisible();
  await transport.getByRole('button', { name: '추가', exact: true }).click();
  const types = page.getByRole('menu', { name: '어떤 교통수단인가요?' });
  await expect(types.getByRole('menuitem')).toHaveCount(5);
  await types.getByRole('menuitem', { name: /^버스형/ }).click();
  const name = transport.getByRole('textbox', { name: '새 분류 이름' });
  await expect(name).toHaveValue('새 버스');
  await name.fill('합성 버스');
  await name.press('Enter');
  await expect(page.getByRole('region', { name: '선택한 분류 편집' })).toContainText('버스형');
  const newBus = transport.locator('.category-list__item').filter({ hasText: '합성 버스' });
  await newBus.getByRole('button', { name: '합성 버스 0', exact: true }).hover();
  await newBus.getByRole('button', { name: '합성 버스 더보기' }).click();
  await page.getByRole('menuitem', { name: '이름 변경' }).click();
  await transport.getByRole('textbox', { name: '합성 버스 새 이름' }).fill('합성 변경 버스');
  await transport.getByRole('textbox', { name: '합성 버스 새 이름' }).press('Enter');
  await expect(page.getByRole('heading', { name: /합성 변경 버스/ })).toBeVisible();
  const first = transport.locator('.category-list__item').filter({ hasText: '시내버스' });
  const box = (await first.boundingBox())!;
  await transport.locator('.category-list__item').filter({ hasText: '합성 변경 버스' }).dragTo(first, { targetPosition: { x: box.width / 2, y: 4 } });
  await expect(transport.locator('.category-item__name')).toHaveText(['합성 변경 버스', '시내버스']);
  await expect(exit.locator('.category-item__name')).toHaveText('합성 출입구');

  await facilities.getByRole('button', { name: '편의시설 분류', exact: true }).click();
  // 4단계: 편의시설은 종류를 고르면 모바일 고정 slug로 만들고, 이미 있는 종류(dining·luggage-lockers)는 목록에 없습니다.
  await facilities.getByRole('button', { name: '추가', exact: true }).click();
  const facilityTypes = page.getByRole('menu', { name: '어떤 편의시설인가요?' });
  await expect(facilityTypes.getByRole('menuitem')).toHaveCount(9);
  await expect(facilityTypes.getByRole('menuitem', { name: /^식당/ })).toHaveCount(0);
  await facilityTypes.getByRole('menuitem', { name: /^카페/ }).click();
  const facilityName = facilities.getByRole('textbox', { name: '새 분류 이름' });
  await expect(facilityName).toHaveValue('카페');
  await facilityName.fill('합성 임시 분류');
  await facilityName.press('Enter');
  await expect(page.getByRole('heading', { name: /합성 임시 분류/ })).toBeVisible();
  await expect(page.getByText('cafe', { exact: true }).first()).toBeVisible();
  await facilities.getByRole('button', { name: '합성 임시 분류 0', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '삭제' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '삭제', exact: true }).click();
  await expect(facilities.getByText('합성 임시 분류', { exact: true })).toHaveCount(0);

  await page.getByRole('banner').getByRole('button', { name: '백업', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'LABX ZIP 백업 내려받기' }).click();
  const zipPath = await (await pending).path();
  const raw = unzipSync(readFileSync(zipPath))['station.json']!;
  const backup = JSON.parse(new TextDecoder().decode(raw)) as DraftEnvelope;
  const bus = backup.data.navigationEntries.find(entry => entry.name.ko === '합성 변경 버스')!;
  expect(bus.legacyMobileDestinationId).toBeNull();
  expect(bus.target).toEqual({ kind: 'destinations', destinationIds: [] });
  expect(bus.order).toBeLessThan(backup.data.navigationEntries.find(entry => entry.id === 'city-bus')!.order);
  expect(backup.data.navigationEntries.some(entry => entry.name.ko === '합성 임시 분류' || entry.id === 'cafe')).toBe(false);
  expect(backup.data.destinations).toHaveLength(4);

  await expect(page.getByRole('banner').getByRole('status')).toContainText('이 브라우저에 저장됨');
  await page.reload();
  await transport.getByRole('button', { name: '교통수단', exact: true }).click();
  await expect(transport.locator('.category-item__name')).toHaveText(['합성 변경 버스', '시내버스']);

  const context = await browser.newContext();
  try {
    const restored = await context.newPage();
    await restored.goto(new URL('/', page.url()).href);
    await restored.getByRole('banner').getByRole('button', { name: '백업', exact: true }).click();
    await restored.getByLabel('백업과 가져오기').locator('input[type=file]').setInputFiles({
      name: 'sidebar-labx.zip', mimeType: 'application/zip', buffer: readFileSync(zipPath),
    });
    await restored.getByRole('alertdialog', { name: '가져오기 확인' }).getByRole('button', { name: '가져오기', exact: true }).click();
    await restored.getByRole('navigation', { name: '관리자 화면' }).getByRole('button', { name: '교통수단', exact: true }).click();
    await expect(restored.locator('.category-item__name')).toHaveText(['합성 변경 버스', '시내버스']);
  } finally {
    await context.close();
  }
});

test('사이드바 선택으로 열린 상세에서 실제 연결 목적지 칸을 수정할 수 있습니다', async ({ page }) => {
  await openFixture(page);
  const sidebar = page.getByRole('navigation', { name: '관리자 화면' });
  await sidebar.getByRole('button', { name: '교통수단', exact: true }).click();
  await sidebar.getByRole('button', { name: '시내버스 1', exact: true }).click();
  const table = page.getByRole('table', { name: '연결된 목적지' });
  await table.getByRole('button', { name: /^목적지 이름:/ }).click();
  const name = table.getByRole('textbox', { name: '목적지 이름', exact: true });
  await name.fill('합성 현장 명칭');
  await name.press('Enter');
  await expect(table.getByRole('button', { name: '목적지 이름: 합성 현장 명칭' })).toBeVisible();
  await table.getByRole('button', { name: /^길안내 도착 지점:/ }).click();
  await table.getByRole('searchbox', { name: '노드 이름 · 번호 검색' }).fill('LABX-N007');
  await table.getByRole('option', { name: /LABX-N007/ }).click();
  const changedNode = table.getByRole('button', { name: /^길안내 도착 지점:/ });
  await expect(changedNode).toHaveText('합성 보관소 3 대응 지점');
  await expect(sidebar.getByRole('button', { name: '시내버스 1', exact: true })).toBeVisible();
  await table.getByRole('button', { name: '합성 현장 명칭 사진: 사진 없음', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '도착 사진' });
  await dialog.locator('input[type=file]').setInputFiles('contract/v1.1/assets/TEST-A101.png');
  await dialog.getByRole('button', { name: '적용', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const chip = table.getByRole('button', { name: /합성 현장 명칭 사진: LABX-A/ });
  await chip.hover();
  await expect(table.locator('.photo-preview__image')).toBeVisible();
});
