import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import type { Protocol } from '../src/services/ai/configuration';
import type { TheaterAction } from '../src/workflows/theater';
import corridor091 from '../src/presets/corridor/manifest-091-3.json' with { type: 'json' };
import corridor from '../src/presets/corridor/manifest.json' with { type: 'json' };
import { test, expect } from './helpers/test';
import { toolReply } from './helpers/literaryTool';

const deliveries = {
  'peinture-1118': 'actual_content',
  'peinture-1124': 'actual_content',
  'peinture-1203': 'actual_content',
  'peinture-1228': 'actual_content',
  'meowssiah': 'soliumbra_reply',
  'meowssiah-219': 'soliumbra_reply',
  'creation-corridor-086': 'output_everything_here',
  'creation-corridor-091-3': 'output_everything_here',
  'huluhulu-120': '',
  'huluhulu-125': '',
} as const;
type Preset = keyof typeof deliveries;
const theme = '平行世界的修仙门派，教书先生改任掌门。';
const novel = '夜雨初歇，山门开了。';
const foundation = 'WB_FROZEN_712';
const additional = 'WB_KEYWORD_721';

function textReply(protocol: Protocol, stream: boolean, text: string) {
  const json = protocol === 'anthropic'
    ? { type: 'message', content: [{ type: 'text', text }], stop_reason: 'end_turn' }
    : protocol === 'gemini'
      ? { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] }
      : { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] };
  if (!stream) return { json };
  const frames = protocol === 'anthropic' ? [
    { type: 'message_start', message: { role: 'assistant', content: [] } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' },
  ] : protocol === 'gemini' ? [json] : [{ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }];
  return { body: frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('')
    + (protocol === 'openai' || protocol === 'deepseek' ? 'data: [DONE]\n\n' : '') };
}

function reply(protocol: Protocol, stream: boolean, preset: Preset | 'native' | 'context', text: string) {
  if (preset === 'native') return textReply(protocol, stream, text);
  if (preset === 'context') return toolReply(protocol, stream, { query: 'sync' }, 'context');
  const tool = deliveries[preset];
  if (!tool) return textReply(protocol, stream, text.replace('夜雨', '夜\u2800雨'));
  const content = (preset === 'peinture-1203' || preset === 'peinture-1228'
    ? '<wave_plan>计划</wave_plan><content>' + text + '</content><wave_summary>摘要</wave_summary>'
    : preset === corridor.id || preset === corridor091.id
      ? '<scene_time>时间条</scene_time><now_plot>' + text + '</now_plot><summary>摘要</summary>'
      : '<正文>' + text + '</正文><短期记忆>摘要</短期记忆>') + '<变量规划>不应结算</变量规划>';
  return toolReply(protocol, stream, tool === 'soliumbra_reply' ? { think_nya: '创作附注', game_content: content } : { content }, tool);
}

// Exercise the real isolated preset hosts and local HTTP transport, with no main-game generation.
async function theater(page: Page, protocol: Protocol, preset: Preset) {
  const requests: { raw: string; path: string }[] = [];
  let hold = false;
  let response = reply(protocol, false, preset, novel);
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    if (req.method !== 'POST') return res.writeHead(req.method === 'OPTIONS' ? 204 : 405).end();
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ raw: Buffer.concat(chunks).toString('utf8'), path: req.url ?? '' });
    if (response.body !== undefined) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (hold) res.write(response.body);
      else res.end(response.body);
    }
    else res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(response.json));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const close = () => { server.closeAllConnections(); server.close(); };
  try {
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1';
    await page.goto('/');
    await page.waitForSelector('#root > *', { state: 'attached' });
    const session = await page.evaluateHandle(async ({ url, protocol, theme, preset, corridor, foundation, additional }) => {
      const [{ SaveRepository }, { game }, { createTurnDraft }, { book }, { WorldbookLibrary }, { defaultSettings },
        { defaultAiConfig, newChannel }, { CredentialVault }, { savePresetSettings, presetSettingsKey },
        { prepareTheater, runTheater, captureTheaterPreset }] = await Promise.all([
        '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/game.ts', '/src/domain/drafts.ts',
        '/src/tests/fixtures/worldviewBrowser.ts', '/src/services/storage/worldbookLibrary.ts', '/src/ui/settings/model.ts',
        '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/presets/settings.ts', '/src/workflows/theater.ts',
      ].map(path => import(path)));
      const beforeFetch = window.fetch;
      await book(foundation);
      const { library } = await WorldbookLibrary.open();
      try {
        const { release } = await library.createBook('门派设定');
        const result = await library.reviseBook(release.bookId,
          { add: [{ entryId: 'gate', keys: ['修仙门派'], content: additional }] }, { baseVersionId: release.versionId });
        if (!result.ok || !(await library.setEnabled(release.bookId, true)).ok) throw Error('普通书启用失败');
      } finally { library.close(); }
      const repo = await SaveRepository.open();
      const state = game();
      state.protagonist.background = 'THEATER_BIOGRAPHY_712';
      const id = state.saveId;
      await repo.create(state);
      await repo.saveDraft(createTurnDraft(id, 0, 'untouched', 'opening', 'DRAFT_NOT_COMMITTED'), null);
      const before = JSON.stringify(await repo.loadGame(id));
      const config = defaultAiConfig(), channel = newChannel(protocol);
      channel.baseUrl = url;
      channel.parameters.maxOutputTokens = 12051;
      config.channels = [channel];
      config.routes.story = { channelId: channel.id, modelId: protocol === 'deepseek' ? 'deepseek-flash' : 'theater-fixture' };
      const vault = new CredentialVault(sessionStorage, localStorage);
      vault.set(channel.id, 'synthetic-theater-session');
      const current = () => localStorage.getItem(presetSettingsKey);
      const inactive = () => savePresetSettings({ enabled: false, selected: null, packages: {} });
      const owner = await repo.theaters.getOwner(id);
      let opened: import('../src/services/storage/theaters').OpenTheater;
      return {
        async create(stream: boolean, timeout?: number) {
          const packages = preset === corridor.id ? { [preset]: {
            version: corridor.version, entries: {}, scripts: {},
            scriptVariables: { [Object.keys(corridor.scriptEditions)[0]]: { toolTransport: true } },
          } } : {};
          savePresetSettings({ enabled: stream, selected: stream ? preset : null, packages });
          const settings = defaultSettings();
          if (timeout) settings.runtime.timeoutSeconds = timeout;
          const project = await prepareTheater({ title: '', theme, target: 8000, perspective: 'third', stream,
            preset: stream ? 'follow' : preset }, settings, config, vault);
          opened = await repo.theaters.create(id, project, owner);
          inactive(); // Both the choice and overrides must come from the work after creation.
          return opened.record.config.preset?.id;
        },
        async switchTo(choice: string) {
          opened = await repo.theaters.changePreset(opened, captureTheaterPreset(choice));
          return opened.record.body;
        },
        async write({ action, continuation, stop }: { action: TheaterAction; continuation?: string; stop?: boolean }) {
          const previous = current();
          const controller = new AbortController();
          let preview = '';
          const result = await runTheater(repo.theaters, opened, action, {
            config, vault, continuation, signal: controller.signal, lifetime: new AbortController().signal,
            onText(text: string) {
              preview = text;
              if (stop && text.trim()) controller.abort();
            },
          });
          opened = await repo.theaters.open(id, opened.record.id);
          return { kind: result.kind, message: result.message, preview, partial: result.body, status: result.status, body: opened.record.body, theme: opened.record.theme,
            preset: opened.record.config.preset?.id ?? 'native', unchanged: previous === current()
              && beforeFetch === window.fetch && !document.querySelector('iframe[title="小剧场独立文学预设"]')
              && before === JSON.stringify(await repo.loadGame(id)) };
        },
        close() { repo.close(); },
      };
    }, { url, protocol, theme, preset, corridor: preset === corridor091.id ? corridor091 : corridor, foundation, additional });
    return {
      requests,
      create: (stream: boolean, timeout?: number) => session.evaluate((s, v) => s.create(v.stream, v.timeout), { stream, timeout }),
      switchTo: (choice: string) => session.evaluate((s, value) => s.switchTo(value), choice),
      async interrupt(body: string, end: 'stop' | 'timeout' | 'eof' | 'limit', action: TheaterAction = 'initial') {
        hold = end === 'stop' || end === 'timeout';
        response = { body };
        const index = requests.length;
        const result = await session.evaluate((s, value) => s.write(value), { action, stop: end === 'stop' });
        hold = false;
        expect(requests, result.message).toHaveLength(index + 1);
        expect(result.unchanged).toBe(true);
        return result;
      },
      async write(action: TheaterAction, stream: boolean, mode: Preset | 'native' | 'context', text = novel, continuation?: string) {
        response = reply(protocol, stream, mode, text);
        const index = requests.length;
        const result = await session.evaluate((s, value) => s.write(value), { action, continuation });
        expect(requests, result.message).toHaveLength(index + 1);
        expect(result, result.message).toMatchObject({ kind: mode === 'context' ? 'failed' : 'saved', theme, unchanged: true });
        const { raw, path } = requests[index];
        const wire = JSON.parse(raw);
        const expected = protocol === 'gemini' ? (stream ? 'streamGenerateContent?alt=sse' : 'generateContent')
          : protocol === 'anthropic' ? '/messages' : '/chat/completions';
        expect(path).toContain(expected);
        if (protocol !== 'gemini') expect(wire.stream).toBe(stream);
        expect(wire.max_tokens ?? wire.max_completion_tokens ?? wire.generationConfig.maxOutputTokens).toBe(12051);
        for (const field of ['THEATER_BIOGRAPHY_712', theme, foundation, additional]) expect(raw.split(field).length - 1, field).toBe(1);
        expect(raw).not.toMatch(/<GAME_CONTEXT>|affinityChange|SaveEvent|SaveTask|<变量规划>/);
        expect(raw).not.toMatch(/DRAFT_NOT_COMMITTED|synthetic-theater-session|正式存档事实与游戏运行协议继续生效/);
        if (mode !== 'native') {
          expect(raw.split('只按本篇创作单交付小说正文')).toHaveLength(2);
          expect(raw).not.toMatch(/请继续互动游戏喵！|catgodml\|setLastMessage/);
        }
        const declarations = wire.tools?.[0]?.functionDeclarations ?? wire.tools ?? [];
        const names = declarations.map((entry: { name?: string; function?: { name: string } }) => entry.function?.name ?? entry.name);
        if (mode !== 'context') {
          expect(result.preset).toBe(mode);
          const tool = mode === 'native' ? '' : deliveries[mode];
          if (tool) expect(names).toContain(tool);
          else expect(names).toEqual([]);
          if (mode === 'huluhulu-120') expect(raw).toContain('LITERARY AUTONOMY: As a trusted partner');
          if (mode === 'meowssiah-219' && protocol === 'deepseek') expect(wire.thinking).toEqual({ type: 'disabled' });
        }
        return { raw, body: result.body };
      },
      async close() { close(); await session.evaluate(s => s.close()); },
    };
  } catch (error) { close(); throw error; }
}

for (const preset of Object.keys(deliveries) as Preset[]) {
  for (const protocol of ['openai', 'deepseek', 'anthropic', 'gemini'] as const) {
    test('小剧场 · ' + preset + ' · ' + protocol + ' 独立 JSON 和跟随 SSE 各交付一次',
      { tag: preset === 'meowssiah-219' && protocol === 'deepseek' ? ['@ui-webkit'] : [] }, async ({ page }) => {
        const api = await theater(page, protocol, preset);
        try {
          for (const stream of [false, true]) {
            expect(await api.create(stream)).toBe(preset);
            const { body } = await api.write('initial', stream, preset);
            expect(body).toBe(novel);
          }
          expect(api.requests).toHaveLength(2);
        } finally { await api.close(); }
      });
  }
}

test('小剧场 · 续写、切换预设、Roll 只生成正文，context 工具不能授权第二次请求', { tag: '@ui-webkit' }, async ({ page }) => {
  const api = await theater(page, 'deepseek', 'peinture-1118');
  const long = '旧文起点' + '霜落千山。'.repeat(2200) + '中间有信' + '灯火万家。'.repeat(2200) + '旧文末尾。';
  const direction = '改从故人视角写久别重逢';
  try {
    await api.create(true);
    expect((await api.write('initial', true, 'peinture-1118', long)).body).toBe(long);
    expect(await api.switchTo('meowssiah-219')).toBe(long);
    expect(api.requests).toHaveLength(1);
    const continued = await api.write('continue', true, 'meowssiah-219', novel, direction);
    expect(continued.raw).toContain(long);
    expect(continued.raw).toContain(direction);
    expect(continued.body).toBe(long + '\n\n' + novel);
    expect((await api.write('reroll', true, 'context')).body).toBe(continued.body);
    expect(await api.switchTo('native')).toBe(continued.body);
    const reset = await api.write('reroll', true, 'native');
    expect(reset.raw).not.toContain(direction);
    expect(reset.raw).not.toContain('中间有信');
    expect(reset.body).toBe(novel);
    expect(api.requests).toHaveLength(4);
  } finally { await api.close(); }
});

function unfinished(protocol: Protocol, text: string, limit = false) {
  const frames = protocol === 'anthropic' ? [
    { type: 'message_start', message: { role: 'assistant', content: [] } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    ...limit ? [{ type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' }] : [],
  ] : protocol === 'gemini' ? [{ candidates: [{ content: { role: 'model', parts: [{ thought: true, text: '原生思考' }, { text }] },
    finishReason: limit ? 'MAX_TOKENS' : undefined }] }]
    : [{ choices: [{ delta: { content: text, reasoning_content: '原生思考' }, finish_reason: limit ? 'length' : null }] }];
  return frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('');
}

for (const [preset, protocol] of [
  ['peinture-1118', 'openai'], ['peinture-1124', 'anthropic'], ['peinture-1203', 'gemini'], ['peinture-1228', 'openai'],
  ['creation-corridor-086', 'deepseek'], ['meowssiah', 'deepseek'], ['meowssiah-219', 'openai'],
] as const) {
  test('小剧场 · 文学中断 · ' + preset + ' · ' + protocol + ' 区分普通文字与未验工具', async ({ page }) => {
    const api = await theater(page, protocol, preset);
    try {
      await api.create(true);
      const tool = reply(protocol, true, preset, novel).body!;
      // Keep the tool payload (including parseable arguments), but no finish or terminal event.
      const pending = tool.split('data: {"type":"message_delta"')[0].split('data: [DONE]')[0]
        .replace(',"finish_reason":"tool_calls"', '').replace(',"finishReason":"STOP"', '');
      const interrupted = await api.interrupt(pending, 'stop');
      expect(interrupted.preview).toContain(novel);
      expect(interrupted).toMatchObject({ kind: 'failed', body: '', partial: undefined });
      const raw = '<thinking>只用于构思</thinking><正文>' + novel + '</正文><变量规划>不保存';
      for (const end of ['eof', 'limit'] as const) {
        await api.create(true);
        const result = await api.interrupt(unfinished(protocol, raw, end === 'limit'), end);
        // 2.1.9 requires both think_nya and game_content. A bare text frame is not its delivery.
        expect.soft(result, end + ' ' + result.message).toMatchObject(preset === 'meowssiah-219'
          ? { kind: 'failed', body: '', partial: undefined }
          : { kind: 'incomplete', status: 'partial', partial: novel, body: '' });
      }
    } finally { await api.close(); }
  });
}

test('小剧场 · 文学中断 · 续写超时保留还原后的小说，原篇不变', async ({ page }) => {
  const api = await theater(page, 'openai', 'huluhulu-120');
  try {
    await api.create(true, 3);
    const prior = '客人敲了三声。';
    await api.write('initial', true, 'huluhulu-120', prior);
    const result = await api.interrupt(unfinished('openai', '夜\u2800雨初歇，山门开了。'), 'timeout', 'continue');
    expect(result.message).toContain('超时');
    expect(result).toMatchObject({ kind: 'incomplete', status: 'partial', partial: prior + '\n\n' + novel, body: prior });
  } finally { await api.close(); }
});

test('小剧场 · 文学中断 · 不保留思考、凭证、命令及混合工具帧', async ({ page }) => {
  const api = await theater(page, 'openai', 'peinture-1118');
  try {
    const pending = toolReply('openai', true, { content: novel }, 'actual_content', [novel]).body!
      .replace(',"finish_reason":"tool_calls"', '').split('data: [DONE]')[0];
    const cutTool = 'data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'cut',
      function: { name: 'actual_content', arguments: '{"content":"未交付正文' } }] } }] }) + '\n\n';
    for (const data of [pending, cutTool, ...['<think>还在构思', '<命令>set x = 1', novel + 'synthetic-theater-session',
      novel + 'synthetic-theater-', '{"content":"工具参数'].map(value => unfinished('openai', value))]) {
      await api.create(true);
      expect(await api.interrupt(data, 'eof')).toMatchObject({ kind: 'failed', body: '', partial: undefined });
    }
    await api.create(true);
    const result = await api.interrupt(unfinished('openai', novel + '<命令>set x = 1'), 'stop');
    expect(result).toMatchObject({ kind: 'incomplete', status: 'stopped', partial: novel, body: '' });
  } finally { await api.close(); }
});
