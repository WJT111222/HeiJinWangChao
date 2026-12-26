import type { AiClient } from '../../services/ai/client';
import type { Protocol } from '../../services/ai/configuration';
import type { runStageRequest } from '../../services/ai/runtime';

export interface ReplyCase {
  name: string;
  preset: string;
  protocol: Protocol;
  stream: boolean;
  key?: boolean;
  kind?: 'exploration' | 'adventure';
  mode?: 'regular' | 'opening';
  edition?: 'v2' | 'v3';
  contexts?: number;
  cancel?: boolean;
  nextTurn?: boolean;
}

const oracle = 'meowssiah-219';
export const replyCases: ReplyCase[] = [
  { name: 'reply-1118-tool', preset: 'peinture-1118', protocol: 'openai', stream: true, key: true },
  { name: 'reply-1124-tool', preset: 'peinture-1124', protocol: 'openai', stream: false, kind: 'adventure' },
  { name: 'reply-1203-tool', preset: 'peinture-1203', protocol: 'openai', stream: true },
  { name: 'reply-1203-next-turn', preset: 'peinture-1203', protocol: 'openai', stream: false, nextTurn: true },
  { name: 'reply-city-handoff', preset: 'peinture-1118', protocol: 'openai', stream: false, kind: 'adventure', mode: 'opening', edition: 'v3' },
  { name: 'reply-native-eof', preset: 'native', protocol: 'openai', stream: true },
  { name: 'reply-217-comment', preset: 'meowssiah', protocol: 'openai', stream: false },
  { name: 'reply-hulu-text', preset: 'huluhulu-120', protocol: 'openai', stream: true },
  { name: 'reply-corridor-text', preset: 'creation-corridor-086', protocol: 'openai', stream: false, edition: 'v3' },
  { name: 'reply-219-cancel-restart', preset: oracle, protocol: 'openai', stream: false, cancel: true, contexts: 1 },
  { name: 'reply-219-next-turn', preset: oracle, protocol: 'openai', stream: false, nextTurn: true },
  ...(['openai', 'deepseek', 'anthropic', 'gemini', 'vertex'] as const).map(protocol => ({
    name: 'reply-219-context-' + protocol, preset: oracle, protocol,
    stream: protocol === 'openai', contexts: 2, key: protocol === 'openai',
  })),
];

type Stage = Parameters<typeof runStageRequest>;
const first = '主角记下物流公司的地址，折好纸条。';
const second = '主角取出纸条，再次核对资料。';
function streamReply(deltas: object[], finish: string) {
  const event = (delta: object, finish_reason: string | null = null) =>
    'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n';
  const data = deltas.map(delta => event(delta)).join('') + event({}, finish) + 'data: [DONE]\n\n';
  return new Response(data, { headers: { 'Content-Type': 'text/event-stream' } });
}

// Only upstream replies are synthetic. The host creates each tool-result turn and sends it via AiClient.
function toolReply(sample: ReplyCase, id: string, name: string, args: Record<string, string>) {
  if (sample.protocol === 'anthropic')
    return Response.json({ content: [{ type: 'tool_use', id, name, input: args }], stop_reason: 'tool_use' });
  if (sample.protocol === 'gemini' || sample.protocol === 'vertex') {
    const part = { functionCall: { id, name, args },
      ...(sample.protocol === 'vertex' && name === 'context' ? { thoughtSignature: 'bW9jaw==' } : {}) };
    return Response.json({ candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP' }] });
  }
  const raw = JSON.stringify(args);
  if (!sample.stream) return Response.json({ choices: [{ message: { role: 'assistant',
    ...(sample.protocol === 'deepseek' ? { reasoning_content: '  合成工具附注\n' + id + '  ' } : {}),
    tool_calls: [{ id, type: 'function', function: { name, arguments: raw } }] }, finish_reason: 'tool_calls' }] });
  const fragments = [raw.slice(0, 3), raw.slice(3, 12), raw.slice(12)];
  return streamReply(fragments.map((part, index) => ({
    tool_calls: [{ index: 0, id: index ? null : id, type: index ? null : 'function',
      function: { name: index ? null : name, arguments: part } }],
  })), 'tool_calls');
}

export async function runReplyCase(sample: ReplyCase, input: Stage[0], config: Stage[1], vault: Stage[2],
  clientFactory: (transport: typeof fetch) => AiClient) {
  const [{ runStageRequest }, { talentJson, talentStory }] = await Promise.all([
    import('../../services/ai/runtime'), import('./talentAi'),
  ]);
  if (sample.name === 'reply-city-handoff') {
    const [{ TurnCoordinator }, { SaveRepository }, { variableTextEnvelope }, { submission }] = await Promise.all([
      import('../../workflows/turnCoordinator'), import('../../services/storage/saveRepository'),
      import('./variableReply'), import('./turn'),
    ]);
    const repository = await SaveRepository.open('literary-city');
    const sequence: string[] = [];
    const blueprint = '虚构港城，南岸为船厂，北岸为物流中心。';
    const plan = '南北两岸以轮渡相连，港务企业拟在北岸设立分部。';
    input.state.playMode = { kind: 'adventure', cityWorldview: blueprint, initialScale: { government: 1 } };
    input.settings.runtime.streamStory = false;
    const stageReplies = [
      toolReply(sample, 'city-open', 'actual_content', { content: talentStory(first) + '<行动选项>出门\n继续查阅\n休息</行动选项>' }),
      talentJson('openai', '<接触者>[]</接触者>' + variableTextEnvelope('<说明>' + plan + '</说明>\n<命令>\n</命令>')),
      talentJson('openai', variableTextEnvelope('<命令>\nset worldClock = "2026-10-18T08:01:00+08:00"\n</命令>')),
      talentJson('openai', JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] })),
    ];
    const coordinator = new TurnCoordinator(repository, clientFactory(async (_, init) => {
      const body = String(init?.body);
      const stage = JSON.parse(body).model;
      sequence.push(stage);
      if (body.includes(blueprint) !== (stage !== 'story') ||
          body.includes(plan) !== (stage === 'variables' || stage === 'world')) throw Error('CITY_PLAN ' + stage);
      return stageReplies[sequence.length - 1];
    }));
    try {
      await repository.create(input.state, 'v3');
      const draft = await repository.saveDraft(input.draft!, null);
      const result = await coordinator.generate({ config, vault, settings: input.settings, draft });
      if (result.status !== 'complete' || result.draft.entities?.cityPlan !== plan ||
          sequence.join() !== 'story,entities,variables,world') throw Error('City handoff ' + sequence);
      const { state } = await repository.commitTurn(submission(result.draft, ''));
      if (state.turnNumber !== 1 || state.journal[0].story.narrative !== first) throw Error('City opening not committed');
      return { sequence, deliveries: [state.journal[0].story], plan, revision: state.revision };
    } finally {
      coordinator.dispose();
      repository.close();
    }
  }
  const sequence: string[] = [];
  const deliveries = [];
  async function deliver(turn: Stage[0], narrative: string, cancel = false) {
    const actions = turn.settings.prompts.actionOptions ? '<行动选项>收起纸条\n再查资料\n去仓库</行动选项>' : '';
    const story = talentStory(narrative) + actions;
    const controller = new AbortController();
    let calls = 0;
    const client = clientFactory(async () => {
      const id = 'fixture-' + sequence.length;
      if (calls++ < (sample.contexts ?? 0)) {
        sequence.push('context');
        return toolReply(sample, id, 'context', { query: '核对物流 ' + id });
      }
      if (sample.preset === 'native') {
        sequence.push('text-eof');
        return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: story } }] }) + '\n\n',
          { headers: { 'Content-Type': 'text/event-stream' } });
      }
      if (sample.preset.startsWith('peinture')) {
        sequence.push('actual_content');
        return toolReply(sample, id, 'actual_content', { content: story });
      }
      if (sample.preset.startsWith('meowssiah')) {
        sequence.push('soliumbra_reply');
        return toolReply(sample, id, 'soliumbra_reply', {
          think_nya: '合成作者附注', game_content: story,
          ...(sample.preset === 'meowssiah' ? { comment: '合成留言' } : {}),
        });
      }
      sequence.push('text');
      const text = sample.preset === 'creation-corridor-086'
        ? '<scene_time>预设时间条</scene_time><now_plot>' + narrative +
          '<action>预设选项</action></now_plot><summary>记录地址</summary><变量规划>[]</变量规划>' + actions
        : story.replace('记下', '记\u2800下');
      return sample.stream ? streamReply([{ content: text.slice(0, 5) }, { content: text.slice(5) }], 'stop')
        : talentJson(sample.protocol, text);
    });
    const reply = await runStageRequest(turn, config, vault, { stream: sample.stream, signal: controller.signal,
      onResponseDiagnostics: d => {
        if (cancel && d.complete && d.finishReasons?.includes('tool_calls')) controller.abort();
      },
    }, client);
    if (calls !== (sample.contexts ?? 0) + 1 || !('narrative' in reply.result) || reply.result.narrative !== narrative)
      throw new Error(sample.name + ' 交付结果或请求次数异常');
    return reply.result;
  }

  if (sample.cancel) {
    const code = await deliver(input, first, true).then(() => 'completed', (e: { code?: string }) => e.code);
    if (code !== 'cancelled' || sequence.length !== 1) throw new Error('context 取消后意外继续');
    sequence.push(code);
  }
  const narrative = sample.preset === 'native' ? (await import('./storyRecovery')).inlineRecoveryNarrative : first;
  const delivered = await deliver(input, narrative);
  deliveries.push(delivered);
  let cacheKeys: string[] | undefined;
  if (sample.nextTurn) {
    // Supply the next synthetic journal entry. The previous run alone must populate the live page cache.
    const { createTurnDraft } = await import('../../domain/drafts');
    const state = structuredClone(input.state);
    state.revision++;
    state.turnNumber++;
    state.journal.push({ turnId: input.draft!.turnId, revision: state.revision, playerAction: input.userInput,
      story: delivered, relatedActorRefs: [] });
    if (sample.preset === oracle) {
      const { oracleRequestCache } = await import('../../presets/meowssiah219/cache');
      cacheKeys = Object.keys(oracleRequestCache.read({ saveId: state.saveId, revision: state.revision,
        historyIds: state.journal.map(row => row.turnId) }));
      if (!cacheKeys.length) throw new Error('未读取到上回合原请求缓存');
    }
    const userInput = '再核对纸条上的地址。';
    const draft = createTurnDraft(state.saveId, state.revision, 'fixture-next', 'regular', userInput);
    const historyActions = { ...input.historyActions, [input.draft!.turnId]: input.userInput };
    deliveries.push(await deliver({ ...input, state, draft, userInput, historyActions }, second));
  }
  return { sequence, deliveries, ...(cacheKeys ? { cacheKeys } : {}) };
}
