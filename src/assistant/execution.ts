import { resume } from '../workflows/assistantKnowledge';
import { feedback } from './assistantKnowledge';
import variableModule from './actions/variables/assistantKnowledge';
import settingsModule from './actions/settings/assistantKnowledge';
import writingModule from './actions/writing/assistantKnowledge';
import undoModule from './actions/workflow/assistantKnowledge';
import { operation, type ActionContext } from './actions';
import { settingsActions } from './actions/settings';
import { variableActions } from './actions/variables';
import { workflowActions } from './actions/workflow';
import { writingActions } from './actions/writing';
import { delegation, type NpcCreation, type Prerequisite } from './delegation';
import type { FushengPermission } from './permissions';
import { moneyMinor, moneyCurrencyId } from './moneyScope';
import { protectData } from './privacy';
import { StaleRead, type ReadGame } from './readContext';
import { effectiveConfiguration, workflowBasis } from './workflowBasis';
import type { AssistantTool, ToolOutput } from './tools';

const groups = [
  { actions: variableModule.capabilities, bind: variableActions, needsSave: true },
  { actions: [...undoModule.capabilities, resume], bind: workflowActions, needsSave: true },
  { actions: settingsModule.capabilities, bind: settingsActions },
  { actions: writingModule.capabilities, bind: writingActions },
];

export function knownAction(name: string) {
  return name === feedback.id || groups.some(group => group.actions.some(action => action.id === name));
}

export function keyOf(args: unknown) {
  return JSON.stringify(args, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
}

function summary(value: unknown) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text && text.length > 1600 ? { excerpt: text.slice(0, 1600), length: text.length, truncated: true } : value;
}

function project(result: ToolOutput, secrets: readonly string[]) {
  const safe = protectData(result, secrets);
  const receipt = safe.evidence.operation;
  if (receipt) receipt.changes = receipt.changes.map(({ path, before, after }) =>
    ({ path, before: summary(before), after: summary(after) }));
  return safe;
}

function replay(result: ToolOutput): ToolOutput {
  const { evidence } = result;
  return { ...result, evidence: { ...evidence, operation: evidence.operation && { ...evidence.operation, replayed: true } } };
}

// A provider may change its call ID on every attempt. Use the business payload within
// this delegation, including the batch order. An expected value is not a new edit.
function edits(args: unknown, basis?: ReadGame): string[] {
  if (!args || typeof args !== 'object' || !('changes' in args) || !Array.isArray(args.changes)) return [];
  const rows = args.changes;
  return rows.map((row, index) => {
    const path = typeof row?.path === 'string' ? row.path.replace(/^variable:/u, '') : undefined;
    const amount = basis && row && moneyMinor(row, basis.state, rows, index);
    const currency = amount != null && basis ? moneyCurrencyId(row, basis.state, rows, index) : undefined;
    return keyOf({ path, currency, op: row?.op, value: amount ?? row?.value, unit: amount == null ? row?.unit : 'minor' });
  });
}

interface Snapshot {
  before(): Promise<ReadGame | undefined>;
  after(undo: boolean): Promise<ReadGame | undefined>;
}

/** Per-question capability set. Read caches never own an action or a live database transaction. */
export function bindActions(ctx: ActionContext, snapshot: Snapshot, permission: FushengPermission = 'delegated') {
  const grant = permission === 'autonomous' ? null : delegation(ctx.question);
  const ledger = new Map<string, ToolOutput>();
  const committed = new Set<string>();
  const createdNpc: NpcCreation[] = [];
  let queue = Promise.resolve();
  let generation = ctx.scope && (!grant || grant.allows('workflow_resume')) ? workflowBasis(ctx) : undefined;
  const verified = new Map<Prerequisite, Record<string, unknown>>();

  function bind(tool: AssistantTool): AssistantTool {
    const name = tool.spec.name;
    async function execute(args: unknown, signal: AbortSignal) {
      signal.throwIfAborted();
      const basis = await snapshot.before();
      if (ctx.scope && !basis) return operation(name, 'failed', [], '读取后存档或草稿已变化，未执行旧操作。请重新查询。');
      const rows = name === 'variables_edit' ? edits(args, basis) : [];
      const key = name === 'workflow_undo' ? name : name + keyOf(rows.length ? rows : args);
      const prior = ledger.get(key);
      if (prior) return replay(prior);
      const variableBatch = name === 'variables_edit' ? grant?.variableBatch(args, basis, createdNpc) : undefined;
      const denial = grant ? variableBatch ? variableBatch.denial
        : grant.permits(name, args, ctx.settings(), basis) ? undefined : '' : undefined;
      if (denial !== undefined) return project(operation(name, 'failed', [],
        '操作目标超出本次委托，未执行。' + denial), ctx.secrets);
      if (name === 'workflow_resume') {
        // An early call is not a paid attempt. Leave it retryable after the actual prerequisites succeed.
        const ready = !grant || grant.prerequisites.every(step => {
          const saved = verified.get(step);
          return saved && effectiveConfiguration(ctx, step.name, saved);
        });
        if (!ready) return operation(name, 'skipped', [], '前置配置尚未完成或未核实生效，未发起恢复请求。');
        if (generation !== workflowBasis(ctx)) return operation(name, 'failed', [],
          '阶段开关、生成配置或提示词已变化，未按旧计划发起请求，请重新核对。');
      }
      const configuring = tool.capability.domain === 'settings' && generation !== undefined;
      const steps = configuring ? grant?.prerequisitesFor(name, args, ctx.settings()) : undefined;
      const unchanged = configuring && generation === workflowBasis(ctx) ? workflowBasis(ctx, name) : undefined;
      signal.throwIfAborted();
      if (new Set(rows).size !== rows.length || rows.some(row => committed.has(row)))
        return operation(name, 'failed', [], '本批含重复或已执行的修改，整批未再次提交。请先核对原回执。');
      let output: ToolOutput;
      try {
        output = await tool.run(args, signal);
        if (!output.evidence.operation) output = operation(name, 'failed', [], output.evidence.excerpt);
      } catch (error) {
        if (error instanceof StaleRead) throw error;
        output = operation(name, 'unknown', [], '操作中断，未核实实际结果。请复查当前状态，勿重复提交。');
      }
      const { evidence } = output;
      evidence.readAt = new Date().toISOString();
      if (ctx.scope && basis && tool.capability.domain !== 'settings') {
        evidence.owner = { ...ctx.scope, turn: basis.state.turnNumber, revision: basis.state.revision,
          draftRevision: basis.draft?.draftRevision };
      }
      if (evidence.operation?.status !== 'failed' || evidence.operation.changes.length) {
        try { await snapshot.after(name === 'workflow_undo' && evidence.operation?.status === 'applied'); }
        catch {
          const receipt = evidence.operation!;
          if (receipt.status === 'applied') receipt.status = 'partial';
          receipt.detail = evidence.excerpt = receipt.detail + ' 后续复查未完成，请核对最新状态。';
        }
      }
      if (steps && grant) {
        const status = evidence.operation?.status;
        for (const [step, part] of steps) {
          if (status === 'applied' || status === 'unchanged' && !grant.needsChange(step)) verified.set(step, part);
          else verified.delete(step);
        }
      }
      // Keep a lifecycle fingerprint even without verbal prerequisites. Only our
      // own settings write may advance it, and only if the rest is unchanged.
      const settingStatus = evidence.operation?.status;
      if ((steps || !grant) && (settingStatus === 'applied' || settingStatus === 'unchanged') &&
          unchanged !== undefined && unchanged === workflowBasis(ctx, name)) generation = workflowBasis(ctx);
      const status = evidence.operation?.status;
      // An interrupted write with an unknown outcome cannot authorize spending its quota again.
      if (variableBatch?.creations && (status === 'applied' || status === 'partial' || status === 'unknown'))
        createdNpc.push(...variableBatch.creations);
      const safe = project(output, ctx.secrets);
      // Keep uncertain and paid attempts too. A failed precondition before a
      // variable edit can be corrected from new evidence without replaying it.
      if (evidence.operation?.status !== 'failed' || evidence.operation.changes.length || name === 'workflow_resume') {
        ledger.set(key, safe);
        rows.forEach(row => committed.add(row));
      }
      return safe;
    }
    return { ...tool, run(args, signal) {
      // Also serialize callers outside the model dispatcher.
      const pending = queue.then(() => execute(args, signal));
      queue = pending.then(() => undefined, () => undefined);
      return pending;
    } };
  }

  return groups.flatMap(group => {
    if (group.needsSave && !ctx.scope || grant && !group.actions.some(action => grant.allows(action.id))) return [];
    return group.bind(ctx, grant).filter(tool => !grant || grant.allows(tool.spec.name)).map(bind);
  });
}
