import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { DraftEnvelope } from '../../src/contract';

test.use({ actionTimeout: 10000 });

const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#eee"/></svg>');
const safeMap = { name: 'synthetic.svg', mimeType: 'image/svg+xml', buffer: svg };
const unsafeMap = { name: 'unsafe.svg', mimeType: 'image/svg+xml',
  buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><style>rect{fill:red}</style></svg>') };

function panel(page: Page, name: string) {
  return page.getByRole('navigation', { name: '관리자 화면' }).getByRole('button', { name, exact: true });
}

async function createStation(page: Page, id: string) {
  await page.getByRole('button', { name: /^역 선택:/ }).click();
  await expect(page.getByRole('option', { name: /TEST/ })).toHaveCount(0);
  await page.getByRole('button', { name: '역 추가' }).click();
  const form = page.getByRole('form', { name: '역 추가' });
  await form.getByRole('textbox', { name: '역 이름 한국어' }).fill('합성 검증역');
  await form.getByRole('textbox', { name: '역 이름 영어' }).fill('Synthetic test station');
  await form.getByRole('textbox', { name: '역 ID' }).fill(id);
  await form.getByRole('button', { name: '추가', exact: true }).click();
  await expect(page.getByTestId('live-draft')).toContainText(id);
}

async function addFloor(page: Page, number: number) {
  await page.getByRole('button', { name: '층 추가', exact: true }).click();
  const form = page.getByRole('dialog', { name: '층 추가' });
  await form.getByLabel('층 번호').fill(String(number));
  await form.getByLabel('이름 한국어').fill(`합성 ${number}층`);
  await form.getByLabel('이름 영어').fill(`Synthetic floor ${number}`);
  await form.getByLabel('지도 SVG 파일').setInputFiles(safeMap);
  await form.getByRole('button', { name: '층 추가', exact: true }).click();
  await expect(form).toHaveCount(0);
}

async function commitText(field: Locator, value: string) {
  await field.fill(value);
  await field.press('Tab');
}

async function addNode(page: Page, type: string, fraction: number) {
  await page.getByRole('button', { name: '지점 추가', exact: true }).click();
  const choices = page.getByRole('menu', { name: '어떤 지점인가요?' });
  await choices.getByRole('menuitemradio', { name: new RegExp(type) }).click();
  const img = page.locator('img.route-map__image');
  await expect(img).toBeVisible();
  const box = (await img.boundingBox())!;
  await page.mouse.click(box.x + box.width * fraction, box.y + box.height * .5);
}

async function zipDownload(page: Page, station: string) {
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: `${station} ZIP 백업 내려받기` }).click();
  const zip = readFileSync(await (await event).path());
  const files = unzipSync(new Uint8Array(zip));
  return { zip, files, draft: JSON.parse(Buffer.from(files['station.json']!).toString()) as DraftEnvelope };
}

async function textContrast(locator: Locator) {
  return locator.evaluate(element => {
    const luminance = (value: string) => (
      (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).reduce((sum, channel, index) => {
        const normal = channel / 255;
        const linear = normal <= 0.04045 ? normal / 12.92 : ((normal + 0.055) / 1.055) ** 2.4;
        return sum + linear * [0.2126, 0.7152, 0.0722][index]!;
      }, 0)
    );
    let background = 'rgb(255, 255, 255)';
    for (let node: Element | null = element; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
        background = color;
        break;
      }
    }
    const [a, b] = [luminance(getComputedStyle(element).color), luminance(background)].sort((x, y) => x - y);
    return (b! + 0.05) / (a! + 0.05);
  });
}

test('관리자 메뉴와 역 편집 글자가 배경에 묻히지 않고 키보드로 조작됩니다', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 768 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: '관리자 화면' });
  await expect(nav.getByRole('button')).toHaveCount(6);
  await expect(nav.getByRole('button', { name: '기본정보', exact: true })).toHaveAttribute('aria-current', 'page');
  for (const button of await nav.getByRole('button').all()) {
    await expect(button).toBeInViewport();
    expect(await textContrast(button)).toBeGreaterThanOrEqual(4.5);
  }
  await expect(page.getByRole('button', { name: '기본정보로 가기' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const station = page.getByRole('button', { name: /^역 선택:/ });
  const operatingEdit = page.locator('.home-section__head--indent').getByRole('button', { name: '수정', exact: true });
  expect(await textContrast(station)).toBeGreaterThanOrEqual(4.5);
  expect(await textContrast(operatingEdit)).toBeGreaterThanOrEqual(4.5);
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
  const emptyFacility = page.getByText('아직 등록된 시설이 없어요', { exact: true });
  await expect(emptyFacility).toBeInViewport();

  const toggle = page.locator('.live-station-edit summary');
  const form = page.getByRole('form', { name: '역 이름 수정' });
  await expect(form).toBeHidden();
  await toggle.focus();
  await expect(toggle).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(form).toBeInViewport();
  await expect(form.getByLabel('역 이름 한국어')).toHaveValue('대전역');
});

test('신규 관리자 화면에서 지도와 단방향 안내·QR·목적지를 편집하고 ZIP과 새 탭에서 복원합니다', async ({ page, browser }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await expect(page.getByTestId('live-admin')).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  await createStation(page, 'SYNQA');
  await page.getByRole('button', { name: /^지도 편집/ }).click();
  await addFloor(page, 1);
  await addFloor(page, 2);
  await addFloor(page, 3);
  const thirdFloor = page.getByRole('article', { name: '합성 3층 층' });
  await thirdFloor.getByLabel('합성 3층 층 관리').click();
  page.once('dialog', dialog => dialog.accept());
  await thirdFloor.getByRole('button', { name: '층 삭제', exact: true }).click();
  await expect(thirdFloor).toHaveCount(0);
  const firstFloor = page.getByRole('article', { name: '합성 1층 층' });
  await firstFloor.getByLabel('합성 1층 층 관리').click();
  await firstFloor.getByRole('button', { name: '층 정보 수정' }).click();
  const info = page.getByRole('dialog', { name: '층 정보 수정' });
  await info.getByLabel('이름 한국어').fill('합성 출발층');
  await info.getByLabel('지도 1단위 = ? m').fill('0.25');
  // 4단계: 축척 근거 코드는 받지 않고, 저장하면 축척 설정 행위의 기록 참조가 붙습니다.
  await expect(info.getByLabel('축척 근거')).toHaveCount(0);
  await info.getByRole('button', { name: '저장', exact: true }).click();
  await expect(info).toHaveCount(0);

  const updatedFloor = page.getByRole('article', { name: '합성 출발층 층' });
  await expect(updatedFloor.getByText('1단위 = 0.25 m')).toBeVisible();
  await updatedFloor.getByRole('button', { name: '지도 편집' }).click();
  await expect(page.getByRole('application', { name: /^층 평면도/ })).toBeVisible();
  await page.getByRole('button', { name: '합성 출발층 메뉴' }).click();
  await page.getByRole('menuitem', { name: '지도 SVG 교체' }).click();
  const replacement = page.getByRole('dialog', { name: '지도 SVG 교체' });
  await replacement.getByLabel('지도 SVG 파일').setInputFiles(unsafeMap);
  await expect(replacement.getByRole('alert')).toContainText('style');
  await expect(replacement.getByRole('button', { name: '교체', exact: true })).toBeDisabled();
  await replacement.getByLabel('지도 SVG 파일').setInputFiles({ ...safeMap, buffer: Buffer.from(svg.toString().replace('#eee', '#ddd')) });
  await replacement.getByRole('button', { name: '교체', exact: true }).click();
  await expect(replacement).toHaveCount(0);
  await expect(page.locator('img.route-map__image')).toBeVisible();
  await page.getByRole('button', { name: '길안내 편집' }).click();
  await addNode(page, 'QR', 0.25);
  await commitText(page.getByLabel('이름 한국어', { exact: true }), '합성 출발점');
  await commitText(page.getByLabel('이름 영어', { exact: true }), 'Synthetic start');
  await page.getByText('좌표 직접 입력', { exact: true }).click();
  const coordinates = page.getByRole('form', { name: '좌표', exact: true });
  await coordinates.getByLabel('x', { exact: true }).fill('42.125');
  await coordinates.getByLabel('y', { exact: true }).fill('55');
  await coordinates.getByRole('button', { name: '이동', exact: true }).click();
  await page.getByLabel('랜드마크', { exact: true }).check();
  await addNode(page, '이동수단', 0.75);
  await commitText(page.getByLabel('이름 한국어', { exact: true }), '합성 연결점');
  await commitText(page.getByLabel('이름 영어', { exact: true }), 'Synthetic connector');
  await page.getByRole('button', { name: '길 잇기' }).click();
  await expect(page.getByRole('radio', { name: '단방향 →' })).toBeChecked();
  await page.locator('[data-node-id="SYNQA-N001"]').click();
  await page.locator('[data-node-id="SYNQA-N002"]').click();
  await expect(page.locator('[data-edge-id="SYNQA-E001"]')).toBeVisible();
  await expect(page.locator('[data-edge-id]')).toHaveCount(1);

  const inspector = page.getByLabel('구간 정보');
  await inspector.getByRole('tab', { name: '안내' }).click();
  await expect(inspector).toContainText('미입력');
  await inspector.getByRole('button', { name: '사진 업로드', exact: true }).click();
  const photoDialog = page.getByRole('dialog', { name: '안내 사진' });
  await expect(photoDialog.getByRole('button', { name: '적용', exact: true })).toBeDisabled();
  await photoDialog.locator('input[type=file]').setInputFiles('contract/v1.1/assets/TEST-A101.png');
  await expect(inspector.getByLabel('구간 사진').locator('img')).toHaveCount(0);
  await photoDialog.getByRole('button', { name: '적용', exact: true }).click();
  await expect(photoDialog).toHaveCount(0);
  await expect(inspector.getByLabel('구간 사진').locator('img')).toBeVisible();
  await inspector.getByRole('button', { name: '화살표 넣기' }).click();
  await inspector.locator('.photo-frame').click();
  await expect(inspector.locator('.photo-arrow')).toBeVisible();
  // 4단계: 직접 입력은 안내 문구 한·영뿐이며 제목·촬영 요구·랜드마크 입력란은 없습니다.
  for (const name of ['안내 제목 한국어', '안내 제목 영어', '촬영 요구']) await expect(inspector.getByLabel(name, { exact: true })).toHaveCount(0);
  await expect(inspector.getByRole('group', { name: '랜드마크 (선택)' })).toHaveCount(0);
  for (const [name, value] of Object.entries({ '안내 문구 한국어': '합성 안내', '안내 문구 영어': 'Synthetic instruction' })) {
    await commitText(inspector.getByLabel(name, { exact: true }), value);
  }
  const alt = inspector.getByRole('group', { name: '사진 설명(대체텍스트)' });
  await expect(alt.getByLabel('한국어')).toHaveValue('합성 안내');
  await expect(alt.getByLabel('English')).toHaveValue('Synthetic instruction');
  await commitText(alt.getByLabel('한국어'), '합성 사진');
  await commitText(alt.getByLabel('English'), 'Synthetic photo');
  await expect(inspector).not.toContainText('미입력');

  await page.getByRole('group', { name: '층 목록' }).getByRole('button', { name: '합성 2층 SYNQA-F002', exact: true }).click();
  await addNode(page, '이동수단', 0.65);
  await page.getByLabel('목적지', { exact: true }).check();
  await page.getByRole('group', { name: '층 목록' }).getByRole('button', { name: '합성 출발층 SYNQA-F001', exact: true }).click();
  await page.locator('[data-node-id="SYNQA-N002"]').click();
  await expect(page.getByRole('button', { name: '이 방향 연결' })).toBeDisabled();
  await page.getByLabel('연결할 다른 층 이동수단').selectOption('SYNQA-N003');
  await page.getByLabel('층간 구간 종류').selectOption('stairs');
  await page.getByRole('button', { name: '이 방향 연결' }).click();
  await page.getByRole('tab', { name: /구간/ }).click();
  await page.getByRole('button', { name: /SYNQA-E002/ }).click();
  const distance = inspector.getByRole('form', { name: '구간 실측 거리' });
  await distance.getByLabel('실측 거리(m)').fill('8.123');
  await expect(distance.getByLabel('실측 근거')).toHaveCount(0);
  await distance.getByRole('button', { name: '거리 적용' }).click();

  await page.getByRole('button', { name: '기본정보로 가기' }).click();
  await panel(page, 'QR 관리').click();
  const qrForm = page.getByRole('form', { name: '새 QR' });
  for (const id of ['SYN-A', 'SYN-B', 'SYN-A']) {
    await qrForm.getByLabel('QR ID').fill(id);
    await qrForm.getByLabel('출발 지점').selectOption('SYNQA-N001');
    await qrForm.getByLabel('표시 이름 한국어').fill(`합성 QR ${id}`);
    await qrForm.getByLabel('표시 이름 영어').fill(`Synthetic QR ${id}`);
    await qrForm.getByLabel('위치 설명 한국어').fill('합성 QR 위치 설명');
    await qrForm.getByLabel('위치 설명 영어').fill('Synthetic QR description');
    await qrForm.getByLabel('QR 상태').selectOption('active');
    await qrForm.getByRole('button', { name: '등록' }).click();
  }
  await expect(page.getByRole('alert')).toContainText('이미 등록된');
  await qrForm.getByLabel('QR ID').fill('SYN-TEMP');
  await qrForm.getByLabel('출발 지점').evaluate(select => {
    (select as HTMLSelectElement).add(new Option('없는 지점', 'SYNQA-N999', true, true));
  });
  await qrForm.getByRole('button', { name: '등록' }).click();
  await expect(page.getByRole('alert')).toContainText('QR 역할이 있는 출발 지점');
  await qrForm.getByLabel('출발 지점').selectOption('SYNQA-N001');
  await qrForm.getByRole('button', { name: '등록' }).click();
  const temporaryQr = page.getByRole('form', { name: 'SYN-TEMP', exact: true });
  await temporaryQr.getByLabel('QR 상태').selectOption('inactive');
  await temporaryQr.getByRole('button', { name: '수정 적용' }).click();
  await expect(temporaryQr.getByLabel('QR 상태')).toHaveValue('inactive');
  page.once('dialog', dialog => dialog.accept());
  await temporaryQr.getByRole('button', { name: '삭제' }).click();
  await expect(temporaryQr).toHaveCount(0);

  await panel(page, '편의시설 분류').click();
  await page.getByRole('button', { name: '목적지·메뉴 관리' }).click();
  const destination = page.getByRole('form', { name: '새 목적지', exact: true });
  await destination.getByLabel('도착 지점').selectOption('SYNQA-N003');
  await destination.getByLabel('목적지 이름 한국어').fill('합성 목적지');
  await destination.getByLabel('목적지 이름 영어').fill('Synthetic destination');
  await destination.getByLabel('목적지 설명 한국어').fill('합성 목적지 설명');
  await destination.getByLabel('목적지 설명 영어').fill('Synthetic destination description');
  await destination.getByRole('button', { name: '등록' }).click();
  const category = page.getByRole('form', { name: '새 카테고리' });
  await expect(category.getByLabel('카테고리 ID')).toHaveValue('facilities');
  await category.getByLabel('카테고리 이름 한국어').fill('합성 시설');
  await category.getByRole('button', { name: '등록' }).click();
  const menu = page.getByRole('form', { name: '새 목적지 메뉴' });
  await menu.getByLabel('메뉴 ID').fill('synthetic-item');
  await menu.getByLabel('카테고리', { exact: false }).selectOption('facilities');
  await menu.getByLabel(/합성 목적지/).check();
  await menu.getByRole('button', { name: '등록' }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('form', { name: 'SYNQA-D001' }).getByRole('button', { name: '삭제' }).click();
  await expect(page.getByRole('alert')).toContainText('목적지에 연결된 메뉴');

  await expect(page.getByRole('status').filter({ hasText: '이 브라우저에 저장됨' })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('live-draft')).toContainText('SYNQA');
  await panel(page, '백업·클라우드').click();
  await expect(page.getByLabel('초안 구조 검사')).toContainText('참조 오류가 없습니다');
  const { zip, files, draft } = await zipDownload(page, 'SYNQA');
  expect(draft.schemaVersion).toBe('1.1');
  expect(draft.data.floors).toHaveLength(2);
  expect(draft.data.qrLocations.map(q => [q.id, q.nodeId])).toEqual([['SYN-A', 'SYNQA-N001'], ['SYN-B', 'SYNQA-N001']]);
  for (const qr of draft.data.qrLocations) {
    expect(qr).toMatchObject({ label: { ko: `합성 QR ${qr.id}`, en: `Synthetic QR ${qr.id}` },
      description: { ko: '합성 QR 위치 설명', en: 'Synthetic QR description' }, status: 'active' });
  }
  expect(draft.data.destinations[0]).toMatchObject({ name: { ko: '합성 목적지', en: 'Synthetic destination' },
    description: { ko: '합성 목적지 설명', en: 'Synthetic destination description' }, nodeId: 'SYNQA-N003' });
  expect(draft.data.nodes[0]).toMatchObject({ point: { x: 42.13, y: 55 }, roles: ['qr', 'landmark'] });
  expect(draft.data.edges).toHaveLength(2);
  expect(draft.data.edges[0]).toMatchObject({ reverseEdgeId: null, guide: {
    landmark: null, requiredPhoto: '합성 안내',
    title: { ko: '합성 안내', en: 'Synthetic instruction' }, instruction: { ko: '합성 안내', en: 'Synthetic instruction' },
    photo: { alt: { ko: '합성 사진', en: 'Synthetic photo' } },
    arrow: { photoRevision: draft.data.edges[0]!.guide.photo!.assetRevision },
  } });
  expect(draft.data.edges[1]).toMatchObject({ kind: 'stairs', geometry: [], reverseEdgeId: null,
    distanceMeters: { value: 8.123, source: 'survey', evidenceRef: expect.stringMatching(/^cms-input\.distance\.SYNQA-E002\./) } });
  // 축척을 넣은 뒤 지도 SVG를 교체했으므로 기존 안전 처리대로 축척과 기록 참조가 함께 비워집니다(replaceFloorMap).
  expect(draft.data.floors[0]).toMatchObject({ metersPerUnit: null, scaleEvidenceRef: null });
  expect(draft.data.navigationEntries[0]?.target).toEqual({ kind: 'destinations', destinationIds: ['SYNQA-D001'] });
  expect(Object.keys(files)).toHaveLength(4);

  const fresh = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    await fresh.goto('/');
    await panel(fresh, '백업·클라우드').click();
    const input = fresh.getByLabel('백업과 가져오기').locator('input[type=file]');
    await input.setInputFiles({ name: 'synthetic.zip', mimeType: 'application/zip', buffer: zip });
    await fresh.getByRole('alertdialog', { name: '가져오기 확인' }).getByRole('button', { name: '가져오기', exact: true }).click();
    await expect(fresh.getByTestId('live-draft')).toContainText('SYNQA');
    await input.setInputFiles({ name: 'invalid.zip', mimeType: 'application/zip', buffer: Buffer.from('damaged') });
    await expect(fresh.getByLabel('가져오기 실패')).toContainText('기존 데이터는 바뀌지 않았습니다.');
    expect((await zipDownload(fresh, 'SYNQA')).draft).toEqual(draft);
    await fresh.getByRole('button', { name: '호환 편집 열기' }).click();
    await expect(fresh.getByRole('combobox', { name: '역사' })).toHaveValue('SYNQA');
    await expect(fresh.locator('[data-node-id="SYNQA-N001"]')).toBeVisible();
  } finally {
    await fresh.close();
  }
});

test('저장이 실패하면 완료를 표시하지 않고 같은 초안 수동 재시도와 이후 수정을 보존합니다', async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    let failed = false;
    IDBObjectStore.prototype.put = function (value: { stationId?: string }, key?: IDBValidKey) {
      if (!failed && this.name === 'drafts' && value?.stationId === 'SYNERR') {
        failed = true;
        throw new DOMException('합성 저장 실패', 'QuotaExceededError');
      }
      return original.call(this, value, key);
    };
  });
  await page.goto('/');
  await createStation(page, 'SYNERR');
  const status = page.locator('.save-state');
  await expect(status).toContainText('저장 실패');
  await expect(status).not.toContainText('저장됨');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(status).toContainText('이 브라우저에 저장됨');
  await page.getByText('역 이름 수정', { exact: true }).click();
  const name = page.getByRole('form', { name: '역 이름 수정' });
  await name.getByLabel('역 이름 한국어').fill('갱신된 합성역');
  await name.getByRole('button', { name: '역 이름 적용' }).click();
  await expect(page.getByRole('button', { name: /^역 선택: 갱신된 합성역/ })).toBeVisible();
  await expect(status).toContainText('이 브라우저에 저장됨');
  await page.reload();
  await expect(page.getByRole('button', { name: /^역 선택: 갱신된 합성역/ })).toBeVisible();
});

test('역 운영시간을 같은 카드에서 한·영으로 편집하고 역별로 저장·복구합니다', async ({ page, browser }) => {
  await page.route('**/operating-hours-fixture', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/operating-hours-fixture');
  await page.evaluate(async () => {
    const path = '/tests/fixtures/exporter-station.ts';
    const fixture = await import(/* @vite-ignore */ path) as typeof import('../fixtures/exporter-station');
    await fixture.storeExporterFixture('complete');
  });
  await page.goto('/');
  await expect(page.getByTestId('live-draft')).toContainText('LABX');
  const section = page.locator('.home-section').filter({ has: page.getByRole('heading', { name: '역 운영 정보', exact: true }) });
  const cards = section.locator('.info-card');
  await expect(cards.locator('.info-card__label')).toHaveText(['운영시간', '맞이방 개방', '매표 창구']);
  await expect(cards.locator('.info-card__value')).toHaveText(['—', '등록 미지원', '등록 미지원']);
  await panel(page, '백업·클라우드').click();
  const baseline = await zipDownload(page, 'LABX');

  await panel(page, '기본정보').click();
  await section.getByRole('button', { name: '수정', exact: true }).click();
  const ko = cards.first().getByRole('textbox', { name: '운영시간 한국어', exact: true });
  const en = cards.first().getByRole('textbox', { name: '운영시간 영어', exact: true });
  await expect(section.getByRole('textbox')).toHaveCount(2);
  await ko.fill('합성 06:00 - 21:00');
  await en.fill('Synthetic 06:00 - 21:00');
  await section.getByRole('button', { name: '취소', exact: true }).click();
  await expect(cards.first().locator('.info-card__value')).toHaveText('—');

  await section.getByRole('button', { name: '수정', exact: true }).click();
  await ko.fill('합성 06:00 - 21:00');
  await en.fill('Synthetic 06:00 - 21:00');
  await en.press('Enter');
  await expect(cards.first().locator('.info-card__value')).toHaveText('합성 06:00 - 21:00');
  await expect(page.getByRole('status').filter({ hasText: '이 브라우저에 저장됨' })).toBeVisible();
  await page.reload();
  await expect(cards.first().locator('.info-card__value')).toHaveText('합성 06:00 - 21:00');

  await panel(page, '백업·클라우드').click();
  const revision = await zipDownload(page, 'LABX');
  expect(revision.draft.data).toEqual({ ...baseline.draft.data, station: {
    ...baseline.draft.data.station,
    operatingHours: { ko: '합성 06:00 - 21:00', en: 'Synthetic 06:00 - 21:00' },
    revision: revision.draft.data.station.revision,
  } });
  for (const [path, bytes] of Object.entries(baseline.files)) {
    if (path !== 'station.json') expect(revision.files[path]).toEqual(bytes);
  }

  const fresh = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    await fresh.goto('/');
    await panel(fresh, '백업·클라우드').click();
    await fresh.getByLabel('백업과 가져오기').locator('input[type=file]')
      .setInputFiles({ name: 'synthetic.zip', mimeType: 'application/zip', buffer: revision.zip });
    await fresh.getByRole('alertdialog', { name: '가져오기 확인' }).getByRole('button', { name: '가져오기', exact: true }).click();
    await expect(fresh.getByTestId('live-draft')).toContainText('LABX');
    await panel(fresh, '기본정보').click();
    await fresh.locator('.home-section__head--indent').getByRole('button', { name: '수정', exact: true }).click();
    await expect(fresh.getByRole('textbox', { name: '운영시간 한국어' })).toHaveValue('합성 06:00 - 21:00');
    await expect(fresh.getByRole('textbox', { name: '운영시간 영어' })).toHaveValue('Synthetic 06:00 - 21:00');
    await fresh.locator('.home-section__head--indent').getByRole('button', { name: '취소', exact: true }).click();
    await createStation(fresh, 'OPQA');
    await expect(fresh.locator('.info-card__value')).toHaveText(['—', '등록 미지원', '등록 미지원']);
  } finally {
    await fresh.close();
  }
});
