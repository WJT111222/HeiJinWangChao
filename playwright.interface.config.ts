import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  testMatch: ['**/geography-visual.spec.ts', '**/geography-catalog.spec.ts', '**/global-travel.spec.ts', '**/global-compat.spec.ts',
    '**/partner-variable-edits.spec.ts', '**/pure-love-creation.spec.ts', '**/pure-love-diary.spec.ts', '**/pure-love-archive.spec.ts',
    '**/dynasty-theater.spec.ts', '**/theater-literary.spec.ts', '**/theater-host.spec.ts',
    '**/city-night-followups.spec.ts', '**/system-flow.spec.ts', '**/prompt-manager-v2.spec.ts',
    '**/beta-neutral-copy.spec.ts', '**/game-window.spec.ts', '**/day-appearance.spec.ts',
    '**/story-reading.spec.ts', '**/story-scroll-navigation.spec.ts', '**/mobile-reading.spec.ts', '**/automatic-settlement.spec.ts', '**/variables-context-recovery.spec.ts',
    '**/global-worldbooks.spec.ts', '**/main-worldbooks.spec.ts', '**/worldbook-story.spec.ts', '**/worldbook-version.spec.ts', '**/worldbook-multi.spec.ts',
    '**/creation-completion.spec.ts', '**/creation-draft-reset.spec.ts', '**/custom-talent-upgrade.spec.ts', '**/custom-talent-storage.spec.ts', '**/custom-talent-requests.spec.ts', '**/custom-talent-ai.spec.ts', '**/custom-talents.spec.ts'],
  grep: /@ui-webkit/,
  projects: [{ name: 'mobile-webkit', use: { ...devices['iPhone 13'], launchOptions: {} } }],
});
