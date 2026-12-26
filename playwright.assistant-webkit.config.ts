import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  testMatch: [
    '**/assistant-api.spec.ts', '**/assistant-fusheng.spec.ts', '**/assistant-ui.spec.ts', '**/assistant-tool-protocol.spec.ts',
    '**/assistant-custom*.spec.ts', '**/assistant-chat.spec.ts', '**/assistant-isolation.spec.ts', '**/assistant-npc-delegation.spec.ts',
  ],
  grep: [
    /assistant-(?:api|fusheng|ui|tool-protocol|npc-delegation|custom[\w-]*)\.spec\.ts/,
    /流式回答并在刷新后保留来源|流式回复中途停止|新建、切回与清除会话/,
    /未使用助手时只有正文请求|首页和两个存档的对话相互独立|助手读取后切换存档会中止原流/,
  ],
  use: { ...base.use, launchOptions: {}, screenshot: 'only-on-failure' },
  projects: [{ name: 'assistant-webkit', use: { ...devices['iPhone 13'], browserName: 'webkit' } }],
});
