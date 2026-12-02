import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  testMatch: ['**/system-flow.spec.ts', '**/prompt-manager-v2.spec.ts', '**/story-reading.spec.ts'],
  grep: /@ui-webkit/,
  projects: [{ name: 'mobile-webkit', use: { ...devices['iPhone 13'], launchOptions: {} } }],
});
