import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { projectTurn } from '../domain/turnProjection';
import { selectVariableDomains } from '../prompts/variableDomains';
import { selectWorldDomains } from '../prompts/worldDomains';
import { createSystemConfig } from '../domain/systemFlow/templates';
import { completeCreation } from '../services/ai/creationCompletion';
import { privateChatMessages } from '../workflows/phoneChat';
import { prepareTheater, theaterMessages } from '../workflows/theater';
import { composePrompt } from '../prompts/composer';
import { buildStagePreviews } from '../prompts/preview';
import { readEffectivePrompt, readPromptResource } from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';
import { movePromptOrder } from '../prompts/order';
import { adventureText } from '../prompts/adventureText';
import { parsePromptScheme, promptOverrides, promptOverridesKey, savePromptOverrides } from '../prompts/overrides';
import { defaultAiConfig, newChannel, type AiStage } from '../services/ai/configuration';
import { AiClient } from '../services/ai/client';
import { CredentialVault } from '../services/ai/credentials';
import { runStageRequest } from '../services/ai/runtime';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { restoreWorldview, worldviewDigest } from '../services/worldbook/mainWorldview';
import { talentPromptInput } from './fixtures/talentPrompt';
import { adventureTextContracts } from './fixtures/adventureContracts';
import { builtInPresets } from '../presets/library';

let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => vi.unstubAllGlobals());

const identity = 'identity.fusheng';
const opening = 'stages.opening.story';
const worldbook = 'worldbooks.heijin.worldview';
const custom = '  # 余白\n\n{{playerName}}，保留 {{external}} 和 {{constructor}}。  ';
function settings() {
  const config = defaultAiConfig();
  const channel = { ...newChannel('openai'), baseUrl: 'https://overrides.mock.invalid/v1', defaultModel: 'fixture' };
  config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'fixture' };
  const vault = new CredentialVault(localStorage, localStorage);
  vault.set(channel.id, 'only-mock-key');
  return { config, vault };
}

it('按 ID 合并原文、空白和未知项，恢复后仍由当前官方源提供内容', async () => {
  const official = await readPromptResource(identity);
  const input = JSON.parse('{"overrides":{"__proto__":"旧版","unknown.old":"","identity.fusheng":"  # hi\\n","docs.ASSEMBLY":"参考仍不注入"}}');
  savePromptOverrides(parsePromptScheme(input));
  expect(Object.hasOwn(promptOverrides(), '__proto__')).toBe(true);
  expect(JSON.parse(storage.get(promptOverridesKey)!)).toEqual(input);
  expect(await readEffectivePrompt(identity)).toBe('  # hi\n');
  expect(await readEffectivePrompt('docs.ASSEMBLY')).toBe(await readPromptResource('docs.ASSEMBLY'));
  expect(await readPromptResource(identity)).toBe(official);
  savePromptOverrides({});
  expect(await readEffectivePrompt(identity)).toBe(official);
});

it.each(['story', 'entities', 'variables', 'world'] as const)('%s 当前预览与实际 HTTP 共享自定义内容、顺序及角色', async (stage: AiStage) => {
  const input = { ...talentPromptInput(stage, 'regular'), orderPreferences: {}, domains: undefined as string[] | undefined };
  const id = 'stages.regular.' + stage;
  const old = await composePrompt(input, null);
  const same = await composePrompt(input, null);
  expect(same.messages).toEqual(old.messages);
  savePromptOverrides({ [id]: custom, [opening]: '错误的开局作用域', 'docs.ASSEMBLY': '参考资料禁止误发' });
  const { config, vault } = settings();
  const previews = await buildStagePreviews(input, config);
  const preview = previews[stage];
  if (!preview.ok) throw new Error(preview.reason);
  const pos = preview.prompt.messageSources.findIndex(ids => ids.includes(id));
  expect(pos).toBeGreaterThanOrEqual(0);
  expect(preview.prompt.messages[pos].content).toBe(custom.replace('{{playerName}}', input.state.protagonist.name));
  expect(preview.prompt.modules.find(module => module.id === id)?.customized).toBe(true);
  expect(JSON.stringify(preview.prompt.messages)).not.toMatch(/错误的开局作用域|参考资料禁止误发/u);
  let sent: unknown;
  const client = new AiClient(async (_url, request) => {
    sent = JSON.parse(String(request?.body)).messages;
    return Response.json({}, { status: 400 });
  });
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error('fixture worldbooks');
  try { input.worldview = await opened.library.worldview(); } finally { opened.library.close(); }
  if (stage === 'entities' || stage === 'variables') input.domains = selectVariableDomains(input.state, input.draft!, stage).domains;
  if (stage === 'world') input.domains = selectWorldDomains(projectTurn(input.state, input.draft!), input.draft!).domains;
  await runStageRequest(input, config, vault, { stream: false, presetSelection: null }, client).catch(error => { if (sent === undefined) throw error; });
  expect(sent).toEqual(preview.prompt.messages);
});

it('空内容省略消息，冒险模式接收玩家原文，文学预设仍由原选择器接管', async () => {
  const input = talentPromptInput('story', 'opening');
  input.state.playMode = { kind: 'adventure', cityWorldview: '合成港城' };
  input.settings.prompts.playerInstructions = '只在原生出现';
  const base = await composePrompt(input, null);
  const playerPlanning = '自己编写的规划，不含官方替换锚点。';
  savePromptOverrides({ [identity]: '', ['planning.opening']: playerPlanning });
  const native = await composePrompt(input, null);
  const planning = native.messageSources.findIndex(ids => ids.includes('planning.opening'));
  expect(native.messages[planning].content).toBe(playerPlanning);
  expect(native.messageSources.some(ids => ids.includes(identity))).toBe(false);
  expect(native.messages.every(message => message.content.trim())).toBe(true);
  expect(native.messageSources.filter(ids => ids.includes('player-instructions'))).toHaveLength(1);
  expect(native.modules.some(module => module.id.startsWith('adventure.'))).toBe(true);
  const preset = await composePrompt(input, { definition: builtInPresets.find(row => row.id === 'peinture-1124')! });
  expect(JSON.stringify(preset.messages)).not.toMatch(/自己编写的规划|只在原生出现/u);
  savePromptOverrides({});
  expect((await composePrompt(input, null)).messages).toEqual(base.messages);
});

it('回合快照冻结官方世界书的玩家版本及空覆盖，后续编辑仅影响新快照', async () => {
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error('fixture worldbooks');
  const lib = opened.library;
  try {
    const original = await lib.captureWorldview('save-a', 'fixture', 'old');
    const originalHash = await worldviewDigest(original);
    savePromptOverrides({ [worldbook]: '  历史冻结的世界观 {{external}}\n', 'worldbooks.heijin.modern_underworld': '' });
    const captured = await lib.captureWorldview('save-b', 'fixture', 'custom');
    const digest = await worldviewDigest(captured);
    savePromptOverrides({ [worldbook]: '之后保存的新世界观' });
    const restored = await restoreWorldview('save-b', 'fixture', 'custom', digest);
    expect(restored).toEqual(captured);
    expect(await restoreWorldview('save-a', 'fixture', 'old', originalHash)).toEqual(original);
    const input = talentPromptInput('story', 'regular');
    const frozen = await composePrompt({ ...input, worldview: restored }, null);
    expect(JSON.stringify(frozen.messages)).toContain('历史冻结的世界观 {{external}}');
    expect(JSON.stringify(frozen.messages)).not.toContain('之后保存的新世界观');
    expect(frozen.messageSources.some(ids => ids.includes('worldbooks.heijin.modern_underworld'))).toBe(false);
    const latest = await composePrompt({ ...input, worldview: await lib.worldview() }, null);
    expect(JSON.stringify(latest.messages)).toContain('之后保存的新世界观');
    await lib.setOfficial(worldbook, false);
    const disabled = await composePrompt({ ...input, worldview: await lib.worldview() }, null);
    expect(JSON.stringify(disabled.messages)).not.toContain('之后保存的新世界观');
  } finally { lib.close(); }
});

it('独立创角请求发送玩家原文，空覆盖只省略该模块', async () => {
  const { config, vault } = settings();
  const rows: { role: string; content: string }[][] = [];
  const client = new AiClient(async (_url, request) => {
    rows.push(JSON.parse(String(request?.body)).messages);
    return Response.json({ choices: [{ message: {content:'港口人物样例'}, finish_reason:'stop' }] });
  });
  const input = { kind:'appearance' as const, person:{name:'沈砚',age:'30',gender:'男'}, appearance:'写外貌' };
  for (const text of [undefined, custom, '']) {
    savePromptOverrides(text === undefined ? {} : { 'creation.appearance': text });
    await completeCreation(input, config, vault, { signal:new AbortController().signal }, client);
  }
  expect(rows[0][0].content).toBe(await readPromptResource('creation.appearance'));
  expect(rows[1]).toEqual([{ role:'system',content:custom }, rows[0][1]]);
  expect(rows[2]).toEqual(rows[0].slice(1));
});

it('独立系统创角补全使用 V2 当前模块，空覆盖只保留表单输入', async () => {
  const { config, vault } = settings();
  const rows: { role: string; content: string }[][] = [];
  const client = new AiClient(async (_url, request) => {
    rows.push(JSON.parse(String(request?.body)).messages);
    return Response.json({ choices: [{ message: { content: '{"personality":"爽快的向导"}' }, finish_reason: 'stop' }] });
  });
  const input = { kind:'system' as const, person:{ name:'沈砚', age:'30', gender:'男' }, config:createSystemConfig('checkin'),
    city:'重庆', profession:'修复师', background:'' };
  for (const text of [undefined, custom, '']) {
    savePromptOverrides(text === undefined ? {} : { 'creation.system': text });
    await completeCreation(input, config, vault, { signal:new AbortController().signal }, client);
  }
  expect(rows[0][0].content).toBe(await readPromptResource('creation.system'));
  expect(rows[1]).toEqual([{ role:'system', content:custom }, rows[0][1]]);
  expect(rows[2]).toEqual(rows[0].slice(1));
});

it('小剧场旧配置继续生效，覆盖保存完整原文并在同篇冻结，允许空值', async () => {
  const { config, vault } = settings();
  const input = talentPromptInput('story','regular');
  input.settings.theaterPrompt = '旧版独立偏好';
  const prepare = () => prepareTheater({ title:'码头',theme:'船靠岸',target:1500,perspective:'follow',stream:false },input.settings,config,vault);
  const initial = await prepare();
  savePromptOverrides({ 'theater.novel': custom });
  const next = (await prepare())(input.state);
  savePromptOverrides({ 'theater.novel': '' });
  const blank = (await prepare())(input.state);
  expect(theaterMessages(initial(input.state),'initial')[0].content).toBe('旧版独立偏好');
  expect(theaterMessages(next,'initial')[0].content).toBe(custom);
  expect(theaterMessages(blank,'initial').map(message => message.role)).toEqual(['user']);
});

it('手机对话共享的注册规则使用覆盖层，空文本不会覆盖其他独立系统要求', async () => {
  const input = talentPromptInput('story','regular');
  const assembled = () => privateChatMessages(input.state,input.draft,'npc-a','短消息',input.settings);
  const initial = await assembled();
  const module = 'writing.intimacy_boundaries';
  const official = await readPromptResource(module);
  savePromptOverrides({ [module]: custom });
  const updated = await assembled();
  expect(updated[0].content).toBe(initial[0].content.replace(official,custom));
  expect(updated[1]).toEqual(initial[1]);
  savePromptOverrides({ [module]: '' });
  expect((await assembled())[0].content).not.toContain(official);
});

it('同一请求输入的 HTTP 正文对照只替换一个模块', async () => {
  const { config, vault } = settings();
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error('fixture worldbooks');
  const input = { ...talentPromptInput('story', 'regular'), orderPreferences: {}, worldview: await opened.library.worldview() };
  opened.library.close();
  const rows: { role: string; content: string }[][] = [];
  const client = new AiClient(async (_url, request) => {
    rows.push(JSON.parse(String(request?.body)).messages);
    return Response.json({}, { status: 400 });
  });
  const variants: Record<string, string>[] = [{}, { [identity]: custom }];
  for (const override of variants) {
    savePromptOverrides(override);
    const count = rows.length;
    await runStageRequest(input, config, vault, { stream: false, presetSelection: null }, client).catch(error => {
      if (rows.length === count) throw error;
    });
  }
  expect(rows).toHaveLength(2);
  const official = (await readPromptResource(identity)).replaceAll('{{playerName}}', input.state.protagonist.name);
  expect(rows[0][0]).toEqual({ role:'system',content:official });
  expect(rows[1][0]).toEqual({ role:'system',content:custom.replace('{{playerName}}',input.state.protagonist.name) });
  expect(rows[1].slice(1)).toEqual(rows[0].slice(1));
  if (process.env.PROMPT_V2_WIRE_EVIDENCE) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(process.env.PROMPT_V2_WIRE_EVIDENCE, JSON.stringify({
      fixture:'同一合成存档与 OpenAI 兼容 Mock HTTP',
      module:identity, before:rows[0][0], after:rows[1][0], unchangedMessages:rows[0].length - 1,
    }, null, 2) + '\n');
  }
});

it('冒险模式实际请求分别读取已冻结和新捕获的内置世界书', async () => {
  const { config, vault } = settings();
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error('fixture worldbooks');
  const lib = opened.library;
  const input = { ...talentPromptInput('story', 'opening'), orderPreferences: {} };
  input.state.playMode = { kind:'adventure', cityWorldview:'合成的山城渡口' };
  const packets: { role:string; content:string }[][] = [];
  const client = new AiClient(async (_url, request) => {
    packets.push(JSON.parse(String(request?.body)).messages);
    return Response.json({}, { status: 400 });
  });
  const frozenText = '冻结的主世界书原文。{{playerName}}';
  const latestText = '新回合的主世界书原文。{{playerName}}';
  const playerPlan = '由玩家编写的冒险开局规划。保留 {{陌生占位}}。';
  try {
    savePromptOverrides({ [worldbook]:frozenText, ['planning.opening']:playerPlan });
    const source = await lib.captureWorldview(input.state.saveId, 'fixture', 'before');
    savePromptOverrides({ [worldbook]:latestText, ['planning.opening']:playerPlan });
    const current = await lib.worldview();
    for (const worldview of [await restoreWorldview(input.state.saveId, 'fixture', 'before', await worldviewDigest(source)), current]) {
      const count = packets.length;
      await runStageRequest({ ...input, worldview }, config, vault, { stream:false, presetSelection:null }, client).catch(error => {
        if (packets.length === count) throw error;
      });
    }
    const player = input.state.protagonist.name;
    const worldbookMessages = [frozenText,latestText].map((text,index) => packets[index].find(message => message.content === text.replace('{{playerName}}',player)));
    expect(worldbookMessages.map(message => message?.role)).toEqual(['system','system']);
    expect(packets[0].some(message => message.content.includes('新回合的主世界书原文'))).toBe(false);
    expect(packets.every(packet => packet.some(message => message.content === playerPlan))).toBe(true);
    if (process.env.PROMPT_V2_WORLD_EVIDENCE) {
      const { writeFile } = await import('node:fs/promises');
      await writeFile(process.env.PROMPT_V2_WORLD_EVIDENCE, JSON.stringify({
        fixture:'冒险模式合成开局及 Mock HTTP',
        officialWorldbook:worldbook, frozen:worldbookMessages[0], nextCapture:worldbookMessages[1],
        authoredAdventurePlanning:packets[1].find(message => message.content === playerPlan),
      }, null, 2) + '\n');
    }
  } finally { lib.close(); }
});

it.each([['opening', 'entities'], ['regular', 'entities'], ['opening', 'world']] as const)(
  '%s %s 阶段稿按原 ID 读取旧方案，切换玩法、空白及恢复操作不污染其他模块', async (mode, stage) => {
    const id = `stages.${mode}.${stage}`;
    const modules = promptManifest.modules.filter(m => m.id.startsWith(id));
    expect(modules).toMatchObject([{ id, activation: 'always', reorderable: false, defaultOrder: 300 }]);
    expect(() => movePromptOrder({}, id, 'writing.no_control')).toThrow();
    const input = talentPromptInput(stage, mode);
    const original = await readPromptResource(id);
    const adventure = adventureText(id, original);
    const contents = async (kind: 'exploration' | 'adventure') => {
      input.state.playMode = kind === 'exploration' ? { kind } : { kind, cityWorldview: '合成港城' };
      const { messages, messageSources } = await composePrompt(input);
      return messages.filter((_, i) => messageSources[i].includes(id)).map(m => m.content);
    };
    expect(await contents('exploration')).toEqual([original]);
    expect(await contents('adventure')).toEqual([adventure]);
    for (const text of [original, '  玩家原文\n' + original, '', ' \n\t　']) {
      const legacy = { overrides: { [id]: text, 'old.removed': '保留旧项' } };
      savePromptOverrides(parsePromptScheme(legacy));
      const exported = JSON.stringify({ overrides: promptOverrides() });
      savePromptOverrides({});
      savePromptOverrides(parsePromptScheme(JSON.parse(exported)));
      for (const kind of ['adventure', 'exploration'] as const) {
        expect(await contents(kind)).toEqual(text.trim() ? [text] : []);
        expect(JSON.parse(storage.get(promptOverridesKey)!)).toEqual(legacy);
      }
      savePromptOverrides({ 'old.removed': '保留旧项' });
      expect(await contents('adventure')).toEqual([adventure]);
      expect(await contents('exploration')).toEqual([original]);
    }
  });

it.each(['opening', 'regular'] as const)('%s 冒险规划保留整份覆盖、文学跳过和还原顺序', async mode => {
  const input = talentPromptInput('story', mode);
  const id = 'planning.' + mode;
  const original = await readPromptResource(id);
  const planning = async (preset: Parameters<typeof composePrompt>[1] = null) => {
    const { messages, messageSources } = await composePrompt(input, preset);
    return messages.filter((_, i) => messageSources[i].includes(id)).map(m => m.content);
  };
  expect(await planning()).toEqual([original]);
  input.state.playMode = { kind: 'adventure', cityWorldview: '合成港城' };
  const official = await planning();
  expect(official).toHaveLength(1);
  expect(official[0]).not.toBe(original);
  expect(await planning('heijin-native-story-delivery')).toEqual(official);

  for (const text of [original, original + '\n保留附注 {{legacy}}', '', ' \t\n']) {
    const legacy = { overrides: { [id]: text, 'old.removed': '旧项' } };
    savePromptOverrides(parsePromptScheme(legacy));
    expect(await planning()).toEqual(text.trim() ? [text] : []);
    for (const definition of builtInPresets) expect(await planning({ definition }), definition.id).toEqual([]);
    expect(JSON.parse(storage.get(promptOverridesKey)!)).toEqual(legacy);
    savePromptOverrides({});
    expect(await planning()).toEqual(official);
  }
});

it.each(['shared.01_agency', 'shared.04_state_authority', 'shared.entity_output'])(
  '%s 共享协议的自定义稿按整份覆盖，绝不回填剩余差异句', async id => {
    const input = talentPromptInput('entities', 'regular');
    const base = await readPromptResource(id);
    const rules = adventureTextContracts.filter(rule => rule.modules.includes(id));
    const official = rules.reduce((text, { from, to }) => text.replace(from, to), base);
    const read = async () => {
      const { messages, messageSources } = await composePrompt(input);
      return messages.filter((_, i) => messageSources[i].includes(id));
    };
    const expected = (content: string) => content.trim() ? [{ role: 'system', content }] : [];
    expect(await read()).toEqual(expected(base));
    input.state.playMode = { kind: 'adventure', cityWorldview: '合成港城' };
    expect(await read()).toEqual(expected(official));
    for (const text of [base, official, '', '\t　\n', '  自定义 {{unknown}} \n',
      ...rules.flatMap(({ from }) => [base.replace(from, ''), base.replace(from, '玩家句'), from + base]),
      rules.reduce((t, { from }) => t.replace(from, '玩家句'), base)]) {
      const legacy = { overrides: { [id]: text, 'old.retired': '保留' } };
      savePromptOverrides(parsePromptScheme(legacy));
      expect(await read()).toEqual(expected(text));
      expect(await readEffectivePrompt(id)).toBe(text);
      expect(JSON.parse(storage.get(promptOverridesKey)!)).toEqual(legacy);
    }
    savePromptOverrides({});
    expect(await read()).toEqual(expected(official));
  });
