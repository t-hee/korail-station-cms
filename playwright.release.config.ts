import { defineConfig } from '@playwright/test';
import base from './playwright.config';

const baseURL = 'http://127.0.0.1:49183';

export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: ['**/release-console.spec.ts', '**/stage5-release-flow.spec.ts', '**/stage71-limit-blockers.spec.ts'],
  use: { ...base.use, baseURL },
  webServer: {
    command: 'npx vite --host 127.0.0.1 --port 49183 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
    env: { VITE_STATION_RELEASE_ENABLED: 'true' },
  },
});
