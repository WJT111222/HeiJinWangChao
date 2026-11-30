import { defineConfig, devices } from '@playwright/test';

const port = process.env.STORAGE_TEST_PORT ?? '5174';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: '../../e2e',
  testMatch: 'storage-upgrade.browser.ts',
  retries: 0,
  workers: 2,
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Pixel 7'], launchOptions: { executablePath: process.env.CHROMIUM_PATH } } },
    { name: 'webkit', use: { ...devices['iPhone 13'] } },
  ],
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
    cwd: process.env.STORAGE_PREVIEW_ROOT ?? process.cwd(),
    url: baseURL,
    reuseExistingServer: false,
  },
});
