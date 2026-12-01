import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  ...(process.env.MUSIC_PRODUCTION && {
    webServer: { command: 'npm run preview -- --host 127.0.0.1 --port 5174 --strictPort', port: 5174 },
  }),
  testMatch: '**/background-music.spec.ts',
  projects: [ ...base.projects!, { name: 'mobile-webkit', use: { ...devices['iPhone 13'], launchOptions: {} } } ],
});
