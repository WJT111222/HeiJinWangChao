import { commitCommands } from '../../domain/commands';
import { createTurnDraft } from '../../domain/drafts';
import { canContinueStory, nextStoryPartial } from '../../domain/storyContinuation';
import { createSystemConfig, initializeSystem } from '../../domain/systemFlow/templates';
import { prepareVariableProjection } from '../../domain/turnProjection';
import { officialIds, officialResources } from '../../domain/worldbook/mainWorldbook';
import { createBlankRelease, reviseRelease } from '../../domain/worldbook/release';
import { captureStoryWriting } from '../../presets/library';
import { captureAssistantPreferences } from '../../presets/tavern/hostState';
import { readPromptResource } from '../../prompts/loader';
import { savePromptOverrides } from '../../prompts/overrides';
import { migrateSave } from '../../services/storage/migrations';
import { SaveRepository } from '../../services/storage/saveRepository';
import type { WorldbookLibrary } from '../../services/storage/worldbookLibrary';
import { parsePartialVariables } from '../../services/validation/partialOutputs';
import { arrival, departure, travelReply } from './globalTravel';
import { householdFixture } from './harem';
import { legacyMoneyFixture } from './legacyMoney';
import type { LiteraryCase } from './literaryRequestScenarios';
import { partnerAlbum } from './partnerAlbum';
import type { talentPromptInput } from './talentPrompt';
import { worldDraft } from './world';

type Input = ReturnType<typeof talentPromptInput>;
type Source = { id: string; text: string };

async function playerBooks(library: WorldbookLibrary, edition: LiteraryCase['edition']) {
  const id = officialResources(edition)[0];
  savePromptOverrides({ [id]: await readPromptResource(id) + '\n合成局部覆盖：档案馆周三开门。' });
  if (!(await library.setOfficial(officialIds[1], false)).ok) throw Error('Main slot');
  const sources: Source[] = [];
  for (const purpose of ['main', 'ordinary'] as const) {
    const blank = await createBlankRelease(purpose, { newId: () => purpose });
    if (!blank.ok) throw Error(purpose);
    const add = [
      { entryId: 'always', constant: true, content: purpose + ' 常驻河道资料。' },
      { entryId: 'key', keys: ['物流'], content: purpose + ' 物流触发资料。' },
      { entryId: 'disabled', constant: true, disabled: true, content: purpose + ' 已停用资料。' },
    ];
    const revision = await reviseRelease(blank.release, { purpose, add }, { newId: () => purpose + '-r2' });
    if (!revision.ok || !revision.changed || !(await library.install(revision.release)).ok ||
        !(await library.setEnabled(revision.release.bookId, true)).ok) throw Error('Install ' + purpose);
    for (const entry of add) sources.push({ id: purpose + '/' + entry.entryId, text: entry.content });
  }
  return sources;
}

// Persist an interrupted Story on a migrated save. Reload after both live controls have changed.
async function freeze(input: Input) {
  const repo = await SaveRepository.open('literary-v16');
  try {
    const entry = { state: migrateSave({ ...legacyMoneyFixture(input.state), schemaVersion: 16 }) };
    await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    const { state, instance } = await repo.loadGame(entry.state.saveId);
    const pending = await repo.saveDraft(createTurnDraft(state.saveId, state.revision, 'legacy', 'regular', input.userInput), null);
    const text = '<thinking>按既有记录续写。</thinking>\n<正文>他把那枚蓝色钥匙放到桌上，抬头看见';
    const book = '旧档冻结的码头档案。';
    savePromptOverrides({ [officialIds[0]]: book });
    const lease = await repo.prepareWorldview(pending, false);
    const writing = await captureStoryWriting(captureAssistantPreferences(), input.settings.prompts);
    const storyPartial = nextStoryPartial(pending, { code: 'output_limit' }, { text, produced: true, writing }, false);
    await repo.saveDraft({ ...pending, storyPartial, draftRevision: pending.draftRevision + 1,
      failures: [{ stage: 'story', attempt: 1, storyRevision: pending.storyRevision, errorCode: 'output_limit', retryable: false }],
      stageStatus: { ...pending.stageStatus, story: 'failed' },
    }, pending.draftRevision, undefined, pending, lease);
    savePromptOverrides({ [officialIds[0]]: '未冻结的覆盖。' });
    await repo.setOfficialEdition(state.saveId, instance, 'v2', 'v3');
    const draft = await repo.loadDraft(state.saveId);
    if (!draft || !canContinueStory(draft, input.settings.prompts.minNarrativeChars)) throw Error('Continuation lost');
    const { worldview } = await repo.prepareWorldview(draft, true);
    if ((worldview.edition ?? 'v2') !== 'v2' || worldview.officialOverrides?.[officialIds[0]] !== book) throw Error('Freeze failed');
    Object.assign(input, { state, draft, worldview });
    return { partial: text };
  } finally { repo.close(); }
}

export async function applyContext(input: Input, sample: LiteraryCase, library: WorldbookLibrary) {
  const { name, edition, kind } = sample;
  if (sample.love) input.state = partnerAlbum({ diaryCount: 2 });
  if (name === 'household') input.state = householdFixture(2);
  if (name === 'cat217-menu') input.oracleNote = '合成纸条217，远处的汽笛。';
  if (name.startsWith('layered-')) {
    input.settings.memory.immediateWindowSize = 16;
    input.historyActions = {};
    for (const [i, turn] of input.state.journal.entries()) {
      const layer = i < 4 ? 'long' : i < 12 ? 'medium' : 'short';
      input.historyActions[turn.turnId] = '核对运单第' + i + '页。';
      turn.story.summary = '合成摘要第' + i + '页。';
      turn.story.narrative = '合成旧文第' + i + '页。\n' + '河水穿过桥洞，远处传来轮船的汽笛声。'.repeat(42);
      if (sample.preset === 'meowssiah-219') turn.story.narrative = '<game>' + turn.story.narrative + '</game>';
      input.state.memories[layer].push({ id: 'note-' + i, sourceTurnIds: [turn.turnId],
        createdAtGameTime: input.state.worldClock, visibility: 'player_known', affectedEntityRefs: [], text: layer + turn.story.summary });
    }
  }
  if (name.startsWith('system-')) {
    const config = createSystemConfig(name === 'system-custom' ? 'custom' : 'faction');
    if (name === 'system-custom') Object.assign(config, { name: '江岸笔记', personality: '沉静', restrictions: '只收录亲历的见闻。' });
    input.state.system = initializeSystem(config);
  }
  if (name === 'after-arrival') {
    const state = input.state;
    state.worldClock = departure;
    state.timeZone = 'Asia/Shanghai';
    state.locations.la = { id: 'la', name: '洛杉矶' };
    const draft = { ...worldDraft(false), baseSaveRevision: state.revision };
    const result = await parsePartialVariables(travelReply(arrival, 'la'), state, draft);
    input.state = commitCommands(state, draft.turnId, state.revision, prepareVariableProjection(state, draft, result.commands).commands);
    if (input.state.timeZone !== arrival.timeZone || input.state.worldClock !== arrival.at) throw Error('Arrival');
  }
  const { state, mode, userInput } = input;
  state.playMode = kind === 'adventure' ? { kind, cityWorldview: '虚构港城' } : { kind };
  if (name === 'city-blueprint')
    state.playMode = { kind: 'adventure', cityWorldview: '虚构港城，南岸为船厂，北岸为物流中心。', initialScale: { government: 1, gang: 0 } };
  input.draft = createTurnDraft(state.saveId, state.revision, 'wire', mode, userInput);
  const player = name.startsWith('books-') ? await playerBooks(library, edition) : [];
  input.worldview = await library.worldview(edition);
  const continuation = name === 'legacy-frozen' ? await freeze(input) : undefined;
  return { player, continuation };
}
