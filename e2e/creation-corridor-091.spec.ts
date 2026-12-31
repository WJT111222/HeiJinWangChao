import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Locator, Page } from '@playwright/test';
import { expect, test as base } from './helpers/test';
import { loadGameReader } from './helpers/gameReader';
import { chooseStoryPreset, storyPresetVersion } from './helpers/storyPreset';
import { seedHuluGame } from './huluhuluGame';

const preset = 'creation-corridor-091-3';
const version = '0.91_3-heijin.1';
const old = 'creation-corridor-086';
const script = '9ad30461-cce9-40d1-8789-7322dd39b28f';
const tool = 'output_everything_here';
const key = 'heijin.story-presets.v1';
const header = '合成头部东港';
const action = '合成输入西桥';
const marked = '出发前{{LATEST_USER_INPUT}}抵达后';
const expanded = '出发前' + action + '抵达后';
const text = '林舟在港口等到了一艘小船。';
const summary = '林舟等到了船。';
const content = '<scene_time>预设时钟</scene_time><draft>合成提纲</draft><now_plot>' + text +
  '<action>预设行动</action></now_plot><summary>' + summary + '</summary><变量规划>[]</变量规划>';
const writing = { source: 'preset', id: preset, version };
const selected = { toolTransport: true, toolChoiceStrategy: 'named', textLibraryPromptEnabled: true,
  textLibraryUserInputEnabled: true, systemPromptSlot: 1, userInputSlot: 2 };
const override = { version, entries: {}, scripts: {}, scriptVariables: { [script]: { ...selected,
  systemPromptSlots: ['备用头部', header, '', ''], userInputSlots: ['备用输入', '', action, ''] } } };
const generate = (page: Page) => page.getByRole('button', { name: '生成开局正文', exact: true }).click();
const reader = (page: Page) => page.locator('.story-entry.latest:not([aria-busy="true"]) .story-reading');

type Reply = 'tool' | 'plain' | 'malformed' | 'partial' | 'resume' | 'reject';
type Post = { model: string; stream?: boolean; messages: { role: string; content: string }[];
  tool_choice?: unknown; tools?: { function: { name: string } }[] };
function record(body: Post) {
  const context = body.model === 'entities' && body.messages.find(m => m.content.startsWith('<GAME_CONTEXT>'));
  const roles = (marker: string) => body.messages.flatMap(m => Array(m.content.split(marker).length - 1).fill(m.role));
  return { model: body.model, stream: body.stream === true, header: roles(header), action: roles(action),
    atStart: body.messages.find(m => m.role === 'system')?.content.startsWith(header + '\n\n') ?? false,
    plainInput: body.messages.some(m => m.role === 'user' && m.content === '上船'),
    withinInput: roles(expanded), unexpanded: roles('{{LATEST_USER_INPUT}}'),
    ...(context && { playerAction: JSON.parse(context.content.split('\n')[1]).PLAYER_ACTION }),
    unused: roles('备用头部').length + roles('备用输入').length,
    tools: body.tools?.map(row => row.function.name) ?? [], choice: body.tool_choice ?? null,
    resume: body.messages.at(-1)?.content.includes('【续写】') === true };
}
const expected = { model: 'fixture', stream: false, header: ['system'], action: ['user'], unused: 0,
  atStart: true, plainInput: false, withinInput: ['user'], unexpanded: [],
  tools: [tool], choice: { type: 'function', function: { name: tool } }, resume: false };

const head = '林舟走上码头，抬头看见';
const tail = '船正缓缓驶来。';
function respond(res: ServerResponse, reply: Reply, stream: boolean) {
  const args = reply === 'malformed' ? '{"content":' : JSON.stringify({ content });
  const call = { type: 'function', id: 'fixture-delivery', function: { name: tool, arguments: args } };
  if (reply === 'reject') { res.writeHead(429).end('{"error":"synthetic failure"}'); return; }
  if (stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    const frame = (delta: unknown, finish_reason?: string) => res.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n');
    const cut = args.indexOf('<now_plot>') + 5;
    frame({ tool_calls: [{ ...call, index: 0, function: { name: tool, arguments: args.slice(0, cut) } }] });
    frame({ tool_calls: [{ index: 0, function: { arguments: args.slice(cut) } }] });
    frame({}, 'tool_calls');
    res.end('data: [DONE]\n\n');
    return;
  }
  const deliver = reply === 'tool' || reply === 'malformed';
  const plain = reply === 'partial' ? '<scene_time>预设时钟</scene_time><now_plot>' + head
    : reply === 'resume' ? tail + '</now_plot><summary>' + summary + '</summary><变量规划>[]</变量规划>' : content;
  const message = deliver ? { content: null, tool_calls: [call] } : { content: plain };
  res.end(JSON.stringify({ choices: [{ message, finish_reason: deliver ? 'tool_calls' : reply === 'partial' ? 'length' : 'stop' }] }));
}

type Run = { baseUrl: string; posts: Post[]; replies: Reply[]; requests: ReturnType<typeof record>[]; evidence: Record<string, unknown> };
const test = base.extend<{ run: Run }>({
  mockGenerationProbe: false,
  run: async ({ baseURL }, use, info) => {
    const run: Run = { baseUrl: '', posts: [], replies: [], requests: [], evidence: {} };
    const server = createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', new URL(baseURL!).origin);
      res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
      res.setHeader('Access-Control-Allow-Methods', 'OPTIONS, GET, POST');
      if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && req.url === '/v1/models') { res.end('{"data":[]}'); return; }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(405).end(); return; }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body: Post = JSON.parse(Buffer.concat(chunks).toString());
      run.posts.push(body);
      const post = record(body);
      const reply = run.replies[run.requests.length];
      run.requests.push(post);
      if (!reply) { res.writeHead(500).end(); return; }
      respond(res, reply, post.stream);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    run.baseUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1';
    try { await use(run); }
    finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await info.attach('creation-corridor-091.json', { contentType: 'application/json', body: JSON.stringify({
        test: info.title, device: info.project.name, round: info.repeatEachIndex + 1, retry: info.retry,
        preset, version, count: run.requests.length, requests: run.requests, ...run.evidence,
      }, null, 2) });
    }
    expect(run.requests).toHaveLength(run.replies.length);
  },
});

async function literary(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const back = dialog.getByRole('button', { name: '返回设置', exact: true });
  if (await back.isVisible()) await back.click();
  await dialog.getByRole('button', { name: '文学预设', exact: true }).click();
  return dialog;
}
async function switchTo(page: Page, id: string, dialog?: Locator) {
  const settings = dialog ?? await literary(page);
  await chooseStoryPreset(settings, id);
  await expect(storyPresetVersion(settings)).toHaveValue(id);
  await Promise.all([page.waitForNavigation(), settings.getByRole('button', { name: '保存预设并刷新' }).click()]);
}
async function editor(page: Page, id = preset) {
  const settings = await literary(page);
  await expect(storyPresetVersion(settings)).toHaveValue(id);
  await settings.getByRole('button', { name: '创世回廊设置', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '创世回廊设置', exact: true });
  await panel.getByRole('button', { name: '⚙ 创世回廊', exact: true }).click();
  await expect(panel.getByRole('checkbox', { name: '工具调用反截断' })).toBeVisible();
  return panel;
}
async function save(panel: Locator) {
  await panel.getByRole('button', { name: '保存调整' }).click();
  await expect(panel.getByRole('status')).toContainText('已保存');
}
async function slot(panel: Locator, name: '头部文本' | '用户输入文本', index: number, value?: string) {
  const selection = panel.getByRole('combobox', { name: name + '槽位' });
  await selection.selectOption({ value: String(index) });
  await expect(selection).toHaveValue(String(index));
  const input = panel.getByRole('textbox', { name: name + '槽内容' });
  if (value !== undefined) await input.fill(value);
  return input;
}

const load = (page: Page) => loadGameReader(page, () => page.goto('/?saved#game/peinture-smoke'));
async function seed(page: Page, run: Run, stream = false, input = marked) {
  await seedHuluGame(page, { preset: null, baseUrl: run.baseUrl, stream, action: input });
  await page.evaluate(({ key, preset, override }) => localStorage.setItem(key,
    JSON.stringify({ enabled: true, selected: preset, packages: { [preset]: override } })), { key, preset, override });
  await load(page);
}
function draft(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const d = await repo.loadDraft('peinture-smoke');
      return { saveId: d.saveId, turnId: d.turnId, status: d.stageStatus.story, revision: d.storyRevision,
        writing: d.storyWriting, summary: d.story?.summary, narrative: d.story?.narrative, partial: d.storyPartial ?? null };
    } finally { repo.close(); }
  });
}
async function delivered(page: Page, run: Run) {
  await generate(page);
  await expect(reader(page)).toContainText(text);
  await expect(reader(page)).not.toContainText(/预设时钟|预设行动|合成提纲|now_plot|<summary>|output_everything_here/);
  run.evidence.draft = await draft(page);
  expect(run.evidence.draft).toMatchObject({ saveId: 'peinture-smoke', turnId: 'fixture-turn', status: 'ready',
    revision: 1, writing, summary, narrative: text, partial: null });
}

test('回廊 091 主场景 · 文本槽保存刷新、工具交付与正文落盘', { tag: '@core' }, async ({ page, run }) => {
  run.replies.push('tool');
  await seedHuluGame(page, { preset: null, baseUrl: run.baseUrl, action: marked });
  await switchTo(page, preset);
  const panel = await editor(page);
  await expect(panel.getByText('已启用 47 项', { exact: true })).toBeVisible();
  await expect(panel.getByText(/时间和天气敏感只影响叙事提示/)).toBeVisible();
  const transport = panel.getByRole('checkbox', { name: '工具调用反截断' });
  await expect(transport).not.toBeChecked();
  await transport.check();
  await expect(panel.getByRole('combobox', { name: '工具调用方式' })).toHaveValue('named');
  const enableHeader = panel.getByRole('checkbox', { name: '启用头部文本插入' });
  await expect(enableHeader).not.toBeChecked();
  await enableHeader.check();
  await expect(panel.getByRole('checkbox', { name: '启用用户输入文本插入' })).toBeChecked();
  await slot(panel, '头部文本', 1, header);
  await slot(panel, '用户输入文本', 2, action);
  await save(panel);
  await load(page);
  const saved = await page.evaluate(({ key, script }) => {
    const pref = JSON.parse(localStorage.getItem(key)!);
    const pkg = pref.packages[pref.selected], vars = pkg.scriptVariables[script];
    return { selected: pref.selected, version: pkg.version, tool: vars.toolTransport, enabled: vars.textLibraryPromptEnabled,
      system: vars.systemPromptSlot, header: vars.systemPromptSlots[vars.systemPromptSlot],
      user: vars.userInputSlot, action: vars.userInputSlots[vars.userInputSlot] };
  }, { key, script });
  run.evidence.afterRefresh = saved;
  expect(saved).toEqual({ selected: preset, version, tool: true, enabled: true, system: 1, header, user: 2, action });
  expect(run.requests).toEqual([]);
  await delivered(page, run);
  expect(run.requests).toEqual([expected]);
});

test('回廊 091 普通输入不带标记时只插入头部，工具交付不变', async ({ page, run }) => {
  run.replies.push('tool');
  await seed(page, run, false, '上船');
  await delivered(page, run);
  expect(run.requests).toEqual([{ ...expected, plainInput: true, action: [], withinInput: [] }]);
});

for (const stream of [true, false]) test('回廊 091 ' + (stream ? 'SSE 工具参数跨标签分块' : '未调用工具时回退到普通文字'),
  async ({ page, run }) => {
    run.replies.push(stream ? 'tool' : 'plain');
    await seed(page, run, stream);
    await delivered(page, run);
    expect(run.requests).toEqual([{ ...expected, stream }]);
  });

test('回廊 091 工具参数异常时不写正文，刷新后手动重试只保存一次', async ({ page, run }) => {
  run.replies.push('malformed', 'tool');
  await seed(page, run);
  await generate(page);
  await expect.poll(() => draft(page)).toMatchObject({ status: 'failed', revision: 0, partial: null });
  const failed = await draft(page);
  run.evidence.failed = failed;
  expect(failed.narrative).toBeUndefined();
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible();
  expect(await draft(page)).toEqual(failed);
  expect(run.requests).toEqual([expected]);
  await delivered(page, run);
  expect(run.requests).toEqual([expected, expected]);
});

const oldVersion = '0.86-2-heijin.1';
const oldPrefs = { ...override, version: oldVersion, scriptVariables: { [script]: { ...override.scriptVariables[script],
  systemPromptSlots: ['', '旧回廊头部', '', ''], userInputSlots: ['', '', '旧回廊输入', ''] } } };

for (const id of [old, preset]) test('回廊截断后刷新并续写同一草稿，人物阶段不携带正文设置 ' + id,
  async ({ page, run }) => {
    // Stop at the next stage so Story and its one continuation can be inspected independently.
    run.replies.push('partial', 'resume', 'reject');
    await seedHuluGame(page, { preset: null, baseUrl: run.baseUrl, action: id === old ? '上船' : marked });
    const plain = { ...override, version: id === old ? oldVersion : version, scriptVariables: {
      [script]: { ...override.scriptVariables[script], toolTransport: false },
    } };
    await page.evaluate(({ key, id, plain }) => {
      localStorage.setItem(key, JSON.stringify({ enabled: true, selected: id, packages: { [id]: plain } }));
      const ai = JSON.parse(localStorage.getItem('heijin.ai.v1')!);
      ai.routes.entities = { mode: 'independent', channelId: 'fixture-channel', modelId: 'entities' };
      localStorage.setItem('heijin.ai.v1', JSON.stringify(ai));
    }, { key, id, plain });
    await load(page);
    await generate(page);
    const partial = page.getByRole('article', { name: '未完成的正文' });
    await expect(partial).toContainText(head);
    const before = await draft(page);
    run.evidence.interrupted = before;
    expect(before).toMatchObject({ status: 'failed', revision: 0, partial: { continuations: 0, text: '<正文>' + head,
      writing: { source: 'preset', id, version: plain.version } } });
    await page.reload();
    await expect(partial).toContainText(head);
    expect(await draft(page)).toEqual(before);
    expect(run.requests).toHaveLength(1);
    await partial.getByRole('button', { name: '继续写这段', exact: true }).click();
    await expect.poll(() => run.requests.map(r => r.model)).toEqual(['fixture', 'fixture', 'entities']);
    const saved = await draft(page);
    run.evidence.resumed = saved;
    expect(saved).toMatchObject({ turnId: before.turnId, status: 'ready', revision: 1, partial: null,
      writing: before.partial.writing, narrative: head + tail, summary });
    const story = { ...expected, tools: [], choice: null,
      ...(id === old ? { atStart: false, withinInput: [] } : {}) };
    expect(run.requests[0]).toEqual(story);
    expect(run.requests[1]).toEqual({ ...story, resume: true });
    expect(run.requests[2]).toMatchObject({ header: [], action: [], unused: 0, tools: [], resume: false,
      playerAction: id === old ? '上船' : marked });
  });

async function seedPreferences(page: Page, run: Run, selected: string, packages: Record<string, unknown>, action?: string) {
  await page.addInitScript(({ key, selected, packages }) => {
    if (window !== window.top || sessionStorage.getItem('corridor-seeded')) return;
    sessionStorage.setItem('corridor-seeded', '1');
    localStorage.setItem(key, JSON.stringify({ enabled: true, selected, packages }));
  }, { key, selected, packages });
  await seedHuluGame(page, { preset: null, baseUrl: run.baseUrl, action });
}

type SlotGroup = '头部文本' | '用户输入文本';
const groups = ['头部文本', '用户输入文本'] as const;
const custom = [1, 2, 3] as const;

// 与 C0 合成记录相同。已有八段玩家文字，两个版本共用脚本 ID。
function occupied(release: '091' | '086') {
  return { version: release === '091' ? version : oldVersion, entries: {}, scripts: {}, scriptVariables: {
    [script]: { textLibraryPromptEnabled: true, textLibraryUserInputEnabled: true, systemPromptSlot: 0, userInputSlot: 0,
      systemPromptSlots: [0, ...custom].map(i => '合成头部-C0-' + release + '-' + i + '\n灯塔🗼'),
      userInputSlots: [0, ...custom].map(i => '合成输入-C0-' + release + '-' + i + '\n海港🌊') },
  } };
}
const occupiedPacks = { [preset]: occupied('091'), [old]: occupied('086') };
const originalSlots = occupiedPacks[preset].scriptVariables[script];

async function readSlots(page: Page, id = preset) {
  const pref = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), key);
  expect(pref.selected).toBe(id);
  const other = id === old ? preset : old;
  expect(pref.packages[other]).toEqual(occupiedPacks[other]);
  return pref.packages[id].scriptVariables[script];
}

// 独立读取原件的两个字符串常量。仅 textarea DOM 将 CRLF 规范化为 LF。
async function builtin(group: SlotGroup): Promise<string> {
  const { readFileSync } = await import('node:fs');
  const raw = JSON.parse(readFileSync('src/presets/corridor/v0.91_3.json', 'utf8'));
  const source: string = raw.extensions.tavern_helper.scripts[0].content;
  const prefix = 'const DEFAULT_' + (group === '头部文本' ? 'SYSTEM_PROMPT' : 'USER_INPUT') + '_LIBRARY_TEXT = ';
  const line = source.split('\n').find(row => row.trimStart().startsWith(prefix))!;
  return JSON.parse(line.trim().slice(prefix.length, -1));
}
async function checkBuiltin(panel: Locator, group: SlotGroup) {
  const selection = panel.getByRole('combobox', { name: group + '槽位' });
  await expect(selection).toHaveValue('0');
  const input = panel.getByRole('textbox', { name: group + '槽内容' });
  await expect(input).toHaveJSProperty('readOnly', true);
  await expect(input).toBeEnabled();
  await expect(selection).toBeEnabled();
  await expect(selection.locator('option')).toHaveCount(4);
  await expect(selection.locator('option[value="0"]')).toHaveText('内置默认文本（只读）');
  expect(await input.inputValue() === (await builtin(group)).replaceAll('\r\n', '\n')).toBe(true);
  return input;
}

for (const group of groups) test('回廊 091 ' + group + ' · 内置槽可只读复制，三个自定义槽逐个保存并切回',
  async ({ page, context, run }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seedPreferences(page, run, preset, occupiedPacks);
    const panel = await editor(page);
    const input = await checkBuiltin(panel, group);
    const field = group === '头部文本' ? 'systemPromptSlots' : 'userInputSlots';
    const previous = panel.locator('textarea[aria-label="' + group + '原第 0 槽文字"]');
    await expect(previous).toHaveValue(originalSlots[field][0]);
    await input.selectText();
    await input.press('ControlOrMeta+c');
    const copied = await input.evaluate(async node => {
      const field = node as HTMLTextAreaElement;
      return field.selectionStart === 0 && field.selectionEnd === field.value.length &&
        await navigator.clipboard.readText() === field.value;
    });
    expect(copied).toBe(true);
    const toggle = panel.getByRole('checkbox', { name: '启用' + group + '插入' });
    await toggle.uncheck();
    await toggle.check();
    const value = (index: number) => group + '独立文字' + index + '\n海港🌊';
    for (const index of custom) {
      const field = await slot(panel, group, index);
      await expect(field).toBeEditable();
      await field.fill(value(index));
    }
    await save(panel);
    await page.reload();
    const reopened = await editor(page);
    await expect(reopened.getByRole('combobox', { name: group + '槽位' })).toHaveValue('3');
    for (const index of custom) await expect(await slot(reopened, group, index)).toHaveValue(value(index));
    await slot(reopened, group, 0);
    await checkBuiltin(reopened, group);
    const vars = await readSlots(page);
    expect(vars[field]).toEqual([originalSlots[field][0], ...custom.map(value)]);
    run.evidence.slot = { group, copied, readOnly: true, restored: custom, oldZeroPreserved: true };
    expect(run.requests).toEqual([]);
  });

const noCustom = { ...expected, header: [], action: [], atStart: false, withinInput: [] };
for (const reset of [false, true]) test('回廊 091 ' + (reset ? '恢复默认' : '切回两组内置槽并保存其他设置') +
  ' · 保留 C0 全部文字，真实请求使用原始换行', async ({ page, run }) => {
  run.replies.push(reset ? 'plain' : 'tool');
  await seedPreferences(page, run, preset, occupiedPacks, marked);
  const panel = await editor(page);
  const transport = panel.getByRole('checkbox', { name: '工具调用反截断' });
  for (const group of groups) await slot(panel, group, 1);
  if (reset) {
    await transport.check();
    await panel.getByRole('button', { name: '恢复预设默认' }).click();
  } else {
    for (const group of groups) await slot(panel, group, 0);
    await transport.check();
  }
  for (const group of groups) await checkBuiltin(panel, group);
  await expect(transport).toBeChecked({ checked: !reset });
  await expect(panel.getByRole('checkbox', { name: '启用头部文本插入' })).toBeChecked({ checked: !reset });
  await expect(panel.getByRole('checkbox', { name: '启用用户输入文本插入' })).toBeChecked();
  await save(panel);
  await load(page);
  const vars = await readSlots(page);
  expect(vars.systemPromptSlots).toEqual(originalSlots.systemPromptSlots);
  expect(vars.userInputSlots).toEqual(originalSlots.userInputSlots);
  expect(vars.systemPromptSlot ?? 0).toBe(0);
  expect(vars.userInputSlot ?? 0).toBe(0);
  expect(run.requests).toEqual([]);
  await delivered(page, run);
  expect(run.requests).toEqual([reset ? { ...noCustom, tools: [], choice: null } : noCustom]);
  const { messages } = run.posts[0];
  const library = await builtin('头部文本');
  const user = await builtin('用户输入文本');
  const first = messages.find(m => m.role === 'system')!.content;
  const sample = Array.from(first).slice(0, 14460).join('');
  const inserted = '出发前' + user + '抵达后';
  const facts = {
    storedSlots: vars.systemPromptSlots.length + vars.userInputSlots.length,
    c0InRequest: messages.some(m => m.content.includes('-C0-')),
    headerInserted: Array.from(sample).length === 14460 && library.includes(sample) &&
      first.startsWith(sample + '\n\n') && sample.includes('\r\n'),
    userRoles: messages.flatMap(m => Array(m.content.split(inserted).length - 1).fill(m.role)),
    userCodepoints: Array.from(user).length, userCRLF: user.split('\r\n').length - 1,
  };
  run.evidence.builtin = facts;
  expect(facts).toEqual({ storedSlots: 8, c0InRequest: false, headerInserted: !reset, userRoles: ['user'],
    userCodepoints: 7514, userCRLF: 232 });
  expect(await readSlots(page)).toEqual(vars);
});

for (const index of custom) test('回廊 091 自定义槽 ' + index + ' · 两组保存刷新后仅所选文字出站', async ({ page, run }) => {
  run.replies.push('tool');
  await seedPreferences(page, run, preset, occupiedPacks, marked);
  const panel = await editor(page);
  await panel.getByRole('checkbox', { name: '工具调用反截断' }).check();
  await slot(panel, '头部文本', index, header);
  await slot(panel, '用户输入文本', index, action);
  await save(panel);
  await load(page);
  expect(await readSlots(page)).toMatchObject({ systemPromptSlot: index, userInputSlot: index,
    systemPromptSlots: originalSlots.systemPromptSlots.map((value, i) => i === index ? header : value),
    userInputSlots: originalSlots.userInputSlots.map((value, i) => i === index ? action : value) });
  await delivered(page, run);
  expect(run.requests).toEqual([expected]);
  expect(run.posts[0].messages.some(m => m.content.includes('-C0-'))).toBe(false);
});

test('回廊 091 两组自定义槽可逐个清空，刷新后空槽不回退到内置库', async ({ page, run }) => {
  run.replies.push('tool');
  await seedPreferences(page, run, preset, occupiedPacks, marked);
  const panel = await editor(page);
  await panel.getByRole('checkbox', { name: '工具调用反截断' }).check();
  for (const group of groups) for (const index of custom) await slot(panel, group, index, '');
  await save(panel);
  await load(page);
  expect(await readSlots(page)).toMatchObject({ systemPromptSlot: 3, userInputSlot: 3,
    systemPromptSlots: [originalSlots.systemPromptSlots[0], '', '', ''],
    userInputSlots: [originalSlots.userInputSlots[0], '', '', ''] });
  await delivered(page, run);
  expect(run.requests).toEqual([{ ...noCustom, unexpanded: ['user'] }]);
  expect(run.posts[0].messages.some(m => m.role === 'user' && m.content.includes(marked))).toBe(true);
  expect(run.posts[0].messages.some(m => m.content.includes('-C0-'))).toBe(false);
});

test('回廊 086 第 0 槽仍可编辑并独立出站，091 的同 ID 记录不变', async ({ page, run }) => {
  run.replies.push('tool');
  await seedPreferences(page, run, old, occupiedPacks, '上船');
  const panel = await editor(page, old);
  await panel.getByRole('checkbox', { name: '工具调用反截断' }).check();
  await slot(panel, '头部文本', 0, header);
  await slot(panel, '用户输入文本', 0, action);
  await save(panel);
  await load(page);
  const vars = await readSlots(page, old);
  expect(vars.systemPromptSlots[0]).toBe(header);
  expect(vars.userInputSlots[0]).toBe(action);
  await generate(page);
  await expect(reader(page)).toContainText(text);
  expect(await draft(page)).toMatchObject({ status: 'ready', writing: { id: old, version: oldVersion }, summary, narrative: text });
  expect(run.requests).toEqual([{ ...expected, atStart: false, withinInput: [] }]);
  const { messages } = run.posts[0];
  expect(messages.some(m => m.role === 'system' && m.content === header)).toBe(true);
  expect(messages.some(m => m.role === 'user' && m.content.endsWith('上船\n\n' + action))).toBe(true);
});

test('回廊 091 旧版 → 新版 → 旧版 · 同脚本 ID 的文本槽互不覆盖', async ({ page, run }) => {
  await seedPreferences(page, run, old, { [old]: oldPrefs });
  const settings = await literary(page);
  await expect(storyPresetVersion(settings)).toHaveValue(old);
  await switchTo(page, preset, settings);
  const panel = await editor(page);
  await expect(panel.getByRole('checkbox', { name: '工具调用反截断' })).not.toBeChecked();
  await slot(panel, '头部文本', 1, header);
  await slot(panel, '用户输入文本', 2, action);
  await save(panel);
  await panel.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await switchTo(page, old, page.getByRole('dialog', { name: '设置', exact: true }));
  const restored = await editor(page, old);
  await expect(restored.getByText(/时间和天气敏感只影响叙事提示/)).toHaveCount(0);
  await expect(restored.getByRole('checkbox', { name: '工具调用反截断' })).toBeChecked();
  await expect(restored.getByRole('textbox', { name: '头部文本槽内容' })).toHaveValue('旧回廊头部');
  await expect(restored.getByRole('textbox', { name: '用户输入文本槽内容' })).toHaveValue('旧回廊输入');
  const prefs = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).packages, key);
  expect(prefs[old]).toEqual(oldPrefs);
  expect(prefs[preset].scriptVariables[script].systemPromptSlots[1]).toBe(header);
  expect(prefs[preset].scriptVariables[script].userInputSlots[2]).toBe(action);
  expect(run.requests).toEqual([]);
});

const h120 = 'huluhulu-120', h125 = 'huluhulu-125';
const huluScript = 'b7e4c1a0-9d2f-4e8b-a111-7c6d5e4f1111';
const huluPrefs = (version: string) => ({ version, entries: { 'slot-top': { enabled: true, content: version } }, scripts: {} });
const modes = {
  [h120]: { ...huluPrefs('1.2.0-heijin.1'), sampling: { temperature: 0.41 } },
  [h125]: { ...huluPrefs('1.2.5-heijin.1'), sampling: { temperature: 0.52 } },
  [old]: { ...oldPrefs, sampling: { temperature: 0.63 } },
  [preset]: { ...override, sampling: { temperature: 0.74 } },
};

for (const path of [[h120, preset, h125], [h125, old, h120]] as const)
  test('回廊 091 跨系列切换 · ' + path.join(' → '), async ({ page, run }) => {
    await seedPreferences(page, run, path[0], modes);
    const observed: unknown[] = [];
    run.evidence.observed = observed;
    for (const id of path) {
      if (id !== path[0]) await switchTo(page, id);
      const frame = page.locator('iframe[data-tavern-script]');
      await expect(frame).toHaveCount(1);
      await expect(frame).toHaveAttribute('data-tavern-script', id.startsWith('huluhulu') ? huluScript : script);
      await expect.poll(() => frame.evaluate(element => {
        const realm = (element as HTMLIFrameElement).contentWindow!;
        return Reflect.get(realm, 'SillyTavern')?.getContext().chatCompletionSettings.temp_openai;
      })).toBe(modes[id].sampling.temperature);
      const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), key);
      observed.push({ selected: saved.selected, temperature: saved.packages[id].sampling.temperature });
      expect(saved.selected).toBe(id);
      expect(saved.packages).toEqual(modes);
    }
    expect(run.requests).toEqual([]);
  });
