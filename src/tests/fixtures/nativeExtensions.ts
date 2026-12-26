import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { createTurnDraft, rerollStory, stageSwitch, TurnDraftSchema, type TurnDraft } from '../../domain/drafts';
import { GameStateSchema, type GameState } from '../../domain/state';
import { canContinueStory, nextStoryPartial } from '../../domain/storyContinuation';
import { createSystemConfig, initializeSystem } from '../../domain/systemFlow/templates';
import { officialIds, type MainWorldview } from '../../domain/worldbook/mainWorldbook';
import { createBlankRelease, reviseRelease } from '../../domain/worldbook/release';
import { captureStoryWriting } from '../../presets/library';
import { promptOverridesKey } from '../../prompts/overrides';
import type { Protocol } from '../../services/ai/configuration';
import type { StageRequestOptions } from '../../services/ai/runtime';
import { migrateSave } from '../../services/storage/migrations';
import { SaveRepository } from '../../services/storage/saveRepository';
import { WorldbookLibrary } from '../../services/storage/worldbookLibrary';
import { loadMainWorldview, withWorldbookLibrary } from '../../services/worldbook/mainWorldview';
import { createProfileSave, newCreation } from '../../ui/creation/model';
import { defaultSettings } from '../../ui/settings/model';
import { story } from './game';
import { householdFixture } from './harem';
import { legacyMoneyFixture } from './legacyMoney';
import { organizationDomainFixture, organizationKinds } from './organizationDomainScenarios';
import { partnerAlbum } from './partnerAlbum';
import type { requestFixtureStage } from './stageRequest';

export interface NativeScenario {
  name: string;
  stage: 'story' | 'entities' | 'variables' | 'world';
  protocol: Protocol;
  input: Parameters<typeof requestFixtureStage>[0];
  options?: StageRequestOptions;
  beforeCapture?: () => Promise<() => Promise<void>>;
}

type Stage = NativeScenario['stage'];
type Turn = { state: GameState; draft: TurnDraft };

// A World request sees both upstream candidates. Disabled stages stay skipped.
export function prepareStage(stage: Stage, { state, draft }: Turn, settings: ReturnType<typeof defaultSettings>) {
  const { useEntityStage, useVariableStage, useWorldStage } = settings.runtime;
  const initial = createTurnDraft(state.saveId, state.revision, draft.turnId, draft.turnKind, draft.userInput,
    useVariableStage, useWorldStage, useEntityStage);
  if (stage === 'story') return initial;
  assert.ok(draft.story);
  const next = rerollStory(initial, draft.story);
  if (stage !== 'entities' && useEntityStage) {
    next.entities = draft.entities ?? {
      storyRevision: next.storyRevision, candidateRevision: 1, requestRevision: 0, validation: 'structural',
      contactedNpcIds: [], result: { commands: [], unresolved: [], rejectedSuggestions: [] },
    };
    next.stageStatus.entities = 'ready';
  }
  if (stage === 'world' && useVariableStage) {
    next.variables = {
      storyRevision: next.storyRevision, candidateRevision: 1, requestRevision: 0, validation: 'validated',
      basedOnEntityRevision: next.entities?.candidateRevision,
      result: { commands: [{ type: 'SetWorldClock', commandId: 'elapsed', evidence: '经过一分钟',
        worldClock: new Date(Date.parse(state.worldClock) + 60_000).toISOString() }], unresolved: [], rejectedSuggestions: [] },
    };
    next.stageStatus.variables = 'ready';
  }
  return TurnDraftSchema.parse(next);
}

function regular(state: GameState, action: string, narrative: string): Turn {
  const pending = createTurnDraft(state.saveId, state.revision, 'regular-next', 'regular', action);
  return { state, draft: rerollStory(pending, { ...story, narrative, summary: narrative }) };
}

function history(long: boolean) {
  const { state } = organizationDomainFixture('exploration', long ? 24 : 2, [], []);
  for (const [index, turn] of state.journal.entries()) {
    if (long) turn.story.narrative += '\n河水穿过桥洞，远处传来轮船的汽笛声。'.repeat(42);
    const layer = index < 4 && long ? 'long' : index < 12 && long ? 'medium' : 'short';
    state.memories[layer].push({
      id: 'note-' + index, sourceTurnIds: [turn.turnId], createdAtGameTime: state.worldClock,
      visibility: 'player_known', affectedEntityRefs: [], text: turn.story.summary,
    });
  }
  return regular(state, '回想和陈宁约好的复诊时间和蓝色钥匙。', '林舟停下脚步。');
}

async function cityOpening(international: boolean) {
  const repo = await SaveRepository.open('native-opening', new IDBFactory());
  try {
    const form = newCreation();
    form.saveId = international ? 'tokyo' : 'shanghai';
    form.person = { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' };
    form.customProfession = '记者';
    form.cityConfirmed = true;
    form.city = international ? 'custom' : 'shanghai';
    if (international) form.customCity = { id: 'geo-gn-1850147', name: '东京', region: '日本', geography: {
      country: { code: 'JP', name: '日本' }, source: 'geonames', dataVersion: '3.0.2', timeZone: 'Asia/Tokyo',
    } };
    delete form.openingTimePending;
    form.worldClock = international ? '2026-12-21T00:30:00+09:00' : '2026-12-20T23:30:00+08:00';
    form.openingPreference = '查看当地新闻，整理采访提纲。';
    const state = await createProfileSave(repo, form, defaultSettings());
    const draft = await repo.loadDraft(state.saveId);
    assert.ok(draft);
    assert.equal(state.timeZone, international ? 'Asia/Tokyo' : 'Asia/Shanghai');
    const edition = await repo.readOfficialEdition(state.saveId);
    assert.equal(edition, international ? 'v3' : 'v2');
    return { state, draft, worldview: await loadMainWorldview(edition) };
  } finally { repo.close(); }
}

// Freeze a genuine failed Story draft in a V16-derived save, then change both live settings.
// The continuation must still see the old edition and the original player edit.
async function frozenContinuation(): Promise<NativeScenario> {
  const owner = 'native-legacy';
  const repo = await SaveRepository.open(owner, new IDBFactory());
  const initial = history(false);
  const legacy = migrateSave({ ...legacyMoneyFixture(initial.state), schemaVersion: 16 });
  const previous = localStorage.getItem(promptOverridesKey);
  const restore = () => previous === null ? localStorage.removeItem(promptOverridesKey)
    : localStorage.setItem(promptOverridesKey, previous);
  try {
    const entry = { state: legacy };
    await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    const { state, instance } = await repo.loadGame(legacy.saveId);
    assert.equal(await repo.readOfficialEdition(state.saveId), 'v2');
    const settings = defaultSettings();
    const pending = await repo.saveDraft(prepareStage('story', { ...initial, state }, settings), null);
    const overrides = { [officialIds[0]]: '旧档冻结的官方世界书覆盖。旧码头保留了河道图。' };
    localStorage.setItem(promptOverridesKey, JSON.stringify({ overrides }));
    const lease = await repo.prepareWorldview(pending, false);
    const writing = await captureStoryWriting(null, settings.prompts);
    const partial = '<thinking>按既有记录续写。</thinking>\n<正文>他把那枚蓝色钥匙放到桌上，抬头看见';
    const storyPartial = nextStoryPartial(pending, { code: 'output_limit' }, { text: partial, produced: true, writing }, false);
    const draft = await repo.saveDraft({ ...pending, storyPartial, draftRevision: pending.draftRevision + 1,
      failures: [{ stage: 'story', attempt: 1, storyRevision: pending.storyRevision, errorCode: 'output_limit', retryable: false }],
      stageStatus: { ...pending.stageStatus, story: 'failed' },
    }, pending.draftRevision, undefined, pending, lease);
    assert.ok(canContinueStory(draft, settings.prompts.minNarrativeChars));
    restore();
    await repo.setOfficialEdition(state.saveId, instance, 'v2', 'v3');
    const { worldview } = await repo.prepareWorldview(draft, true);
    assert.equal(worldview.edition ?? 'v2', 'v2');
    assert.deepEqual(worldview.officialOverrides, overrides);
    return { name: 'legacy-frozen-continue', stage: 'story', protocol: 'openai',
      input: { stage: 'story', state, draft, mode: draft.turnKind, settings, userInput: draft.userInput, worldview },
      options: { presetSelection: null, continuation: { partial: draft.storyPartial!.text } } };
  } finally {
    restore();
    repo.close();
    await withWorldbookLibrary(lib => lib.forgetWorldviews(legacy.saveId, owner));
  }
}

async function playerBook(main: boolean) {
  const id = main ? 'river-chart' : 'local-archive';
  const blank = await createBlankRelease(id, { newId: () => id });
  assert.ok(blank.ok);
  const revision = await reviseRelease(blank.release, {
    purpose: main ? 'main' : 'ordinary',
    add: [
      { entryId: 'always', constant: true, content: main ? '河道图常驻资料。' : '旧档案常驻资料。' },
      { entryId: 'key', keys: ['蓝色钥匙'], content: id + ' 蓝色钥匙触发资料。' },
      { entryId: 'off', constant: true, disabled: true, content: '停用的档案资料。' },
    ],
  }, { newId: () => id + '-r2' });
  assert.ok(revision.ok && revision.changed);
  return revision.release;
}

async function playerBooks() {
  const main = await playerBook(true);
  const ordinary = await playerBook(false);
  const opened = await WorldbookLibrary.open({ factory: new IDBFactory() });
  assert.ok(opened.ok);
  const { library } = opened;
  try {
    assert.ok((await library.setOfficial(officialIds[1], false)).ok);
    assert.ok((await library.install(main)).ok);
    assert.ok((await library.setEnabled(main.bookId, true)).ok);
    const worldview = await library.worldview('v2');
    assert.deepEqual(worldview.slots, [true, main.bookId]);
    // Keyword rules are resolved by the live library on dispatch, separately from the frozen main slots.
    const beforeCapture = async () => {
      await withWorldbookLibrary(async lib => {
        assert.ok((await lib.install(main)).ok);
        assert.ok((await lib.install(ordinary)).ok);
        assert.ok((await lib.setEnabled(ordinary.bookId, true)).ok);
      });
      return async () => withWorldbookLibrary(async lib => {
        for (const book of [main, ordinary]) assert.ok((await lib.deleteBook(book.bookId)).ok);
      });
    };
    return { worldview, beforeCapture };
  } finally { library.close(); }
}

export async function nativeExtensions(): Promise<NativeScenario[]> {
  const standard = await loadMainWorldview('v2');
  const cases: NativeScenario[] = [];
  const empty = () => organizationDomainFixture('exploration', 3, [], []);
  function add(name: string, stage: Stage, protocol: Protocol, turn: Turn, settings = defaultSettings(), worldview: MainWorldview = standard) {
    const state = GameStateSchema.parse(turn.state);
    const draft = prepareStage(stage, turn, settings);
    for (const key of ['entities', 'variables', 'world'] as const) {
      assert.equal(draft.stageStatus[key] === 'skipped', !settings.runtime[stageSwitch[key]]);
    }
    assert.equal(draft.stageStatus[stage], 'pending');
    const sample: NativeScenario = { name, stage, protocol, input: {
      stage, state, draft, settings, worldview, mode: draft.turnKind, userInput: stage === 'world' ? '' : draft.userInput,
    } };
    cases.push(sample);
    return sample;
  }

  add('all-organizations', 'entities', 'vertex', organizationDomainFixture('exploration', 3, organizationKinds, []));
  add('candidate-organizations', 'variables', 'gemini', organizationDomainFixture('exploration', 3, [], ['business', 'civil']));
  add('mixed-organizations', 'world', 'anthropic', organizationDomainFixture('exploration', 3,
    ['civil', 'business'], ['business', 'gang', 'gang']));

  const partner = regular(partnerAlbum({ diaryCount: 2 }), '去档案馆找沈知微。', '一分钟过去，他还在看学生的画。');
  for (const stage of ['story', 'entities', 'variables', 'world'] as const)
    add('partner-' + stage, stage, 'openai', partner);
  const family = householdFixture(2);
  family.npc['family-1'].onScene = false;
  add('household-world', 'world', 'deepseek', regular(family, '整理家庭计划。', '经过一分钟，林舟整理了计划。'));

  for (const template of ['faction', 'checkin', 'clown', 'red', 'doll', 'custom'] as const) {
    const turn = empty();
    const config = createSystemConfig(template);
    if (template === 'custom') Object.assign(config, { name: '江岸笔记', personality: '沉静', restrictions: '只收录亲历的见闻。' });
    turn.state.system = initializeSystem(config);
    const stage = template === 'red' || template === 'checkin' || template === 'custom' ? 'variables' : 'story';
    add('system-' + template, stage, stage === 'story' ? 'deepseek' : 'vertex', turn);
  }

  for (const international of [false, true]) {
    const city = await cityOpening(international);
    add(international ? 'tokyo-local' : 'shanghai-local', 'story', 'gemini', city, defaultSettings(), city.worldview);
  }

  // Exercise actual enabled requests. An omitted stage has no request to serialize.
  for (const [name, stage, useEntityStage, useVariableStage, useWorldStage] of [
    ['only-story', 'story', false, false, false],
    ['skip-entities', 'variables', false, true, true],
    ['skip-variables', 'world', true, false, true],
    ['skip-world', 'entities', true, true, false],
  ] as const) {
    const settings = defaultSettings();
    Object.assign(settings.runtime, { useEntityStage, useVariableStage, useWorldStage });
    add(name, stage, 'openai', empty(), settings);
  }

  add('short-memory', 'story', 'openai', history(false));
  add('layered-memory', 'story', 'openai', history(true));
  const retry = history(false);
  const regenerate = add('regenerate', 'story', 'openai', retry);
  regenerate.input.draft = retry.draft;
  const books = await playerBooks();
  add('player-worldbooks', 'story', 'openai', history(false), defaultSettings(), books.worldview).beforeCapture = books.beforeCapture;
  cases.push(await frozenContinuation());
  return cases;
}
