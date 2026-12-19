import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { StoryStage, storyError } from '../workflows/storyStage';
import { StoryStream } from '../workflows/storyStream';
import { SaveRepository } from '../services/storage/saveRepository';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import type { Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { requestInspections } from '../services/ai/inspection';
import { createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import type { TurnDraft } from '../domain/drafts';
import { defaultSettings } from '../ui/settings/model';
import { game } from './fixtures/game';
import { deepSeekUntagged, recoveryNarrative, recoverySummary, recoveryGuide, recoveryActions, inlineRecoveryOutput, inlineRecoveryNarrative, missingNarrativeCloseOutput } from './fixtures/storyRecovery';
import { stageResponses } from '../services/ai/stageResponses';
import { builtInPresets } from '../presets/library';
import { enableNativeDelivery, savePresetSettings } from '../presets/settings';
import { tavernEvents, tavernTools } from '../presets/tavern/events';
import { installTavernFetch } from '../presets/tavern/fetch';
import { nativeOutputTool } from '../presets/nativeDelivery';
import { LITERARY_FINISH_QUIET_MS } from '../presets/tavern/upstream';

const narrative = '【旁白】街边的公交车缓缓驶过。\n\n你看着窗外的路灯，没有作出决定。';
function output(body = narrative, actions = true) {
  return `<thinking>本轮创作提纲：保持人物与场景连续，按行动呈现事实。</thinking><正文>${body}</正文><短期记忆>等车</短期记忆><变量规划>[{"group":"time","observedFact":"公交车驶过"}]</变量规划>${actions ? '<行动选项>留在原地\n看看周围\n询问站台</行动选项>' : ''}`;
}
const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
function sse(text: string, protocol: Protocol = 'openai', nativeReasoning = '') {
  // 每个 delta 一个 UTF-16 代码单元，网络再按单字节拆，覆盖标签与中文边界。
  const deltas = (nativeReasoning ? frame({ choices: [{ delta: { reasoning_content: nativeReasoning } }] }) : '') + text
    .split('')
    .map((text) =>
      frame(
        protocol === 'openai' || protocol === 'deepseek'
          ? { choices: [{ delta: { content: text } }] }
          : protocol === 'gemini'
            ? { candidates: [{ content: { parts: [{ text }] } }] }
            : { type: 'content_block_delta', delta: { type: 'text_delta', text } },
      ),
    )
    .join('');
  const terminal =
    protocol === 'openai' || protocol === 'deepseek'
      ? frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + frame({
          choices: [],
          usage: { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 },
        }) + 'data: [DONE]\n\n'
      : protocol === 'gemini'
        ? frame({ candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 42 } })
        : frame({ type: 'message_delta', usage: { output_tokens: 7 } }) +
          frame({ type: 'message_stop' });
  const bytes = new TextEncoder().encode(deltas + terminal);
  let index = 0;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (index === bytes.length) controller.close();
        else controller.enqueue(bytes.slice(index, ++index));
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}
function setup(protocol: Protocol = 'openai') {
  const channel = { ...newChannel(protocol), defaultModel: 'story-mock' };
  const config = defaultAiConfig();
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const vault = new CredentialVault(store, store);
  vault.set(channel.id, 'mock-story-secret');
  const settings = defaultSettings();
  settings.prompts.minNarrativeChars = 10;
  return { config, vault, settings };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
let repo: SaveRepository;
let draft: TurnDraft;
const runners: StoryStage[] = [];
function runner(transport: typeof fetch, repository = repo) {
  const stage = new StoryStage(repository, new AiClient(transport));
  runners.push(stage);
  return stage;
}
beforeEach(async () => {
  repo = await SaveRepository.open('story-tests', new IDBFactory());
  const state = await repo.create(game());
  draft = createTurnDraft(state.saveId, state.revision, 'opening-test', 'opening', '', false, true);
  await repo.saveDraft(draft, null);
  requestInspections.clear();
});
afterEach(() => {
  runners.splice(0).forEach((stage) => stage.dispose());
  repo.close();
  vi.restoreAllMocks();
});
describe('正文流式阅读投影', () => {
  it('任意拆分、换行与正文片段只追加一次，永不显示尾部 JSON、标签或短期记忆', () => {
    const text = output();
    for (let split = 0; split <= text.length; split++) {
      const stream = new StoryStream();
      const first = stream.push(text.slice(0, split));
      expect(narrative.startsWith(first)).toBe(true);
      expect(stream.push(text.slice(split))).toBe(narrative);
      expect(stream.push('迟到片段')).toBe(narrative);
    }
    const stream = new StoryStream();
    for (const ch of text) expect(narrative.startsWith(stream.push(ch))).toBe(true);
  });
  it('不接受前置思考、错误前缀，缺失闭合标签时也不展示内部块', () => {
    for (const prefix of ['<think>秘密</think>', '错误前缀'])
      expect(new StoryStream().push(prefix + output())).toBe('');
    const stream = new StoryStream();
    expect(stream.push('<thinking>本轮创作提纲：保持人物与场景连续，按行动呈现事实。</thinking><正文>可见<变量规')).toBe('可见');
    expect(stream.push('划>[{"内部":1}]')).toBe('可见');
  });
});
describe('真实正文入口与草稿原子替换', () => {
  it.each(['openai', 'deepseek', 'gemini', 'anthropic'] as const)(
    '%s 使用真实 SSE/Composer/parseStory 保存开局，正式存档字节不变',
    async (protocol) => {
      const before = await repo.load(draft.saveId);
      const visible: string[] = [];
      const client = vi.fn<typeof fetch>(async () => sse(output(), protocol));
      const saved = await runner(client).generate({
        ...setup(protocol),
        draft,
        onProgress: (value) => visible.push(value.narrative),
      });
      expect(saved.story).toMatchObject({
        narrative,
        summary: '等车',
        actionOptions: ['留在原地', '看看周围', '询问站台'],
      });
      expect(saved.storyRevision).toBe(1);
      expect(saved.draftRevision).toBe(1);
      expect(saved.turnId).toBe(draft.turnId);
      expect(saved.userInput).toBe('');
      expect(saved.useVariableStage).toBe(false);
      expect(saved.stageStatus).toEqual({ story: 'ready', entities: 'skipped', variables: 'skipped', world: 'pending' });
      expect(visible.some((text) => text.length > 0 && text.length < narrative.length)).toBe(true);
      expect(visible.every((text) => narrative.startsWith(text))).toBe(true);
      expect(await repo.loadDraft(draft.saveId)).toEqual(saved);
      expect(await repo.load(draft.saveId)).toEqual(before);
      const [snapshot] = requestInspections.getSnapshot();
      expect(snapshot.scope?.mode).toBe('opening');
      expect(snapshot.scope?.modules.some((module) => module.id === 'stages.opening.story')).toBe(
        true,
      );
      expect(snapshot.scope?.modules.some((module) => module.id === 'stages.regular.story')).toBe(
        false,
      );
      expect(JSON.stringify(snapshot)).not.toContain('mock-story-secret');
      expect(snapshot.statistics.estimatedTokens).toBeGreaterThan(0);
      expect(
        snapshot.statistics.actual[protocol === 'anthropic' ? 'outputTokens' : 'inputTokens'],
      ).toBe(protocol === 'anthropic' ? 7 : 42);
      expect(client).toHaveBeenCalledTimes(1);
    },
  );
  it('预设参数被明确拒绝时保留已有正文和正式存档，玩家主动重试后才使用兼容请求', async () => {
    const fixture = setup();
    fixture.config.channels[0].baseUrl = 'https://relay.example/v1';
    const formal = await repo.load(draft.saveId);
    const transport = vi.fn<typeof fetch>(async () => sse(output()));
    const stage = runner(transport);
    const saved = await stage.generate({ ...fixture, draft });
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    try {
      savePresetSettings({ enabled: true, selected: builtInPresets[0].id, packages: {} });
      transport.mockImplementationOnce(async () => Response.json({ error: {
        code: 'unsupported_parameter', param: 'top_p',
        message: "Unsupported parameter: 'top_p' is not supported with this model.",
      } }, { status: 400 }));
      const generate = () => stage.generate({ ...fixture, draft: saved });
      await expect(generate()).rejects.toMatchObject({ code: 'parameter_adjusted' });
      expect(transport).toHaveBeenCalledTimes(2);
      expect(JSON.parse(String(transport.mock.calls[1][1]?.body)).top_p).toBe(1);
      expect(await repo.loadDraft(draft.saveId)).toEqual(saved);
      expect(await repo.load(draft.saveId)).toEqual(formal);
      const next = await generate();
      expect(transport).toHaveBeenCalledTimes(3);
      expect(JSON.parse(String(transport.mock.calls[2][1]?.body))).not.toHaveProperty('top_p');
      expect(next.storyRevision).toBe(saved.storyRevision + 1);
      expect(await repo.load(draft.saveId)).toEqual(formal);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('真实 SSE 中无标签 Step 0–15 + 小说正文被安全恢复，只保存一次草稿且不改变正式状态', async () => {
    const before = await repo.load(draft.saveId);
    const steps = Array.from({ length: 16 }, (_, i) => `Step ${i}｜本轮创作判断\n- 维持真实人物关系与已有场景。`).join('\n');
    const raw = steps + '\n现在按照这些规划写正文，保证层次完整。\n'
      + narrative + '<短期记忆>等车</短期记忆><变量规划>[]</变量规划>'
      + '<行动选项>留在原地\n看看周围\n询问站台</行动选项>';
    const transport = vi.fn<typeof fetch>(async () => sse(raw));
    const saved = await runner(transport).generate({ ...setup(), draft });
    expect(saved.story?.narrative).toBe(narrative);
    expect(saved.story?.variableGuide).toEqual([]);
    expect(saved.story?.actionOptions).toHaveLength(3);
    expect(await repo.loadDraft(draft.saveId)).toEqual(saved);
    expect(await repo.load(draft.saveId)).toEqual(before);
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('不确定的无标签前缀不能保存草稿，且不会额外请求模型', async () => {
    const before = await repo.loadDraft(draft.saveId);
    const transport = vi.fn<typeof fetch>(async () => sse(
      'Step 0｜没有完整规划\n现在按照这些规划写正文。\n'
      + narrative + '<短期记忆>等车</短期记忆><变量规划>[]</变量规划>'
      + '<行动选项>留在原地\n看看周围\n询问站台</行动选项>'
    ));
    await expect(runner(transport).generate({ ...setup(), draft })).rejects.toMatchObject({ code: 'invalid_output' });
    expect(await repo.loadDraft(draft.saveId)).toEqual(before);
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])('原生DeepSeek完整Step0–15结构只保存供应商已有内容一次，原文与阅读投影隔离（同行=%s）', async inline => {
    await repo.deleteDraft(draft.saveId, draft.draftRevision);
    draft = await repo.saveDraft(createTurnDraft(draft.saveId, 0, 'deepseek-regular', 'regular', '核对眼前的笔记', false, true), null);
    const before = await repo.load(draft.saveId), save = vi.spyOn(repo, 'saveDraft'), progress: string[] = [];
    const raw = inline ? inlineRecoveryOutput() : deepSeekUntagged, expectedNarrative = inline ? inlineRecoveryNarrative : recoveryNarrative;
    const configuration = setup('deepseek'); if (inline) configuration.settings.prompts.minNarrativeChars = 1500;
    const transport = vi.fn<typeof fetch>(async () => sse(raw, 'deepseek'));
    const saved = await runner(transport).generate({ ...configuration, draft, onProgress: p => progress.push(p.narrative) });
    expect(saved.story).toEqual({ turnKind: 'regular', narrative: expectedNarrative, summary: recoverySummary, variableGuide: recoveryGuide, variableGuideRaw: JSON.stringify(recoveryGuide), actionOptions: recoveryActions });
    expect(progress.every(value => value === '' || value === expectedNarrative)).toBe(true);
    expect(JSON.stringify(saved.story)).not.toContain('规划独有标记');
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ text: raw, displayText: raw, status: 'validated' });
    expect(await repo.load(draft.saveId)).toEqual(before); expect(save).toHaveBeenCalledTimes(1); expect(transport).toHaveBeenCalledTimes(1);
  });
  it.each(['<正文?bad>', '<正文：>', '</正文?broken>'])('DeepSeek疑似保留标签%s不能被删除后保存，失败原文保持完整', async brokenTag => {
    const before = await repo.loadGame(draft.saveId), save = vi.spyOn(repo, 'saveDraft');
    const raw = inlineRecoveryOutput().replace('Step 7｜', brokenTag + '\nStep 7｜');
    const transport = vi.fn<typeof fetch>(async () => sse(raw, 'deepseek'));
    const configuration = setup('deepseek'); configuration.settings.prompts.minNarrativeChars = 1500;
    await expect(runner(transport).generate({ ...configuration, draft })).rejects.toMatchObject({ code: 'invalid_output' });
    expect(await repo.loadGame(draft.saveId)).toEqual(before);
    expect(save).not.toHaveBeenCalled(); expect(transport).toHaveBeenCalledTimes(1);
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ text: raw, displayText: raw, status: 'failed' });
  });
  it('DeepSeek真实SSE：原生思考独立返回，无项目thinking且缺正文闭合，只保存一次完整草稿', async () => {
    await repo.deleteDraft(draft.saveId, draft.draftRevision);
    draft = await repo.saveDraft(createTurnDraft(draft.saveId, 0, 'unclosed-deepseek', 'regular', '', false, true), null);
    const before = await repo.loadGame(draft.saveId), save = vi.spyOn(repo, 'saveDraft');
    const native = '公开原生思考：核对当前场景。', visible: string[] = [], thoughts: string[] = [];
    const configuration = setup('deepseek'); configuration.settings.prompts.minNarrativeChars = 1500;
    const transport = vi.fn<typeof fetch>(async () => sse(missingNarrativeCloseOutput, 'deepseek', native));
    const saved = await runner(transport).generate({ ...configuration, draft, onProgress: p => { visible.push(p.narrative); thoughts.push(p.nativeReasoning ?? ''); } });
    expect(thoughts).toContain(native);
    expect(visible.some(value => value.length > 0 && value.length < inlineRecoveryNarrative.length)).toBe(true);
    expect(visible.every(value => (inlineRecoveryNarrative + '\n').startsWith(value))).toBe(true);
    expect(saved.story).toEqual({ turnKind: 'regular', narrative: inlineRecoveryNarrative, summary: recoverySummary, variableGuide: recoveryGuide, variableGuideRaw: JSON.stringify(recoveryGuide), actionOptions: recoveryActions });
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ text: missingNarrativeCloseOutput, displayText: native + missingNarrativeCloseOutput, status: 'validated' });
    expect(await repo.load(draft.saveId)).toEqual(before.state);
    expect(await repo.loadDraft(draft.saveId)).toEqual(saved);
    expect(save).toHaveBeenCalledTimes(1); expect(transport).toHaveBeenCalledTimes(1);
  });
  it.each(['<//正文>', '<\\正文>', '<:正文>'])('DeepSeek补全拒绝畸形分隔符%s，原文完整且不写任何草稿', async brokenTag => {
    const before = await repo.loadGame(draft.saveId), save = vi.spyOn(repo, 'saveDraft');
    const raw = missingNarrativeCloseOutput.replace('<短期记忆>', `${brokenTag}<短期记忆>`), native = '真实Mock公开思考。';
    const transport = vi.fn<typeof fetch>(async () => sse(raw, 'deepseek', native));
    const configuration = setup('deepseek'); configuration.settings.prompts.minNarrativeChars = 1500;
    await expect(runner(transport).generate({ ...configuration, draft })).rejects.toMatchObject({ code: 'invalid_output', details: { storyRule: 'tag_unclosed', storyTag: '正文' } });
    expect(await repo.loadGame(draft.saveId)).toEqual(before); expect(save).not.toHaveBeenCalled(); expect(transport).toHaveBeenCalledTimes(1);
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ text: raw, displayText: native + raw, status: 'failed' });
  });
  for (const inline of [false, true, 'unclosed'] as const) {
    it.each([
      ['时间倒退', [{ group: 'time', subjectHint: 'time:end', observedFact: '2026-10-18T07:00:00+08:00' }]],
      ['不存在的事件', [{ group: 'event', observedFact: '不存在的事件', eventNarration: { eventId: 'absent-event', mode: 'enter', at: '2026-10-18T08:00:00+08:00' } }]],
    ] as const)(`已恢复的正文遇到%s保留参考笔记，不改变正式状态（同行=${inline}）`, async (_name, guide) => {
      await repo.deleteDraft(draft.saveId, draft.draftRevision);
      draft = await repo.saveDraft(createTurnDraft(draft.saveId, 0, 'recovery-invalid', 'regular', ''), null);
      const before = await repo.loadGame(draft.saveId), save = vi.spyOn(repo, 'saveDraft');
      const raw = (inline === 'unclosed' ? missingNarrativeCloseOutput : inline ? inlineRecoveryOutput() : deepSeekUntagged).replace(/<变量规划>[\s\S]*?<\/变量规划>/, `<变量规划>${JSON.stringify(guide)}</变量规划>`);
      const transport = vi.fn<typeof fetch>(async () => sse(raw, 'deepseek'));
      const saved = await runner(transport).generate({ ...setup('deepseek'), draft });
      expect(saved.story).toMatchObject({ variableGuideRaw: JSON.stringify(guide), variableGuide: guide[0].group === 'event' ? [] : guide });
      expect(await repo.load(draft.saveId)).toEqual(before.state); expect(save).toHaveBeenCalledTimes(1); expect(transport).toHaveBeenCalledTimes(1);
      expect(stageResponses.getSnapshot()[0]).toMatchObject({ text: raw, status: 'validated' });
    });
  }
  it.each([false, true, 'unclosed'] as const)('恢复成功后IDB已排入草稿put仍能原子回滚，不能把请求成功当作保存成功（同行=%s）', async inline => {
    const before = await repo.loadGame(draft.saveId), original = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const request = original.call(this, value, key);
      if (this.name === 'drafts') throw new DOMException('isolated quota failure', 'QuotaExceededError');
      return request;
    });
    const transport = vi.fn<typeof fetch>(async () => sse(inline === 'unclosed' ? missingNarrativeCloseOutput : inline ? inlineRecoveryOutput() : deepSeekUntagged, 'deepseek'));
    await expect(runner(transport).generate({ ...setup('deepseek'), draft })).rejects.toBeDefined(); spy.mockRestore();
    expect(await repo.loadGame(draft.saveId)).toEqual(before); expect(transport).toHaveBeenCalledTimes(1);
  });
  it('既有合法 regular 草稿使用普通模板与绑定输入，不伪造已结算记录', async () => {
    await repo.deleteDraft(draft.saveId, 0);
    draft = createTurnDraft(draft.saveId, 0, 'existing-regular', 'regular', '等待公交车');
    await repo.saveDraft(draft, null);
    const saved = await runner(async () => sse(output())).generate({ ...setup(), draft });
    expect(saved.story?.turnKind).toBe('regular');
    const snapshot = requestInspections.getSnapshot()[0];
    expect(snapshot.scope?.modules.some((m) => m.id === 'stages.regular.story')).toBe(true);
    expect(JSON.stringify(snapshot.body)).toContain('等待公交车');
    expect((await repo.load(draft.saveId)).journal).toEqual([]);
  });
  it('重新 Roll 成功后递增版本，清除两种旧候选；同一回合、输入与执行开关保持不变', async () => {
    await repo.deleteDraft(draft.saveId, 0);
    draft = createTurnDraft(draft.saveId, 0, 'both-stages', 'opening', '本回合绑定输入', true, true, false);
    await repo.saveDraft(draft, null);
    let old = rerollStory(draft, {
      turnKind: 'opening',
      narrative: '原有效正文',
      summary: '',
      variableGuide: [],
    });
    await repo.saveDraft(old, 0);
    old = TurnDraftSchema.parse({
      ...old,
      draftRevision: 2,
      variables: {
        storyRevision: 1,
        candidateRevision: 1,
        requestRevision: 0,
        validation: 'validated',
        result: { commands: [], rejectedSuggestions: [], unresolved: [] },
      },
      stageStatus: { ...old.stageStatus, variables: 'ready' },
    });
    await repo.saveDraft(old, 1);
    old = TurnDraftSchema.parse({
      ...old,
      draftRevision: 3,
      world: {
        storyRevision: 1,
        candidateRevision: 1,
        requestRevision: 0,
        validation: 'validated',
        basedOnVariableRevision: 1,
        result: {
          worldCommands: [],
          taskCommands: [],
          eventCommands: [],
          visibleHooks: [],
          unresolved: [],
        },
      },
      stageStatus: { ...old.stageStatus, world: 'ready' },
    });
    await repo.saveDraft(old, 2);
    await expect(
      runner(async () => sse(output('短'))).generate({ ...setup(), draft: old }),
    ).rejects.toBeDefined();
    expect(await repo.loadDraft(draft.saveId)).toEqual(old);
    const saved = await runner(async () => sse(output())).generate({ ...setup(), draft: old });
    expect(saved.storyRevision).toBe(2);
    expect(saved.draftRevision).toBe(4);
    expect(saved.world).toBeUndefined();
    expect(saved.variables).toBeUndefined();
    expect(saved.turnId).toBe(old.turnId);
    expect(saved.userInput).toBe(old.userInput);
    expect(saved.executionRevision).toBe(old.executionRevision);
  });
  it.each([
    '短正文',
    '<thinking>本轮创作提纲：保持人物与场景连续，按行动呈现事实。</thinking><正文>缺失尾部</正文>',
    output(''),
    output(narrative).replace('变量规划>', '错误标签>'),
  ])('非法输出失败保留原正文：%s', async (bad) => {
    const old = rerollStory(draft, {
      turnKind: 'opening',
      narrative,
      summary: '',
      variableGuide: [],
    });
    await repo.saveDraft(old, 0);
    const text = bad === '短正文' ? output('短') : bad;
    await expect(
      runner(async () => sse(text)).generate({ ...setup(), draft: old }),
    ).rejects.toBeDefined();
    expect(await repo.loadDraft(draft.saveId)).toEqual(old);
  });
  it('最低字数只统计正文；再长的摘要/指导/选项也无法补足', async () => {
    const settings = setup();
    settings.settings.prompts.minNarrativeChars = 100;
    const body = output('短').replace('等车', '摘要'.repeat(1000));
    await expect(
      runner(async () => sse(body)).generate({ ...settings, draft }),
    ).rejects.toMatchObject({ code: 'invalid_output' });
    expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
  });
  it('关闭行动选项时忽略第一套内容之后的选项，已保存正文与无尾部一致', async () => {
    const settings = setup();
    settings.settings.prompts.actionOptions = false;
    const saved = await runner(async () => sse(output())).generate({
      ...settings,
      draft,
    });
    expect(saved.story?.actionOptions).toBeUndefined();
    expect(saved.story?.narrative).toBe(narrative);
    expect(saved.story?.summary).toBe('等车');
    expect(await repo.loadDraft(draft.saveId)).toEqual(saved);
  });
  it.each([401, 403, 429, 500])(
    'HTTP %s 安全提示不回显供应商原始秘密，草稿不变',
    async (status) => {
      let message = '';
      try {
        await runner(
          async () => new Response('mock-story-secret 内部错误正文', { status }),
        ).generate({ ...setup(), draft });
      } catch (error) {
        message = storyError(error);
      }
      expect(message).not.toContain('mock-story-secret');
      expect(message).not.toContain('内部错误正文');
      expect(message.length).toBeGreaterThan(5);
      expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
    },
  );
  it('网络失败和空返回不会保存半截草稿', async () => {
    for (const transport of [
      async () => {
        throw new Error('mock-story-secret');
      },
      async () => sse(''),
    ]) {
      await expect(runner(transport).generate({ ...setup(), draft })).rejects.toBeDefined();
      expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
    }
  });
  it('服务异常回显凭证会从流式阅读脱敏且最终拒绝入库', async () => {
    const visible: string[] = [];
    await expect(
      runner(async () => sse(output(narrative + 'mock-story-secret'))).generate({
        ...setup(),
        draft,
        onProgress: (p) => visible.push(p.narrative),
      }),
    ).rejects.toMatchObject({ code: 'invalid_output' });
    expect(visible.join('|')).not.toContain('mock-story-secret');
    expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
  });
  it('跨控制器重复点击同一存档不发送第二个请求', async () => {
    const started = deferred<void>();
    const transport = vi.fn<typeof fetch>(async () => {
      started.resolve();
      return new Promise<Response>(() => {});
    });
    const first = runner(transport);
    const pending = first.generate({ ...setup(), draft });
    const assertion = expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    await started.promise;
    await expect(runner(transport).generate({ ...setup(), draft })).rejects.toMatchObject({
      code: 'STORY_BUSY',
    });
    first.cancel();
    await assertion;
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('取消后立即重新生成；忽略取消的旧 HTTP 响应迟到不能覆盖新正文', async () => {
    const late = deferred<Response>(),
      started = deferred<void>();
    const first = runner(async () => {
      started.resolve();
      return late.promise;
    });
    const pending = first.generate({ ...setup(), draft });
    const rejected = expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    await started.promise;
    first.cancel();
    // 等本地取消完成并释放跨标签锁；旧 transport 仍未返回，不等待它才能恢复。
    await rejected;
    const saved = await runner(async () => sse(output())).generate({ ...setup(), draft });
    late.resolve(sse(output('迟到的旧正文，绝不允许取代新正文。')));
    await new Promise((done) => setTimeout(done, 5));
    expect(await repo.loadDraft(draft.saveId)).toEqual(saved);
  });
  it('超时保留旧草稿且不自动重试', async () => {
    const started = deferred<void>();
    const transport = vi.fn<typeof fetch>(async () => {
      started.resolve();
      return new Promise<Response>(() => {});
    });
    const settings = setup();
    const old = rerollStory(draft, {
      turnKind: 'opening',
      narrative,
      summary: '',
      variableGuide: [],
    });
    await repo.saveDraft(old, 0);
    const request = runner(transport).generate({ ...settings, draft: old });
    await started.promise;
    // 本测试使用实际 1s 定时器，不改变 IDB 事务调度。
    runners[runners.length - 1].dispose();
    await expect(request).rejects.toMatchObject({ code: 'cancelled' });
    settings.settings.runtime.timeoutSeconds = 1;
    await expect(runner(transport).generate({ ...settings, draft: old })).rejects.toMatchObject({
      code: 'timeout',
    });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(await repo.loadDraft(draft.saveId)).toEqual(old);
  });
  it('切档 dispose 后迟到请求不能写任何存档，另一个存档可独立生成', async () => {
    const before = await repo.load(draft.saveId);
    await repo.create(game('save-b'));
    const other = createTurnDraft('save-b', 0, 'turn-b', 'opening', '另一个输入');
    await repo.saveDraft(other, null);
    const started = deferred<void>(),
      late = deferred<Response>();
    const stage = runner(async () => {
      started.resolve();
      return late.promise;
    });
    const pending = stage.generate({ ...setup(), draft });
    const failed = expect(pending).rejects.toBeDefined();
    await started.promise;
    stage.dispose();
    const saved = await runner(async () => sse(output())).generate({ ...setup(), draft: other });
    late.resolve(sse(output()));
    await failed;
    expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
    expect(await repo.loadDraft('save-b')).toEqual(saved);
    expect(await repo.load(draft.saveId)).toEqual(before);
  });
  it.each([false, true, 'inline', 'unclosed'] as const)('请求期间草稿被其他标签页改写，乐观锁拒绝响应覆盖（恢复=%s）', async recovered => {
    const started = deferred<void>(),
      response = deferred<Response>();
    const request = runner(async () => {
      started.resolve();
      return response.promise;
    }).generate({ ...setup(), draft });
    await started.promise;
    const elsewhere = rerollStory(draft, {
      turnKind: 'opening',
      narrative: '另一窗口的合法正文',
      summary: '',
      variableGuide: [],
    });
    await repo.saveDraft(elsewhere, 0);
    response.resolve(sse(recovered === 'unclosed' ? missingNarrativeCloseOutput : recovered === 'inline' ? inlineRecoveryOutput() : recovered ? deepSeekUntagged : output()));
    await expect(request).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    expect(await repo.loadDraft(draft.saveId)).toEqual(elsewhere);
  });
  it('正式版本变化或草稿已失效时阻止保存；旧草稿起请求前被拒绝', async () => {
    const transport = vi.fn<typeof fetch>(async () => sse(output()));
    await repo.save(draft.saveId, 0, 'other-turn', [
      {
        type: 'SetWorldClock',
        commandId: 'clock',
        evidence: '等候结束',
        worldClock: '2026-10-18T09:00:00+08:00',
      },
    ]);
    await expect(runner(transport).generate({ ...setup(), draft })).rejects.toMatchObject({
      code: 'DRAFT_CONFLICT',
    });
    expect(transport).not.toHaveBeenCalled();
  });
  it('保存失败、事务取消均整体保留旧草稿', async () => {
    const fail = vi
      .spyOn(repo, 'saveDraft')
      .mockRejectedValueOnce(new Error('磁盘 mock-story-secret'));
    await expect(
      runner(async () => sse(output())).generate({ ...setup(), draft }),
    ).rejects.toBeDefined();
    expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
    fail.mockRestore();
    const abort = new AbortController();
    abort.abort();
    await expect(
      repo.saveDraft(
        rerollStory(draft, { turnKind: 'opening', narrative, summary: '', variableGuide: [] }),
        0,
        abort.signal,
      ),
    ).rejects.toBeDefined();
    expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
  });
  it.each([false, true, 'inline', 'unclosed'] as const)('完整响应到达后、进入草稿事务前离开页面，整份替换仍可取消回滚（恢复=%s）', async recovered => {
    const stage = runner(async () => sse(recovered === 'unclosed' ? missingNarrativeCloseOutput : recovered === 'inline' ? inlineRecoveryOutput() : recovered ? deepSeekUntagged : output()));
    await expect(
      stage.generate({
        ...setup(),
        draft,
        onProgress: (progress) => {
          if (progress.phase === 'saving') stage.dispose();
        },
      }),
    ).rejects.toBeDefined();
    expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
  });
  it('草稿 put 已排入事务时取消，仍整体回滚，不把 request 成功当作事务成功', async () => {
    const abort = new AbortController();
    const original = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const request = original.call(this, value, key);
      if (this.name === 'drafts') abort.abort();
      return request;
    });
    await expect(
      repo.saveDraft(
        rerollStory(draft, {
          turnKind: 'opening',
          narrative,
          summary: '',
          variableGuide: [],
        }),
        0,
        abort.signal,
      ),
    ).rejects.toBeDefined();
    spy.mockRestore();
    expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
  });
  it.each([false, true, 'inline', 'unclosed'] as const)('模型请求期间正式状态变更，事务重新读取 revision 后拒绝草稿写入（恢复=%s）', async recovered => {
    const started = deferred<void>(),
      response = deferred<Response>();
    const pending = runner(async () => {
      started.resolve();
      return response.promise;
    }).generate({ ...setup(), draft });
    await started.promise;
    const updated = await repo.save(draft.saveId, 0, 'other-change', [
      {
        type: 'SetWorldClock',
        commandId: 'world-clock',
        evidence: '已经过一小时',
        worldClock: '2026-10-18T09:00:00+08:00',
      },
    ]);
    response.resolve(sse(recovered === 'unclosed' ? missingNarrativeCloseOutput : recovered === 'inline' ? inlineRecoveryOutput() : recovered ? deepSeekUntagged : output()));
    await expect(pending).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect(await repo.loadDraft(draft.saveId)).toEqual(draft);
    expect(await repo.load(draft.saveId)).toEqual(updated);
  });
  it('生成中编辑 UI 设置不会改变草稿的独立开关、绑定输入或本次七项校验', async () => {
    const settings = setup(),
      started = deferred<void>(),
      response = deferred<Response>();
    const pending = runner(async () => {
      started.resolve();
      return response.promise;
    }).generate({ ...settings, draft });
    await started.promise;
    settings.settings.prompts.minNarrativeChars = 100000;
    settings.settings.runtime.useVariableStage = true;
    settings.settings.runtime.useWorldStage = false;
    draft.userInput = '界面新输入不属于本次请求';
    response.resolve(sse(output()));
    const saved = await pending;
    expect(saved.userInput).toBe('');
    expect(saved.useVariableStage).toBe(false);
    expect(saved.useWorldStage).toBe(true);
  });
});

it('兼容预设保留真实 length 断点；主动 continue 及完整 length 共用正式校验和草稿 CAS', async () => {
  const { tavernEvents } = await import('../presets/tavern/events');
  const storage = new Map<string,string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string,v: string) => storage.set(k,v) });
  const types: string[] = [];
  const hook = tavernEvents.on('chat_completion_settings_ready', d => { types.push(d.type); });
  try {
    savePresetSettings({ enabled: true, selected: builtInPresets[0].id, packages: {} });
    const input = setup(); input.settings.runtime.streamStory = false;
    const raw = output(), cut = raw.indexOf(narrative) + 10;
    const part = raw.slice(0,cut);
    const json = (content: string) => Response.json({ choices: [{ message: { content }, finish_reason: 'length' }] });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(part)).mockResolvedValueOnce(json(raw.slice(cut)));
    const stage = runner(fetcher);
    await expect(stage.generate({ ...input, draft, onFailureSaved() {} })).rejects.toMatchObject({ code: 'output_limit' });
    const failed = (await repo.loadDraft(draft.saveId))!;
    expect(failed.storyPartial?.text).toBe(part);
    expect(failed.story).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const saved = await stage.generate({ ...input, draft: failed, continuation: true });
    expect(saved.story?.narrative).toBe(narrative);
    expect(saved.stageStatus.story).toBe('ready');
    expect((await repo.load(draft.saveId)).revision).toBe(draft.baseSaveRevision);
    expect(types).toEqual(['normal','continue']);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { hook.stop(); vi.unstubAllGlobals(); }
});

it.each(['done', 'eof', 'quiet', 'output-limit', 'done-cut', 'eof-cut', 'timeout-cut'] as const)(
  '文学工具内的截断正文保留草稿并可续写 (%s)', async boundary => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
  installTavernFetch();
  const dispatch = globalThis.fetch;
  const started = deferred<void>();
  const name = nativeOutputTool;
  tavernTools.register({ name, description: '模拟正文载体', parameters: {
    type: 'object', properties: { content: { type: 'string' } }, required: ['content'],
  } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const normalized = await dispatch(input, init);
    const text = await normalized.text();
    const restored = text.split('\n').filter(line => line.startsWith('data: {')).map(line => {
      const frame = JSON.parse(line.slice(6)).choices?.[0]?.delta;
      return frame?.tool_calls ? JSON.parse(frame.tool_calls[0].function.arguments).content : frame?.content ?? '';
    }).join('');
    return Response.json({ choices: [{ message: { content: restored }, finish_reason: 'stop' }] });
  });
  try {
    const timeout = boundary === 'timeout-cut';
    const cutArguments = boundary.endsWith('-cut');
    if (boundary === 'quiet' || timeout) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    savePresetSettings({ enabled: true, selected: 'peinture-1118', packages: {} });
    const input = setup();
    input.settings.runtime.streamStory = true;
    if (timeout) input.settings.runtime.streamIdleSeconds = 1;
    const complete = output(), cut = complete.indexOf(narrative) + 10;
    const prefix = complete.slice(0, cut);
    const fullArgs = JSON.stringify({ content: prefix });
    const args = cutArguments ? fullArgs.slice(0, -2) : fullArgs;
    const bytes = frame({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'story-tool', function: { name, arguments: args } }] } }] })
      + (timeout ? '' : frame({ choices: [{ delta: {}, finish_reason: boundary === 'output-limit' ? 'length' : 'tool_calls' }] }))
      + (boundary.startsWith('done') ? 'data: [DONE]\n\n' : '');
    const response = new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode(bytes));
      if (boundary !== 'quiet' && !timeout) controller.close();
    } }), { headers: { 'content-type': 'text/event-stream' } });
    const transport = vi.fn<typeof fetch>().mockImplementationOnce(async () => { started.resolve(); return response; })
      .mockImplementationOnce(async () => sse(complete.slice(cut)));
    const stage = runner(transport);
    const outcome = stage.generate({ ...input, draft, onFailureSaved() {} }).then(() => undefined, (error: unknown) => error);
    if (boundary === 'quiet' || timeout) {
      await started.promise;
      await vi.advanceTimersByTimeAsync(timeout ? 1_001 : LITERARY_FINISH_QUIET_MS + 1);
      vi.useRealTimers();
    }
    expect(await outcome).toMatchObject(timeout ? { code: 'timeout' } : cutArguments ? { code: 'stream_interrupted' }
      : boundary === 'output-limit' ? { code: 'output_limit' }
      : { code: 'invalid_output', details: { storyRule: expect.stringMatching(/^tag_(missing|unclosed)$/) } });
    const failed = (await repo.loadDraft(draft.saveId))!;
    expect(failed.story).toBeUndefined();
    expect(failed.storyPartial?.text).toBe(prefix);
    expect((await repo.load(draft.saveId)).revision).toBe(draft.baseSaveRevision);
    const saved = await stage.generate({ ...input, draft: failed, continuation: true });
    expect(saved.story?.narrative).toBe(narrative);
    expect(saved.storyPartial).toBeUndefined();
    expect(transport).toHaveBeenCalledTimes(2);
  } finally {
    tavernTools.unregister(name);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('已启用独立交付时，显式续写仍使用普通消息并保留原断点和草稿 CAS', async () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) });
  try {
    const input = setup();
    input.settings.runtime.streamStory = false;
    const raw = output(), cut = raw.indexOf(narrative) + 10;
    const json = (content: string, finish_reason: string) => Response.json({choices: [{message: {content}, finish_reason}]});
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(raw.slice(0, cut), 'length'))
      .mockResolvedValueOnce(json(raw.slice(cut), 'stop'));
    const stage = runner(fetcher);
    await expect(stage.generate({ ...input, draft, onFailureSaved() {} })).rejects.toMatchObject({code: 'output_limit'});
    const failed = (await repo.loadDraft(draft.saveId))!;
    const presets = {enabled: false, selected: null, packages: {}};
    enableNativeDelivery(presets);
    savePresetSettings(presets);
    const saved = await stage.generate({ ...input, draft: failed, continuation: true });
    expect(saved.story?.narrative).toBe(narrative);
    expect((await repo.load(draft.saveId)).revision).toBe(draft.baseSaveRevision);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const wire = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(wire.tools).toBeUndefined();
    expect(wire.messages.at(-2)).toEqual({role: 'assistant', content: raw.slice(0, cut)});
  } finally { vi.unstubAllGlobals(); }
});

it.each(['', 'data: [DONE]\n', 'data: 非 JSON\n'])('完整正文和 stop 后的 SSE 错误 %j 不能保存候选或结算', async (payload) => {
  const before = await repo.loadGame(draft.saveId);
  const text = frame({ choices: [{ delta: { content: output() }, finish_reason: 'stop' }] }) + 'event: error\n' + payload + '\n';
  const transport = vi.fn<typeof fetch>(async () => new Response(text, { headers: { 'content-type': 'text/event-stream' } }));
  await expect(runner(transport).generate({ ...setup(), draft })).rejects.toMatchObject({ code: 'rejected' });
  const after = await repo.loadGame(draft.saveId);
  expect(after.state).toEqual(before.state);
  expect(after.draft?.story).toBeUndefined();
  expect(transport).toHaveBeenCalledTimes(1);
});

it('文学断点与请求配置绑定：重开数据库能补尾；切换来源或改动预设时零传输，旧片段保留', async () => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage', {getItem:(key:string) => values.get(key) ?? null,
    setItem:(key:string,value:string) => { values.set(key,value); }});
  const factory = new IDBFactory();
  let database = await SaveRepository.open('writing-recovery',factory);
  try {
    const state = await database.create(game());
    const initial = await database.saveDraft(createTurnDraft(state.saveId,state.revision,'writing-recover','opening',''),null);
    const root = {enabled:true,selected:'peinture-1118',packages:{}};
    savePresetSettings(root);
    const fixture = setup();
    fixture.settings.runtime.streamStory=false;
    fixture.settings.prompts.actionOptions=false;
    fixture.settings.prompts.minNarrativeChars=4000;
    const transport = vi.fn<typeof fetch>().mockImplementationOnce(async () =>
      Response.json({choices:[{message:{content:'<正文>林舟等到了电车。</正文>'},finish_reason:'length'}]}))
      .mockImplementationOnce(async () => Response.json({choices:[{message:{content:'<短期记忆>电车到站。</短期记忆>'},finish_reason:'stop'}]}));
    await expect(runner(transport,database).generate({...fixture,draft:initial,onFailureSaved:()=>{}})).rejects.toBeDefined();
    database.close();
    database = await SaveRepository.open('writing-recovery',factory);
    const partial = (await database.loadDraft(state.saveId))!;
    expect(partial.storyPartial).toMatchObject({text:'<正文>林舟等到了电车。</正文>',writing:{source:'preset',id:'peinture-1118',version:'heijin.1',configuration:expect.stringMatching(/^[a-f0-9]{64}$/)}});
    const resume = () => runner(transport,database).generate({...fixture,draft:partial,continuation:true});
    for (const selection of [{...root,enabled:false},{...root,packages:{'peinture-1118':{version:'heijin.1',entries:{'wave-pace-slow':{enabled:false}},scripts:{}}}}]) {
      savePresetSettings(selection);
      await expect(resume()).rejects.toMatchObject({code:'configuration',details:{fieldPath:'tavern.writing_changed'}});
      expect(await database.loadDraft(state.saveId)).toEqual(partial);
      expect(transport).toHaveBeenCalledTimes(1);
    }
    // Applying untouched literary controls or updating transport sampling preserves the original writing choices.
    savePresetSettings({...root,packages:{'peinture-1118':{version:'heijin.1',entries:{},scripts:{},sampling:{temperature:0.6}}}});
    const completed = await resume();
    expect(completed.story?.narrative).toBe('林舟等到了电车。');
    expect(completed.storyWriting).toEqual(partial.storyPartial?.writing);
    expect(await database.load(state.saveId)).toEqual(state);
    expect(transport).toHaveBeenCalledTimes(2);
    const messages = JSON.parse(String(transport.mock.calls[1][1]?.body)).messages;
    expect(messages.at(-1).content).toContain('只输出续写部分');
    expect(messages.at(-1).content).not.toMatch(/正文字数|最低|建议上限|4000/);
  } finally { database.close(); vi.unstubAllGlobals(); }
});

it('开始请求后停用预设仍按发出时的归属保存；下一次主动重新生成使用原生最低字数', async () => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage', {getItem:(key:string) => values.get(key) ?? null,
    setItem:(key:string,value:string) => { values.set(key,value); }});
  try {
    const preset = {enabled:true,selected:'peinture-1118',packages:{}};
    savePresetSettings(preset);
    const fixture = setup();
    fixture.settings.prompts.minNarrativeChars=4000;
    fixture.settings.runtime.streamStory=false;
    const transport = vi.fn<typeof fetch>(async () => {
      savePresetSettings({...preset,enabled:false});
      return Response.json({choices:[{message:{content:output()},finish_reason:'stop'}]});
    });
    const stage = runner(transport);
    const saved = await stage.generate({...fixture,draft});
    expect(saved.storyWriting).toMatchObject({source:'preset',id:'peinture-1118'});
    await expect(stage.generate({...fixture,draft:saved})).rejects.toMatchObject({details:{storyRule:'narrative_short',minimumCount:4000}});
    expect(await repo.loadDraft(draft.saveId)).toEqual(saved);
    expect(transport).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllGlobals(); }
});

it('预设正文只在草稿实际保存后发出保存通知；写入失败不发出通知', async () => {
  const values = new Map<string,string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); } });
  const preset = { enabled: true, selected: 'peinture-1118', packages: {} };
  savePresetSettings(preset);
  const fixture = setup();
  fixture.settings.runtime.streamStory = false;
  const accepted = deferred<void>(), gate = deferred<void>();
  const savedEvents: Array<{ saveId: string; turnId: string }> = [];
  const ended = tavernEvents.on('generation_ended', (_count, ok) => { if (ok) accepted.resolve(); });
  const written = tavernEvents.on('story_saved', payload => { savedEvents.push(payload); });
  const original = repo.saveDraft.bind(repo);
  const save = vi.spyOn(repo, 'saveDraft').mockImplementation(async (...args) => {
    await gate.promise;
    return original(...args);
  });
  try {
    const stage = runner(vi.fn<typeof fetch>(async () => Response.json({ choices: [{ message: { content: output() }, finish_reason: 'stop' }] })));
    const pending = stage.generate({ ...fixture, draft });
    await accepted.promise;
    expect(savedEvents).toEqual([]);
    gate.resolve();
    const persisted = await pending;
    expect(savedEvents).toEqual([{ saveId: persisted.saveId, turnId: persisted.turnId }]);
    expect(await repo.loadDraft(persisted.saveId)).toEqual(persisted);
    save.mockRejectedValueOnce(new Error('模拟草稿写入失败'));
    await expect(stage.generate({ ...fixture, draft: persisted })).rejects.toThrow('模拟草稿写入失败');
    expect(savedEvents).toHaveLength(1);
  } finally { gate.resolve(); ended.stop(); written.stop(); vi.unstubAllGlobals(); }
});

it('旧断点未确认或配置变化时零请求；确认后保存候选并标记旧片段来源未知', async () => {
  const fixture = setup();
  // 旧断点本身在本机产生：失败记录随原流程世界观一起保存，续写沿用同一份世界观。
  const old = await repo.saveDraft({
    ...draft, draftRevision: draft.draftRevision + 1, stageStatus: {...draft.stageStatus,story:'failed'},
    storyPartial:{text:'<正文>站台上，电车逐渐靠近。',storyRevision:draft.storyRevision,continuations:0},
    failures:[...draft.failures,{stage:'story',attempt:1,storyRevision:draft.storyRevision,errorCode:'output_limit',retryable:false}],
  },draft.draftRevision,undefined,draft,await repo.prepareWorldview(draft,false));
  const before = await repo.load(old.saveId);
  const transport = vi.fn<typeof fetch>();
  const stage = runner(transport);
  const input = {...fixture,draft:old,continuation:true};
  await expect(stage.generate(input)).rejects.toMatchObject({details:{fieldPath:'tavern.writing_unknown'}});
  const { prepareLegacyContinuation } = await import('../workflows/legacyContinuation');
  const offer = () => prepareLegacyContinuation(old,repo,() => fixture.settings.prompts,() => true);
  const consent = (await offer()).confirm();
  fixture.settings.prompts.minNarrativeChars += 1;
  await expect(stage.generate({...input,consent})).rejects.toMatchObject({details:{fieldPath:'tavern.writing_changed'}});
  expect(transport).not.toHaveBeenCalled();
  expect(await repo.loadDraft(old.saveId)).toEqual(old);
  expect(await repo.load(old.saveId)).toEqual(before);
  fixture.settings.prompts.minNarrativeChars -= 1;
  fixture.settings.runtime.streamStory = false;
  transport.mockResolvedValueOnce(Response.json({choices:[{message:{content:output().split('<正文>')[1]},finish_reason:'stop'}]}));
  const approved = (await offer()).confirm();
  const completed = await stage.generate({...input,consent:approved});
  expect(completed.story?.narrative).toBe(old.storyPartial!.text.slice('<正文>'.length) + narrative);
  expect((await repo.loadDraft(old.saveId))?.storyWriting).toEqual({...approved.writing,prefixSource:'unknown'});
  expect(transport).toHaveBeenCalledTimes(1);
  expect(await repo.load(old.saveId)).toEqual(before);
});

it('旧断点确认仅可领取一次，草稿、页面或设置失效时不能开始传输', async () => {
  const fixture = setup();
  const old = await repo.saveDraft({...draft, draftRevision:draft.draftRevision+1,
    stageStatus:{...draft.stageStatus,story:'failed'},storyPartial:{text:'<正文>合成站台。',storyRevision:draft.storyRevision,continuations:0}},
    draft.draftRevision);
  const {prepareLegacyContinuation} = await import('../workflows/legacyContinuation');
  let active = true;
  const offer = await prepareLegacyContinuation(old,repo,()=>fixture.settings.prompts,()=>active);
  const permit = offer.confirm();
  expect(()=>offer.confirm()).toThrow();
  for (const changes of [{saveId:'other'},{turnId:'other'},{baseSaveRevision:10},{storyRevision:10},{draftRevision:10},
    {storyPartial:{...old.storyPartial,text:'<正文>另一段。'}}]) {
    expect(()=>permit.check({...old,...changes} as typeof old)).toThrow();
  }
  permit.claim(old);
  expect(()=>permit.claim(old)).toThrow();
  const send = vi.fn(async()=>Response.json({}));
  active = false;
  await expect(permit.dispatch(send,new AbortController().signal)).rejects.toMatchObject({details:{fieldPath:'tavern.confirmation_expired'}});
  active = true;
  await expect(permit.dispatch(send,new AbortController().signal)).rejects.toMatchObject({details:{fieldPath:'tavern.confirmation_expired'}});
  expect(send).not.toHaveBeenCalled();
  expect(await repo.loadDraft(old.saveId)).toEqual(old);
});
