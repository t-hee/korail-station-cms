import { defineConfig } from '@playwright/test';

const port = Number(process.env.CMS_E2E_PORT ?? 5173);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('CMS_E2E_PORT 범위를 확인하세요.');
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: 'tests/e2e',
  testIgnore: ['**/release-console.spec.ts', '**/djn-pilot.spec.ts', '**/stage5-release-flow.spec.ts', '**/stage71-limit-blockers.spec.ts'],
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    channel: process.env.PW_CHANNEL ?? 'chrome',
  },
  webServer: {
    command: `npx vite --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    env: { VITE_STATION_API_ORIGIN: 'http://127.0.0.1:49185' },
  },
});
