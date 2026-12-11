import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { diagnosticSampleBudget, presentFailureDiagnostic, readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { commandEnvelope } from '../services/validation/commandEnvelope';
import { parsePartialWorld } from '../services/validation/partialOutputs';
import { runStageRequest } from '../services/ai/runtime';
import { stageResponses } from '../services/ai/stageResponses';
import { loadMainWorldview } from '../services/worldbook/mainWorldview';
import { defaultSettings } from '../ui/settings/model';
import { projectedTime, worldDraft, worldResult, worldState } from './fixtures/world';
import { issue194 } from './fixtures/issue194';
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
      model: '[bo]gemini-3.8-flash-1',
      diagnostics: { envelope: ['untagged_preface', 'unclosed_blocks'], finishReasons: ['stop'],
        nearbyEvents: { before: 0, count: 0, ongoingTotal: 0, softLimitExceeded: false, basis: 'same_location_only' },
        worldCommandBlock: { recovered: 'unclosed_tag' } } });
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

  it('未闭合 thinking 中的命令示例不交给正式 World，也不由旧解析器回退提升', async () => {
    const raw = `<thinking>以下只是命令示例：\n<命令>${JSON.stringify(worldResult([]))}</命令>`;
    expect(commandEnvelope(raw, 'world')).toBeUndefined();
    await expect(request('world', raw)).rejects.toMatchObject({ code: 'invalid_output' });
    expect(stageResponses.getSnapshot()[0].diagnostics?.envelope).toBeUndefined();
  });

  it.each(['＜thinking＞', '＜ thinking ＞', '＜ THINKING ＞', '< Thinking >', '<THINKING >'])(
    '旧解析器不从未闭合的 %s 中提取命令示例', async opening => {
      const raw = `${opening}以下只是命令示例：\n<命令>${JSON.stringify(worldResult([]))}</命令>`;
      expect(commandEnvelope(raw, 'world')).toBeUndefined();
      await expect(request('world', raw)).rejects.toMatchObject({ code: 'invalid_output' });
    },
  );

  it('变形 thinking 标签只在闭合后允许后续正式命令', async () => {
    const raw = `＜ THinKing ＞推演内容＜/ THinKing ＞\n<命令>${JSON.stringify(worldResult([]))}</命令>`;
    expect(commandEnvelope(raw, 'world')?.commands).toBe(JSON.stringify(worldResult([])));
    await expect(request('world', raw)).resolves.toMatchObject({ result: worldResult([]) });
  });

  it('三个候选阶段都不提升变形未闭合 thinking 中的命令示例', async () => {
    for (const { stage, contacts, commands } of cases) {
      for (const opening of ['＜ thinking ＞', '< Thinking >']) {
        const raw = `${contacts}${opening}仅供推演：\n<命令>${commands}</命令>`;
        expect(commandEnvelope(raw, stage === 'world' ? 'world' : undefined)).toBeUndefined();
        await expect(request(stage, raw)).rejects.toMatchObject({ code: stage === 'world' ? 'invalid_output' : 'variable_text_syntax' });
      }
    }
  });

  it('代码围栏中的变形未闭合 thinking 也不提升命令示例', async () => {
    const raw = `\`\`\`text\n＜ thinking ＞示例：\n<命令>${JSON.stringify(worldResult([]))}</命令>\n\`\`\``;
    expect(commandEnvelope(raw, 'world')).toBeUndefined();
    await expect(request('world', raw)).rejects.toMatchObject({ code: 'invalid_json' });
  });

  it.each(cases)('$stage 未闭合 thinking 后的命令示例不结算', async ({ stage, contacts, commands }) => {
    const raw = `${contacts}<thinking>下面仅供推演：\n<命令>${commands}</命令>`;
    await expect(request(stage, raw)).rejects.toMatchObject({ code: stage === 'world' ? 'invalid_output' : 'variable_text_syntax' });
  });

  it.each(['se', 'set worldCloc', 'set worldClock', 'set worldClock =', 'set worldClock = "2026-'])('命令末尾截断为 %s 时不结算前面的有效行', async tail => {
    const raw = `<命令>set worldClock = "${projectedTime}"\n${tail}`;
    await expect(request('variables', raw)).rejects.toMatchObject({ code: 'variable_text_syntax' });
    expect(stageResponses.getSnapshot()[0].diagnostics?.envelope).toBeUndefined();
  });

  it.each(['se', 'set locations[new-cor', 'set locations[new-corner]', 'set locations[new-corner] =', 'set locations[new-corner] = {"name":'])('Entities 命令末尾截断为 %s 时不结算前面的有效行', async tail => {
    const raw = `<接触者>[]</接触者><命令>set locations[new-corner] = {"name":"街角"}\n${tail}`;
    await expect(request('entities', raw)).rejects.toMatchObject({ code: 'variable_text_syntax' });
    expect(stageResponses.getSnapshot()[0].diagnostics?.envelope).toBeUndefined();
  });

  it('多个裸 JSON 或同一未闭合命令里的两个 JSON 不择首尾结算', async () => {
    const first = JSON.stringify(worldResult([]));
    const second = JSON.stringify({ ...worldResult([]), unresolved: ['第二份'] });
    for (const raw of [`说明：${first}\n${second}`, `<命令>${first}\n${second}`]) {
      await expect(request('world', raw)).rejects.toMatchObject({ code: 'invalid_output' });
    }
  });

  it('完整的独立 World JSON 仅记录既有裸 JSON 诊断，不经过候选封套修复', async () => {
    const reply = await request('world', JSON.stringify(worldResult([])));
    expect(reply.result).toMatchObject(worldResult([]));
    expect(stageResponses.getSnapshot()[0].diagnostics).toMatchObject({ worldCommandBlock: { recovered: 'bare_json' } });
    expect(stageResponses.getSnapshot()[0].diagnostics?.envelope).toBeUndefined();
  });

  it('World 缺命令时留下脱敏尾段，上传仍受片段和公开思考选项控制', async () => {
    const { state, draft } = issue194();
    const secret = 'private-credential-123456789';
    const text = `<thinking>公开思考</thinking><命令>${'前缀'.repeat(120)}${secret}${'说明'.repeat(89)}末尾标记`;
    const error = await parsePartialWorld(text, state, draft, true, { secrets: [secret] }).catch(reason => reason);
    const diagnostic = readFailureDiagnostic(error);
    expect(diagnostic?.worldCommandBlock).toMatchObject({ reason: 'tag_missing',
      contentTail: expect.stringContaining('[密钥已隐藏]') });
    expect(diagnostic?.worldCommandBlock?.contentTail?.length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(diagnostic)).not.toContain(secret);
    expect(presentFailureDiagnostic(diagnostic)?.worldCommandBlock?.contentTail).toBeUndefined();
    expect(presentFailureDiagnostic(diagnostic, undefined, diagnosticSampleBudget(value => value), false)?.worldCommandBlock?.contentTail).toBeUndefined();
    expect(presentFailureDiagnostic(diagnostic, undefined, diagnosticSampleBudget(value => value), true)?.worldCommandBlock?.contentTail)
      .toBe(diagnostic?.worldCommandBlock?.contentTail);
  });
});
