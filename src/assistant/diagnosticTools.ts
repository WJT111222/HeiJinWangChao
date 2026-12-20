import { z } from 'zod';
import { updateStages } from '../domain/updateSettlement';
import workflow from '../workflows/assistantKnowledge';
import { diagnostics, requestRead, settlement } from './diagnostics/assistantKnowledge';
import { contentPage, logSummary, observations, requestSummary } from './diagnostics/records';
import { failureRows, settlementPage, workflowSummary } from './diagnostics/settlement';
import { protectData } from './privacy';
import type { ReadContext } from './readContext';
import { defineTool, unavailable, type AssistantTool, type ToolOutput } from './tools';

const workflowStatus = workflow.capabilities.find(cap => cap.id === 'workflow_status')!;
const offset = z.int().nonnegative().optional();
const turn = z.int().positive().optional();
const pageSize = 5;

export function diagnosticTools(ctx: ReadContext): AssistantTool[] {
  if (!ctx.scope) return [];
  function live(layer: 'diagnostic' | 'candidate' | 'request' | 'save', title: string, excerpt: string,
    references: string[], data: unknown): ToolOutput {
    return protectData<ToolOutput>({ evidence: { kind: 'live', layer, title, excerpt, references }, data }, ctx.secrets);
  }

  return [
    defineTool(workflowStatus, z.object({
      storyOffset: offset, inputOffset: offset, stage: z.enum(updateStages).optional(),
      commandNumber: z.int().positive().optional(), commandOffset: offset,
    }), async selection => {
      const { storyOffset, inputOffset, stage, commandNumber } = selection;
      const game = await ctx.game();
      const data = workflowSummary(ctx, game, selection);
      if (inputOffset !== undefined && !data.draft?.input) return unavailable('没有已保存的草稿输入或超出原文范围。');
      if (commandNumber !== undefined && !data.draft?.command?.page) return unavailable('请核对候选阶段、命令序号与分页位置。');
      if (storyOffset !== undefined && !data.draft?.story) return unavailable('没有已选草稿正文或超出正文范围。截断片段不作完整候选。');
      const text = data.draft ? '草稿第 ' + data.draft.turn + ' 回合，尚未结算。' : '未读取到草稿。';
      return live('candidate', '当前工作流与恢复入口', '已结算 ' + data.settledTurns + ' 回合。' + text + data.recovery,
        ['工作流面板', 'draft.stageStatus', 'draft.failures', ...(data.draft?.story ? ['draft.story.narrative'] : []),
          ...(data.draft?.input ? ['draft.userInput'] : []),
          ...(data.draft?.command ? ['draft.' + stage + '.result 第 ' + commandNumber + ' 条命令'] : [])], data);
    }),
    defineTool(diagnostics, z.object({ stage: z.string().optional(), turn, id: z.string().optional(), offset, moduleOffset: offset }),
      async ({ stage, turn, id, offset = 0, moduleOffset = 0 }) => {
        const game = await ctx.game();
        const history = observations(ctx, game);
        const failures = !id && (!turn || turn === game.state.turnNumber + 1)
          ? failureRows(game.draft).filter(f => !stage || f.stage === stage) : [];
        const requests = history.requests.filter(item => (!id || item.id === id) && (!turn || item.turn === turn)
          && (!stage || (item.response?.stage ?? item.request?.stage) === stage));
        const logs = history.logs.filter(item => (!id || item.id === id) && (!turn || item.turn === turn)
          && (!stage || item.entry.stage === stage));
        if (id && !requests.length && !logs.length) return unavailable('当前存档没有可关联的该次请求，无法还原已清除或淘汰的内容。');
        const gaps: string[] = [];
        if (!logs.length) gaps.push('本页没有匹配的失败或取消日志。刷新、切档、清除或容量淘汰后无法还原，不能证明从未失败。');
        if (!requests.length) gaps.push('本页没有可核实归属的请求或响应。草稿失败码不足以还原具体原因。');
        else if (requests.some(item => !item.request || !item.response)) gaps.push('部分记录仅留存单侧，缺失的原文不可还原。');
        const end = offset + pageSize;
        const data = {
          requests: requests.slice(offset, end).map(item => requestSummary(item, !!id, moduleOffset)),
          logs: logs.slice(offset, end).map(logSummary), failures: failures.slice(offset, end),
          offset, nextOffset: end < Math.max(failures.length, requests.length, logs.length) ? end : undefined,
          gaps, interpretation: '记录为当时的观察。possible 仅为可能原因。草稿与请求状态不代表已正式结算，已恢复的错误不代表当前仍失败。',
        };
        const facts = data.requests.map(r => [r.stage, r.errorCode ?? r.status, r.httpStatus && 'HTTP ' + r.httpStatus].filter(Boolean).join(' '));
        const failed = data.failures.map(f => f.stage + ' ' + f.errorCode);
        const codes = data.logs.map(e => e.stage + ' ' + (e.code ?? e.kind));
        return live('diagnostic', '运行诊断与请求记录', [...new Set([...facts, ...codes, ...failed, ...gaps])].join('。'),
          ['工作流 · 运行诊断', 'draft.failures', ...data.requests.map(r => r.id)], data);
      }),
    defineTool(settlement, z.object({ candidate: z.boolean().optional(), turn, stage: z.enum(updateStages).optional(), offset }),
      async ({ candidate = false, turn, stage, offset = 0 }) => {
        const game = await ctx.game();
        const number = turn ?? game.state.turnNumber + Number(candidate);
        const data = await settlementPage(ctx, game, candidate, number, stage, offset);
        if (!data) return unavailable(candidate ? '没有该回合的未结算草稿。' : '没有该回合的正式结算记录。');
        const summary = data.stages.map(s => s.stage + ' ' + (s.skippedCount === undefined
          ? '没有结算报告' : '通过 ' + s.accepted + '，未通过 ' + s.skippedCount)).join('。');
        return live(candidate ? 'candidate' : 'save', '第 ' + number + ' 回合' + (candidate ? '未结算候选' : '正式结算'),
          (candidate ? '仅为候选，尚未写入正式状态。' : '') + summary,
          [candidate ? 'draft.stageStatus' : 'journal[' + (number - 1) + '].settlement', '工作流 · 未通过更新'], data);
      }),
    defineTool(requestRead, z.object({ id: z.string(), part: z.enum(['request', 'response']), message: offset, offset }),
      async ({ id, part, message = 0, offset = 0 }) => {
        if (ctx.allowRequestContent !== true && ctx.allowRequestContent !== part)
          return unavailable('本条消息未明确要求分析这部分原文，请先依据诊断摘要回答。');
        const row = observations(ctx, await ctx.game()).requests.find(item => item.id === id);
        const page = row && contentPage(ctx, row, part, message, offset);
        if (!page) return unavailable('没有对应的可读片段。原始记录可能未留存、已清除或超出范围。');
        return live('request', part === 'request' ? '实际请求消息片段' : '本页模型输出片段',
          '已脱敏，偏移 ' + offset + '，读取 ' + page.text.length + ' 字符。此内容仅用于排障。', [id, part], page);
      }),
  ];
}
