import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readSession } from '../assistant/session';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { globalOfficialIds, officialIds, type OfficialEdition } from '../domain/worldbook/mainWorldbook';
import { createBlankRelease, reviseRelease } from '../domain/worldbook/release';
import { readPromptResource } from '../prompts/loader';
import { promptOverridesKey } from '../prompts/overrides';
import { AiClient } from '../services/ai/client';
import { SaveRepository } from '../services/storage/saveRepository';
import { restoreWorldview, withWorldbookLibrary, worldviewDigest } from '../services/worldbook/mainWorldview';
import { defaultSettings } from '../ui/settings/model';
import { StoryStage } from '../workflows/storyStage';
import { VariableStage } from '../workflows/variableStage';
import { WorldStage } from '../workflows/worldStage';
import { talentAi, talentJson, talentStory } from './fixtures/talentAi';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { stageFixtureReply, variableReply } from './fixtures/variableReply';
import { worldDraft, worldNarrative, worldResult, worldState } from './fixtures/world';
import { snapshots } from './fixtures/worldviewFaults';

const saveId = 'save-a';
const partial = '<正文>他来到码头。';
const headers = ['# 《黑金王朝》世界观｜', '# 《黑金王朝》现代现实基本逻辑与地下社会生态｜'];
function checkBooks(text: string, edition: OfficialEdition, slots = [true, true]) {
  for (const [index, title] of headers.entries()) {
    for (const version of ['v2', 'v3']) {
      const marker = title + version.toUpperCase() + '.0';
      expect(text.split(marker).length - 1, marker).toBe(Number(version === edition && slots[index]));
    }
  }
}

// Inject at the transport boundary so the saved candidate, retry and commit paths run unchanged.
function stages(repo: SaveRepository) {
  const options = talentAi('openai');
  const runtime = options.settings.runtime;
  runtime.streamEntities = runtime.streamVariables = runtime.streamWorld = false;
  const calls: { model: string; text: string }[] = [];
  const faults: ('partial' | 'unavailable')[] = [];
  const client = new AiClient(async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { model: string; messages: { content: string }[] };
    calls.push({ model: body.model, text: body.messages.map(m => m.content).join('\n') });
    const fault = faults.shift();
    if (fault === 'unavailable') return new Response(null, { status: 503 });
    if (fault === 'partial') return Response.json({ choices: [{ message: { content: partial }, finish_reason: 'length' }] });
    switch (body.model) {
      case 'story': return talentJson('openai', talentStory(worldNarrative));
      case 'entities': return talentJson('openai', stageFixtureReply('entities', variableReply({ commands: [] })));
      case 'variables': return talentJson('openai', variableReply(worldDraft().variables!.result));
      case 'world': return talentJson('openai', JSON.stringify(worldResult()));
      default: throw Error('意外请求 ' + body.model);
    }
  });
  const story = new StoryStage(repo, client);
  const entities = new VariableStage(repo, client, undefined, 'entities');
  const variables = new VariableStage(repo, client);
  const world = new WorldStage(repo, client);
  return { options, calls, faults, story, entities, variables, world,
    dispose() { for (const stage of [story, entities, variables, world]) stage.dispose(); } };
}

let repo: SaveRepository, other: SaveRepository, run: ReturnType<typeof stages>;
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  repo = await SaveRepository.open('edition-turn');
  other = await SaveRepository.open('edition-turn');
  const state = await repo.create(worldState());
  await repo.saveDraft(createTurnDraft(saveId, state.revision, 'turn-a', 'opening', '去码头用餐'), null);
  run = stages(repo);
});
afterEach(() => {
  run.dispose();
  repo.close();
  other.close();
  vi.unstubAllGlobals();
});
async function input() {
  return { ...run.options, draft: (await repo.loadDraft(saveId))! };
}
const switchTo = (edition: OfficialEdition) =>
  other.setOfficialEdition(saveId, null, edition === 'v3' ? 'v2' : 'v3', edition);

it('059a1564 无版本字段的两本官方书快照沿用原资源字节、摘要及恢复路径', async () => {
  const original = { official: { 'worldbooks.heijin.worldview': true, 'worldbooks.heijin.modern_underworld': true }, books: [] };
  const hashes = await Promise.all(officialIds.map(async id => createHash('sha256').update(await readPromptResource(id)).digest('hex')));
  expect(hashes).toEqual([
    'e7df81630ac6a085ef46bae9daeb47bb316f0ccf0594e8b410969498b781b4b1',
    '6654a1c2aba68aef34789e4b9934130e81703c63a46688e7f9ad8252619b011f',
  ]);
  const digest = '22d1483c6b77a7c550fd2ca64a5a377f37afea2ee6a3c48f5665028da91a8725';
  const lease = await repo.prepareWorldview((await input()).draft, false);
  expect(lease.worldview).toStrictEqual(original);
  expect(lease.worldviewHash).toBe(digest);
  await snapshots('restore', [{ key: [saveId, lease.owner, lease.generation], value: original }]);
  await switchTo('v3');
  expect(await restoreWorldview(saveId, lease.owner, lease.generation, digest)).toStrictEqual(original);
  expect(await worldviewDigest((await repo.prepareWorldview((await input()).draft, false)).worldview)).not.toBe(digest);
});

it('跨标签切到全球版后，原版正文的三段下游、失败重试和结算仍使用旧来源，下一回合才切版', async () => {
  const story = await run.story.generate(await input());
  const source = await repo.prepareWorldview(story, true);
  await switchTo('v3');
  expect(await repo.loadDraft(saveId)).toEqual(story);
  await run.entities.generate(await input());
  run.faults.push('unavailable');
  await expect(run.variables.generate(await input())).rejects.toThrow();
  expect((await input()).draft.stageStatus.variables).toBe('failed');
  await run.variables.generate(await input());
  const ready = await run.world.generate(await input());
  const restored = await other.prepareWorldview(ready, true);
  expect(restored.generation).toBe(source.generation);
  expect(restored.worldviewHash).toBe(source.worldviewHash);
  const first = await repo.commitTurn(submission(ready));
  expect(first.state.journal[0].story.narrative).toBe(worldNarrative);
  expect(first.state.turnNumber).toBe(1);
  expect(run.calls.map(call => call.model)).toEqual(['story', 'entities', 'variables', 'variables', 'world']);
  for (const call of run.calls) checkBooks(call.text, 'v2');
  await run.story.generate(await input());
  expect(run.calls).toHaveLength(6);
  checkBooks(run.calls[5].text, 'v3');
  await switchTo('v2');
  const replay = await repo.commitTurn(submission(ready));
  expect(replay.replayed).toBe(true);
  expect(replay.state.journal).toEqual(first.state.journal);
  expect(await repo.readOfficialEdition(saveId)).toBe('v2');
});

it('全球版截断后切回原版，续写和续写重试保留旧来源，明确重写使用当前偏好', async () => {
  await switchTo('v3');
  run.faults.push('partial', 'unavailable');
  await expect(run.story.generate({ ...await input(), onFailureSaved() {} })).rejects.toMatchObject({ code: 'output_limit' });
  const interrupted = (await input()).draft;
  expect(interrupted.storyPartial?.text).toBe(partial);
  const lease = await repo.prepareWorldview(interrupted, true);
  await switchTo('v2');
  const { state, instance } = await repo.loadGame(saveId);
  const session = readSession({ scope: { saveId, createdAt: state.createdAt, instance }, repository: repo,
    settings: defaultSettings }, [], '核对当前官方世界书和冻结来源', []);
  const signal = new AbortController().signal;
  const list = await session.tools.find('worldbook_list')!.run({}, signal);
  expect(list.evidence.owner).toMatchObject({ saveId, revision: state.revision });
  expect(list.data).toMatchObject({ boundEdition: 'v2', books: officialIds.map(bookId => ({ bookId, edition: 'v2' })),
    frozenStory: { edition: 'v3', turnId: interrupted.turnId, activeOfficialResources: [...globalOfficialIds] } });
  const historical = await session.tools.find('worldbook_read')!.run({ source: 'official', bookId: officialIds[0], edition: 'v3' }, signal);
  expect(historical.data).toMatchObject({ bookId: globalOfficialIds[0], slotId: officialIds[0], edition: 'v3' });
  expect(await repo.loadDraft(saveId)).toEqual(interrupted);
  await expect(run.story.generate({ ...await input(), continuation: true, onFailureSaved() {} })).rejects.toThrow();
  const finished = await run.story.generate({ ...await input(), continuation: true });
  expect(finished.story?.narrative).toContain('他来到码头。');
  expect((await repo.prepareWorldview(finished, true)).generation).toBe(lease.generation);
  expect(run.calls).toHaveLength(3);
  for (const call of run.calls) checkBooks(call.text, 'v3');
  for (const call of run.calls.slice(1)) expect(call.text).toContain('【续写】');
  const replacement = await run.story.generate({ ...await input(), freshWorldview: true });
  expect(replacement.storyRevision).toBe(finished.storyRevision + 1);
  expect((await repo.prepareWorldview(replacement, true)).generation).not.toBe(lease.generation);
  await run.entities.generate(await input());
  expect(run.calls.map(call => call.model)).toEqual(['story', 'story', 'story', 'story', 'entities']);
  for (const call of run.calls.slice(3)) checkBooks(call.text, 'v2');
});

it('重写在途时另一标签切版，重写重试和发布仅沿用本次捕获，不改动原候选来源', async () => {
  const current = await run.story.generate(await input());
  const original = await repo.prepareWorldview(current, true);
  await switchTo('v3');
  const pending = await repo.prepareWorldview(current, false);
  expect(pending.worldview.edition).toBe('v3');
  await switchTo('v2');
  expect((await other.prepareWorldview(current, true)).generation).toBe(original.generation);
  await expect(other.prepareWorldview(current, false, null, pending)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  const retry = await repo.prepareWorldview(current, false, null, pending);
  expect(retry).toEqual(pending);
  const next = rerollStory(current, { ...current.story!, narrative: '重新出发，到达港口。' });
  const published = await repo.saveDraft(next, current.draftRevision, undefined, current, retry);
  expect((await other.prepareWorldview(published, true)).generation).toBe(pending.generation);
  await run.entities.generate(await input());
  checkBooks(run.calls[1].text, 'v3');
  expect(await repo.readOfficialEdition(saveId)).toBe('v2');
});

it('预设自动自愈找不到失败快照时不按新版重发，玩家仍可明确从头重写', async () => {
  run.faults.push('unavailable');
  await expect(run.story.generate({ ...await input(), onFailureSaved() {} })).rejects.toThrow();
  const failed = (await input()).draft;
  expect(failed.stageStatus.story).toBe('failed');
  expect(failed.storyPartial).toBeUndefined();
  await switchTo('v3');
  await snapshots('lose');
  await expect(run.story.generate({ ...await input(), presetRetry: true }))
    .rejects.toMatchObject({ details: { fieldPath: 'worldbook.unbound' } });
  expect(await repo.loadDraft(saveId)).toEqual(failed);
  expect(run.calls).toHaveLength(1);
  await run.story.generate({ ...await input(), freshWorldview: true });
  expect(run.calls).toHaveLength(2);
  checkBooks(run.calls[1].text, 'v3');
});

it('已有全球版快照的版本标记被篡改或整份丢失时禁止静默重绑，显式从头生成可以恢复', async () => {
  await switchTo('v3');
  const ready = await completeDraft(repo);
  await switchTo('v2');
  const rows = await snapshots('read');
  expect(rows).toHaveLength(1);
  expect(rows[0].value.edition).toBe('v3');
  delete rows[0].value.edition;
  await snapshots('restore', rows);
  await expect(run.world.generate(await input())).rejects.toMatchObject({ details: { fieldPath: 'worldbook.unbound' } });
  await snapshots('lose');
  await expect(repo.commitTurn(submission(ready))).rejects.toMatchObject({ details: { fieldPath: 'worldbook.unbound' } });
  expect(await repo.loadDraft(saveId)).toEqual(ready);
  expect((await repo.load(saveId)).turnNumber).toBe(0);
  expect(run.calls).toHaveLength(0);
  await run.story.generate({ ...await input(), freshWorldview: true });
  expect(run.calls).toHaveLength(1);
  checkBooks(run.calls[0].text, 'v2');
});

it('撤回恢复旧剧情时仍按最新主动选择生成，不沿用撤回前的回合快照', async () => {
  for (const action of ['第一回合', '第二回合']) {
    const draft = await completeDraft(repo, { variables: await elapsedVariables(repo, action, 60), narrative: action });
    await repo.commitTurn(submission(draft));
  }
  const game = await repo.loadGame(saveId);
  await switchTo('v3');
  const undone = await repo.undoTurn({ saveId, expectedRevision: game.state.revision, expectedDraft: game.draft, operationId: 'undo' });
  expect(undone.state.journal).toEqual(game.state.journal.slice(0, 1));
  expect(await repo.readOfficialEdition(saveId)).toBe('v3');
  await repo.bindTurnAction(undone.draft, '去码头', true, true);
  await run.story.generate(await input());
  checkBooks(run.calls[0].text, 'v3');
});

it('两个版本独立捕获本地文本和空覆盖，编辑另一版不会改写已选正文的官方书', async () => {
  const overrides = { [officialIds[0]]: '原版玩家修订', [globalOfficialIds[0]]: '全球版玩家修订', [globalOfficialIds[1]]: '' };
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === promptOverridesKey ? JSON.stringify({ overrides }) : null });
  await switchTo('v3');
  const selected = await run.story.generate(await input());
  const frozen = await repo.prepareWorldview(selected, true);
  expect(frozen.worldview.officialOverrides).toEqual({ [globalOfficialIds[0]]: '全球版玩家修订', [globalOfficialIds[1]]: '' });
  overrides[globalOfficialIds[0]] = '未采用的新内容';
  await switchTo('v2');
  await run.entities.generate(await input());
  for (const call of run.calls) {
    checkBooks(call.text, 'v3', [false, false]);
    expect(call.text).toContain('全球版玩家修订');
    expect(call.text).not.toContain('未采用的新内容');
    expect(call.text).not.toContain('原版玩家修订');
  }
  await run.story.generate({ ...await input(), freshWorldview: true });
  checkBooks(run.calls[2].text, 'v2', [false, true]);
  expect(run.calls[2].text).toContain('原版玩家修订');
  expect(run.calls[2].text).not.toContain('全球版玩家修订');
});

it('与全球版资源同 ID 的玩家书仍是替换槽位，单槽、双槽关闭不影响普通关键词触发', async () => {
  await withWorldbookLibrary(async lib => {
    for (const main of [true, false]) {
      const id = main ? globalOfficialIds[0] : 'port';
      const blank = await createBlankRelease(id, { newId: () => id });
      if (!blank.ok) throw Error('测试书创建失败');
      const revision = await reviseRelease(blank.release, { purpose: main ? 'main' : 'ordinary', add: [
        main ? { entryId: 'custom', constant: true, content: '玩家主书航运设定' }
          : { entryId: 'trigger', keys: ['码头'], content: '普通书沿岸资料' },
      ] });
      if (!revision.ok || !revision.changed) throw Error('测试书修订失败');
      expect((await lib.install(revision.release)).ok).toBe(true);
      expect((main ? await lib.setSlot(0, id) : await lib.setEnabled(id, true)).ok).toBe(true);
    }
    const original = await lib.worldview();
    expect(original.slots).toEqual([globalOfficialIds[0], true]);
    await run.story.generate(await input());
    await switchTo('v3');
    const global = await lib.worldview('v3');
    expect(global.slots).toEqual(original.slots);
    expect(global.books).toEqual(original.books);
    await run.story.generate({ ...await input(), freshWorldview: true });
    checkBooks(run.calls[0].text, 'v2', [false, true]);
    checkBooks(run.calls[1].text, 'v3', [false, true]);
    for (const call of run.calls) expect(call.text.split('玩家主书航运设定')).toHaveLength(2);
    expect(await lib.setSlot(0, null)).toEqual({ ok: true });
    await switchTo('v2');
    await run.story.generate({ ...await input(), freshWorldview: true });
    checkBooks(run.calls[2].text, 'v2', [false, true]);
    expect(await lib.setSlot(1, null)).toEqual({ ok: true });
    await switchTo('v3');
    await run.story.generate({ ...await input(), freshWorldview: true });
    checkBooks(run.calls[3].text, 'v3', [false, false]);
    expect(run.calls).toHaveLength(4);
    for (const call of run.calls.slice(2)) expect(call.text).not.toContain('玩家主书航运设定');
    for (const call of run.calls) expect(call.text.split('普通书沿岸资料')).toHaveLength(2);
    expect(await lib.setOfficial()).toEqual({ ok: true });
    await run.story.generate({ ...await input(), freshWorldview: true });
    checkBooks(run.calls[4].text, 'v3');
    expect((await lib.getRelease(globalOfficialIds[0], original.books[0].versionId, { verifyHash: true })).ok).toBe(true);
  });
});
