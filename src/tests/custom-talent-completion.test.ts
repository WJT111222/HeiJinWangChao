import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import sourceLock from '../../prompts/sources.lock.json';
import { createTalentId, talentFieldLimits, type CustomTalentFields } from '../domain/protagonist/customTalent';
import { officialIds } from '../domain/worldbook/mainWorldbook';
import { defaultWorldbookPreferences } from '../domain/worldbook/preferences';
import { conservativeTokens } from '../domain/worldbook/triggerSupport';
import { readPromptResource } from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';
import { moduleActivation } from '../prompts/selection';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { completeCreation } from '../services/ai/creationCompletion';
import { CredentialVault } from '../services/ai/credentials';
import { requestInspections } from '../services/ai/inspection';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { recentInjections } from '../services/worldbook/injection';
import { newCreation } from '../ui/creation/model';
import { talentCompletionInput } from '../ui/creation/useCreationCompletion';
import { defaultSettings } from '../ui/settings/model';

const blank: CustomTalentFields = {
  name: '', coreDomain: '', mechanismName: '', introduction: '', mechanism: '', longTermImpact: '', boundary: '',
};
const example: CustomTalentFields = {
  name: '见微知著', coreDomain: '线索辨识', mechanismName: '交叉比对',
  introduction: '谈判时，一张迟到的签收单也可能暴露关键的供货瓶颈。',
  mechanism: '对照多份凭据的日期，发现双方都忽略的时间差。',
  longTermImpact: '越来越多的同行愿意把旧账交给你复核。', boundary: '只凭已知线索判断，需要进一步求证。',
};
const secret = 'fixture-only-talent-key';

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup(baseUrl = 'https://talent.mock.invalid/v1') {
  const config = defaultAiConfig();
  const channel = {
    ...newChannel('openai'), baseUrl, defaultModel: 'channel-default', parameters: { maxOutputTokens: 5400 },
  };
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: 'talent-story-mock' };
  const store = { getItem: () => secret, setItem() {}, removeItem() {} };
  const vault = new CredentialVault(store, store);
  const run = (
    input: ReturnType<typeof talentCompletionInput>,
    transport: typeof fetch,
    signal = new AbortController().signal,
    timeoutSeconds = 15,
  ) => completeCreation(input, config, vault, { signal, timeoutSeconds }, new AiClient(transport));
  return run;
}

it('独立的创角资源只在主动补全天赋时读取，所有游戏阶段均不注入', () => {
  const module = promptManifest.modules.find(m => m.id === 'creation.talent')!;
  expect(module).toMatchObject({
    activation: 'creation-action', category: 'creation', applicableStages: [], modes: [],
    contentSha256: sourceLock.resources['creation/talent.md'].sourceSha256,
  });
  const settings = defaultSettings();
  for (const stage of ['story', 'entities', 'variables', 'world', 'memory'] as const)
    for (const mode of ['opening', 'regular'] as const)
      expect(moduleActivation(module, { stage, mode, settings }).status).toBe('not-applicable');
});

async function install(lib: WorldbookLibrary, main: boolean) {
  const created = await lib.createBook(main ? '天赋主书' : '天赋补充');
  if (!created.ok) throw Error(created.code);
  const keys = ['折页', '钟楼', '邮差'];
  const revised = await lib.reviseBook(created.book.bookId, {
    purpose: main ? 'main' : 'ordinary',
    add: [
      ...(main ? [{ entryId: 'base', constant: true, content: 'CT_FOUNDATION_11' }]
        : [{ entryId: 'duplicate', keys, content: 'CT_MAIN_KEY_22', order: 300 }]),
      { entryId: 'hit', keys, content: main ? 'CT_MAIN_KEY_22' : 'CT_OPTIONAL_33' },
      { entryId: 'irrelevant', keys: ['黑色铅笔'], content: 'CT_UNMATCHED_44' },
    ],
  }, { baseVersionId: created.release.versionId });
  if (!revised.ok) throw Error(revised.code);
  expect(await lib.setEnabled(created.book.bookId, true)).toMatchObject({ ok: true });
}

it('本地 HTTP 验证名称、构思、人物背景与重新生成，独立世界书诊断及预算，不写入书库或创角资料', async () => {
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error(opened.code);
  const lib = opened.library;
  const bodies: string[] = [];
  const server = createServer(async (req, res) => {
    let data = '';
    req.setEncoding('utf8');
    for await (const part of req) data += part;
    bodies.push(data);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(example) }, finish_reason: 'stop' }] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('listen');
    const run = setup('http://127.0.0.1:' + address.port + '/v1');
    expect(await lib.setOfficial(officialIds[0], false)).toMatchObject({ ok: true });
    await install(lib, true);
    await install(lib, false);

    const empty = newCreation();
    const form = {
      ...empty, profession: '邮差', background: '在江岸投递信件。', city: 'hangzhou' as const, cityConfirmed: true,
      playMode: 'adventure' as const, cityWorldview: '渡船按月相开航。', openingTimePending: undefined,
      worldClock: '1994-07-01T08:00:00+08:00',
    };
    const manual = { ...blank, id: createTalentId(), introduction: '  听见微弱的脚步声。\n\n第二行。  ', boundary: '必须在场。' };
    const cases = [
      ['name-only', talentCompletionInput(empty, { ...blank, name: '折页' }, ''), { ...example, name: '折页' }],
      ['idea-only', talentCompletionInput(empty, blank, '钟楼的旧报价单，写 1200 字'), example],
      ['partial', talentCompletionInput(form, manual, ''), {
        ...example, introduction: manual.introduction, boundary: manual.boundary,
      }],
      ['regenerate', talentCompletionInput(form, { ...example, name: '旧名' }, '重写机制', true), example],
    ] as const;
    const unchanged = structuredClone({ form, manual, cases });
    const before = requestInspections.getSnapshot();
    const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const evidence: unknown[] = [];
    for (const [label, input, expected] of cases) {
      const n = bodies.length;
      await expect(run(input, fetch)).resolves.toEqual({ kind: 'talent', fields: expected });
      expect(bodies.length).toBe(n + 1);
      const body = bodies[n];
      const { model, messages, max_tokens, stream } = JSON.parse(body);
      expect({ model, max_tokens, stream }).toEqual({
        model: 'talent-story-mock', max_tokens: label === 'idea-only' ? 5400 : 4096, stream: false,
      });
      expect(messages[0]).toEqual({ role: 'system', content: await readPromptResource('creation.talent') });
      expect(messages.at(-1).role).toBe('user');
      const payload = JSON.parse(messages.at(-1).content);
      expect(payload.draft).toEqual(input.draft);
      expect(payload.draft).not.toHaveProperty('id');
      expect(payload).toMatchObject({ action: input.action, idea: input.idea, limits: talentFieldLimits });
      if (label === 'partial') expect(payload).toMatchObject({
        city: '杭州', profession: '邮差', background: form.background, era: form.worldClock, worldview: form.cityWorldview,
      });
      expect(body).not.toContain(secret);
      expect(body).not.toContain('CT_UNMATCHED_44');
      const markers = body.match(/CT_\w+_\d+/g)?.sort();
      expect(markers).toEqual(['CT_FOUNDATION_11', 'CT_MAIN_KEY_22', 'CT_OPTIONAL_33']);
      const report = recentInjections()[0];
      expect(report).toMatchObject({
        channel: 'creation.talent', included: 2, budget: { output: max_tokens }, wireTokens: conservativeTokens(body),
      });
      expect(report.rows.filter(row => row.reason === '重复内容已合并')).toMatchObject([
        { title: '天赋补充 · duplicate', included: false },
      ]);
      expect(JSON.stringify(report)).not.toMatch(/CT_FOUNDATION_11|折页|钟楼|邮差|fixture-only-talent-key/);
      evidence.push({
        label, channel: report.channel, model, action: input.action, requests: bodies.length - n,
        bytes: Buffer.byteLength(body), markers, ...report.budget, included: report.included,
        wireTokens: report.wireTokens, optionalTokens: report.optionalTokens, resultFields: Object.keys(expected),
      });
    }
    expect({ form, manual, cases }).toEqual(unchanged);
    expect(requestInspections.getSnapshot()).toBe(before);
    expect(transactions.mock.calls.some(([, mode]) => mode === 'readwrite')).toBe(false);
    if (process.env.TALENT_COMPLETION_EVIDENCE)
      writeFileSync(process.env.TALENT_COMPLETION_EVIDENCE, JSON.stringify(evidence, null, 2) + '\n');

    for (const limits of [{ budgetCap: 0 }, { contextTokens: 1000 }]) {
      await lib.savePreferences({ ...defaultWorldbookPreferences, ...limits });
      const n = bodies.length;
      await expect(run(cases[0][1], fetch)).resolves.toEqual({ kind: 'talent', fields: cases[0][2] });
      expect(bodies).toHaveLength(n + 1);
      expect(bodies[n]).toContain('CT_FOUNDATION_11');
      expect(bodies[n]).not.toMatch(/CT_(MAIN_KEY|OPTIONAL)_/);
      expect(recentInjections()[0]).toMatchObject({
        channel: 'creation.talent', budget: { ...limits, limit: 0 }, included: 0, wireTokens: conservativeTokens(bodies[n]),
      });
    }
    expect(bodies[5]).toBe(bodies[4]);
  } finally {
    lib.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

const input = talentCompletionInput(newCreation(), blank, '从旧报纸中推断线索');
function respond(content: string, finish_reason = 'stop') {
  return vi.fn<typeof fetch>(async () => Response.json({ choices: [{ message: { content }, finish_reason }] }));
}

it.each([
  ['错误 JSON', '{broken'],
  ['缺字段', JSON.stringify({ ...example, mechanism: undefined })],
  ['空字段', JSON.stringify({ ...example, mechanism: '   ' })],
  ['类型不符', JSON.stringify({ ...example, boundary: ['错误'] })],
  ['超长', JSON.stringify({ ...example, name: '字'.repeat(talentFieldLimits.name + 1) })],
  ['擅自指定 ID', JSON.stringify({ ...example, id: 'underworld_aura' })],
  ['额外字段', JSON.stringify({ ...example, commands: [] })],
  ['凭证回显', JSON.stringify({ ...example, introduction: secret }).replace('fixture', '\\u0066ixture')],
])('七字段严格校验，%s 失败后不重发', async (_name, text) => {
  const transport = respond(text);
  await expect(setup()(input, transport)).rejects.toMatchObject({ code: 'invalid_output' });
  expect(transport).toHaveBeenCalledTimes(1);
});

it('补全较长手稿时保留原文并计入回传预算，服从正文渠道上限', async () => {
  const draft = { ...blank, introduction: '微'.repeat(1850), mechanism: '迹'.repeat(1700) };
  const transport = respond(JSON.stringify(example));
  await expect(setup()({ ...input, draft }, transport)).resolves.toMatchObject({
    fields: { introduction: draft.introduction, mechanism: draft.mechanism },
  });
  expect(JSON.parse(String(transport.mock.calls[0][1]?.body)).max_tokens).toBe(5400);
});

it('完整对象复用格式修复，限长截断不接受', async () => {
  const trailingComma = JSON.stringify(example).slice(0, -1) + ',}';
  await expect(setup()(input, respond(trailingComma))).resolves.toEqual({ kind: 'talent', fields: example, jsonRepaired: true });
  await expect(setup()(input, respond(trailingComma, 'length'))).rejects.toMatchObject({ code: 'output_limit' });
});

it('字段凭证和预取消均不发送，实际传输超时中止且不重发', async () => {
  const transport = vi.fn<typeof fetch>(async () => new Promise<Response>(() => {}));
  const run = setup();
  await expect(run({ ...input, draft: { ...blank, mechanism: secret } }, transport)).rejects.toMatchObject({ code: 'credentials' });
  const controller = new AbortController();
  controller.abort();
  await expect(run(input, transport, controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
  expect(transport).not.toHaveBeenCalled();
  await expect(run(input, transport, undefined, 0.025)).rejects.toMatchObject({ code: 'timeout' });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(true);
});
