import { z } from 'zod';
import { DataError } from '../../domain/common';
import { currencyFor, formatAmount, parseAmount } from '../../domain/economy/money';
import {
  atPath, changesBetween, editAtPath, parsePointer, pointer, preparePlayerVariableSave, variableRecord,
} from '../../domain/playerVariables';
import type { GameState } from '../../domain/state';
import { appendPartnerRecord, partnerCollection, visibleChildren } from '../../ui/settings/partnerRecords';
import {
  editableViewPath, partnerDate, partnerVariables, stagePartnerVariables, variableDiffView,
} from '../../ui/settings/partnerVariables';
import { revisePath } from '../../ui/settings/variableSections';
import { type ActionContext, operation } from '../actions';
import { StaleRead } from '../readContext';
import { defineTool, type AssistantTool } from '../tools';
import { editVariables } from './variables/assistantKnowledge';

const changeSchema = z.object({
  path: z.string(), op: z.enum(['set', 'add', 'push', 'delete']), value: z.unknown().optional(),
  unit: z.enum(['major', 'minor']).optional(), expected: z.unknown().optional(),
});
type Change = z.infer<typeof changeSchema>;
const title = '修订存档变量';

function currencyId(state: GameState, path: string[]) {
  const [root, table, id, field] = path;
  if (root === 'economy' && table === 'balances' && path.length === 4 && ['cash', 'onlineBalance'].includes(field)) return id;
  const row = atPath(state, path.slice(0, -1));
  if (!variableRecord(row)) return;
  const key = path.at(-1)!;
  if (key === 'referenceValue' && typeof row.referenceCurrencyId === 'string') return row.referenceCurrencyId;
  if (['amount', 'principal', 'outstanding', 'estimatedValue', 'minor'].includes(key) && typeof row.currencyId === 'string')
    return row.currencyId;
}

function inputValue(work: GameState, path: string[], { op, value, unit }: Change) {
  if (op === 'delete') return;
  if (value === undefined) throw new Error('缺少需要写入的 value。');
  if (unit !== 'major') return value;
  const id = currencyId(work, path);
  if (!id || (typeof value !== 'string' && typeof value !== 'number')) throw new Error('需要明确的金额路径、币种和金额。');
  const text = String(value).trim();
  const amount = parseAmount(text.replace(/^[+-]/u, ''), currencyFor(work.economy.currencies, id));
  return text.startsWith('-') ? -amount.minor : amount.minor;
}

function stage(work: GameState, basis: GameState, change: Change): GameState {
  const parts = parsePointer(change.path.replace(/^variable:/u, ''));
  const partner = parts[0] === 'pureLove' ? partnerVariables(work, basis) : undefined;
  // save_query indexes the original child array. The editor indexes only known children.
  if (partner && parts[1] === 'children' && parts[2] && !parts[2].startsWith('new')) {
    const row = basis.pureLove!.children[Number(parts[2])];
    const index = visibleChildren(basis).indexOf(row);
    if (index < 0) throw new Error('此子女关系不在可修订的记录中。');
    parts[2] = String(index);
  }
  const path = pointer(parts);
  const current = atPath(partner ? { pureLove: partner } : work, parts);
  if (!editableViewPath(parts, basis, current)) throw new Error('此路径只读或由专用事务维护。');
  if (change.expected !== undefined && changesBetween(current, change.expected).length)
    throw new Error('当前值与预期原值不符，请重新读取。');
  const value = inputValue(work, parts, change);
  if (partner) {
    const edited = change.op === 'push' && partnerCollection(parts)
      ? editAtPath({ pureLove: partner }, path, appendPartnerRecord(current, value))
      : revisePath({ pureLove: partner }, path, change.op, partnerDate(parts) && value === '' ? null : value);
    return stagePartnerVariables(work, basis, partner, edited.pureLove);
  }
  if (change.op === 'set' && parts.length === 4 && parts[0] === 'npc' && parts[2] === 'addressing'
    && atPath(work, parts.slice(0, 3)) === undefined)
    return editAtPath(work, pointer(parts.slice(0, 3)), { [parts[3]]: value });
  return revisePath(work, path, change.op, value);
}

function receipt(before: GameState, after: GameState) {
  // Retain stable row keys across removals. New child links already have a parent ID
  // after commit, so include them in the public projection basis as well.
  const known = new Set(before.pureLove?.children.map(row => row.childNpcId));
  const added = after.pureLove ? visibleChildren(after).filter(row => !known.has(row.childNpcId)) : [];
  const basis = before.pureLove && added.length
    ? { ...before, pureLove: { ...before.pureLove, children: [...before.pureLove.children, ...added] } } : before;
  const view = (state: GameState) => variableDiffView(state, partnerVariables(state, basis));
  const amounts: string[] = [];
  const changes = changesBetween(view(before), view(after)).flatMap(change => {
    if (change.path[0] === 'pureLove' && change.path[1] === 'children' && /^\d+$/u.test(change.path[2])) {
      const child = visibleChildren(basis)[Number(change.path[2])];
      const rows = added.includes(child) ? after.pureLove!.children : before.pureLove!.children;
      change.path[2] = String(rows.indexOf(child));
      if (added.includes(child) && variableRecord(change.after))
        change.after = { ...change.after, child: child.childNpcId, segment: child.segmentId };
    }
    const path = pointer(change.path);
    if (['/updatedAt', '/npcManagementRevision', '/phone/momentEditVersion'].includes(path)) return [];
    const id = currencyId(after, change.path);
    if (id && typeof change.before === 'number' && typeof change.after === 'number'
      && id === currencyId(before, change.path) && Object.hasOwn(after.economy.currencies, id)) {
      const show = (minor: number) => formatAmount({ currencyId: id, minor }, after.economy.currencies);
      amounts.push(path + ' ' + show(change.before) + ' → ' + show(change.after));
    }
    return [{ path, before: change.before, after: change.after }];
  });
  return { changes, amounts };
}

function explain(error: unknown) {
  if (error instanceof DataError) return error.code + ' ' + error.message;
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    return pointer(issue.path.map(String)) + ' ' + issue.message;
  }
  return error instanceof Error ? error.message : '存档修订失败。';
}

export function variableActions(ctx: ActionContext): AssistantTool[] {
  const { repository, scope } = ctx;
  if (!repository || !scope) return [];
  return [defineTool(editVariables, z.object({ changes: z.array(changeSchema) }), async ({ changes }, signal) => {
    signal.throwIfAborted();
    const basis = await ctx.game();
    const failed = (reason: string) => operation(title, 'failed', [], '本批未保存。' + reason);
    const stale = '存档实例、正式状态或草稿已变化，请重新读取。';
    if (basis.state.saveId !== scope.saveId || basis.instance !== scope.instance || basis.state.createdAt !== scope.createdAt)
      return failed(stale);
    let result, draftEffect = '';
    try {
      let work = basis.state;
      for (const change of changes) {
        try { work = stage(work, basis.state, change); }
        catch (error) { return failed(change.path + ' ' + explain(error)); }
      }
      // Invalid or empty edits should not even initialize a save control record.
      const preview = preparePlayerVariableSave(basis.state, work, basis.draft);
      if (!preview.changed) return operation(title, 'unchanged', [], '变量没有变化，未保存。');
      if (basis.draft) draftEffect = preview.keepStoryOrigin
        ? '已按伴侣修订规则协调草稿，保留正文来源。' : '已保留草稿输入，清除原生成候选。';
      signal.throwIfAborted();
      const snapshot = await repository.loadVariableSnapshot(scope.saveId);
      if (snapshot.instance !== basis.instance || JSON.stringify(snapshot.state) !== JSON.stringify(basis.state)
        || JSON.stringify(snapshot.draft) !== JSON.stringify(basis.draft)) return failed(stale);
      signal.throwIfAborted();
      // The existing transaction rechecks the snapshot, including its timeline epoch, under the save lock.
      result = await repository.savePlayerVariables(snapshot, work, undefined, signal);
    } catch (error) {
      if (error instanceof StaleRead) throw error;
      return failed((signal.aborted ? '操作已中止。' : '') + explain(error));
    }
    // A stop while IndexedDB commits cannot retroactively cancel a successful write.
    const actual = receipt(basis.state, result.state);
    const detail = '已保存。' + draftEffect + '变量修订无独立撤销点，撤回回合会恢复该时点的变量。' + actual.amounts.join('；');
    try { ctx.onVariablesSaved(result); }
    catch { return operation(title, 'partial', actual.changes, detail + '界面同步失败，请重新读取。'); }
    return operation(title, 'applied', actual.changes, detail);
  })];
}
