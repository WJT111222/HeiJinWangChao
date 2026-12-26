import { expect, it, vi } from 'vitest';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { openingTimeZone, pendingOpeningClock } from '../domain/openingTime';
import { openingTimeMessage } from '../domain/openingTimeDiagnostic';
import { AiClient } from '../services/ai/client';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { runStageRequest } from '../services/ai/runtime';
import { revalidateVariables } from '../services/validation/aiOutputs';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { openingSettlementIssue } from '../services/validation/turnCommit';
import { buildCreationState, newCreation } from '../ui/creation/model';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { extendedStageRetryable } from '../workflows/stageRetry';
import { sfOpening as sf } from './fixtures/openingSanFrancisco';
import { talentAi } from './fixtures/talentAi';

function setup(explicit = false) {
  const route = talentAi(), form = { ...newCreation(), ...structuredClone(sf.form) };
  if (explicit) {
    delete form.openingTimePending;
    form.worldClock = sf.startAt;
  }
  const state = buildCreationState(form, route.settings);
  const initial = createTurnDraft(state.saveId, 0, 'open', 'opening', '', true, false, false);
  const draft = rerollStory(initial, { turnKind: 'opening', narrative: '旅馆会面', summary: '见面', variableGuide: [], variableGuideRaw: '[]' });
  return { state, draft, route, initial };
}

const clock = (value: unknown) => 'set worldClock = ' + JSON.stringify(value);
const reply = (...lines: string[]) => '<命令>\n' + lines.join('\n') + '\n</命令>';

it.each([
  ['没有时间命令', '', 'opening_missing'],
  ['无法识别的路径', 'set worldclock = "private"', 'opening_unrecognized'],
  ['不支持的操作', 'delete worldClock', 'opening_unrecognized'],
  ['坏 JSON', 'set worldClock = {"at":bad}', 'opening_json'],
  ['截断的 JSON', 'set worldClock = {"at":', 'opening_json'],
  ['非日期', clock('private'), 'opening_format'],
  ['缺少 at', clock({ locationId: 'private' }), 'opening_format'],
  ['公历日期无效', clock({ at: '1981-02-29T00:00:00-08:00' }), 'opening_calendar'],
  ['占位时钟', clock(pendingOpeningClock), 'opening_format'],
  ['时钟过多', Array(3).fill(clock(sf.startAt)).join('\n'), 'opening_duplicate'],
  ['时间倒退', [clock(sf.endAt), clock(sf.startAt)].join('\n'), 'opening_reversed'],
  ['夏令时跳空', clock('1980-04-27T02:30:00-08:00'), 'opening_gap'],
  ['回拨重叠不能猜唯一偏移', clock('1980-10-26T01:10:00-06:00'), 'opening_offset'],
])('%s 有可追溯的诊断，保留原有语法与时间错误边界', async (_, line, reason) => {
  const { state, draft } = setup();
  const failure = await parsePartialVariables(reply(line), state, draft).catch((error: unknown) => error);
  const log = runtimeLogEvent(1, 'variables', 'failed', failure);
  expect(log.diagnostic?.openingTime).toMatchObject({ reason, pending: true, storyTimeAvailable: false });
  expect(log.diagnostic?.openingTime?.expectedOffset).toBeUndefined();
  expect(log.message).toMatch(/^【主角与现场】/);
  expect(failure).toMatchObject({ message: log.message });
  expect(JSON.stringify(log)).not.toContain('private');
  expect(state.worldClock).toBe(pendingOpeningClock);
});

it('错误封套不能从思考和说明中提取时间，也不误报为开局时间错误', async () => {
  const { state, draft } = setup();
  const failure = await parsePartialVariables('<thinking>' + reply(clock(sf.startAt)) + '</thinking>', state, draft)
    .catch((error: unknown) => error);
  expect(failure).toMatchObject({ code: 'variable_text_syntax', details: { variableStep: 'envelope' } });
  expect(readFailureDiagnostic(failure)?.openingTime).toBeUndefined();
});

it.each([
  ['已确认起点', ['1980-09-15T17:59:00-07:00', sf.endAt], 'opening_start_conflict'],
  ['第二条倒退', [sf.endAt, sf.startAt], 'opening_reversed'],
  ['第二条使用冬令时偏移', [sf.startAt, '1980-09-15T18:20:00-08:00'], 'opening_offset'],
  ['旧档不兼容', [sf.endAt], 'opening_legacy'],
] as const)('%s 保留原开局设置', async (_, values, reason) => {
  const { state, draft } = setup(true);
  if (reason === 'opening_legacy') {
    delete state.timeZone;
    state.worldClock = '1980-09-16T01:00:00Z';
  }
  const failure = await parsePartialVariables(reply(...values.map(clock)), state, draft).catch((error: unknown) => error);
  const detail = readFailureDiagnostic(failure)?.openingTime;
  expect(detail).toMatchObject({ pending: false, reason });
  if (reason === 'opening_offset') expect(detail).toMatchObject({ receivedOffset: '-08:00', expectedOffset: '-07:00' });
});

it.each([
  ['缺失', undefined, 'opening_zone_missing'],
  ['运行环境无法识别', 'Unknown/Zone', 'opening_zone_unsupported'],
  ['地理信息不一致', 'America/New_York', 'opening_geography'],
] as const)('开局地理时区%s，组装正文时停止且不请求模型', async (_, zone, reason) => {
  const { state, route, initial } = setup();
  if (zone !== 'America/New_York') delete state.timeZone;
  if (state.openingCityProfile && 'geography' in state.openingCityProfile) state.openingCityProfile.geography.timeZone = zone;
  const fetch = vi.fn<typeof globalThis.fetch>();
  const failure = await runStageRequest({ state, stage: 'story', mode: 'opening', settings: route.settings,
    draft: initial, userInput: '' }, route.config, route.vault, {}, new AiClient(fetch)).catch((error: unknown) => error);
  expect(fetch).not.toHaveBeenCalled();
  expect(extendedStageRetryable(failure)).toBe(false);
  const log = runtimeLogEvent(1, 'story', 'failed', failure);
  expect(log.diagnostic?.openingTime).toMatchObject({ reason, clockSource: 'none' });
  expect(log.message).toMatch(/^【开局时间】/);
  expect(log.message).not.toContain('正文已保留');
  expect(JSON.stringify(log)).not.toContain('Unknown/Zone');
});

it('区分旧快照中的非法时区格式与环境不支持', () => {
  const { state } = setup();
  delete state.timeZone;
  if (state.openingCityProfile && 'geography' in state.openingCityProfile) state.openingCityProfile.geography.timeZone = 'not a zone';
  expect(() => openingTimeZone(state)).toThrow(expect.objectContaining({ diagnostic: { storyRule: 'opening_zone_invalid' } }));
});

it('重新校验已保存的变量候选缺少时钟时，区分程序候选与首次漏写', () => {
  const { state, draft } = setup();
  draft.variables = { storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 1,
    validation: 'validated', result: { commands: [], unresolved: [], rejectedSuggestions: [] } };
  expect.assertions(3);
  try { revalidateVariables(state, draft); }
  catch (error) { expect(readFailureDiagnostic(error)?.openingTime?.reason).toBe('opening_candidate'); }
  const issue = openingSettlementIssue(state, draft)!;
  expect(issue.diagnostic.reason).toBe('opening_candidate');
  expect(openingTimeMessage(issue.diagnostic)).toContain('程序未能完成时间确认');
});

it('历史视角的预检错误和正文与旧变量真正冲突分开诊断', async () => {
  const { state, draft } = setup();
  draft.story!.variableGuide = [{ group: 'time', subjectHint: 'time:retrospective', observedFact: '{}' }];
  const failure = await parsePartialVariables(reply(clock(sf.endAt)), state, draft).catch((error: unknown) => error);
  expect(readFailureDiagnostic(failure)?.openingTime?.reason).toBe('opening_preflight');
  delete draft.story!.variableGuideRaw;
  expect(openingSettlementIssue(state, draft)?.diagnostic.reason).toBe('opening_protocol');
  draft.story!.variableGuide = [{ group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify({ startAt: sf.startAt, endAt: sf.endAt }) }];
  const conflict = await parsePartialVariables(reply(clock(sf.startAt)), state, draft).catch((error: unknown) => error);
  expect(readFailureDiagnostic(conflict)?.openingTime?.reason).toBe('opening_clock_conflict');
});

it('旧草稿依赖正文时，不把正文缺失误报为程序丢失时钟', async () => {
  const { state, draft } = setup();
  delete draft.story!.variableGuideRaw;
  const failure = await parsePartialVariables(reply(clock(sf.startAt)), state, draft).catch((error: unknown) => error);
  expect(readFailureDiagnostic(failure)?.openingTime).toMatchObject({ reason: 'opening_missing', clockSource: 'story', clockCount: 1 });
  expect(failure).toMatchObject({ message: expect.stringContaining('请重新生成开局正文') });
});

it('同批非法子路径不抹掉已经识别的两个根时钟', async () => {
  const { state, draft } = setup();
  const failure = await parsePartialVariables(reply(clock(sf.startAt), 'set worldClock.at = "private"', clock(sf.endAt)), state, draft)
    .catch((error: unknown) => error);
  expect(readFailureDiagnostic(failure)?.openingTime).toMatchObject({ reason: 'opening_unrecognized', clockSource: 'variables', clockCount: 2 });
});

it('主角与现场漏写且正文参考倒退时，给出正文的实际错误', async () => {
  const { state, draft } = setup();
  draft.story!.variableGuide = [{ group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify({ startAt: sf.endAt, endAt: sf.startAt }) }];
  const failure = await parsePartialVariables(reply(''), state, draft).catch((error: unknown) => error);
  expect(readFailureDiagnostic(failure)?.openingTime).toMatchObject({
    reason: 'opening_reversed', clockSource: 'story', clockCount: 0, storyTimeAvailable: false,
  });
});
