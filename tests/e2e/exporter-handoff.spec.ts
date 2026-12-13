import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { FixtureKind } from '../fixtures/exporter-station';

for (const kind of ['complete', 'incomplete'] as const satisfies readonly FixtureKind[]) {
  test(`실제 IndexedDB 초안을 CMS 백업 버튼으로 내보냅니다 · ${kind}`, async ({ page }, testInfo) => {
    await page.route('**/exporter-fixture-host', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>합성 ZIP 시험</title>' }));
    await page.goto('/exporter-fixture-host');
    await page.evaluate(async (mode) => {
      const modulePath = '/tests/fixtures/exporter-station.ts';
      const fixtures = await import(/* @vite-ignore */ modulePath) as typeof import('../fixtures/exporter-station');
      await fixtures.storeExporterFixture(mode);
    }, kind);
    await page.goto('/');
    await expect(page.getByTestId('live-draft')).toContainText('LABX');

    const tabs = page.getByRole('navigation', { name: '관리자 화면' });
    const legacyRegistration = Boolean(process.env.CMS_E2E_REGISTRATION_URL);
    await tabs.getByRole('button', { name: legacyRegistration ? 'QR·목적지·메뉴' : 'QR 관리', exact: true }).click();
    const secondQr = page.getByRole('form', { name: 'LABX-PLATFORM-B', exact: true });
    await expect(secondQr.getByLabel('QR 상태')).toHaveValue('active');
    await expect(secondQr.getByLabel('출발 지점')).toHaveValue('LABX-N001');
    await expect(page.getByRole('form', { name: 'LABX-PLATFORM-A', exact: true }).getByLabel('출발 지점')).toHaveValue('LABX-N001');
    if (kind === 'complete') {
      await expect(secondQr.getByLabel('위치 설명 영어')).toHaveValue('Synthetic platform QR B location description');
      if (!legacyRegistration) {
        await tabs.getByRole('button', { name: '편의시설 분류', exact: true }).click();
        await page.getByRole('button', { name: '목적지·메뉴 관리' }).click();
      }
      const dining = page.getByRole('form', { name: 'dining', exact: true });
      await expect(dining.getByRole('combobox')).toHaveValue('facilities');
      await expect(dining.getByRole('checkbox', { name: /LABX-D001/ })).toBeChecked();
      const lockers = page.getByRole('form', { name: 'luggage-lockers', exact: true });
      await expect(lockers.getByRole('checkbox', { checked: true })).toHaveCount(3);
    } else if (!process.env.CMS_E2E_REGISTRATION_URL) {
      const notice = secondQr.getByRole('status');
      await expect(notice).toContainText('위치 설명 한국어 · 위치 설명 영어');
      await expect(notice).toHaveCSS('position', 'static');
    }

    await tabs.getByRole('button', { name: '백업·클라우드' }).click();
    // 5단계: 항목별 수동 검증 기록 화면은 없앴다. 기존 검증 이력은 데이터에 그대로 남는다.
    await expect(page.getByRole('region', { name: '자료 검증 기록' })).toHaveCount(0);
    const downloadEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'LABX ZIP 백업 내려받기' }).click();
    const download = await downloadEvent;
    const external = process.env.CMS_EXPORTER_OUTPUT_DIR;
    if (external) await mkdir(external, { recursive: true });
    await download.saveAs(external ? join(external, `LABX-${kind}.zip`) : testInfo.outputPath(`LABX-${kind}.zip`));
    expect(await download.failure()).toBeNull();
  });
}
