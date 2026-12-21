import { describe, expect, it } from 'vitest';
import { createTurnDraft, rerollStory, startStageAttempt, TurnDraftSchema } from '../domain/drafts';
import { settleTurn } from '../domain/turnCommit';
import { emptyPureLove } from '../domain/pureLove/schema';
import { parsePartialEntities, parsePartialVariables } from '../services/validation/partialOutputs';
import { validateTurnCandidates } from '../services/validation/turnCommit';
import { sceneTextCatalog } from '../executors/variableText/catalog';
import { npc, story } from './fixtures/game';
import { partnerAlbum } from './fixtures/partnerAlbum';
import { variableTextEnvelope } from './fixtures/variableReply';

const wrap = (...lines: string[]) => variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');
const household = (...changes: unknown[]) => 'set harem.changes = ' + JSON.stringify(changes);
const reason = '玩家明确要求登记或调节地位';
const join = (npcId: string, identityKey: string, to: number) => ({ op: 'join', npcId, identityKey, to, reason });

function setup() {
  const state = partnerAlbum({ empty: true });
  delete state.pureLove;
  state.relationshipMode = 'harem';
  state.npc.a = { ...npc('a'), onScene: false, age: 28, gender: 'female', affinity: -50 };
  state.npc.minor = { ...npc('minor'), onScene: false, age: 17, gender: 'female' };
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'harem-test', 'regular',
    '把现有人物加入后宫', true, false), story);
  return {state, draft};
}

describe('后宫命令的阶段与兼容入口', () => {
  it('人物阶段登记离场低好感普通人物，现场阶段拒绝重复加入并顺序改分、补登特殊人物', async () => {
    const { state, draft } = setup();
    const original = structuredClone(state);
    const first = join('a', state.npc.a.identityKey, 80);
    const second = join('partner', state.npc.partner.identityKey, 93);
    const { contactedNpcIds, ...result } = await parsePartialEntities('<接触者>[]</接触者>' +
      wrap(household(first)), state, draft);
    const existing = TurnDraftSchema.parse({ ...draft, entities: {
      result, contactedNpcIds, storyRevision:1, candidateRevision:1, requestRevision:0, validation:'structural',
    }, stageStatus: { ...draft.stageStatus, entities:'ready' } });
    const scene = startStageAttempt(existing, ['variables']);
    const variables = await parsePartialVariables(wrap(
      household(first, second, join('minor', state.npc.minor.identityKey, 100)),
      'set npc[a].statusValue = 95',
      household({ op:'score', npcId:'a', from:95, to:97, reason }),
      'set protagonist.emotionText = "平静"',
    ), state, scene);
    expect(variables.settlement?.skipped).toHaveLength(2);
    expect(variables.commands.filter(c => c.type === 'ApplyHaremChanges').map(c => c.changes[0].op)).toEqual(['join','score','score']);
    const ready = TurnDraftSchema.parse({ ...scene, variables: {
      result:variables, storyRevision:1, candidateRevision:2, requestRevision:scene.stageRequestRevisions.variables,
      basedOnEntityRevision:1, validation:'validated',
    }, stageStatus:{ ...scene.stageStatus, variables:'ready' } });
    validateTurnCandidates(state, ready);
    const committed = settleTurn(state, ready, state.updatedAt);
    expect(committed.harem?.members.a.changes.map(row => [row.from,row.to])).toEqual([[null,80],[80,95],[95,97]]);
    expect(committed.harem?.members.partner.changes.map(row => row.to)).toEqual([93]);
    expect(committed.harem?.members.minor).toBeUndefined();
    expect(committed.journal.at(-1)?.story.narrative).toBe(story.narrative);
    expect(state).toEqual(original);
  });

  it('孤立地位不能推断加入，明确登记仍核对稳定身份，纯爱模式拒绝两种路径', async () => {
    const { state, draft } = setup();
    const body = wrap('set npc[a].statusValue = 100',
      'push harem.members = {"npcId":"a","identityKey":"wrong","statusValue":92}', 'set protagonist.emotionText = "平静"');
    const result = await parsePartialVariables(body, state, draft);
    expect(result.commands.map(c => c.type)).toEqual(['UpdateProtagonist']);
    expect(result.settlement?.skipped[0].detail).toMatchObject({ rule:'harem_join_required', path:'npc[id].statusValue' });
    expect(result.settlement?.skipped).toHaveLength(2);
    state.relationshipMode = 'pureLove';
    state.pureLove = emptyPureLove();
    const mixed = await parsePartialVariables(wrap(household(join('a', state.npc.a.identityKey, 100)),
      'push harem.members = {"npcId":"a","identityKey":"identity-a","statusValue":92}'), state, draft);
    expect(mixed.commands).toEqual([]);
    expect(mixed.settlement?.skipped).toHaveLength(2);
    expect(sceneTextCatalog('regular','pureLove').entries.some(row => row.path === 'harem.changes')).toBe(false);
  });
});
