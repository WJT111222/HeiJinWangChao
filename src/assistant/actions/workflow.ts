import { z } from 'zod';
import { fingerprint } from '../../domain/commands';
import { DataError } from '../../domain/common';
import type { TurnUndoResult } from '../../services/storage/saveRepository';
import type { GenerationReceipt } from '../../ui/game/generationReceipt';
import { resume } from '../../workflows/assistantKnowledge';
import { type ActionContext, type Change, operation } from '../actions';
import type { ReadGame } from '../readContext';
import { type AssistantTool, defineTool } from '../tools';
import { undo } from './workflow/assistantKnowledge';

const stageNames = ['story', 'entities', 'variables', 'world'] as const;
type Stage = typeof stageNames[number];
interface WorkflowRun {
  start(receipt: GenerationReceipt): Promise<unknown>;
  cancel(): void;
}

/** Bound by the game screen using the same handlers and availability as the player controls. */
export interface WorkflowActions extends ReadGame {
  resume?: WorkflowRun;
  rewriteStory?: WorkflowRun;
  reason?: string;
  stages: Partial<Record<Stage, WorkflowRun>>;
  undo?: { cancelMemory(): void; onUndone(result: TurnUndoResult): void };
}

function sameOwner(a: ReadGame, b: ReadGame) {
  return a.state.saveId === b.state.saveId && a.state.createdAt === b.state.createdAt && a.instance === b.instance;
}

function currentActions(ctx: ActionContext, basis: ReadGame) {
  const view = ctx.workflow, page = view?.actions;
  if (!page || view?.busy || !sameOwner(basis, page) || page.state.revision !== basis.state.revision
    || page.state.npcManagementRevision !== basis.state.npcManagementRevision
    || fingerprint(page.draft) !== fingerprint(basis.draft)) return;
  return page;
}

function changes(before: ReadGame, after: ReadGame): Change[] {
  const result: Change[] = [];
  function add(path: string, from: unknown, to: unknown) {
    if (from !== to) result.push({ path, before: from, after: to });
  }
  add('/turnNumber', before.state.turnNumber, after.state.turnNumber);
  add('/revision', before.state.revision, after.state.revision);
  add('/draft/turnId', before.draft?.turnId, after.draft?.turnId);
  add('/draft/draftRevision', before.draft?.draftRevision, after.draft?.draftRevision);
  for (const stage of stageNames) {
    add('/draft/stageStatus/' + stage, before.draft?.stageStatus[stage], after.draft?.stageStatus[stage]);
  }
  return result;
}

const stale = '当前页面、存档实例或草稿已变化，或已有任务正在执行。未启动新操作。';
const uncertain = (title: string) => operation(title, 'unknown', [], '无法核实操作后的存档和草稿，请重新读取后核对，不要自动重复执行。');

export function workflowActions(ctx: ActionContext): AssistantTool[] {
  const { repository, scope } = ctx;
  if (!repository || !scope) return [];
  const belongs = (game: ReadGame) => game.state.saveId === scope.saveId && game.state.createdAt === scope.createdAt
    && game.instance === scope.instance;
  return [
    defineTool(resume, z.strictObject({ stage: z.enum(stageNames).optional(), regenerate: z.literal(true).optional() }), async ({ stage, regenerate }, signal) => {
      const title = regenerate ? '从头重新生成正文候选' : stage ? '补算阶段候选 · ' + stage : '继续未完成阶段';
      const basis = await ctx.game();
      const page = currentActions(ctx, basis);
      if (!page || !belongs(basis)) return operation(title, 'failed', [], stale);
      const run = regenerate ? page.rewriteStory : stage ? page.stages[stage] : page.resume;
      if (!run || !basis.draft) return operation(title, 'failed', [], '当前没有此操作入口。' + (page.reason ?? ''));

      const receipt: GenerationReceipt = { signal };
      signal.throwIfAborted();
      signal.addEventListener('abort', run.cancel, { once: true });
      try {
        await run.start(receipt);
      } catch {
        receipt.failure = '工作流执行异常，请检查运行诊断。';
      } finally {
        signal.removeEventListener('abort', run.cancel);
      }

      // Never infer our own success from a different tab having advanced the turn.
      const after = await repository.loadGame(scope.saveId).catch(() => undefined);
      if (!after || !sameOwner(basis, after)) return uncertain(title);
      const { committed, saved, failure } = receipt;
      if (committed) {
        if (after.state.revision !== committed.state.revision || after.state.journal.at(-1)?.turnId !== basis.draft.turnId)
          return uncertain(title);
        ctx.observedWorkflow?.(after);
        return operation(title, committed.replayed ? 'unchanged' : 'applied', changes(basis, after),
          committed.replayed ? '已有该回合结算回执，未重复结算。' : '已完成本回合正式结算，下一回合等待玩家行动。');
      }
      if (after.state.revision !== basis.state.revision || fingerprint(after.draft) !== fingerprint(saved ?? basis.draft))
        return uncertain(title);
      ctx.observedWorkflow?.(after);
      const delta = changes(basis, after);
      const ready = (key: Stage) => ['ready', 'preview'].includes(saved?.stageStatus[key] ?? '');
      if (stage && saved && !failure && ready(stage))
        return operation(title, 'applied', delta, '指定阶段候选已保存，尚未正式结算。');
      const progressed = stageNames.some(key => ready(key) && saved?.stageStatus[key] !== basis.draft?.stageStatus[key])
        || saved?.storyPartial?.text !== basis.draft.storyPartial?.text && Boolean(saved?.storyPartial);
      const reason = signal.aborted ? '任务已停止。' : failure ?? '未取得完整结果，请核对工作流状态。';
      return operation(title, progressed ? 'partial' : 'failed', delta,
        reason + (progressed ? '已生成的候选或断点已留在草稿，未正式结算。' : '未正式结算。'));
    }),
    defineTool(undo, z.strictObject({ chatChoice: z.enum(['discard', 'keep']).optional() }), async ({ chatChoice }, signal) => {
      const title = '撤回上一回合';
      const basis = await ctx.game();
      if (!belongs(basis)) return operation(title, 'failed', [], stale);
      const status = await repository.undoStatus(scope.saveId).catch(() => undefined);
      if (!status) return operation(title, 'failed', [], '无法读取回合恢复点，未撤回。');
      const page = currentActions(ctx, basis);
      if (!page) return operation(title, 'failed', [], stale);
      const action = page.undo;
      if (!action) return operation(title, 'failed', [], '当前回合未完成，不可撤回上一回合。');
      if (!status.available) return operation(title, 'failed', [], '此存档没有可用的回合恢复点。');
      signal.throwIfAborted();
      let result: TurnUndoResult;
      try {
        action.cancelMemory();
        result = await repository.undoTurn({
          saveId: scope.saveId, expectedInstance: scope.instance ?? null, expectedRevision: basis.state.revision,
          expectedManagementRevision: basis.state.npcManagementRevision ?? 0, expectedDraft: basis.draft,
          operationId: 'undo-' + crypto.randomUUID(), chatChoice, signal,
        });
      } catch (error) {
        if (signal.aborted) return operation(title, 'failed', [], '任务已停止，未撤回。');
        const detail = error instanceof DataError ? error.code + ' ' + error.message : '无法读取回合恢复点，请检查存储状态。';
        return operation(title, 'failed', [], '撤回未完成。' + detail);
      }
      const delta = changes(basis, result);
      try { action.onUndone(result); }
      catch { return operation(title, 'partial', delta, '撤回已保存，界面同步失败，请重新读取存档。'); }
      const after = await repository.loadGame(scope.saveId).catch(() => undefined);
      if (!after || !sameOwner(basis, after) || after.state.revision !== result.state.revision
        || after.draft?.turnId !== result.draft.turnId) return uncertain(title);
      ctx.observedWorkflow?.(after);
      return operation(title, 'applied', delta, '已恢复上一回合前的存档，原行动已回填。');
    }),
  ];
}
