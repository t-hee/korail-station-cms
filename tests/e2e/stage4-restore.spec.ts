import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import type { DraftEnvelope } from '../../src/contract';
import type { storeExporterFixture } from '../fixtures/exporter-station';

/** 합성 LABX 초안(editor 명령으로 만든 exporter fixture)을 격리 브라우저 IndexedDB에 넣고 엽니다. */
async function openFixture(page: Page) {
  await page.route('**/stage4-fixture-host', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/stage4-fixture-host');
  await page.evaluate(async () => {
    const fixturePath = '/tests/fixtures/exporter-station.ts';
    const fixture = await import(/* @vite-ignore */ fixturePath) as { storeExporterFixture: typeof storeExporterFixture };
    await fixture.storeExporterFixture('complete');
  });
  await page.goto('/');
}

async function commitText(field: Locator, value: string) {
  await field.fill(value);
  await field.press('Tab');
}

async function savedRevision(page: Page, status = '이 브라우저에 저장됨') {
  await expect(page.getByRole('banner').getByRole('status')).toContainText(status);
  return page.getByTestId('live-draft').textContent();
}
/** 새로고침 직후 바뀐 것이 없으면 자동 저장이 일어나지 않아 '불러오기 완료' 상태로 남습니다. */
const LOADED = '브라우저 초안 불러오기 완료';

async function backup(page: Page) {
  await page.getByRole('banner').getByRole('button', { name: '백업', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'LABX ZIP 백업 내려받기' }).click();
  const raw = unzipSync(readFileSync((await (await pending).path())))['station.json']!;
  return JSON.parse(new TextDecoder().decode(raw)) as DraftEnvelope;
}

test('새로고침 뒤 마지막 작업 위치와 안내 문구를 복원하고 자동 필드를 다시 바꾸지 않습니다', async ({ page }) => {
  await openFixture(page);
  await page.getByRole('button', { name: /^길안내/ }).click();
  await page.getByRole('tab', { name: /구간/ }).click();
  await page.getByRole('button', { name: /LABX-E001/ }).first().click();
  const inspector = page.getByLabel('구간 정보');
  await inspector.getByRole('tab', { name: '안내' }).click();
  // 기존 제목은 입력란 없이 보존 사실만 보입니다.
  await expect(inspector.getByLabel('안내 제목 한국어', { exact: true })).toHaveCount(0);
  await expect(inspector).toContainText('기존 제목 보존: 합성 구간 1 / Synthetic segment 1');
  await commitText(inspector.getByLabel('안내 문구 한국어', { exact: true }), '합성 안내 수정 1');
  const before = await savedRevision(page);

  await page.reload();
  await expect(inspector).toBeVisible();
  await expect(inspector).toContainText('LABX-E001');
  await inspector.getByRole('tab', { name: '안내' }).click();
  await expect(inspector.getByLabel('안내 문구 한국어', { exact: true })).toHaveValue('합성 안내 수정 1');
  await expect(inspector).toContainText('기존 제목 보존: 합성 안내 수정 1 / Synthetic segment 1');
  // 새로고침을 거듭해도 자동 필드를 다시 만들지 않아 저장할 변경이 없고 초안 revision이 그대로입니다.
  expect(await savedRevision(page, LOADED)).toBe(before);
  await page.reload();
  await expect(inspector).toContainText('LABX-E001');
  expect(await savedRevision(page, LOADED)).toBe(before);

  const draft = await backup(page);
  expect(draft.data.edges.find(e => e.id === 'LABX-E001')!.guide).toMatchObject({
    title: { ko: '합성 안내 수정 1', en: 'Synthetic segment 1' }, instruction: { ko: '합성 안내 수정 1', en: 'Synthetic instruction 1' },
    requiredPhoto: '합성 안내 수정 1', photo: { alt: { ko: '합성 사진 1', en: 'Synthetic photo 1' } }, landmark: null,
  });
  expect(draft.data.edges.find(e => e.id === 'LABX-E002')!.guide.title).toEqual({ ko: '합성 구간 2', en: 'Synthetic segment 2' });
});

test('편의시설 메뉴 선택도 새로고침 뒤 같은 화면으로 돌아옵니다', async ({ page }) => {
  await openFixture(page);
  const nav = page.getByRole('navigation', { name: '관리자 화면' });
  await nav.getByRole('button', { name: '편의시설 분류', exact: true }).click();
  await nav.getByRole('button', { name: '합성 물품보관함 3', exact: true }).click();
  await expect(page.getByRole('region', { name: '선택한 분류 편집' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /합성 물품보관함/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: /합성 물품보관함/ })).toBeVisible();
  await expect(page.getByRole('region', { name: '선택한 분류 편집' })).toBeVisible();
});
