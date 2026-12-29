import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import { createTurnDraft } from '../domain/drafts';
import { parseCompression, planCompression } from '../domain/memories/compression';
import { parseNpcSummary, planNpcSummary } from '../domain/memories/npcMemory';
import { SaveRepository } from '../services/storage/saveRepository';
import { compressionState } from './fixtures/compression';
import { npcMemoryState, npcSummaryOutput } from './fixtures/npcMemory';
import { partnerAlbum } from './fixtures/partnerAlbum';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

async function tabs(withDiary = false) {
  const factory = new IDBFactory();
  const reader = await SaveRepository.open('memory-tabs', factory);
  const writer = await SaveRepository.open('memory-tabs', factory);
  onTestFinished(() => { reader.close(); writer.close(); });

  const history = compressionState();
  const state = withDiary ? partnerAlbum({ diaryCount: 20 }) : history;
  state.npc['npc-a'] = npcMemoryState().npc['npc-a'];
  if (withDiary) {
    state.memories.short = history.memories.short;
    for (const entries of [state.memories.short, state.npc['npc-a'].memories]) {
      entries.forEach((entry, i) => {
        entry.sourceTurnIds = [state.journal[i].turnId];
        entry.createdAtGameTime = state.journal[i].scene!.worldClock;
      });
    }
  }
  const id = state.saveId;
  const backup = { state, draft: createTurnDraft(id, state.revision, 'next', 'regular', '') };
  await reader.importBackup(backup, (await reader.compareBackup(backup)).confirmation);
  const base = await reader.loadVariableSnapshot(id);

  // 两种请求均沿用另一连接操作之前捕获的来源及时间线。
  const context = await reader.loadMemoryContext(id);
  const batch = planCompression(context.state)!;
  const output = parseCompression(JSON.stringify({ summary: '旧约定', importantEvents: ['保管钥匙。'] }), batch, 'short-summary');
  const npcBatch = planNpcSummary(context.state, 'npc-a')!;
  const summaries = parseNpcSummary(JSON.stringify(npcSummaryOutput(npcBatch)), npcBatch, 'npc-summary');
  return { reader, writer, id, base, lineage: context.lineage, batch, output, npcBatch, summaries };
}

it.each(['同档覆盖', '玩家变量', '人物管理', '删除人物'])('%s后正式修订号未变，两个旧批次仍须按时间线拒绝', async change => {
  const { reader, writer, id, base, lineage, batch, output, npcBatch, summaries } = await tabs();
  if (change === '同档覆盖') {
    const [backup] = await writer.exportBackup([id]);
    await writer.importBackup(backup, (await writer.compareBackup(backup)).confirmation, { overwrite: true });
    const replaced = await writer.loadGame(id);
    expect(replaced.instance).toBeDefined();
    expect(replaced.instance).not.toBe(base.instance);
    expect(replaced.state).toStrictEqual(base.state);
  } else if (change === '玩家变量') {
    const edited = await writer.savePlayerVariables(base, { ...base.state, title: '另一标签改名' });
    expect(edited.state.title).toBe('另一标签改名');
  } else if (change === '人物管理') {
    const promoted = await writer.setNpcImportance({
      saveId: id, expectedInstance: base.instance, expectedRevision: base.state.revision, expectedManagementRevision: 0,
      expectedDraftRevision: base.draft!.draftRevision, expectedTurnId: base.draft!.turnId, operationId: 'promote',
      npcId: 'npc-a', identityKey: base.state.npc['npc-a'].identityKey, choice: 'special',
    });
    expect(promoted.state.npc['npc-a'].importancePreference).toBe('special');
  } else {
    const removed = await writer.removeListEntry(base, { kind: 'npc', id: 'npc-a' });
    expect(removed.state.npc).not.toHaveProperty('npc-a');
  }
  const live = await writer.loadMemoryContext(id);
  expect(live.state.revision).toBe(base.state.revision);
  expect(live.lineage.epoch).not.toBe(lineage.epoch);
  const before = await writer.exportRaw(id);
  const stale = { code: 'MEMORY_TIMELINE_CHANGED' };
  await expect(reader.checkMemoryLineage(lineage)).rejects.toMatchObject(stale);
  await expect(reader.saveMemoryCompression(batch, output, lineage)).rejects.toMatchObject(stale);
  await expect(reader.saveNpcSummary(npcBatch, summaries, lineage)).rejects.toMatchObject(stale);
  if (change === '删除人物') {
    // 当时间线匹配时仍独立检查人物身份。
    await expect(reader.saveNpcSummary(npcBatch, summaries, live.lineage)).rejects.toMatchObject({ code: 'NPC_MEMORY_CONFLICT' });
  }
  expect(await reader.exportRaw(id)).toStrictEqual(before);
});

it.each(['正式回合', '日记归档及开关'])('%s不改变时间线，两连接写回各自批次必须保留最新数据', async change => {
  const { reader, writer, id, base, lineage, batch, output, npcBatch, summaries } = await tabs(change === '日记归档及开关');
  if (change === '正式回合') {
    await writer.bindTurnAction(base.draft!, '继续日常生活', true, true);
    const draft = await completeDraft(writer, { variables: await elapsedVariables(writer, '继续日常生活', 60) });
    const committed = await writer.commitTurn(submission(draft, ''), base.instance);
    expect(committed.state.revision).toBe(base.state.revision + 1);
  } else {
    const queued = await writer.diaries.manual(id, base.instance!);
    const task = await writer.diaries.claim(queued!);
    expect(await writer.diaries.complete(task!, '另一标签归档的日记。')).toBe(true);
    await writer.diaries.setAutomatic(id, base.instance!, false);
  }
  await expect(reader.checkMemoryLineage(lineage)).resolves.toBeUndefined();
  const latest = await writer.load(id);
  if (change === '日记归档及开关') {
    expect(latest.pureLove!.diaries.at(-1)?.body).toBe('另一标签归档的日记。');
    expect(latest.pureLove!.autoDiary).toBe(false);
  }
  const before = await writer.exportRaw(id);
  await Promise.all([
    reader.saveMemoryCompression(batch, output, lineage),
    writer.saveNpcSummary(npcBatch, summaries, lineage),
  ]);
  const expected = { ...latest, memories: {
    ...latest.memories, short: latest.memories.short.slice(batch.entries.length), medium: [output],
    npcSummaries: { 'npc-a': summaries },
  } };
  expect(await reader.load(id)).toStrictEqual(expected);
  expect(await reader.exportRaw(id)).toStrictEqual({
    ...before, records: { ...before.records, saves: [{ key: id, value: expected }] },
  });
});
