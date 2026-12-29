import { createServer } from 'node:http';
import type { Page } from '@playwright/test';
import type { TurnDraft } from '../src/domain/drafts';
import { inspectedContext, type RequestInspection } from '../src/services/ai/inspection';
import { checkLiteraryUi } from '../src/tests/fixtures/literaryUi';
import { later } from '../src/tests/fixtures/localClockObject';
import { wireStats } from '../src/tests/fixtures/nativeBytes';
import { variableReply } from '../src/tests/fixtures/variableReply';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { expect, test } from './helpers/test';

const stages = ['story', 'entities', 'variables', 'world'];
const original = '阅读室窗帘为深蓝色。';
const changed = '阅读室窗帘已换成浅灰色。';
const first = { action: '翻开书，静静读几页。', narrative: '林舟把书翻到折角的那页。窗外的雨声轻了，纸页沙沙作响。',
  summary: '林舟在家读书，逐渐放松。', time: later };
const second = { action: '把刚才的几行抄在本子上。', narrative: '林舟拿出笔记本，抄下一段文字。',
  summary: '林舟摘抄了几句。', time: '2026-10-18T09:58:00+08:00' };
const head = '<正文>林舟把书翻到折角的那页。';
const cases = ['stream-switch', 'continue', 'regenerate'] as const;
type Scenario = typeof cases[number];

async function seed(page: Page, stream: boolean, endpoint: string) {
  await page.addInitScript(() => {
    // The next turn's ID is part of its outbound draft.
    // React's number of diagnostic renders varies. Isolate the storage UUID sequence.
    const original = crypto.randomUUID.bind(crypto);
    let serial = 0;
    const documentId = Number(sessionStorage.getItem('turn-test-document') ?? 0) + 1;
    sessionStorage.setItem('turn-test-document', String(documentId));
    Object.defineProperty(crypto, 'randomUUID', { value: () => {
      const stack = new Error().stack;
      if (!stack?.includes('/src/services/storage/saveRepository.ts') &&
          !stack?.includes('/src/services/storage/saveTurnCommit.ts')) return original();
      return '44158dd4-ff36-4538-8' + String(documentId).padStart(3, '0') + '-' + String(++serial).padStart(12, '0');
    } });
  });
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ endpoint, stream, original }) => {
    const [{ SaveRepository }, { localClockGame }, { talentAi }, { createTurnDraft }, { saveAiConfig },
      { CredentialVault }, { settingsKey }, { readPromptResource }, { savePromptOverrides },
      { savePresetSettings }, { editOutput }, { builtInPresets }] =
      await Promise.all(['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/localClockObject.ts',
        '/src/tests/fixtures/talentAi.ts', '/src/domain/drafts.ts', '/src/services/ai/configuration.ts',
        '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts', '/src/prompts/loader.ts',
        '/src/prompts/overrides.ts', '/src/presets/settings.ts', '/src/presets/peintureSettings.ts',
        '/src/presets/library.ts'].map(path => import(path)));
    const { config, settings } = talentAi('openai');
    config.channels[0].baseUrl = endpoint + '/v1';
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(config.channels[0].id, 'synthetic-literary-key');
    settings.runtime.streamStory = stream;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const selected = 'peinture-1118';
    const { version } = builtInPresets.find((preset: { id: string }) => preset.id === selected);
    // Use the built-in direct text preference for the interrupted drafts.
    savePresetSettings({ enabled: true, selected, packages: stream ? {} : {
      [selected]: editOutput({ version, entries: {}, scripts: {} }, { mode: 'off', unescape: false }),
    } });
    const id = 'worldbooks.heijin.worldview';
    savePromptOverrides({ [id]: await readPromptResource(id) + '\n' + original });
    const state = localClockGame();
    state.playMode = { kind: 'adventure', cityWorldview: '雨天，弄堂里的书店照常营业。' };
    const repo = await SaveRepository.open();
    try {
      const entry = { state, draft: createTurnDraft(state.saveId, state.revision, 'literary-turn', 'regular', '') };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    } finally { repo.close(); }
  }, { endpoint, stream, original });
  await loadGameReader(page, () => page.goto('/#game/save-a'));
}

async function switchAndReload(page: Page, keepWriting: boolean) {
  await page.evaluate(async ({ original, changed, keepWriting }) => {
    const [{ savePresetSettings, readPresetSettings }, { promptOverrides, savePromptOverrides }, { settingsKey }] =
      await Promise.all(['/src/presets/settings.ts', '/src/prompts/overrides.ts', '/src/ui/settings/model.ts']
        .map(path => import(path)));
    const id = 'worldbooks.heijin.worldview';
    savePromptOverrides({ [id]: promptOverrides()[id].replace(original, changed) });
    if (!keepWriting) {
      savePresetSettings({ ...readPresetSettings(), selected: 'peinture-1124' });
      const settings = JSON.parse(localStorage.getItem(settingsKey)!);
      settings.runtime.streamStory = false;
      localStorage.setItem(settingsKey, JSON.stringify(settings));
    }
  }, { original, changed, keepWriting });
  await loadGameReader(page, () => page.reload());
}

// Collect the production inspector's module order before each document is replaced.
async function inspection(page: Page) {
  return page.evaluate(async () => {
    const { requestInspections } = await import('/src/services/ai/inspection.ts' as string);
    const records: readonly RequestInspection[] = requestInspections.getSnapshot();
    return [...records].reverse().map(({ stage, route, scope, status }) => ({
      stage, model: route.model, protocol: route.protocol, mode: scope?.mode, modules: scope?.modules, status,
    }));
  });
}

async function saved(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame('save-a');
      const { records } = await repo.exportRaw('save-a');
      return { state, draft, receipts: records.turnReceipts };
    } finally { repo.close(); }
  });
}

// Observe only completed IndexedDB transactions. The final commit replaces the old draft.
async function observeCandidates(page: Page, turnId: string) {
  return page.evaluateHandle(turnId => {
    const result = { candidates: [] as number[][], writing: undefined as TurnDraft['storyWriting'] };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: TurnDraft, ...args) {
      const request = put.call(this, value, ...args);
      if (this.name === 'drafts' && value.turnId === turnId && value.story) {
        const revisions = [value.executionRevision, value.storyRevision, value.entities?.candidateRevision ?? 0,
          value.variables?.candidateRevision ?? 0, value.world?.candidateRevision ?? 0];
        this.transaction.addEventListener('complete', () => {
          result.candidates.push(revisions);
          result.writing = value.storyWriting;
        });
      }
      return request;
    };
    return result;
  }, turnId);
}

function respond(data: typeof first, length: boolean, resume: boolean, tool: boolean, stream: boolean) {
  const story = `<正文>${data.narrative}</正文><短期记忆>${data.summary}</短期记忆><变量规划>[]</变量规划>`;
  const content = length ? head : resume ? story.slice(head.length) : story;
  if (!tool) return { json: { choices: [{ message: { content }, finish_reason: length ? 'length' : 'stop' }] } };
  const args = JSON.stringify({ content });
  const call = { id: 'turn-tool', type: 'function', function: { name: 'actual_content', arguments: args } };
  if (!stream) return { json: { choices: [{ message: { tool_calls: [call] }, finish_reason: 'tool_calls' }] } };
  const body = [
    { delta: { tool_calls: [{ ...call, index: 0, function: { ...call.function, arguments: args.slice(0, 17) } }] } },
    { delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(17) } }] } },
    { delta: {}, finish_reason: 'tool_calls' },
  ].map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n').join('') + 'data: [DONE]\n\n';
  return { contentType: 'text/event-stream', body };
}

function mockReply(scenario: Scenario, index: number, body: string) {
  const { model, messages, tools, stream } = JSON.parse(body);
  const data = index > 4 && scenario === 'stream-switch' ? second : first;
  if (model === 'story') {
    const initial = index === 1;
    const resume = scenario === 'continue' && !initial;
    const tool = scenario === 'stream-switch' || (scenario === 'regenerate' && !initial);
    expect(Boolean(stream)).toBe(scenario === 'stream-switch' && initial);
    expect(tools?.map((t: { function: { name: string } }) => t.function.name) ?? [])
      .toEqual(tool ? ['wave_context_reference', 'actual_content'] : resume ? [] : ['wave_context_reference']);
    expect(body).toContain(data.action);
    expect(body).toContain(initial || resume ? original : changed);
    expect(body).not.toContain(initial || resume ? changed : original);
    if (resume) {
      expect(messages.at(-2)).toMatchObject({ role: 'assistant', content: head });
      expect(messages.at(-1).content).toContain('【续写】');
    } else expect(body).not.toContain('【续写】');
    if (data === second) expect(body).toContain(first.narrative);
    return respond(data, !tool && initial, resume, tool, stream);
  }
  if (model === 'world') expect(inspectedContext(messages)?.SAVE_STATE).toMatchObject({
    worldClock: data.time, protagonist: { emotionText: '放松' },
  });
  const replies: Record<string, string> = {
    entities: '<接触者>[]</接触者>' + variableReply({ commands: [] }),
    variables: variableReply({ commands: [
      { type: 'SetWorldClock', worldClock: data.time },
      { type: 'UpdateProtagonist', changes: { emotionText: '放松' } },
    ] }),
    world: JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }),
  };
  return { json: { choices: [{ message: { content: replies[model] }, finish_reason: 'stop' }] } };
}

// A loopback HTTP mock keeps Chromium's module cache enabled across real page reloads.
async function watch(scenario: Scenario) {
  const requests: { model: string; body: string; reply: string }[] = [];
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const body = raw.toString('utf8');
    expect(Buffer.from(body).equals(raw)).toBe(true);
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/chat/completions');
    const response = mockReply(scenario, requests.length + 1, body);
    const reply = response.body ?? JSON.stringify(response.json);
    requests.push({ model: JSON.parse(body).model, body, reply });
    res.writeHead(200, { 'Content-Type': response.contentType ?? 'application/json' }).end(reply);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const socket = server.address();
  if (!socket || typeof socket === 'string') throw Error('Missing loopback mock');
  return { server, endpoint: 'http://127.0.0.1:' + socket.port, requests };
}

async function play(page: Page, scenario: Scenario, data: typeof first, requests: { model: string }[]) {
  const before = await saved(page);
  const turnId = before.draft.turnId;
  const number = before.state.turnNumber + 1;
  const inspections: Awaited<ReturnType<typeof inspection>> = [];
  let writes = await observeCandidates(page, turnId);
  await page.locator('#player-input').fill(data.action);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  if (scenario !== 'stream-switch') {
    const partial = page.getByRole('article', { name: '未完成的正文' });
    await expect(partial).toBeVisible();
    const interrupted = await saved(page);
    expect(interrupted.draft.storyPartial).toMatchObject({ text: head, continuations: 0,
      writing: { source: 'preset', id: 'peinture-1118' } });
    expect(interrupted.state).toEqual(before.state);
    expect(interrupted.receipts).toEqual(before.receipts);
    expect((await writes.jsonValue()).candidates).toEqual([]);
    inspections.push(...await inspection(page));
    await switchAndReload(page, scenario === 'continue');
    await expect(partial).toBeVisible();
    expect(await saved(page)).toEqual(interrupted);
    expect(requests.map(row => row.model)).toEqual(['story']);
    writes = await observeCandidates(page, turnId);
    if (await page.locator('dialog.mobile-diagnostics-sheet[open]').isVisible()) await page.keyboard.press('Escape');
    await partial.getByRole('button', { name: scenario === 'continue' ? '继续写这段' : '重新生成正文', exact: true }).click();
    // Explicit replacement generates Story only. The player then resumes the remaining stages.
    if (scenario === 'regenerate') {
      const next = page.getByRole('button', { name: '继续生成人物与实体', exact: true });
      await expect(next).toBeEnabled();
      expect(requests.map(row => row.model)).toEqual(['story', 'story']);
      expect((await saved(page)).state).toEqual(before.state);
      await next.click();
    }
  }
  await waitForCommittedTurn(page, number);
  await expect(page.getByTestId('story-reader').getByText(data.narrative, { exact: true })).toHaveCount(1);
  const { candidates, writing } = await writes.jsonValue();
  expect(writing).toMatchObject({ source: 'preset', id: data === second || scenario === 'regenerate' ? 'peinture-1124' : 'peinture-1118' });
  expect(candidates).toEqual([
    [0, 1, 0, 0, 0],
    [1, 1, 0, 0, 0], [1, 1, 1, 0, 0],
    [2, 1, 1, 0, 0], [2, 1, 1, 2, 0],
    [3, 1, 1, 2, 0], [3, 1, 1, 2, 3],
  ]);
  const committed = await saved(page);
  expect(committed.state).toMatchObject({ revision: before.state.revision + 1, turnNumber: number,
    worldClock: data.time, protagonist: { emotionText: '放松' } });
  expect(committed.state.journal).toMatchObject([...before.state.journal, {
    turnId, playerAction: data.action, story: { narrative: data.narrative, summary: data.summary },
  }]);
  expect(committed.receipts).toHaveLength(before.receipts.length + 1);
  expect(committed.receipts).toContainEqual(expect.objectContaining({ value: expect.objectContaining({
    turnId, revision: committed.state.revision, nextTurnId: committed.draft.turnId,
  }) }));
  expect(committed.draft.storyPartial).toBeUndefined();
  inspections.push(...await inspection(page));
  expect(inspections.map(row => row.stage)).toEqual(scenario === 'stream-switch' ? stages : ['story', ...stages]);
  if (data === first && scenario === 'stream-switch') await switchAndReload(page, false);
  else await loadGameReader(page, () => page.reload());
  await waitForCommittedTurn(page, number);
  expect(await saved(page)).toEqual(committed);
  return { candidates, writing, inspections, stateSha256: wireStats(JSON.stringify(committed.state)).sha256,
    turnNumber: number, revision: committed.state.revision, receipts: committed.receipts.length };
}

test.use({ fixedTime: '2026-10-18T01:50:00.000Z' });
for (const scenario of cases) {
  test('文学四阶段实发、候选落盘与刷新读档 ' + scenario, async ({ page }, info) => {
    const { server, requests, endpoint } = await watch(scenario);
    try {
      await seed(page, scenario === 'stream-switch', endpoint);
      const turns = [await play(page, scenario, first, requests)];
      if (scenario === 'stream-switch') turns.push(await play(page, scenario, second, requests));
      expect(requests.map(row => row.model)).toEqual(scenario === 'stream-switch' ? [...stages, ...stages] : ['story', ...stages]);
      await checkLiteraryUi(info, scenario, requests, turns);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
}
