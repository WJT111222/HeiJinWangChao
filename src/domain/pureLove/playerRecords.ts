import { z } from 'zod';
import { GameTimeSchema, IdSchema } from '../common';
import type { GameState } from '../state';
import { hash53 } from '../worldbook/triggerSupport';
import { PureLoveSchema, type PartnerSegment, type PureLove } from './schema';

export function playerRecordSource(state: GameState, segment?: PartnerSegment) {
  const turnId = state.journal.at(-1)?.turnId;
  if (!turnId) throw new Error('请先结算开局，再补录伴侣档案。');
  const at = segment?.status === 'ended' ? segment.history.at(-1)!.at : state.worldClock;
  return { turnId, at, reason: '玩家修正档案' };
}

export function pregnancyEditSource(state: GameState, segment: PartnerSegment) {
  if (!state.journal.length && segment.origin === 'opening') {
    const { at, turnId } = segment.history[0];
    return { at, turnId, reason: '玩家修正档案' };
  }
  return playerRecordSource(state, segment);
}

const lists = ['timeline', 'keepsakes', 'promises', 'jointPlans'] as const;
type List = typeof lists[number];
const fields = PureLoveSchema.shape.segments.valueType.shape;
const date = GameTimeSchema.nullable().default(null);
export const partnerRowModels = {
  timeline: fields.timeline.element.pick({ text: true, occurredAt: true }).extend({ occurredAt: date }),
  keepsakes: fields.keepsakes.element.pick({ name: true, description: true, status: true, meaning: true, obtainedAt: true })
    .extend({ obtainedAt: date }),
  promises: z.strictObject({ history: z.array(fields.promises.element.shape.history.element.pick({ content: true, status: true })).min(1) }),
  jointPlans: z.strictObject({ history: z.array(fields.jointPlans.element.shape.history.element.pick({ content: true, status: true })).min(1) }),
  children: PureLoveSchema.shape.children.element.pick({ kinship: true, visibility: true, bornAt: true }).extend({ bornAt: date }),
};
const newChild = partnerRowModels.children.extend({ segmentId: IdSchema, childNpcId: IdSchema, visibility: z.literal('player_known').default('player_known') });

const labels: Record<string, string> = {
  name: '名称', description: '描述', meaning: '纪念意义', status: '状态', history: '变更记录', content: '内容', text: '共同经历正文',
  kinship: '亲属类型', visibility: '知情范围', segmentId: '关系段落', childNpcId: '子女人物', child: '子女人物', segment: '关系段落',
  occurredAt: '发生时间', obtainedAt: '形成时间', bornAt: '出生时间',
};
export function partnerRowError(issue: { path: PropertyKey[] }) {
  const key = String(issue.path.at(-1));
  if (['occurredAt', 'obtainedAt', 'bornAt'].includes(key)) return `请检查${labels[key]}，可留空或填写带时区的游戏时间。`;
  if (Object.hasOwn(labels, key)) return `请检查${labels[key]}，填写有效的值。`;
  return '请检查记录格式，只填写业务内容，内部字段只读。';
}

// The editor sends new records without any source, receipt or ID. Place the
// system-owned fields on the private candidate before the ordinary schema pass.
function addRecord(row: object, field: List, id: string, state: GameState, segment: PartnerSegment) {
  const parsed = partnerRowModels[field].safeParse(row);
  if (!parsed.success) throw new Error(partnerRowError(parsed.error.issues[0]));
  const source = playerRecordSource(state, segment);
  const data = parsed.data;
  if ('history' in data) Object.assign(row, { id, history: data.history.map(entry => ({ ...entry, ...source })) });
  else Object.assign(row, { id, ...data, ...source });
  return row;
}

function alignChildren(state: GameState, love: PureLove, rows: PureLove['children']) {
  const prior = new Map(love.children.map(row => [row.childNpcId, row]));
  const aligned = rows.map(row => {
    const old = prior.get(row?.childNpcId);
    if (old) {
      prior.delete(old.childNpcId);
      // An explicit removal and new pairing may refer to the same known
      // child. Never accept an internal row as a fresh editor-supplied link.
      if (old.visibility === 'internal' || row.childIdentityKey !== undefined) return old;
    }
    if (row?.childIdentityKey) throw new Error('子女引用和稳定身份只读。更换人物请移除错误关系后再新增。');
    const parsed = newChild.safeParse(row);
    if (!parsed.success) throw new Error(partnerRowError(parsed.error.issues[0]));
    const parent = love.segments[row.segmentId], person = state.npc[row.childNpcId];
    if (!parent?.npcId || !person?.identityKey)
      throw new Error('请选择关系段落和已有子女人物，新增关系应为玩家已知。');
    if (row.bornAt === null) delete row.bornAt;
    row.visibility = parsed.data.visibility;
    return Object.assign(row, playerRecordSource(state), { parentNpcId: parent.npcId,
      childIdentityKey: person.identityKey, protagonistParentage: 'confirmed' as const });
  });
  if ([...prior.values()].some(row => row.visibility === 'internal'))
    throw new Error('只能移除玩家已知的子女关系，其他记录只读。');
  return aligned;
}

// Compare retained records to their own prior values, never to a neighbour
// shifted into the same index by a deletion. Unexposed links remain read-only.
export function partnerEditBasis(state: GameState, input: unknown): GameState {
  const love = state.pureLove!;
  const after = input as PureLove | undefined;
  const segments = { ...love.segments };
  for (const old of Object.values(love.segments)) {
    const candidate = after?.segments?.[old.id];
    if (!candidate) continue;
    const segment = { ...old };
    segments[old.id] = segment;
    for (const field of lists) {
      const rows = candidate[field];
      if (!Array.isArray(rows)) continue;
      const prior = new Map(old[field].map(row => [row.id, row]));
      // Deterministic across preview and locked save, including concurrent diary writes.
      let serial = 0;
      const aligned = rows.map(row => {
        if (row?.id !== undefined) {
          const previous = prior.get(row.id);
          if (!previous) throw new Error('伴侣记录的内部编号只读。新增记录请只填写业务内容。');
          return previous;
        }
        const prefix = 'player-' + hash53(JSON.stringify([state.saveId, old.id, field, state.npcManagementRevision])).toString(36);
        let id: string;
        do { id = prefix + '-' + ++serial; } while (prior.has(id));
        return addRecord(row, field, id, state, old);
      });
      Object.assign(segment, { [field]: aligned });
    }
  }
  const children = Array.isArray(after?.children) ? alignChildren(state, love, after.children) : love.children;
  return { ...state, pureLove: { ...love, segments, children } };
}
