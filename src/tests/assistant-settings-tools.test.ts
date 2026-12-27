import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { assistantApiKey } from '../assistant/api';
import { StaleRead, type ReadContext } from '../assistant/readContext';
import { settingsTools } from '../assistant/settingsTools';
import { registerTools } from '../assistant/tools';
import { emptyPureLove } from '../domain/pureLove/schema';
import { builtInPresets } from '../presets/library';
import { enableNativeDelivery, presetSettingsKey, type PresetSettings } from '../presets/settings';
import { composePrompt } from '../prompts/composer';
import { readPromptResource } from '../prompts/loader';
import { editablePrompt, promptManifest } from '../prompts/manifest';
import { promptOverridesKey } from '../prompts/overrides';
import { pureLoveNpcText } from '../prompts/pureLoveText';
import { adventureTextContracts } from './fixtures/adventureContracts';
import { aiConfigKey, assistantRouteKey, defaultAiConfig, newChannel, ProtocolSchema } from '../services/ai/configuration';
import { defaultSettings } from '../ui/settings/model';
import { organizationDomainFixture } from './fixtures/organizationDomainScenarios';
import { talentPromptInput } from './fixtures/talentPrompt';

const docs = new Map<string, string>();
const getItem = vi.fn((key: string) => docs.get(key) ?? null);
const write = vi.fn(() => { throw Error('只读工具尝试写入'); });
const network = vi.fn(() => { throw Error('只读工具尝试发送请求'); });
const secret = 'secret-test-only-123456';
beforeEach(() => {
  docs.clear();
  vi.stubGlobal('localStorage', { getItem, setItem: write, removeItem: write, clear: write });
  vi.stubGlobal('fetch', network);
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(write).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  expect(getItem.mock.calls.map(([key]) => key).every(key =>
    [aiConfigKey, assistantRouteKey, assistantApiKey, presetSettingsKey, promptOverridesKey, 'heijin.prompt-order.v1'].includes(key))).toBe(true);
  vi.clearAllMocks();
});

function setup(context?: Partial<ReadContext>) {
  const current = defaultSettings();
  const ctx: ReadContext = {
    scope: null, game: async () => { throw Error('首页无存档'); }, settings: () => current,
    question: '', allowDiary: false, allowRequestContent: false, secrets: [secret], ...context,
  };
  const tools = registerTools(settingsTools(ctx));
  const run = (tool: string, args = {}) => tools.find(tool)!.run(args, new AbortController().signal);
  return { run, current, tools };
}

it('分区比较实际偏好和默认值，概况和总结配置不主动携带自由文本', async () => {
  const { current, run, tools } = setup();
  expect(tools.capabilities.every(item => item.kind === 'read')).toBe(true);
  current.runtime.streamIdleSeconds = 750;
  current.prompts.difficulty = 'hardcore';
  current.prompts.minNarrativeChars = 4100;
  delete current.prompts.maxNarrativeChars;
  current.prompts.playerInstructions = '私人长期要求';
  current.memory.summaries.short.prompt = '私人总结模板';
  const snapshot = structuredClone(current);
  expect(JSON.stringify(await run('settings_read'))).not.toContain('私人');
  expect(await run('settings_read', { section: 'runtime' })).toMatchObject({
    data: { defaults: { streamLimits: { idle: 120, total: 600 } }, current: { streamLimits: { idle: 750, total: 750 } } },
  });
  const prompts = await run('settings_read', { section: 'prompts' });
  expect(prompts).toMatchObject({ evidence: { kind: 'live', layer: 'settings' },
    data: { current: { range: { min: 4100, max: 5200 } }, changed: expect.arrayContaining(['difficulty']),
      difficulty: { name: '硬核' }, playerInstructionsActive: true } });
  expect(JSON.stringify(prompts)).not.toContain('私人');
  expect(JSON.stringify(await run('settings_read', { section: 'memory' }))).not.toContain('私人');
  expect(await run('prompt_read', { id: 'summary:short' })).toMatchObject({ data: { text: '私人总结模板', modified: true } });
  expect(await run('prompt_read', { id: 'player-instructions' })).toMatchObject({ data: { text: '私人长期要求', enabled: true } });
  expect(current).toEqual(snapshot);
});

it.each(ProtocolSchema.options)('%s 读取跟随链、独立分配和默认输出预算，不向模型暴露私密参数', async protocol => {
  const { run } = setup();
  const cfg = defaultAiConfig();
  cfg.channels = [
    { ...newChannel(protocol), id: 'main', name: '主线路 ' + secret, defaultModel: 'default-story',
      baseUrl: 'https://example.org/private-endpoint', parameters: { temperature: 0.6 },
      vertex: { auth: 'oauth', projectId: 'project-private', location: 'us' } },
    { ...newChannel(), id: 'other', name: '独立', defaultModel: 'other-model' },
  ];
  cfg.routes.story = { channelId: 'main', modelId: '' };
  cfg.routes.variables = { mode: 'independent', channelId: 'other', modelId: 'chosen' };
  docs.set(aiConfigKey, JSON.stringify(cfg));
  docs.set(assistantRouteKey, JSON.stringify({ mode: 'independent', channelId: 'other', modelId: 'independent' }));
  const result = await run('model_routes', { stage: 'story' });
  expect(result).toMatchObject({ data: { routes: [{ stage: 'story', model: 'default-story', modelSource: 'channel-default',
    channel: { protocol, configured: { temperature: 0.6 }, outputBudget: 32768 } }] } });
  const group = await run('model_routes', { stage: 'phoneGroup' });
  expect(group).toMatchObject({ data: { routes: [{ mode: 'follow-phone', model: 'chosen' }] } });
  expect(await run('model_routes', { stage: 'assistant' })).toMatchObject({ data: { routes: [{ model: 'independent' }] } });
  expect(JSON.stringify([result, await run('model_routes'), await run('model_routes', { channelId: 'main' })]))
    .not.toMatch(/secret-test-only|example\.org|private-endpoint|project-private|oauth|baseUrl/i);
});

it('按真实组装器对照当前开关、空覆盖和玩家文本，默认原文与覆盖独立', async () => {
  const input = talentPromptInput('story', 'regular');
  const { state, draft, settings } = input;
  const { run } = setup({ settings: () => settings, scope: { saveId: state.saveId, createdAt: state.createdAt },
    game: async () => ({ state, draft }) });
  const id = 'writing.no_control';
  docs.set(promptOverridesKey, JSON.stringify({ overrides: { [id]: '写作覆盖内容' } }));
  const composed = await composePrompt(input);
  expect(composed.messages.some(row => row.content === '写作覆盖内容')).toBe(true);
  const listing = await run('prompt_read', { stage: 'story', modifiedOnly: true });
  expect(listing).toMatchObject({ data: { total: 1, items: [{ id, modified: true }] } });
  expect(JSON.stringify(listing)).not.toContain('写作覆盖内容');
  expect(await run('prompt_read', { id: 'prompt:' + id })).toMatchObject({ data: {
    modified: true, status: 'enabled', text: '写作覆盖内容', mode: 'regular', saveRevision: state.revision,
  } });
  expect(await run('prompt_read', { id, source: 'default' })).toMatchObject({ data: { text: await readPromptResource(id) } });
  expect(await run('prompt_read', { id: 'writing.action_options' })).toMatchObject({ data: { status: 'disabled' } });
  docs.set(promptOverridesKey, JSON.stringify({ overrides: { [id]: '' } }));
  expect((await composePrompt(input)).modules.some(row => row.id === id)).toBe(false);
  expect(await run('prompt_read', { id })).toMatchObject({ data: { modified: true, status: 'disabled', text: '' } });
});

it('切换实例时向调度器透传过期快照，不继续输出原档结论', async () => {
  const { run } = setup({
    scope: { saveId: 'a', instance: 'old', createdAt: '2026-01-01' },
    game: async () => { throw new StaleRead(); },
  });
  await expect(run('prompt_read', { id: 'pureLove.story' })).rejects.toBeInstanceOf(StaleRead);
});

async function readTemplate(run: ReturnType<typeof setup>['run'], id: string, source: 'current' | 'default') {
  let text = '', offset: number | undefined = 0;
  do {
    const result = await run('prompt_read', { id, offset, source });
    expect(result).toMatchObject({ data: { status: 'enabled', source } });
    const part = result.data as { text: string; nextOffset?: number };
    text += part.text;
    offset = part.nextOffset;
  } while (offset !== undefined);
  return text;
}

it.each([[0, 'story'], [3, 'story'], [0, 'entities'], [3, 'entities'], [0, 'world']] as const)(
  '冒险档已有 %s 回合，浮生区分 %s 默认原文、当前稿和等值覆盖', async (turns, stage) => {
    const { state, draft } = organizationDomainFixture('adventure', turns, [], []);
    const { run, current } = setup({ scope: { saveId: state.saveId, createdAt: state.createdAt }, game: async () => ({ state, draft }) });
    const id = stage === 'story' ? 'planning.' + draft.turnKind : `stages.${draft.turnKind}.${stage}`;
    const base = await readPromptResource(id);
    const prompt = await composePrompt({ stage, mode: draft.turnKind, state, draft, userInput: draft.userInput, settings: current });
    const official = prompt.messages[prompt.messageSources.findIndex(ids => ids.includes(id))].content;
    expect(official).not.toBe(base);
    expect(await readTemplate(run, id, 'default')).toBe(base);
    expect(await readTemplate(run, id, 'current')).toBe(official);
    docs.set(promptOverridesKey, JSON.stringify({ overrides: { [id]: base } }));
    expect(await readTemplate(run, id, 'current')).toBe(base);
  });

it.each([[0, 'init'], [2, 'update']] as const)('纯爱档已有 %s 回合，当前 NPC 模板与正式组装逐字一致，覆盖保留玩家补充', async (turns, suffix) => {
  const { state, draft } = organizationDomainFixture('exploration', turns, [], []);
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  const { run, current } = setup({ scope: { saveId: state.saveId, createdAt: state.createdAt }, game: async () => ({ state, draft }) });
  const id = 'variableGroups.npc_ordinary.' + suffix;
  const original = await readPromptResource(id);
  for (const custom of [false, true]) {
    if (custom) docs.set(promptOverridesKey, JSON.stringify({ overrides: { [id]: '保留玩家补充。\n' + original } }));
    const expected = await composePrompt({ stage: 'entities', mode: draft.turnKind, state, draft,
      userInput: draft.userInput, settings: current, domains: ['npc_ordinary'] });
    const actual = await readTemplate(run, id, 'current');
    expect(actual).toBe(expected.messages[expected.messageSources.findIndex(ids => ids.includes(id))].content);
    expect(actual).toContain('存档私密设置 haremGenderPreference');
    expect(actual).toContain('未成年人无成人私密档案。');
    expect(actual).not.toContain('后宫专属事实');
    expect(actual.includes('保留玩家补充。')).toBe(custom);
    expect(await readTemplate(run, id, 'default')).toBe(original);
  }
});

for (const mode of ['exploration', 'adventure'] as const) for (const relation of [undefined, 'harem', 'pureLove'] as const) {
  it.each([[0, 'init'], [2, 'update']] as const)(`${mode} / ${relation ?? '旧档'} / %s 回合：浮生和组装保留原先先纯爱后冒险的结果`,
    async (turns, suffix) => {
      const { state, draft } = organizationDomainFixture(mode, turns, [], []);
      if (relation) state.relationshipMode = relation;
      else delete state.relationshipMode;
      if (relation === 'pureLove') state.pureLove = emptyPureLove();
      const { run, current } = setup({ scope: { saveId: state.saveId, createdAt: state.createdAt }, game: async () => ({ state, draft }) });
      const id = 'variableGroups.npc_ordinary.' + suffix;
      const original = await readPromptResource(id);
      const { from, to } = adventureTextContracts.find(c => c.modules.includes(id))!;
      const membership = original.split('\n').find(line => line.startsWith('后宫专属事实'))!;
      expect(membership).toBeTruthy();
      for (const saved of [undefined, original, '  {{oldKey}} ' + original + '\t', original.replace(membership, '单行编辑'),
        original + '\n' + membership, original.replace(from, ''), from + original, '', ' \t　', undefined]) {
        const overrides = saved === undefined ? {} : { [id]: saved };
        docs.set(promptOverridesKey, JSON.stringify({ overrides }));
        const raw = saved ?? original;
        const previous = relation === 'pureLove' ? pureLoveNpcText(raw, original) : raw;
        const expected = mode === 'adventure' && saved === undefined ? previous.replace(from, to) : previous;
        const prompt = await composePrompt({ stage: 'entities', mode: draft.turnKind, state, draft,
          userInput: draft.userInput, settings: current, domains: ['npc_ordinary'] });
        const index = prompt.messageSources.findIndex(ids => ids.includes(id));
        if (!expected.trim()) {
          expect(index).toBe(-1);
          expect(await run('prompt_read', { id })).toMatchObject({ data: { modified: true, status: 'disabled', text: expected } });
        } else {
          expect(prompt.messages[index].content).toBe(expected);
          expect(await readTemplate(run, id, 'current')).toBe(expected);
          expect(await readTemplate(run, id, 'default')).toBe(original);
        }
      }
    });
}

it('独立操作模板可按清单发现并只列修改项，按 ID 读取无需正文预设或存档', async () => {
  const { run } = setup();
  const actions = promptManifest.modules.filter(item => editablePrompt(item) && !item.applicableStages.length && !item.modes.length);
  expect(actions).toHaveLength(14);
  const id = 'creation.background';
  docs.set(promptOverridesKey, JSON.stringify({ overrides: { [id]: '背景覆盖', 'writing.no_control': '正文覆盖' } }));
  docs.set(presetSettingsKey, 'invalid');
  const all = await run('prompt_read', { stage: 'action' });
  expect(all).toMatchObject({ data: { items: actions.map(({ id, activation }) => ({ id, activation })) } });
  expect(JSON.stringify(all)).not.toContain('背景覆盖');
  expect(await run('prompt_read', { stage: 'action', modifiedOnly: true })).toMatchObject({
    data: { total: 1, items: [{ id, modified: true, activation: 'creation-action' }] },
  });
  expect(await run('prompt_read', { id })).toMatchObject({ data: { stage: 'action', text: '背景覆盖' } });
  expect(await run('prompt_read', { stage: 'action', id, source: 'default' })).toMatchObject({ data: { text: await readPromptResource(id) } });
});

it('覆盖和小剧场旧设置遵循运行时优先级，分段前已脱敏', async () => {
  const { run, current } = setup();
  current.theaterPrompt = '小剧场旧设置';
  const id = 'theater.novel';
  expect(await run('prompt_read', { id })).toMatchObject({ data: { text: '小剧场旧设置' } });
  const content = '文'.repeat(1598) + secret + ' https://user:private@local/?token=private Authorization: Bearer unsafe-value';
  docs.set(promptOverridesKey, JSON.stringify({ overrides: { [id]: content } }));
  const first = await run('prompt_read', { id });
  const second = await run('prompt_read', { id, offset: 1600 });
  expect(first).toMatchObject({ data: { nextOffset: 1600 } });
  expect(JSON.stringify([first, second])).not.toMatch(/secret-test|cret-test|unsafe-value|private/);
});

it('预设加载采用真实包和条目覆盖，安全模式保留已保存选择但不接管正文', async () => {
  const { run, current } = setup();
  current.prompts.playerInstructions = '长期要求';
  const { id, version } = builtInPresets.find(item => item.id === 'peinture-1118')!;
  const entry = 'wave-usage';
  const saved: PresetSettings = { enabled: true, selected: id,
    packages: { [id]: { version, entries: { [entry]: { enabled: true, content: '{{setvar::demo::1}} 私人文学条目' } },
      sampling: { temperature: 0.7 }, scripts: {}, variables: { private: '禁止发送的脚本变量' } } } };
  docs.set(presetSettingsKey, JSON.stringify(saved));
  const overview = await run('preset_read');
  expect(overview).toMatchObject({ data: { active: true, id, sampling: { temperature: 0.7 } } });
  expect(JSON.stringify(overview)).not.toMatch(/私人文学条目|禁止发送的脚本变量/);
  expect(await run('preset_read', { entry })).toMatchObject({ data: {
    text: '{{setvar::demo::1}} 私人文学条目', modified: true, enabled: true, defaultEnabled: false,
  } });
  expect(JSON.stringify(await run('preset_read', { entry, source: 'default' }))).not.toContain('私人文学条目');
  expect(await run('settings_read', { section: 'prompts' })).toMatchObject({ data: { writingSource: id, playerInstructionsActive: false } });
  expect(await run('prompt_read', { id: 'writing.style_general' })).toMatchObject({ data: { status: 'disabled' } });
  vi.stubGlobal('location', { search: '?safe=1' });
  expect(await run('preset_read')).toMatchObject({ data: { activeId: null, saved: { selected: id, enabled: true } } });
  expect(await run('preset_read', { id, entry })).toMatchObject({ data: { active: false } });
});

it('防截断破甲保留原生写作，缺失或损坏的配置只返回证据不足', async () => {
  const { run, current } = setup();
  current.prompts.playerInstructions = '不附加';
  const saved: PresetSettings = { enabled: false, selected: null, packages: {} };
  enableNativeDelivery(saved);
  docs.set(presetSettingsKey, JSON.stringify(saved));
  expect(await run('settings_read', { section: 'prompts' })).toMatchObject({ data: { writingSource: 'native', playerInstructionsActive: false } });
  expect(await run('prompt_read', { id: 'writing.style_general' })).toMatchObject({ data: { status: 'enabled' } });
  docs.set(presetSettingsKey, secret);
  docs.set(aiConfigKey, secret);
  for (const result of [await run('preset_read'), await run('model_routes'), await run('prompt_read', { id: '../../.env' })]) {
    expect(result.evidence.kind).toBe('missing');
    expect(JSON.stringify(result)).not.toContain(secret);
  }
});

it('专属启用时只读工具返回实际浮生模型，既不读取凭据也不泄露服务地址', async () => {
  const { run } = setup();
  const channel = { ...newChannel(), name: '专属 ' + secret, baseUrl: 'https://example.org/private-endpoint', defaultModel: 'dedicated' };
  docs.set(assistantApiKey, JSON.stringify({ mode: 'dedicated', channel }));
  expect(await run('model_routes', { stage: 'story' })).toMatchObject({ data: { routes: [{ configured: false }] } });
  expect(getItem).not.toHaveBeenCalledWith(assistantApiKey);
  const result = await run('model_routes', { stage: 'assistant' });
  expect(result).toMatchObject({ data: { routes: [{ mode: 'dedicated', model: 'dedicated', channel: { id: channel.id } }] } });
  expect(JSON.stringify([result, await run('model_routes'), await run('model_routes', { channelId: channel.id })]))
    .not.toMatch(/secret-test-only|example\.org|private-endpoint|baseUrl/i);
  docs.set(assistantApiKey, JSON.stringify({ mode: 'game', channel }));
  expect(JSON.stringify(await run('model_routes'))).not.toContain(channel.id);
});

it('游戏渠道文档损坏时仍可查询浮生专属渠道及当前分配', async () => {
  const { run } = setup();
  const channel = { ...newChannel(), defaultModel: 'dedicated' };
  docs.set(aiConfigKey, 'corrupt');
  docs.set(assistantApiKey, JSON.stringify({ mode: 'dedicated', channel }));
  expect(await run('model_routes', { stage: 'assistant' })).toMatchObject({ data: { routes: [{ model: 'dedicated' }] } });
  expect(await run('model_routes', { channelId: channel.id })).toMatchObject({ data: { id: channel.id } });
  expect(getItem).not.toHaveBeenCalledWith(aiConfigKey);
});
