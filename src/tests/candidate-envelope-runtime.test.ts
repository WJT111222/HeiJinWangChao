import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { runStageRequest } from '../services/ai/runtime';
import { stageResponses } from '../services/ai/stageResponses';
import { loadMainWorldview } from '../services/worldbook/mainWorldview';
import { defaultSettings } from '../ui/settings/model';
import { projectedTime, worldDraft, worldResult, worldState } from './fixtures/world';
import { worldUnclosedPlayerReply } from './fixtures/worldUnclosedPlayerReply';

const cases = [
  { stage: 'entities', contacts: '<接触者>[]</接触者>',
    commands: 'set locations[new-corner] = {"name":"街角"}', expected: { commands: [expect.objectContaining({ type: 'CreateLocation' })], contactedNpcIds: [] } },
  { stage: 'variables', contacts: '',
    commands: `set worldClock = "${projectedTime}"`, expected: { commands: [expect.objectContaining({ type: 'SetWorldClock', worldClock: projectedTime })] } },
  { stage: 'world', contacts: '', commands: JSON.stringify(worldResult([])), expected: worldResult([]) },
] as const;

async function request(stage: typeof cases[number]['stage'], text: string, finish = 'stop') {
  const state = worldState();
  const mode = 'opening';
  const draft = stage === 'entities'
    ? rerollStory(createTurnDraft(state.saveId, state.revision, 'envelope', mode, '', false, false, true), {
      turnKind: mode, narrative: '主角走到街角。', summary: '到达街角', variableGuide: [],
    })
    : worldDraft(stage === 'world', mode);
  const config = defaultAiConfig();
  const channel = { ...newChannel('openai'), defaultModel: '[bo]gemini-3.8-flash-1', baseUrl: 'https://fixture.invalid/v1' };
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key) };
  const vault = new CredentialVault(storage, storage);
  vault.set(channel.id, 'test-only-key');
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ choices: [{ message: { content: text }, finish_reason: finish }] }));
  try {
    return await runStageRequest({ stage, mode, state, draft, userInput: '', settings: defaultSettings(), worldview: await loadMainWorldview() },
      config, vault, { stream: false }, new AiClient(fetcher));
  } finally { expect(fetcher).toHaveBeenCalledTimes(1); }
}

afterEach(() => stageResponses.clear());

describe('三类候选响应的标签切分', () => {
  it('保留玩家回包原文，开局世界阶段接受完整五数组', async () => {
    const reply = await request('world', worldUnclosedPlayerReply);
    expect(reply.result).toMatchObject({
      worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [],
    });
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ text: worldUnclosedPlayerReply, status: 'validated',
      diagnostics: { envelope: ['untagged_preface', 'unclosed_blocks'], finishReasons: ['stop'] } });
  });

  describe.each(cases)('$stage', ({ stage, contacts, commands, expected }) => {
    const preface = '未包裹的规划\n';
    const closed = `${contacts}<thinking>核对事实</thinking><说明>本回合变化</说明><命令>\n${commands}\n</命令>`;
    const unclosed = `${preface}${contacts}<说明>本回合变化\n<命令>\n${commands}`;

    it.each([
      ['缺闭合与前言', unclosed, ['untagged_preface', 'unclosed_blocks']],
      ['仅有命令结尾', preface + closed.replace('<命令>', ''), ['missing_open_tag', 'untagged_preface']],
      ['代码围栏与标签变形', '```xml\n' + closed.replace('<thinking>', '＜ THINKING ＞') + '\n```', ['code_fence', 'fullwidth_brackets', 'tag_whitespace', 'thinking_case']],
      ['相同块重复', closed.replace('<说明>本回合变化</说明>', '<说明>本回合变化</说明><说明>本回合变化</说明>'), ['identical_blocks']],
    ] as const)('%s 时仍走正式内容校验', async (_label, raw, envelope) => {
      await expect(request(stage, raw)).resolves.toMatchObject({ result: expected });
      expect(stageResponses.getSnapshot()[0]).toMatchObject({ text: raw, status: 'validated', diagnostics: { envelope } });
    });

    it.each(['length', 'output_limit', ''] as const)('结束原因为 %s 时不尝试恢复', async finish => {
      await expect(request(stage, unclosed, finish)).rejects.toBeDefined();
      expect(stageResponses.getSnapshot()[0].diagnostics?.envelope).toBeUndefined();
    });

    it.each([
      ['未闭合 JSON', unclosed + (stage === 'world' ? ' {"worldCommands":[' : '\nset protagonist.skills = [')],
      ['引用保留标签', unclosed.replace('本回合变化', '样例是「<命令>」')],
    ] as const)('%s 时拒绝', async (_label, raw) => {
      await expect(request(stage, raw)).rejects.toMatchObject({ code: stage === 'world' ? 'invalid_output' : 'variable_text_syntax' });
      expect(stageResponses.getSnapshot()[0].diagnostics?.envelope).toBeUndefined();
    });

    it('闭合的命令在说明前时沿用 main 解析结果', async () => {
      const raw = `${contacts}<命令>${commands}</命令><说明>本回合变化</说明>`;
      if (stage === 'world') await expect(request(stage, raw)).resolves.toMatchObject({ result: expected });
      else await expect(request(stage, raw)).rejects.toMatchObject({ code: 'variable_text_syntax',
        details: { variableStep: 'envelope', fieldPath: 'text.block_structure' } });
      expect(stageResponses.getSnapshot()[0].diagnostics?.envelope).toBeUndefined();
    });

    it('两段不同的闭合说明沿用 main 解析结果', async () => {
      const raw = `${contacts}<说明>第一份说明</说明><说明>第二份说明</说明><命令>${commands}</命令>`;
      await expect(request(stage, raw)).resolves.toMatchObject({ result: expected });
      expect(stageResponses.getSnapshot()[0].diagnostics?.envelope).toBeUndefined();
    });
  });

  it('只修复闭合 JSON 的语法，字符串中的标签字面量不作为世界阶段边界', async () => {
    const json = '{"worldCommands":[],"taskCommands":[],"eventCommands":[],"visibleHooks":[],"unresolved":["原文 <说明> 和 </命令>"],}';
    const reply = await request('world', '<说明>核对完成\n<命令>' + json);
    expect(reply.result).toMatchObject({ unresolved: ['原文 <说明> 和 </命令>'] });
    expect(stageResponses.getSnapshot()[0].diagnostics).toMatchObject({ envelope: ['unclosed_blocks'], jsonRepaired: true });
  });

  it('切分成功但世界 JSON 不符合 schema 时，错误保留统一诊断', async () => {
    const error = await request('world', '<说明>核对完成\n<命令>{"worldCommands":true}').catch((reason: unknown) => reason);
    expect(error).toMatchObject({ details: { worldRule: 'schema' } });
    expect(readFailureDiagnostic(error)?.envelope).toEqual(['unclosed_blocks']);
  });

  it('推断命令边界后仍拒绝全部无效的命令，保留其他可结算的变更', async () => {
    await expect(request('variables', '<命令>set missing.field = 1')).rejects.toMatchObject({ code: 'variable_text_syntax' });
    await expect(request('variables', `<命令>set missing.field = 1\nset worldClock = "${projectedTime}"`)).resolves.toMatchObject({
      result: { commands: [expect.objectContaining({ type: 'SetWorldClock', worldClock: projectedTime })],
        settlement: { accepted: 1, skipped: [expect.objectContaining({ commandIndex: 0 })] } },
    });
  });
});
