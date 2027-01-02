import { writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import type { Page } from '@playwright/test';
import { redactInspection } from '../../src/services/ai/inspection';
import { later } from '../../src/tests/fixtures/localClockObject';
import { variableReply } from '../../src/tests/fixtures/variableReply';
import { expect, test as base } from './test';

export const preset = 'xia-jin-liang-yuan-41-beta';
export const lengthId = '196fb03f-7154-426b-bd88-16091b2af706';
export const marker = '雨巷书店一场，约九百字。';
export const action = '取下窗台上那封蓝色的信。';
export const opening = '林舟揭开信封的一角。街对面的书店刚刚亮起灯，门檐下有几只麻雀在躲雨。';
export const narrative = opening + '信里只写了短短两行，落款是他熟悉的名字。';
export const summary = '林舟读了一封短信，心情放松。';
export const options = ['去书店问问', '把信收好', '坐下回信'];
const story = '<content>' + narrative + '</content><状态栏>信笺标志</状态栏><suggestions>\n' +
  options.map((text, i) => (i + 1) + '. 选择丨' + text).join('\n') +
  '\n</suggestions><短期记忆>' + summary + '</短期记忆><变量规划>[]</变量规划>';
const credential = 'synthetic-only';
export const answer = '可以把两本书的出版年逐一核对。';
const replies: Record<string, string> = {
  assistant: answer,
  entities: '<接触者>[]</接触者>' + variableReply({ commands: [] }),
  variables: variableReply({ commands: [
    { type: 'SetWorldClock', worldClock: later },
    { type: 'UpdateProtagonist', changes: { emotionText: '放松' } },
  ] }),
  world: JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }),
};

type Post = { model: string; stream?: boolean; messages: { role: string; content: string }[] };
export type Run = {
  baseUrl: string;
  calls: { url: string; authScheme: string; body: Post; status: number }[];
  failEntities?: boolean;
  truncate?: 'continue' | 'regenerate';
  release?: () => void;
  checkpoints: unknown[];
};

function delta(res: ServerResponse, text: string) {
  // Both tag boundaries and non-ASCII characters cross writes.
  for (const content of text) {
    const bytes = Buffer.from('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n');
    const offset = bytes.indexOf(content) + 1;
    res.write(bytes.subarray(0, offset));
    res.write(bytes.subarray(offset));
  }
}

function stream(res: ServerResponse, run: Run) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const prefix = '<content>' + opening;
  delta(res, prefix);
  const finish = () => {
    delta(res, story.slice(prefix.length));
    res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  };
  // Only the first story pauses at a known boundary for a screenshot or user cancellation.
  if (run.calls.length === 1) run.release = finish;
  else finish();
}

export const test = base.extend<{ run: Run }>({
  mockGenerationProbe: false,
  run: async ({ baseURL, context }, use, info) => {
    const run: Run = { baseUrl: '', calls: [], checkpoints: [] };
    let browserPosts = 0;
    context.on('request', request => { if (request.method() === 'POST') browserPosts++; });
    const server = createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', new URL(baseURL!).origin);
      res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
      res.setHeader('Access-Control-Allow-Methods', 'OPTIONS, GET, POST');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && req.url === '/v1/models') return res.end('{"data":[]}');
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(405).end();
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body: Post = JSON.parse(Buffer.concat(chunks).toString());
      const isStory = body.model === 'deepseek-chat' || body.model === 'glm-4-plus';
      const fail = run.failEntities && body.model === 'entities';
      const status = fail ? 401 : isStory || Object.hasOwn(replies, body.model) ? 200 : 400;
      run.calls.push({ url: run.baseUrl + '/chat/completions',
        authScheme: req.headers.authorization?.startsWith('Bearer ') ? 'Bearer' : 'other',
        body: redactInspection(body, [credential], true), status });
      if (fail) run.failEntities = false;
      if (status !== 200) return res.writeHead(status).end('{"error":{"message":"fixture"}}');
      if (isStory && body.stream) return stream(res, run);
      const clipped = run.truncate && run.calls.length === 1;
      const part = '<content>' + opening;
      const content = !isStory ? replies[body.model] : clipped ? part
        : run.truncate === 'continue' ? story.slice(part.length) : story;
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: clipped ? 'length' : 'stop' }] }));
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing loopback mock');
    run.baseUrl = 'http://127.0.0.1:' + address.port + '/v1';
    try { await use(run); }
    finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      // All traffic is from synthetic saves. Keep the authorization scheme only.
      await writeFile(info.outputPath('xiajin-turn.json'), JSON.stringify({
        test: info.title, device: info.project.name, repeatEachIndex: info.repeatEachIndex, retry: info.retry,
        preset, checkpoints: redactInspection(run.checkpoints, [credential], true), count: run.calls.length, browserPosts, method: 'POST', calls: run.calls,
      }, null, 2));
    }
    expect(browserPosts).toBe(run.calls.length);
  },
});

export async function seed(page: Page, run: Run, mode: 'deepseek' | 'openai') {
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ baseUrl, mode, marker, preset, lengthId, credential }) => {
    const [{ SaveRepository }, { localClockGame }, { talentAi }, { createTurnDraft }, { saveAiConfig },
      { CredentialVault }, { settingsKey }, { savePresetSettings }, { builtInPresets }] =
      await Promise.all(['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/localClockObject.ts',
        '/src/tests/fixtures/talentAi.ts', '/src/domain/drafts.ts', '/src/services/ai/configuration.ts',
        '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts', '/src/presets/settings.ts',
        '/src/presets/library.ts'].map(path => import(path)));
    const { config, settings } = talentAi(mode);
    config.channels[0].baseUrl = baseUrl;
    config.channels[0].defaultModel = config.routes.story.modelId = mode === 'deepseek' ? 'deepseek-chat' : 'glm-4-plus';
    config.routes.assistant = { mode: 'independent', channelId: config.channels[0].id, modelId: 'assistant' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(config.channels[0].id, credential);
    settings.runtime.streamStory = mode === 'deepseek';
    settings.prompts.actionOptions = true;
    settings.display.appearance = mode === 'deepseek' ? 'day' : 'night';
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const version = (id: string) => builtInPresets.find((p: { id: string }) => p.id === id).version;
    savePresetSettings({ enabled: true, selected: preset, packages: {
      [preset]: { version: version(preset), entries: { [lengthId]: { content: marker } }, scripts: {} },
    } });
    const state = localClockGame();
    state.playMode = { kind: 'adventure', cityWorldview: '雨天，弄堂里的书店照常营业。' };
    const repo = await SaveRepository.open();
    try {
      const entry = { state, draft: createTurnDraft(state.saveId, state.revision, 'xiajin-turn', 'regular', '') };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    } finally { repo.close(); }
  }, { baseUrl: run.baseUrl, mode, marker, preset, lengthId, credential });
}

export async function snapshot(page: Page, run: Run, phase: string) {
  const result = await page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame('save-a');
      const { records } = await repo.exportRaw('save-a');
      return { state, draft, receipts: records.turnReceipts };
    } finally { repo.close(); }
  });
  const { state, draft, receipts } = result;
  run.checkpoints.push({ phase, calls: run.calls.length, turn: state.turnNumber, revision: state.revision,
    history: state.journal.length, receipts: receipts.length, stageStatus: draft.stageStatus,
    turnId: draft.turnId, storyRevision: draft.storyRevision, writing: draft.storyWriting });
  return result;
}
