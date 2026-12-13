import { expect, test } from '@playwright/test';
import type { storeExporterFixture } from '../fixtures/exporter-station';
import type { openRepository } from '../../src/storage/indexedDbRepository';
import type { saveCategory, saveDestinationMenu } from '../../src/domain/editor/commands';

for (const [width, height] of [[1440, 900], [1280, 800], [1100, 768]] as const) {
  test(`관리자 데스크톱 ${width}×${height}에서 편집과 저장에 접근하고 문서 스크롤이 생기지 않습니다`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.route('**/desktop-fixture-host', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('/desktop-fixture-host');
    await page.evaluate(async () => {
      const modulePath = '/tests/fixtures/exporter-station.ts';
      const fixture = await import(/* @vite-ignore */ modulePath) as { storeExporterFixture: typeof storeExporterFixture };
      await fixture.storeExporterFixture('complete');
    });
    await page.goto('/');
    await expect(page.getByTestId('live-draft')).toContainText('LABX');
    const nav = page.getByRole('navigation', { name: '관리자 화면' });
    const go = (name: string) => nav.getByRole('button', { name, exact: true }).click();
    const boundedDocument = async () => {
      const size = await page.evaluate(() => {
        const root = document.documentElement;
        return { x: root.scrollWidth - root.clientWidth, y: root.scrollHeight - root.clientHeight };
      });
      expect(size).toEqual({ x: 0, y: 0 });
      await expect(page.getByRole('banner').getByRole('button', { name: '저장', exact: true })).toBeInViewport();
    };

    await expect(nav.getByRole('button')).toHaveText(['기본정보', '출입구', '교통수단', '편의시설 분류', 'QR 관리', '백업·클라우드']);
    await expect(nav.getByRole('button', { name: '기본정보', exact: true })).toHaveAttribute('aria-current', 'page');
    await boundedDocument();
    const hoursTiles = page.locator('.info-card-row .info-card');
    await expect(hoursTiles).toHaveCount(3);
    const widths = await hoursTiles.evaluateAll(cards => cards.map(card => card.getBoundingClientRect().width));
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    await go('편의시설 분류');
    await expect(page.getByRole('table', { name: '편의시설 분류 메뉴' }).getByRole('row')).toHaveCount(3);
    await page.getByRole('searchbox').fill('dining');
    await expect(page.getByRole('table', { name: '편의시설 분류 메뉴' }).getByRole('row')).toHaveCount(2);
    await page.getByRole('table', { name: '편의시설 분류 메뉴' }).getByRole('button', { name: '수정' }).click();
    await expect(page.getByRole('form', { name: 'dining' })).toBeFocused();
    const recordNav = page.getByRole('navigation', { name: '기록 섹션' });
    await recordNav.getByRole('button', { name: '목적지', exact: true }).click();
    await expect(page.getByRole('region', { name: '목적지 관리' })).toBeFocused();
    await boundedDocument();
    await page.getByRole('button', { name: '목록으로 돌아가기' }).click();
    await expect(page.getByRole('searchbox')).toHaveValue('dining');
    await go('QR 관리');
    await expect(page.getByRole('region', { name: 'QR 목록' })).toBeVisible();
    await expect(page.getByRole('form', { name: '새 목적지', exact: true })).toHaveCount(0);
    await boundedDocument();
    await go('기본정보');
    await page.getByRole('button', { name: /^지도 편집/ }).click();
    const floor = page.getByRole('article', { name: '합성 1층 층' });
    const manage = floor.getByLabel('합성 1층 층 관리');
    await manage.click();
    const edit = floor.getByRole('button', { name: '층 정보 수정' });
    await edit.click();
    const dialog = page.getByRole('dialog', { name: '층 정보 수정' });
    await expect(dialog.getByLabel('지도 1단위 = ? m')).toBeVisible();
    await expect(dialog.getByLabel('축척 근거')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(manage).toBeFocused();
    await boundedDocument();

    await page.getByRole('button', { name: '기본정보로 돌아가기' }).click();
    await page.getByRole('button', { name: /^길안내 출발지/ }).click();
    await expect(page.getByRole('complementary', { name: '지점·구간 목록' })).toBeInViewport();
    await page.getByRole('tab', { name: /구간/ }).click();
    await page.getByRole('button', { name: /합성 승강장 출발점 → 합성 하부 연결점/ }).click();
    const inspector = page.getByRole('complementary', { name: '구간 정보' });
    await expect(inspector).toBeInViewport();
    await expect(inspector.getByRole('button', { name: '이 방향 구간 삭제' })).toBeInViewport();
    await page.getByRole('button', { name: '확대', exact: true }).click();
    const nativeZoom = page.getByRole('button', { name: '100% 배율로 보기', exact: true });
    await nativeZoom.click();
    await expect(nativeZoom).toHaveText('100%');
    await page.getByRole('button', { name: '맞춤', exact: true }).click();
    await inspector.getByRole('tab', { name: '안내', exact: true }).click();
    await expect(inspector.getByRole('textbox', { name: '안내 문구 영어' })).toBeVisible();
    await boundedDocument();
    await page.getByRole('banner').getByRole('button', { name: '백업', exact: true }).click();
    await expect(page.getByRole('button', { name: 'LABX ZIP 백업 내려받기' })).toBeVisible();
    await boundedDocument();
  });
}

test('실제 메뉴 ID로 분류하고 편의시설 표의 검색 및 10행 페이지를 유지합니다', async ({ page }) => {
  await page.route('**/desktop-fixture-host', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/desktop-fixture-host');
  await page.evaluate(async () => {
    const fixturePath = '/tests/fixtures/exporter-station.ts';
    const repoPath = '/src/storage/indexedDbRepository.ts';
    const editorPath = '/src/domain/editor/commands.ts';
    const fixture = await import(/* @vite-ignore */ fixturePath) as { storeExporterFixture: typeof storeExporterFixture };
    const storage = await import(/* @vite-ignore */ repoPath) as { openRepository: typeof openRepository };
    const editor = await import(/* @vite-ignore */ editorPath) as { saveCategory: typeof saveCategory; saveDestinationMenu: typeof saveDestinationMenu };
    await fixture.storeExporterFixture('complete');
    const repository = await storage.openRepository();
    const initial = (await repository.load('LABX'))!;
    const category = editor.saveCategory(initial, 'exit', { ko: '합성 나가는 곳', en: 'Synthetic exit group' }, false);
    if (!category.ok) throw Error(category.message);
    let workspace = category.value;
    for (const [id, categoryId] of [
      ...Array.from({ length: 10 }, (_, i) => [`synthetic-facility-${i + 1}`, 'facilities'] as const),
      ['station-exits', 'exit'], ['parking', 'exit'], ['unknown-menu', 'exit'],
    ] as const) {
      const result = editor.saveDestinationMenu(workspace, {
        id, categoryId, name: { ko: `합성 ${id}`, en: `Synthetic ${id}` },
        destinationIds: [workspace.draft.data.destinations[0]!.id], legacyMobileDestinationId: null,
      }, false);
      if (!result.ok) throw Error(result.message);
      workspace = result.value;
    }
    await repository.save(workspace, initial);
  });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: '관리자 화면' });
  await nav.getByRole('button', { name: '편의시설 분류', exact: true }).click();
  const table = page.getByRole('table', { name: '편의시설 분류 메뉴' });
  await expect(table.getByRole('row')).toHaveCount(11);
  await page.getByRole('button', { name: '다음 페이지' }).click();
  await expect(table.getByRole('row')).toHaveCount(3);
  await page.getByRole('searchbox').fill('synthetic-facility-10');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table.getByRole('row').nth(1)).toContainText('synthetic-facility-10');

  await nav.getByRole('button', { name: '출입구', exact: true }).click();
  await expect(page.getByRole('table')).toContainText('station-exits');
  await expect(page.getByRole('table')).not.toContainText('parking');
  await nav.getByRole('button', { name: '교통수단', exact: true }).click();
  await expect(page.getByRole('table')).toContainText('parking');
  await expect(page.getByRole('table')).not.toContainText('unknown-menu');
  await page.getByRole('table').getByRole('button', { name: '수정', exact: true }).click();
  await expect(page.getByRole('form', { name: 'parking', exact: true })).toBeFocused();
  await nav.getByRole('button', { name: '출입구', exact: true }).click();
  await page.getByRole('table').getByRole('button', { name: '수정', exact: true }).click();
  await expect(page.getByRole('form', { name: 'station-exits', exact: true })).toBeFocused();
  await nav.getByRole('button', { name: '백업·클라우드', exact: true }).click();
  await page.getByRole('button', { name: '전체 목적지·메뉴' }).click();
  await expect(page.getByRole('form', { name: 'unknown-menu' })).toBeAttached();
  await page.getByRole('button', { name: '백업·클라우드로 돌아가기' }).click();
  await expect(page.getByRole('region', { name: '고급 편집' }).getByRole('button', { name: '호환 편집 열기' })).toBeVisible();

  await nav.getByRole('button', { name: '기본정보', exact: true }).click();
  await page.getByRole('button', { name: /^경로 미리보기/ }).click();
  await expect(page.getByLabel('층과 구간')).toContainText('공통 경로 엔진');
  await expect(page.getByLabel('미리보기 사례')).toHaveCount(0);
  await page.getByRole('button', { name: '기본정보로 돌아가기' }).click();
  await expect(nav.getByRole('button', { name: '기본정보' })).toHaveAttribute('aria-current', 'page');
});

test('편의시설 분류에서 식당·보관소 목적지와 연결 메뉴를 생성, 수정, 삭제하고 복원합니다', async ({ page }) => {
  await page.route('**/desktop-fixture-host', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/desktop-fixture-host');
  await page.evaluate(async () => {
    const fixturePath = '/tests/fixtures/exporter-station.ts';
    const fixture = await import(/* @vite-ignore */ fixturePath) as { storeExporterFixture: typeof storeExporterFixture };
    await fixture.storeExporterFixture('complete');
  });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: '관리자 화면' });
  const openFacilities = async () => {
    await nav.getByRole('button', { name: '편의시설 분류', exact: true }).click();
    await page.getByRole('button', { name: '목적지·메뉴 관리' }).click();
  };
  const record = (name: string) => page.getByRole('form', { name, exact: true });
  const confirmDelete = async (name: string) => {
    page.once('dialog', dialog => dialog.accept());
    await record(name).getByRole('button', { name: '삭제', exact: true }).click();
  };
  await openFacilities();
  for (const id of ['LABX-D001', 'LABX-D002', 'LABX-D003', 'LABX-D004']) {
    await expect(record(id).getByLabel('목적지 ID')).toHaveValue(id);
  }
  await record('LABX-D001').getByLabel('목적지 설명 영어').fill('Updated synthetic dining description');
  await record('LABX-D001').getByRole('button', { name: '수정 적용' }).click();
  const lockers = record('luggage-lockers');
  await expect(lockers.getByRole('checkbox', { checked: true })).toHaveCount(3);
  const addDestination = record('새 목적지');
  await addDestination.getByLabel('도착 지점').selectOption('LABX-N007');
  await addDestination.getByLabel('목적지 이름 한국어').fill('합성 임시 보관소');
  await addDestination.getByLabel('목적지 이름 영어').fill('Synthetic temporary locker');
  await addDestination.getByLabel('목적지 설명 한국어').fill('합성 임시 설명');
  await addDestination.getByLabel('연결할 메뉴').selectOption('luggage-lockers');
  await addDestination.getByRole('button', { name: '등록' }).click();
  await expect(record('LABX-D005').getByRole('status')).toContainText('설명 영어');
  await expect(lockers.getByRole('checkbox', { name: /LABX-D005/ })).toBeChecked();
  await confirmDelete('LABX-D005');
  await expect(page.getByRole('alert')).toContainText('목적지에 연결된 메뉴');
  await lockers.getByRole('checkbox', { name: /LABX-D005/ }).uncheck();
  await lockers.getByRole('button', { name: '수정 적용' }).click();
  await confirmDelete('LABX-D005');
  await expect(record('LABX-D005')).toHaveCount(0);

  const newMenu = record('새 목적지 메뉴');
  await expect(newMenu.getByRole('combobox', { name: '카테고리', exact: true })).toHaveValue('facilities');
  await newMenu.getByLabel('메뉴 ID').fill('synthetic-temporary');
  await newMenu.getByLabel('메뉴 이름 한국어').fill('합성 임시 메뉴');
  await newMenu.getByLabel('메뉴 이름 영어').fill('Synthetic menu');
  await newMenu.getByRole('checkbox', { name: /LABX-D001/ }).check();
  await newMenu.getByRole('button', { name: '등록' }).click();
  const temporaryMenu = record('synthetic-temporary');
  await temporaryMenu.getByLabel('메뉴 이름 영어').fill('Revised synthetic menu');
  await temporaryMenu.getByRole('button', { name: '수정 적용' }).click();
  await page.getByRole('button', { name: '목록으로 돌아가기' }).click();
  await expect(page.getByRole('table')).toContainText('synthetic-temporary');
  await page.getByRole('button', { name: '목적지·메뉴 관리' }).click();
  await expect(temporaryMenu.getByLabel('메뉴 이름 영어')).toHaveValue('Revised synthetic menu');
  await confirmDelete('synthetic-temporary');
  await expect(temporaryMenu).toHaveCount(0);

  await expect(page.getByRole('status').filter({ hasText: '이 브라우저에 저장됨' })).toBeVisible();
  await page.reload();
  await openFacilities();
  await expect(record('LABX-D001').getByLabel('목적지 설명 영어')).toHaveValue('Updated synthetic dining description');
  await expect(record('dining').getByRole('checkbox', { name: /LABX-D001/ })).toBeChecked();
  await expect(lockers.getByRole('checkbox', { checked: true })).toHaveCount(3);
});
