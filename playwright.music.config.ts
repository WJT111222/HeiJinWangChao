import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

process.env.MUSIC_CAPTURE_HTTP = '1';

export default defineConfig({
  ...base,
  // Each official-catalog test owns this local server's request history.
  workers: 1,
  webServer: { command: 'node e2e/helpers/musicTestServer.mjs', port: 5174 },
  projects: [ ...base.projects!, { name: 'mobile-webkit', use: { ...devices['iPhone 13'], launchOptions: {} } } ],
  testMatch: '**/background-music.spec.ts',
});
