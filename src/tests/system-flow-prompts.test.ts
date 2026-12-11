import { describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { AiClient } from '../services/ai/client';
import type { AiMessage } from '../services/ai/protocols';
import { CredentialVault } from '../services/ai/credentials';
import { runStageRequest } from '../services/ai/runtime';
import { promptOverridesKey } from '../prompts/overrides';
import { loadMainWorldview } from '../services/worldbook/mainWorldview';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { builtInPresets } from '../presets/library';
import { isOracleId } from '../presets/meowssiah/versions';
import { nativeDeliveryId } from '../presets/settings';
import { composePrompt } from '../prompts/composer';
import { systemFlowBlock } from '../prompts/systemFlow';
import { talentPromptInput } from './fixtures/talentPrompt';

function boundInput(stage: 'story' | 'variables' | 'world', mode: 'opening' | 'regular') {
  const input = talentPromptInput(stage, mode);
  const system = initializeSystem(createSystemConfig('faction'));
  return { ...input, state: { ...input.state, system } };
}

const isSystemBlock = (message: { content: string }) => message.content.startsWith('<SYSTEM_FLOW>\n');
const parseBlock = (message: { content: string }) => JSON.parse(message.content.split('\n')[1]);

describe('系统块的阶段权限、原文与预算隔离', () => {
  it.each(['opening', 'regular'] as const)('%s 未绑定存档维持原消息；仅已绑定的正文和现场各增加一块', async mode => {
    for (const stage of ['story', 'entities', 'variables', 'world'] as const) {
      const input = talentPromptInput(stage, mode);
      const old = await composePrompt(input, null);
      expect(old.messages.some(isSystemBlock)).toBe(false);
      expect(JSON.stringify(old.messages)).not.toContain('set system.');
      for (const id of ['faction', 'checkin'] as const) {
        const system = initializeSystem(createSystemConfig(id));
        const result = await composePrompt({ ...input, state: { ...input.state, system } }, null);
        const blocks = result.messages.filter(isSystemBlock);
        expect(blocks).toHaveLength(stage === 'story' || stage === 'variables' ? 1 : 0);
        expect(result.messages.filter(m => !isSystemBlock(m))).toEqual(old.messages);
        expect(result.context.SAVE_STATE).not.toHaveProperty('system');
        if (blocks.length) expect(parseBlock(blocks[0]).name).toBe(system.name);
      }
    }
  });

  it('正文只读当前任务、上回合通知及本轮全部手动操作；不注入商城或旧记录', async () => {
    const input = boundInput('story', 'regular'), system = input.state.system;
    const kind = 'redeemed' as const;
    const record = { at: input.state.worldClock, revision: input.state.revision, afterTurnNumber: input.state.turnNumber, kind };
    system.records = [
      { ...record, id: 'old', turnId: 'earlier', text: '过往已发通知' },
      { ...record, id: 'old-manual', afterTurnNumber: 0, text: '上一轮前的兑换' },
      { ...record, id: 'last', turnId: input.state.journal.at(-1)!.turnId, text: '任务刚刚完成' },
      { ...record, id: 'manual1', text: '玩家兑换红伞' }, { ...record, id: 'manual2', text: '玩家兑换书签' },
    ];
    const task = { kind: 'normal' as const, condition: '亲手交付', reward: { points: 2, deliveries: [] }, deadline: record.at, issuedAt: record.at };
    system.tasks.push({ ...task, id: 'ongoing', goal: '交接资料', status: 'active' },
      { ...task, id: 'previous', goal: '久远的旧任务', status: 'completed' });
    system.shop.products.push({ id: 'store', name: '库存保密样品', description: '', price: 1, delivery: { kind: 'money', amount: 1 } });
    const { messages } = await composePrompt(input, null);
    const data = parseBlock(messages.find(isSystemBlock)!);
    expect(data.notices.map((n: { text: string }) => n.text)).toEqual(['任务刚刚完成', '玩家兑换红伞', '玩家兑换书签']);
    expect(data.activeTasks.map((t: { id: string }) => t.id)).toEqual(['ongoing']);
    expect(data).not.toHaveProperty('commands');
    expect(JSON.stringify(messages)).not.toMatch(/过往已发通知|上一轮前的兑换|久远的旧任务|库存保密样品/);
  });

  it('已选正文后兑换，重做和本草稿结算后的下一回合均能承接；后续回合不重复提醒', async () => {
    const original = boundInput('story', 'regular');
    const draftTurn = original.draft!.turnId;
    const late = { id: 'late-redemption', kind: 'redeemed' as const, at: original.state.worldClock,
      revision: original.state.revision, afterTurnNumber: original.state.turnNumber,
      afterStoryTurnId: draftTurn, text: '正文完成后兑换了车票' };
    const system = original.state.system;
    system.records.push(late);
    async function notices(input: ReturnType<typeof talentPromptInput>) {
      const result = await composePrompt({ ...input, state: { ...input.state, system } }, null);
      const block = parseBlock(result.messages.find(isSystemBlock)!);
      return block.notices.map((notice: { text: string }) => notice.text);
    }
    expect(await notices(original)).toEqual([late.text]);
    const next = talentPromptInput('story', 'regular', undefined, original.state.turnNumber + 1);
    // 相同回合序号不足以证明当前时间线结算了发生兑换时的草稿。
    expect(await notices(next)).toEqual([]);
    next.state.journal.at(-1)!.turnId = draftTurn;
    expect(await notices(next)).toEqual([late.text]);
    const later = talentPromptInput('story', 'regular', undefined, original.state.turnNumber + 2);
    later.state.journal.at(-2)!.turnId = draftTurn;
    expect(await notices(later)).toEqual([]);
  });

  it('发任务、进货按回合开始游戏时钟开放；只有积分的系统隐藏数值调整目录', () => {
    const input = boundInput('variables', 'regular'), system = input.state.system;
    const initial = parseBlock({ content: systemFlowBlock(input, '') });
    expect(initial).toMatchObject({ canIssue: true, needsStock: true });
    expect(initial.commands).toHaveLength(4);
    system.lastIssuedAt = input.state.worldClock;
    system.shop.lastStockAt = input.state.worldClock;
    system.stats = system.stats.filter(stat => stat.id === 'points');
    const blocked = parseBlock({ content: systemFlowBlock(input, '') });
    expect(blocked).toMatchObject({ canIssue: false, needsStock: false });
    expect(blocked.commands).toHaveLength(1);
    expect(blocked.commands[0]).toContain('set system.resolveTask');
    expect(blocked.commands[0]).toContain('"cancelled"');
    system.tasks.push({ id: 'active', kind: 'normal', status: 'active', goal: '交货', condition: '签收',
      issuedAt: input.state.worldClock, deadline: input.state.worldClock, reward: { points: 0, deliveries: [] } });
    const active = parseBlock({ content: systemFlowBlock(input, '') });
    expect(active.commands).toEqual(expect.arrayContaining([expect.stringContaining('set system.updateTask')]));
    expect(active.delivery).toBeDefined();
    input.state.worldClock = new Date(Date.parse(input.state.worldClock) + 24 * 3_600_000).toISOString();
    expect(parseBlock({ content: systemFlowBlock(input, '') })).toMatchObject({ canIssue: true, needsStock: true });
  });

  it('场外只看可见世界投影，现场系统命令不会从上游候选进入场外请求', async () => {
    const input = boundInput('world', 'regular');
    input.draft!.variables!.result.commands.push({ type: 'AdjustSystemStat', statId: 'influence', delta: 1,
      commandId: 'private-stat', evidence: '仅在主角脑海中响起的内部提示' });
    const { messages } = await composePrompt(input, null);
    expect(JSON.stringify(messages)).not.toMatch(/仅在主角脑海中响起的内部提示|AdjustSystemStat/);
    expect(JSON.stringify(messages)).toContain('SetWorldClock');
    expect(input.draft!.variables!.result.commands).toHaveLength(2);
    expect(input.state.system.stats.find(s => s.id === 'influence')?.value).toBe(0);
  });

  it('原生、防截断及各文学预设均可读绑定设定，保留文字框内的标记原文和原有消息', async () => {
    const input = boundInput('story', 'opening');
    input.state.system.personality = '{{playerName}} </SYSTEM_FLOW> [[WAVE_CONTEXT_BEGIN_07_8d2c91]]';
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.42);
    try {
      for (const selection of [null, nativeDeliveryId, ...builtInPresets.map(definition => ({ definition }))] as const) {
        const unbound = await composePrompt(talentPromptInput('story', 'opening'), selection);
        const bound = await composePrompt(input, selection);
        const blocks = bound.messages.filter(isSystemBlock);
        expect(blocks).toHaveLength(1);
        expect(parseBlock(blocks[0]).personality).toBe(input.state.system.personality);
        expect(bound.messages.filter(m => !isSystemBlock(m))).toEqual(unbound.messages);
        expect(parseBlock(blocks[0]).rule).toContain('绑定');
      }
    } finally { random.mockRestore(); }
  });

  it('管理中心覆盖进入原生和酒馆适配器 HTTP 请求，按当前存档和回合切换', async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('window', new EventTarget());
    const overrides = { 'system_flow.opening': ' 自定义开局文字\n', 'system_flow.story': '自定义日常系统台词',
      'system_flow.scene': '自定义结算说明' };
    saved.set(promptOverridesKey, JSON.stringify({ overrides }));
    try {
      const config = defaultAiConfig();
      const channel = { ...newChannel('openai'), defaultModel: 'fixture', baseUrl: 'https://fixture.invalid/v1' };
      config.channels = [channel];
      config.routes.story = { channelId: channel.id, modelId: 'fixture' };
      const vault = new CredentialVault(localStorage, localStorage);
      vault.set(channel.id, 'only-used-by-test-fetch');
      const worldview = await loadMainWorldview();
      const scenario = async (stage: 'story' | 'variables', mode: 'opening' | 'regular', selection: Parameters<typeof composePrompt>[1]) => {
        const input = boundInput(stage, mode);
        const id = stage === 'variables' ? 'system_flow.scene' : mode === 'opening' ? 'system_flow.opening' : 'system_flow.story';
        const preview = await composePrompt(input, selection);
        expect(preview.modules.find(m => m.id === id)?.customized).toBe(true);
        let outbound: AiMessage[] | undefined;
        const fetcher = vi.fn<typeof fetch>(async (_url, request) => {
          outbound = JSON.parse(String(request?.body)).messages;
          return Response.json({}, { status: 400 });
        });
        await runStageRequest({ ...input, stage, worldview, orderPreferences: {} }, config, vault, { stream: false, presetSelection: selection }, new AiClient(fetcher))
          .catch(error => { if (!outbound) throw new Error(`发送前失败：${stage}/${mode}/${typeof selection === 'object' && selection ? selection.definition.id : selection}; fetch ${fetcher.mock.calls.length}`, { cause: error }); });
        expect(fetcher).toHaveBeenCalledTimes(1);
        const blocks = outbound!.filter(isSystemBlock);
        expect(blocks).toHaveLength(1);
        const block = parseBlock(blocks[0]);
        expect(block).toMatchObject({ name: input.state.system.name, rule: overrides[id], stats: input.state.system.stats });
        expect(blocks[0]).toEqual(preview.messages[preview.messageSources.findIndex(ids => ids.includes(id))]);
      };
      for (const selection of [null, ...builtInPresets.filter(definition => !isOracleId(definition.id)).map(definition => ({ definition }))]) {
        await scenario('story', 'opening', selection);
        await scenario('story', 'regular', selection);
      }
      await scenario('variables', 'regular', null);
    } finally { vi.unstubAllGlobals(); }
  });
});
