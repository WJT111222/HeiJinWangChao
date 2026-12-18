import { z } from 'zod';
import { changesBetween, pointer, variableRecord } from '../../domain/playerVariables';
import { partnerRowModels as models, partnerRowError } from '../../domain/pureLove/playerRecords';
import type { GameState } from '../../domain/state';

const shared = ['timeline', 'keepsakes', 'promises', 'jointPlans'] as const;
type Collection = typeof shared[number] | 'children';
export function partnerCollection(path: string[]): Collection | undefined {
  if (path[0] !== 'pureLove') return;
  if (path[1] === 'children' && path.length === 2) return 'children';
  if (path[1] === 'segments' && path.length === 4) return shared.find(name => name === path[3]);
}

export function partnerObservation(path: string[]) {
  return path[0] === 'pureLove' && path[1] === 'segments' && path.length === 4 &&
    ['activity', 'innerThought', 'longTermGoals', 'livingSituation', 'pregnancy'].includes(path[3]);
}

// These are keys in a private editing view, never IDs supplied to the save.
// A removed middle row must not transfer its provenance to the next row.
export function rowView<Row extends { id: string }, Entry>(
  rows: Row[], basis: Row[], project: (row: Row) => Entry,
) {
  const keys = new Map(basis.map((row, index) => [row.id, String(index)]));
  let added = 0;
  return Object.fromEntries(rows.map(row => [keys.get(row.id) ?? 'new' + added++, project(row)]));
}

type Child = NonNullable<GameState['pureLove']>['children'][number];
export function visibleChildren(basis: GameState) {
  return basis.pureLove!.children.filter(row => row.visibility === 'player_known');
}

export function childView(rows: Child[], basis: GameState) {
  const keys = new Map(visibleChildren(basis).map((row, index) => [row.childNpcId, String(index)]));
  let added = 0;
  return Object.fromEntries(rows.flatMap(row => {
    const { kinship, visibility, bornAt } = row;
    const values = { kinship, visibility, bornAt: bornAt ?? null };
    // Until committed a newly added pair has no source and no parent reference.
    if (!row.parentNpcId) return [['new' + added++, { ...values, segment: row.segmentId, child: row.childNpcId }]];
    const key = keys.get(row.childNpcId);
    return key === undefined ? [] : [[key, values]];
  }));
}

const newChild = models.children.extend({ visibility: z.literal('player_known').default('player_known'), segment: z.string().min(1), child: z.string().min(1) });

function mergeRow(kind: Collection, value: unknown, path: string[], prior?: Record<string, unknown>) {
  const model = kind === 'children' && !prior?.parentNpcId ? newChild : models[kind];
  const parsed = model.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(partnerRowError(issue) + pointer([...path, ...issue.path.map(String)]));
  }
  const entry = parsed.data;
  if ('history' in entry && prior) {
    const history = prior.history as object[];
    if (history.length !== entry.history.length) throw new Error('请逐项修正变更记录，或删除整条约定、计划。');
    return { ...prior, history: history.map((original, i) => ({ ...original, ...entry.history[i] })) };
  }
  if (kind === 'children') {
    const row: Record<string, unknown> = { ...prior, ...entry };
    if ('segment' in entry && 'child' in entry) {
      row.segmentId = entry.segment;
      row.childNpcId = entry.child;
      delete row.segment;
      delete row.child;
    }
    if (row.bornAt === null) delete row.bornAt;
    return row;
  }
  return { ...prior, ...entry };
}

// Reconcile a single edited list. Old keys follow the original visible row
// order, even after earlier operations in the same unsaved draft.
export function stageCollection(state: GameState, basis: GameState, path: string[], before: unknown, after: unknown) {
  const kind = partnerCollection(path)!;
  if (!variableRecord(before) || !variableRecord(after)) throw new Error('请保留记录分组，按条目增删。' + pointer(path));
  const love = state.pureLove!;
  const rows: Record<string, unknown>[] = kind === 'children' ? love.children : love.segments[path[2]][kind];
  const visible = new Set(visibleChildren(basis).map(row => row.childNpcId));
  const keys = Object.keys(before);
  let index = 0;
  const result: object[] = [];
  for (const row of rows) {
    if (kind === 'children' && row.parentNpcId && !visible.has(String(row.childNpcId))) {
      result.push(row);
      continue;
    }
    const key = keys[index++];
    if (!Object.hasOwn(after, key)) continue;
    result.push(changesBetween(before[key], after[key]).length
      ? mergeRow(kind, after[key], [...path, key], row) : row);
  }
  for (const [key, entry] of Object.entries(after))
    if (!Object.hasOwn(before, key)) result.push(mergeRow(kind, entry, [...path, key]));
  Object.assign(kind === 'children' ? love : love.segments[path[2]], { [kind]: result });
}

export function appendPartnerRecord(rows: unknown, entry: unknown) {
  if (!variableRecord(rows)) throw new Error('请选择共同记录或子女关系分组。');
  let i = 0;
  while (Object.hasOwn(rows, 'new' + i)) i++;
  return { ...rows, ['new' + i]: entry };
}
