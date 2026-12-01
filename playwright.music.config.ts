import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  testMatch: '**/background-music.spec.ts',
  projects: [ ...base.projects!, { name: 'mobile-webkit', use: { ...devices['iPhone 13'], launchOptions: {} } } ],
});
