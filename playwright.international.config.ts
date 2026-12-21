import { defineConfig } from '@playwright/test';
import base from './playwright.interface.config';

export default defineConfig({
  ...base,
  testMatch: ['**/international-selector.spec.ts', '**/international-journey.spec.ts'],
});
