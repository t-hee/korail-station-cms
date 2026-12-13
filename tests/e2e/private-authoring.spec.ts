import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import type { DraftEnvelope } from '../../src/contract';
import type { storeExporterFixture } from '../fixtures/exporter-station';
import type { openRepository } from '../../src/storage/indexedDbRepository';
import type { saveCategory, saveDestinationMenu } from '../../src/domain/editor/commands';

const evidence = process.env.CMS_FINAL_EVIDENCE;
const photo = 'contract/v1.1/assets/TEST-A101.png';

async function openFixture(page: Page) {
  await page.route('**/private-fixture', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/private-fixture');
  await page.evaluate(async () => {
    const fixturePath = '/tests/fixtures/exporter-station.ts';
    const storePath = '/src/storage/indexedDbRepository.ts';
    const commandsPath = '/src/domain/editor/commands.ts';
    const { storeExporterFixture: create } = await import(/* @vite-ignore */ fixturePath) as { storeExporterFixture: typeof storeExporterFixture };
    const { openRepository: connect } = await import(/* @vite-ignore */ storePath) as { openRepository: typeof openRepository };
    const editor = await import(/* @vite-ignore */ commandsPath) as { saveCategory: typeof saveCategory; saveDestinationMenu: typeof saveDestinationMenu };
    await create('complete');
    const repository = await connect();
    const before = (await repository.load('LABX'))!;
    const category = editor.saveCategory(before, 'exit', { ko: '나가는 곳', en: 'Exits' }, false);
    if (!category.ok) throw Error(category.message);
    let workspace = category.value;
    for (const [id, label, destinationId] of [['station-exits', '합성 출입구', 'LABX-D002'], ['city-bus', '시내버스', 'LABX-D001']]) {
      const result = editor.saveDestinationMenu(workspace, { id: id!, categoryId: 'exit', name: { ko: label!, en: id! },
        destinationIds: [destinationId!], legacyMobileDestinationId: null }, false);
      if (!result.ok) throw Error(result.message);
      workspace = result.value;
    }
    await repository.save(workspace, before);
  });
  await page.goto('/');
  await expect(page.getByTestId('live-draft')).toContainText('LABX');
}

async function saveCompleted(page: Page) {
  await expect(page.getByRole('banner').getByRole('status')).toContainText('이 브라우저에 저장됨');
}

async function zip(page: Page) {
  await page.getByRole('banner').getByRole('button', { name: '백업', exact: true }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'LABX ZIP 백업 내려받기' }).click();
  const path = await (await downloading).path();
  const bytes = readFileSync(path);
  const files = unzipSync(bytes);
  return { bytes, files, draft: JSON.parse(new TextDecoder().decode(files['station.json']!)) as DraftEnvelope };
}

test('원본 PDF 등록·교체와 축척 계산은 새로고침에서 유지되고 공개 ZIP에는 원본이 없습니다', async ({ page, browser }) => {
  await openFixture(page);
  async function floors() {
    // 4-F: 새로고침하면 마지막 화면(백업·클라우드)으로 돌아가므로 기본정보에서 지도 편집을 엽니다.
    await page.getByRole('button', { name: '기본정보', exact: true }).click();
    await page.getByRole('button', { name: /^지도 편집/ }).click();
    const floor = page.getByRole('article', { name: '합성 1층 층' });
    if (evidence) {
      await expect(floor).toBeVisible();
      await page.screenshot({ path: join(evidence, 'floors.png') });
    }
    return floor;
  }
  let card = await floors();
  await card.locator('summary[aria-label="합성 1층 층 관리"]').click();
  await card.getByRole('button', { name: '층 정보 수정' }).click();
  const modal = page.getByRole('dialog', { name: '층 정보 수정' });
  const original = 'private-calibration-sample.pdf';
  await modal.getByLabel('원본 평면도 파일').setInputFiles({
    name: original, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% local sample\n%%EOF\n'),
  });
  await expect(modal).toContainText(original);
  if (evidence) await page.screenshot({ path: join(evidence, 'floor-plan.png') });
  await modal.getByText('두 기준점으로 축척 계산', { exact: true }).click();
  for (const [label, value] of [
    ['기준점 A X', '20'], ['기준점 A Y', '70'], ['기준점 B X', '110'], ['기준점 B Y', '70'],
    ['두 점의 실제 거리 (m)', '18'],
  ]) await modal.getByLabel(label!, { exact: true }).fill(value!);
  await modal.getByRole('button', { name: '계산 결과 적용', exact: true }).click();
  await expect(modal.getByLabel('지도 1단위 = ? m')).toHaveValue('0.2');
  await expect(modal.getByRole('heading', { name: '층 정보 수정' })).toBeInViewport();
  await expect(modal.getByRole('button', { name: '저장', exact: true })).toBeInViewport();
  if (evidence) await page.screenshot({ path: join(evidence, 'floor-calibration.png') });
  await modal.getByRole('button', { name: '저장', exact: true }).click();
  await expect(card).toContainText(original);
  await saveCompleted(page);
  const backup = await zip(page);
  expect(Object.keys(backup.files).some(name => /\.pdf$/.test(name))).toBe(false);
  expect(JSON.stringify(backup.draft)).not.toContain(original);
  expect(backup.draft.data.floors[0]).toMatchObject({ metersPerUnit: .2, scaleEvidenceRef: expect.stringMatching(/^cms-input\.scale\.[A-Z0-9]+-F\d+\./) });
  expect(backup.draft.data.edges[0]!.distanceMeters).toMatchObject({ source: 'scaledMap', value: 18 });
  expect(backup.draft.data.edges[1]!.distanceMeters).toMatchObject({ source: 'survey', value: 8 });
  await page.reload();
  card = await floors();
  await expect(card).toContainText(original);
  await card.locator('summary[aria-label="합성 1층 층 관리"]').click();
  await card.getByRole('button', { name: '층 정보 수정' }).click();
  await expect(modal).toContainText('저장한 기준점');
  const originalDownload = page.waitForEvent('download');
  await modal.getByRole('link', { name: '원본 평면도 내려받기' }).click();
  expect((await originalDownload).suggestedFilename()).toBe(original);
  await modal.getByRole('button', { name: '취소' }).click();
  await card.locator('summary[aria-label="합성 1층 층 관리"]').click();
  await card.getByRole('button', { name: '원본 평면도 등록·교체' }).click();
  const replacement = page.getByRole('dialog', { name: '평면도 교체' });
  await replacement.getByLabel('원본 평면도 파일').setInputFiles(photo);
  await expect(replacement).toContainText('TEST-A101.png');
  await replacement.getByRole('button', { name: '교체', exact: true }).click();
  await saveCompleted(page);
  await expect(card).toContainText('TEST-A101.png');

  const restored = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await restored.goto(new URL('/', page.url()).href);
    await restored.getByRole('banner').getByRole('button', { name: '백업', exact: true }).click();
    await restored.getByLabel('백업과 가져오기').locator('input[type=file]').setInputFiles({
      name: 'public-labx.zip', mimeType: 'application/zip', buffer: backup.bytes,
    });
    await restored.getByRole('alertdialog', { name: '가져오기 확인' }).getByRole('button', { name: '가져오기', exact: true }).click();
    await expect(restored.getByTestId('live-draft')).toContainText('LABX');
    await restored.getByRole('button', { name: '기본정보', exact: true }).click();
    await restored.getByRole('button', { name: /^지도 편집/ }).click();
    const restoredCard = restored.getByRole('article', { name: '합성 1층 층' });
    await expect(restoredCard).toContainText('이 브라우저에 미등록');
    await expect(restoredCard).toContainText('1단위 = 0.2 m');
  } finally { await restored.close(); }
});

test('지도 블록·아이콘 편집을 저장하고 공개 SVG 반영 시 좌표와 실측은 보존하고 검증은 무효화합니다', async ({ page }) => {
  await openFixture(page);
  const before = await zip(page);
  await page.getByRole('button', { name: '기본정보', exact: true }).click();
  await page.getByRole('button', { name: /^지도 편집/ }).click();
  await page.getByRole('article', { name: '합성 1층 층' }).getByRole('button', { name: '지도 편집' }).click();
  const methods = page.getByRole('complementary', { name: '층별 지도 도구' });
  const background = page.locator('.route-map__image');
  await expect(background).toBeVisible();
  const area = (await background.boundingBox())!;
  await methods.getByRole('button', { name: '매장', exact: true }).click();
  await page.mouse.click(area.x + area.width / 3, area.y + area.height / 3);
  const firstMark = page.locator('.map-design-mark rect');
  await expect(firstMark).toHaveCount(1);
  const initialMark = (await firstMark.boundingBox())!;
  const initialX = Number(await methods.getByRole('spinbutton', { name: 'X', exact: true }).inputValue());
  await page.mouse.move(initialMark.x + initialMark.width / 2, initialMark.y + initialMark.height / 2);
  await page.mouse.down();
  await page.mouse.move(initialMark.x + initialMark.width / 2 + 22, initialMark.y + initialMark.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => Number(await methods.getByRole('spinbutton', { name: 'X', exact: true }).inputValue())).toBeGreaterThan(initialX);
  await methods.getByRole('textbox', { name: '표시 이름' }).fill('합성 매장 표시');
  await methods.getByRole('spinbutton', { name: 'X', exact: true }).fill('95');
  await methods.getByRole('button', { name: '표시 수정', exact: true }).click();
  await methods.getByRole('button', { name: '화장실', exact: true }).click();
  await page.mouse.click(area.x + area.width * .65, area.y + area.height / 2);
  await expect(page.locator('.map-design-mark image')).toHaveCount(1);
  await methods.getByRole('button', { name: '실행 취소', exact: true }).click();
  await expect(page.locator('.map-design-mark')).toHaveCount(1);
  await methods.getByRole('button', { name: '다시 실행', exact: true }).click();
  await expect(page.locator('.map-design-mark')).toHaveCount(2);
  await saveCompleted(page);
  if (evidence) {
    await methods.locator('.map-design-tools').evaluate(element => { element.scrollTop = 0; });
    await page.screenshot({ path: join(evidence, 'map-tools.png') });
  }
  await page.reload();
  // 4-F: 새로고침하면 마지막으로 편집하던 층의 지도 편집 화면이 그대로 복원됩니다.
  await expect(page.getByRole('region', { name: '지도 관리' })).toBeVisible();
  await expect(methods.getByRole('button', { name: '합성 1층 LABX-F001' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.map-design-mark')).toHaveCount(2);
  page.once('dialog', dialog => dialog.accept());
  await methods.getByRole('button', { name: '공개 지도 SVG에 반영', exact: true }).click();
  await expect(page.getByTestId('live-draft')).not.toContainText(before.draft.revision);
  await saveCompleted(page);
  const after = await zip(page);
  const floor = after.draft.data.floors[0]!;
  const asset = after.draft.data.assets.find(item => item.id === floor.mapAssetId)!;
  const source = new TextDecoder().decode(after.files[asset.path]);
  expect(source).toContain('합성 매장 표시');
  expect(source).toContain('화장실');
  expect(source).toContain('cms-mark-');
  expect(floor.viewBox).toEqual(before.draft.data.floors[0]!.viewBox);
  expect(floor.metersPerUnit).toBeNull();
  expect(asset.usageApproval.status).toBe('pending');
  expect(after.draft.data.nodes.map(node => node.point)).toEqual(before.draft.data.nodes.map(node => node.point));
  expect(after.draft.data.edges[0]!.distanceMeters).toBeNull();
  expect(after.draft.data.edges[1]!.distanceMeters).toEqual(before.draft.data.edges[1]!.distanceMeters);
  expect(after.draft.data.edges[0]!.guide.arrow).toEqual(before.draft.data.edges[0]!.guide.arrow);
  expect(after.draft.data.edges[0]!.guide.verification.status).toBe('unverified');
});

test('시설 운영 기록과 정류장·노선·출입구 관계는 브라우저에서만 복원됩니다', async ({ page }) => {
  await openFixture(page);
  const nav = page.getByRole('navigation', { name: '관리자 화면' });
  const menu = async (parent: string, label: string) => {
    const toggle = nav.getByRole('button', { name: parent, exact: true });
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    await nav.getByRole('button', { name: label, exact: true }).click();
  };
  await menu('편의시설 분류', '합성 식당 1');
  await page.getByText('시설 운영 기록', { exact: true }).click();
  const facility = page.getByRole('form', { name: 'LABX-D001 운영 기록' });
  await facility.getByLabel('시설 운영시간').fill('합성 운영 09:00–18:00');
  await facility.getByLabel('일', { exact: true }).check();
  await facility.getByLabel('운영 상태').selectOption('open');
  await facility.getByRole('button', { name: '운영 기록 저장' }).click();
  await menu('교통수단', '시내버스 1');
  await page.getByRole('button', { name: '+ 정류장 추가', exact: true }).click();
  const stop = page.getByRole('form', { name: '새 정류장' });
  await stop.getByLabel('방면 또는 정류장 이름').fill('합성 정류장');
  await stop.getByLabel('길안내 도착 지점').selectOption('LABX-D001');
  await stop.getByLabel('연결 출입구').selectOption('station-exits');
  await stop.getByRole('button', { name: '정류장 저장' }).click();
  const route = page.getByRole('form', { name: '새 노선', exact: true });
  await route.getByLabel('버스 번호').fill('LAB-100');
  await route.getByLabel('주요 경유지').fill('합성 경유 위치');
  await route.getByRole('button', { name: '노선 추가' }).click();
  await saveCompleted(page);
  if (evidence) await page.screenshot({ path: join(evidence, 'transport-details.png') });
  await page.reload();
  await menu('출입구', '합성 출입구 1');
  const summary = page.getByRole('region', { name: '연결한 교통수단' });
  await expect(summary).toContainText('합성 정류장');
  await expect(summary).toContainText('LAB-100');
  const nearby = page.getByRole('region', { name: '주변 가볼 만한 곳' });
  await nearby.getByRole('button', { name: '+ 장소 추가', exact: true }).click();
  await nearby.getByLabel('장소 이름').fill('합성 주변 장소');
  await nearby.getByLabel('장소 설명').fill('등록 확인용 합성 설명');
  await nearby.getByLabel('지도 링크').fill('https://example.test/map');
  await nearby.getByRole('button', { name: '장소 저장' }).click();
  await saveCompleted(page);
  await page.reload();
  await menu('출입구', '합성 출입구 1');
  await expect(nearby.getByLabel('지도 링크')).toHaveValue('https://example.test/map');
  if (evidence) await page.screenshot({ path: join(evidence, 'exit-summary.png') });
  await menu('편의시설 분류', '합성 식당 1');
  await page.getByText('시설 운영 기록', { exact: true }).click();
  await expect(facility.getByLabel('시설 운영시간')).toHaveValue('합성 운영 09:00–18:00');
  await expect(facility.getByLabel('일', { exact: true })).toBeChecked();
  if (evidence) await page.screenshot({ path: join(evidence, 'facility-records.png') });
  const backup = await zip(page);
  expect(JSON.stringify(backup.draft)).not.toMatch(/합성 정류장|LAB-100|합성 운영|합성 주변 장소|example\.test/);
  await menu('편의시설 분류', '합성 식당 1');
  await page.getByText('시설 운영 기록', { exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await facility.getByRole('button', { name: '운영 기록 삭제' }).click();
  await expect(facility.getByLabel('시설 운영시간')).toBeEmpty();
  await menu('출입구', '합성 출입구 1');
  page.once('dialog', dialog => dialog.accept());
  await nearby.getByRole('button', { name: '장소 삭제' }).click();
  await expect(nearby.getByRole('form')).toHaveCount(0);
});
