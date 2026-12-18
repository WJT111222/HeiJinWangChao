import { atPath, changesBetween, editableVariablePath, pointer, variableRecord } from '../../domain/playerVariables';
import { pregnancyFacts, PregnancyValueSchema } from '../../domain/pregnancy';
import type { GameState } from '../../domain/state';
import { canEnd } from '../../domain/pureLove/validation';
import { pregnancyLabels, pregnancyOutcomes } from '../panels/pregnancyLabels';
import { partnerEnding, partnerStatus } from '../panels/partnerLabels';
import { dateTime } from '../panels/playerView';
import { childView, partnerCollection, partnerObservation, rowView, stageCollection, visibleChildren } from './partnerRecords';

const agreementStates = {
  pending: '尚未兑现', fulfilled: '已兑现', renegotiated: '重新约定', broken: '已破裂', expired: '已失效',
};
const planStates = {
  preparing: '筹备中', active: '进行中', blocked: '受阻', completed: '已完成', cancelled: '已取消',
};
const kinships = { biological: '亲生', adoptive: '收养', step: '继亲', other: '其他' };
const visibility = { player_known: '玩家已知', internal: '尚未公开' };

// All four editor modes and the diff use the same public business view.
export function partnerVariables(state: GameState, basis = state) {
  const love = state.pureLove;
  if (!love || basis.relationshipMode !== 'pureLove') return;
  const segments = Object.values(love.segments).sort((a, b) =>
    Number(b.id === love.activeSegmentId) - Number(a.id === love.activeSegmentId) ||
    Date.parse(b.history[0].at) - Date.parse(a.history[0].at));
  const entries = ({ history }: { history: { content: string; status: string }[] }) =>
    ({ history: history.map(({ content, status }) => ({ content, status })) });
  return {
    segments: Object.fromEntries(segments.map(row => [row.id, {
      ...(basis.npc[row.npcId]?.gender === 'female' ? { pregnancy: row.pregnancy ? pregnancyFacts(row.pregnancy) : null } : {}),
      status: row.status === 'ended' ? row.history.at(-1)!.endedBy : row.status,
      activity: { text: row.activity?.text ?? '', startedAt: row.activity?.startedAt ?? null,
        expectedEndAt: row.activity?.expectedEndAt ?? null },
      innerThought: { text: row.innerThought?.text ?? '' },
      longTermGoals: { goals: row.longTermGoals?.goals ?? [] },
      livingSituation: { text: row.livingSituation?.text ?? '' },
      timeline: rowView(row.timeline, basis.pureLove!.segments[row.id].timeline, ({ occurredAt, text }) => ({ occurredAt, text })),
      keepsakes: rowView(row.keepsakes, basis.pureLove!.segments[row.id].keepsakes, ({ name, obtainedAt, description, meaning, status }) =>
        ({ name, obtainedAt, description, meaning, status })),
      promises: rowView(row.promises, basis.pureLove!.segments[row.id].promises, entries),
      jointPlans: rowView(row.jointPlans, basis.pureLove!.segments[row.id].jointPlans, entries),
    }])),
    children: childView(love.children, basis),
  };
}

// Empty placeholders are useful for entering missing values, but the diff
// must distinguish a cleared observation from an existing empty goal list.
export function variableDiffView(state: GameState, view: ReturnType<typeof partnerVariables>) {
  if (!view || !state.pureLove) return { ...state, pureLove: undefined };
  const segments = Object.fromEntries(Object.entries(view.segments).map(([key, row]) => {
    const segment = state.pureLove!.segments[key];
    return [key, { ...row, activity: segment.activity && row.activity, innerThought: segment.innerThought && row.innerThought,
      longTermGoals: segment.longTermGoals && row.longTermGoals, livingSituation: segment.livingSituation && row.livingSituation }];
  }));
  return { ...state, pureLove: { ...view, segments } };
}

export function partnerDate(path: string[]) {
  return path[0] === 'pureLove' && ['startedAt', 'expectedEndAt', 'occurredAt', 'obtainedAt', 'bornAt'].includes(path.at(-1)!);
}

export function partnerChoices(path: string[], basis: GameState): Record<string, string> | undefined {
  if (path[0] !== 'pureLove') return;
  const field = path.at(-1);
  if (path[1] === 'children') {
    if (field === 'segment') return Object.fromEntries(Object.keys(basis.pureLove!.segments)
      .map(id => [id, partnerLabel(['pureLove', 'segments', id], basis)]));
    if (field === 'child') return Object.fromEntries(Object.values(basis.npc).map(row => [row.id, row.name]));
    if (field === 'visibility' && path[2]?.startsWith('new')) return { player_known: visibility.player_known };
    return field === 'kinship' ? kinships : field === 'visibility' ? visibility : undefined;
  }
  if (path[3] === 'pregnancy') return field === 'visibility' ? visibility : field === 'status' ? pregnancyLabels
    : field === 'outcome' ? pregnancyOutcomes : undefined;
  if (field !== 'status') return;
  if (path[3] === 'promises') return agreementStates;
  if (path[3] === 'jointPlans') return planStates;
  if (path.length !== 4) return;
  const row = basis.pureLove!.segments[path[2]];
  const prior = row.status === 'ended' ? row.history.at(-2)!.status : row.status;
  const choices: Record<string, string> = {};
  for (const key of ['unconfirmed', 'dating', 'engaged', 'married'] as const) choices[key] = partnerStatus[key];
  for (const key of Object.keys(partnerEnding) as (keyof typeof partnerEnding)[]) {
    if (canEnd(prior, key) && (key !== 'replaced' || row.history.at(-1)?.endedBy === key))
      choices[key] = '关系结束 · ' + partnerEnding[key];
  }
  return choices;
}

const labels: Record<string, string> = {
  pureLove: '伴侣档案', segments: '关系段落', activity: '当前行为', startedAt: '开始时间',
  expectedEndAt: '预计结束时间', innerThought: '内心想法', longTermGoals: '长期目标', goals: '目标列表',
  pregnancy: '妊娠', confirmedAt: '确认时间', estimatedDueAt: '预产时间', endedAt: '结束时间', outcome: '结果',
  livingSituation: '共同生活', timeline: '共同时间线', occurredAt: '发生时间', keepsakes: '共同纪念物',
  name: '名称', obtainedAt: '形成时间', description: '描述', meaning: '纪念意义', promises: '彼此约定',
  jointPlans: '共同计划', history: '变更记录', content: '内容', children: '子女关系', kinship: '亲属类型',
  segment: '关系段落', child: '子女人物', visibility: '知情范围', bornAt: '出生时间', status: '状态', text: '内容',
};

export function partnerLabel(path: string[], basis: GameState) {
  const key = path.at(-1)!;
  const love = basis.pureLove!;
  if (path.length === 3 && path[1] === 'segments') {
    const row = love.segments[key];
    return (love.activeSegmentId === key ? '现役' : '历史') + ' · ' + basis.npc[row.npcId].name + ' · ' + dateTime(row.history[0].at);
  }
  if (partnerCollection(path.slice(0, -1)) && key.startsWith('new')) return '新增第 ' + (Number(key.slice(3)) + 1) + ' 项';
  if (path.length === 3 && path[1] === 'children') {
    const child = visibleChildren(basis)[Number(key)];
    return basis.npc[child.childNpcId].name + ' · ' + basis.npc[child.parentNpcId].name;
  }
  if (path.length === 4 && key === 'status') return '正式关系';
  if (key === 'text' && path[3] === 'timeline') return '经历正文';
  if (key === 'text') return labels[path[3]] + '内容';
  return labels[key] ?? (Number.isInteger(Number(key)) ? '第 ' + (Number(key) + 1) + ' 项' : key);
}

// Only address values present in the public projection. Existing and pending
// rows share the same operations without giving a raw save path permission.
export function editableViewPath(path: string[], basis: GameState, value: unknown) {
  if (path[0] === 'pureLove') {
    if (value === undefined) return false;
    if (path[1] === 'children' && path[2]?.startsWith('new') && path[3] === 'visibility') return false;
    if (path[3] === 'pregnancy') return editableVariablePath(path, basis);
    if (partnerCollection(path) || partnerCollection(path.slice(0, -1)) || partnerObservation(path)) return true;
    if (path[1] === 'children' || partnerCollection(path.slice(0, 4)))
      return value === null || typeof value === 'string';
  }
  return editableVariablePath(path, basis);
}

// Overlay only edited business fields. Never replace the full archive with
// section JSON or take a source record, ID or diary from that JSON.
export function stagePartnerVariables(state: GameState, basis: GameState, view: unknown, input: unknown) {
  const next = structuredClone(state);
  const handled = new Set<string>();
  for (const change of changesBetween(view, input, ['pureLove'])) {
    const path = change.path;
    const after = partnerDate(path) && change.after === undefined ? null : change.after;
    const [, group, id, field] = path;
    if (group === 'segments' && field === 'pregnancy' && editableVariablePath(path.slice(0, 4), basis)) {
      if (handled.has(pointer(path.slice(0, 4)))) continue;
      const record = atPath(input, ['segments', id, 'pregnancy']);
      const row = next.pureLove!.segments[id];
      if (record == null) delete row.pregnancy;
      else {
        const parsed = PregnancyValueSchema.safeParse(record);
        if (!parsed.success) throw new Error('请检查妊娠状态、知情范围和带时区的游戏日期。');
        const original = basis.pureLove!.segments[id].pregnancy;
        Object.assign(row, { pregnancy: { ...(original && { at: original.at, turnId: original.turnId, reason: original.reason }), ...parsed.data } });
      }
      handled.add(pointer(path.slice(0, 4)));
      continue;
    }
    const list = path.slice(0, group === 'children' ? 2 : 4);
    if (partnerCollection(list)) {
      if (!handled.has(pointer(list))) {
        const keys = list.slice(1);
        stageCollection(next, basis, list, atPath(view, keys), atPath(input, keys));
        handled.add(pointer(list));
      }
      continue;
    }
    if (partnerObservation(path) && (after === undefined || after === null) && Object.hasOwn(next.pureLove!.segments, id)) {
      Reflect.deleteProperty(next.pureLove!.segments[id], field);
      continue;
    }
    if (!editableVariablePath(path, basis)) throw new Error('请保留档案结构，只修改业务字段。' + pointer(path));
    if (group === 'segments' && field === 'status') {
      const segment = next.pureLove!.segments[id];
      const original = basis.pureLove!.segments[id].history.at(-1)!;
      const last = segment.history.at(-1)!;
      if (typeof after === 'string' && Object.hasOwn(partnerEnding, after)) {
        segment.status = 'ended';
        last.endedBy = after as keyof typeof partnerEnding;
      } else {
        if (typeof after !== 'string' || after === 'ended' || !Object.hasOwn(partnerStatus, after))
          throw new Error('请选择正式关系或明确的结束类型。');
        segment.status = after as keyof typeof partnerStatus;
        if (original.endedBy) last.endedBy = original.endedBy;
        else delete last.endedBy;
      }
      continue;
    }
    if (path.at(-1) === 'goals' ? !Array.isArray(after) || after.some(item => typeof item !== 'string')
      : typeof after !== 'string' && !(partnerDate(path) && after === null))
      throw new Error('请保留字段的值类型。' + pointer(path));
    if (group === 'segments' && !atPath(next, path.slice(0, 4))) {
      const snapshot = atPath(input, path.slice(1, 4));
      Object.assign(next.pureLove!.segments[id], { [field]: Object.assign({}, atPath(basis, path.slice(0, 4)), structuredClone(snapshot)) });
    }
    const parent = atPath(next, path.slice(0, -1)), key = path.at(-1)!;
    if (Array.isArray(parent)) parent[Number(key)] = after;
    else if (variableRecord(parent)) parent[key] = after;
  }
  return next;
}
