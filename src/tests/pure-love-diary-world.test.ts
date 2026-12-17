import { expect, it } from 'vitest';
import { TurnDraftSchema, VariableResultSchema, type TurnDraft } from '../domain/drafts';
import { changeManualPartner } from '../domain/pureLove/apply';
import { diaryTargets, lastDiaryAt, validDiaryRequest } from '../domain/pureLove/diaryRequest';
import { emptyPureLove } from '../domain/pureLove/schema';
import { settleTurn } from '../domain/turnCommit';
import { contextFor } from '../prompts/context';
import { parseWorld, revalidateWorld } from '../services/validation/aiOutputs';
import { parsePartialWorld } from '../services/validation/partialOutputs';
import { validateTurnCandidates } from '../services/validation/turnCommit';
import { defaultSettings } from '../ui/settings/model';
import { diaryArchive } from './fixtures/diaryArchive';
import { npcUpdate, projectedTime, worldDraft, worldResult, worldState } from './fixtures/world';

function fixture() {
  const state = worldState(), draft = worldDraft(true, 'opening');
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  const npcId = 'npc-a', identityKey = state.npc[npcId].identityKey;
  Object.assign(state.npc[npcId], { gender: 'female', age: 31 });
  state.contactNpcIds = [npcId];
  changeManualPartner(state, { npcId, identityKey });
  const target = { npcId, identityKey, segmentId: state.pureLove.activeSegmentId! };
  const request = { ...target, reason: '去菜市场买了几枝南天竹。' };
  return { state, draft, request, target };
}

function ready(draft: TurnDraft, result: NonNullable<TurnDraft['world']>['result']) {
  return TurnDraftSchema.parse({
    ...draft, stageStatus: { ...draft.stageStatus, world: 'ready' },
    world: { storyRevision: draft.storyRevision, requestRevision: 0, candidateRevision: 1, validation: 'validated',
      basedOnEntityRevision: draft.entities?.candidateRevision, basedOnVariableRevision: draft.variables?.candidateRevision, result },
  });
}

it('未确立关系的 World 指令随候选保留，日记缘由不成为回合事实、记忆或命令', async () => {
  const { state, draft, request } = fixture();
  const before = structuredClone(state);
  const raw = { ...worldResult([npcUpdate()]), diaryRequest: request };
  const result = await parsePartialWorld('<命令>' + JSON.stringify(raw) + '</命令>', state, draft);
  expect(result.diaryRequest).toEqual(request);
  const candidate = ready(draft, result);
  expect(state).toEqual(before);
  validateTurnCandidates(state, candidate);
  const settled = settleTurn(state, candidate, state.updatedAt);
  expect(settled.worldClock).toBe(projectedTime);
  expect(settled.npc[request.npcId].healthText).toBe('稍感疲倦');
  expect(settled.pureLove!.diaries).toEqual([]);
  expect(JSON.stringify(settled)).not.toContain(request.reason);
  expect(settled.journal.at(-1)?.settlement?.world?.accepted).toBe(1);
  expect(VariableResultSchema.safeParse({ ...draft.variables!.result, diaryRequest: request }).success).toBe(false);
});

it('仅隔离格式、长度或引用无效的可选建议，正常命令、顶层字段及 JSON 仍严格校验', async () => {
  const { state, draft, request } = fixture();
  const base = worldResult([npcUpdate()]);
  for (const diaryRequest of [null, [request], { reason: '缺少身份' }, { ...request, reason: ' ' },
    { ...request, reason: '甲'.repeat(201) }, { ...request, body: '越权正文' },
    { ...request, npcId: 'scene' }, { ...request, identityKey: 'other' }, { ...request, segmentId: 'other' }]) {
    const text = JSON.stringify({ ...base, diaryRequest });
    expect(parseWorld(text, state, draft)).toEqual(base);
    const partial = await parsePartialWorld(text, state, draft);
    expect(partial).not.toHaveProperty('diaryRequest');
    expect(partial.worldCommands).toEqual(base.worldCommands);
  }
  const raw = { ...base, diaryRequest: request };
  for (const invalid of [JSON.stringify(raw).slice(0, -1), JSON.stringify({ ...raw, bogus: true }),
    JSON.stringify({ ...raw, worldCommands: [request] }), JSON.stringify({ ...raw, eventCommands: null })])
    expect(() => parseWorld(invalid, state, draft)).toThrow();
});

it('后宫、自动关闭、World 停用、纯过去视角和失效引用均不能触发日记', () => {
  const { state, draft, request } = fixture();
  const raw = JSON.stringify({ ...worldResult(), visibleHooks: [], diaryRequest: request });
  expect(parseWorld(raw, worldState(), draft)).not.toHaveProperty('diaryRequest');
  expect(parseWorld(raw, state, { ...draft, useWorldStage: false })).not.toHaveProperty('diaryRequest');
  const candidate = ready(draft, parseWorld(raw, state, draft));
  state.pureLove!.autoDiary = false;
  expect(revalidateWorld(state, candidate)).not.toHaveProperty('diaryRequest');
  validateTurnCandidates(state, candidate);
  expect(validDiaryRequest(state, draft.turnId, request)).toEqual(request);
  const tampered = structuredClone(candidate);
  tampered.world!.result.nearbyEventIds = ['missing'];
  expect(() => validateTurnCandidates(state, tampered)).toThrow(expect.objectContaining({ code: 'WORLD_NORMALIZATION' }));
  state.pureLove!.autoDiary = true;
  const past = worldDraft(false);
  const proof = { npcId: request.npcId, perspectiveRequest: '切换到同事的视角', pastRequest: '回顾昨天的值班',
    temporalScope: 'past_only', currentPlotAdvances: false };
  past.userInput = proof.perspectiveRequest + '，' + proof.pastRequest;
  past.story!.variableGuide = [{ group: 'time', subjectHint: 'time:retrospective',
    observedFact: JSON.stringify(proof), textEvidence: '昨天的值班' }];
  expect(parseWorld(raw, state, past)).not.toHaveProperty('diaryRequest');
  changeManualPartner(state, null);
  expect(revalidateWorld(state, candidate)).not.toHaveProperty('diaryRequest');
  validateTurnCandidates(state, candidate);
  const ended = state.pureLove!.segments[request.segmentId].history.at(-1)!;
  expect(validDiaryRequest(state, ended.turnId, request)).toBeUndefined();
});

it.each(['breakup', 'divorce', 'bereavement'] as const)('%s 仅允许当轮分手、离婚的原段落保留最后一篇建议', reason => {
  const { state, draft, target, request } = fixture();
  const segment = state.pureLove!.segments[target.segmentId];
  segment.status = reason === 'divorce' ? 'married' : 'dating';
  segment.history.push({ turnId: 'previous', at: state.worldClock, status: segment.status, reason: '原关系' });
  const relationship = npcUpdate({ relationshipText: '曾一起生活' });
  draft.useEntityStage = true;
  draft.stageStatus.entities = 'ready';
  draft.entities = { storyRevision: 1, candidateRevision: 1, requestRevision: 0, validation: 'structural',
    contactedNpcIds: [target.npcId], result: { commands: [relationship, {
      type: 'ApplyPureLoveChanges', commandId: 'end', expectedRevision: state.revision, evidence: '关系结束',
      changes: [{ op: 'end', ...target, reason, relationshipCommandId: relationship.commandId }],
    }], rejectedSuggestions: [], unresolved: [] } };
  draft.variables!.basedOnEntityRevision = 1;
  const context = contextFor({ state, draft, stage: 'world', mode: draft.turnKind, userInput: '', settings: defaultSettings() });
  const possible = reason !== 'bereavement';
  expect(context.DIARY_TARGETS).toEqual(possible ? [{ ...target, lastDiaryAt: null }] : undefined);
  const result = parseWorld(JSON.stringify({ ...worldResult(), diaryRequest: request }), state, draft);
  expect(result.diaryRequest).toEqual(possible ? request : undefined);
  const candidate = ready(draft, result);
  validateTurnCandidates(state, candidate);
  const after = settleTurn(state, candidate, state.updatedAt);
  expect(after.pureLove!.activeSegmentId).toBeUndefined();
  expect(validDiaryRequest(after, draft.turnId, request)).toEqual(result.diaryRequest);
  expect(diaryTargets(after, 'later')).toEqual([]);
  expect(validDiaryRequest(after, 'later', request)).toBeUndefined();
});

it('跨段落按原人物的游戏时间取最近成功记录，迟到响应、同名异人和他人档案不能覆盖', () => {
  const { after: state } = diaryArchive(3);
  const diaries = state.pureLove!.diaries;
  const latest = diaries.at(-1)!;
  const target = { npcId: latest.npcId, identityKey: latest.identityKey };
  diaries.reverse();
  changeManualPartner(state, null);
  changeManualPartner(state, target);
  expect(lastDiaryAt(state, target)).toBe(latest.at);
  expect(diaryTargets(state, 'later')).toEqual([{ ...target, segmentId: state.pureLove!.activeSegmentId, lastDiaryAt: latest.at }]);
  expect(lastDiaryAt(state, { ...target, npcId: 'other' })).toBeUndefined();
  expect(lastDiaryAt(state, { ...target, identityKey: 'other' })).toBeUndefined();
});
