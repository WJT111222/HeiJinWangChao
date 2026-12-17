import { atPath, changesBetween, editableVariablePath, pointer, variableRecord } from '../../domain/playerVariables';
import type { GameState } from '../../domain/state';
import { canEnd } from '../../domain/pureLove/validation';
import { partnerEnding, partnerStatus } from '../panels/partnerLabels';
import { dateTime } from '../panels/playerView';

const agreementStates = {
  pending: '尚未兑现', fulfilled: '已兑现', renegotiated: '重新约定', broken: '已破裂', expired: '已失效',
};
const planStates = {
  preparing: '筹备中', active: '进行中', blocked: '受阻', completed: '已完成', cancelled: '已取消',
};
const kinships = { biological: '亲生', adoptive: '收养', step: '继亲', other: '其他' };
const visibility = { player_known: '玩家已知', internal: '尚未公开' };

// All four editor modes use this same view. Only use the original visible
// child indices, including while a visibility change is still being edited.
export function partnerVariables(state: GameState, basis = state) {
  const love = state.pureLove;
  if (!love || state.relationshipMode !== 'pureLove') return;
  const segments = Object.values(love.segments).sort((a, b) =>
    Number(b.id === love.activeSegmentId) - Number(a.id === love.activeSegmentId) ||
    Date.parse(b.history[0].at) - Date.parse(a.history[0].at));
  const entries = ({ history }: { history: { content: string; status: string }[] }) =>
    ({ history: history.map(({ content, status }) => ({ content, status })) });
  return {
    segments: Object.fromEntries(segments.map(row => [row.id, {
      status: row.status === 'ended' ? row.history.at(-1)!.endedBy : row.status,
      activity: { text: row.activity?.text ?? '', startedAt: row.activity?.startedAt ?? null,
        expectedEndAt: row.activity?.expectedEndAt ?? null },
      innerThought: { text: row.innerThought?.text ?? '' },
      longTermGoals: { goals: row.longTermGoals?.goals ?? [] },
      livingSituation: { text: row.livingSituation?.text ?? '' },
      timeline: row.timeline.map(({ occurredAt, text }) => ({ occurredAt, text })),
      keepsakes: row.keepsakes.map(({ name, obtainedAt, description, meaning, status }) =>
        ({ name, obtainedAt, description, meaning, status })),
      promises: row.promises.map(entries), jointPlans: row.jointPlans.map(entries),
    }])),
    children: Object.fromEntries(love.children.flatMap((row, i) =>
      basis.pureLove?.children[i]?.visibility === 'player_known'
        ? [[i, { kinship: row.kinship, bornAt: row.bornAt ?? null, visibility: row.visibility }]] : [])),
  };
}

export function partnerDate(path: string[]) {
  return path[0] === 'pureLove' && ['startedAt', 'expectedEndAt', 'occurredAt', 'obtainedAt', 'bornAt'].includes(path.at(-1)!);
}

export function partnerChoices(path: string[], basis: GameState): Record<string, string> | undefined {
  if (path[0] !== 'pureLove') return;
  const field = path.at(-1);
  if (path[1] === 'children') return field === 'kinship' ? kinships : field === 'visibility' ? visibility : undefined;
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
  livingSituation: '共同生活', timeline: '共同时间线', occurredAt: '发生时间', keepsakes: '共同纪念物',
  name: '名称', obtainedAt: '形成时间', description: '描述', meaning: '纪念意义', promises: '彼此约定',
  jointPlans: '共同计划', history: '变更记录', content: '内容', children: '子女关系', kinship: '亲属类型',
  visibility: '知情范围', bornAt: '出生时间', status: '状态', text: '内容',
};

export function partnerLabel(path: string[], basis: GameState) {
  const key = path.at(-1)!;
  const love = basis.pureLove!;
  if (path.length === 3 && path[1] === 'segments') {
    const row = love.segments[key];
    return (love.activeSegmentId === key ? '现役' : '历史') + ' · ' + basis.npc[row.npcId].name + ' · ' + dateTime(row.history[0].at);
  }
  if (path.length === 3 && path[1] === 'children') {
    const child = love.children[Number(key)];
    return basis.npc[child.childNpcId].name + ' · ' + basis.npc[child.parentNpcId].name;
  }
  if (path.length === 4 && key === 'status') return '正式关系';
  if (key === 'text') return labels[path[3]] + '内容';
  return labels[key] ?? (Number.isInteger(Number(key)) ? '第 ' + (Number(key) + 1) + ' 项' : key);
}

// Overlay only edited business fields. Never replace the full archive with
// section JSON or take a source record, ID or diary from that JSON.
export function stagePartnerVariables(state: GameState, basis: GameState, view: unknown, input: unknown) {
  const next = structuredClone(state);
  for (const { path, after } of changesBetween(view, input, ['pureLove'])) {
    if (!editableVariablePath(path, basis)) throw new Error('请保留档案结构，只修改业务字段。' + pointer(path));
    const [, group, id, field] = path;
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
      Object.assign(next.pureLove!.segments[id], { [field]: structuredClone(snapshot) });
    }
    const parent = atPath(next, path.slice(0, -1)), key = path.at(-1)!;
    if (Array.isArray(parent)) parent[Number(key)] = after;
    else if (variableRecord(parent)) {
      if (field === 'bornAt' && after === null) delete parent[key];
      else parent[key] = after;
    }
  }
  return next;
}
