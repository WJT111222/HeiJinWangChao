import { DataError } from '../../domain/common';
import { createTalentId, type CustomTalent } from '../../domain/protagonist/customTalent';
import { talentContext } from '../../prompts/talentContext';
import { readDocument, writeDocument } from '../../services/local/documents';
import { readBackupFile, serializeBackup } from '../../services/storage/backup';
import { SaveRepository } from '../../services/storage/saveRepository';
import { talentLibrary } from '../../services/storage/talentLibrary';
import { CreationDraftSchema, CreationSchema, createProfileSave, creationKey } from '../../ui/creation/model';
import { applyOpeningPack, OpeningPackStore } from '../../ui/creation/openingPacks';
import { defaultSettings } from '../../ui/settings/model';
import { initialCompanionCreation } from './initialCompanions';
import { completeDraft, elapsedVariables, submission } from './turn';

export function originalTalent(): CustomTalent {
  return {
    id: createTalentId(), name: '观微', coreDomain: '商业谈判与细节观察', mechanismName: '账外之音',
    introduction: '你能辨认合同中的细小差异。\n\nYou notice what changed.',
    mechanism: '比对两版合同，找出可能影响定价的细节。',
    longTermImpact: '逐渐赢得长期合作伙伴的信任。', boundary: '只能观察手头的材料。',
  };
}

async function withRepo<T>(run: (repo: SaveRepository) => Promise<T>) {
  const repo = await SaveRepository.open();
  try { return await run(repo); }
  finally { repo.close(); }
}

// 甲、创角草稿和开局包保存初稿，乙从库中重读修改后的版本。删除后两档只能使用各自的快照。
export async function createPair() {
  const original = originalTalent();
  const edited = { ...original, name: '听潮', mechanismName: '弦外之音', mechanism: '从访谈记录中发现分歧。' };
  await talentLibrary.save(original);
  const settings = defaultSettings();
  const form = { ...initialCompanionCreation(0), customTalent: (await talentLibrary.list())[0] };
  await withRepo(async repo => {
    await createProfileSave(repo, form, settings);
    writeDocument(localStorage, creationKey, CreationSchema, { ...form, saveId: 'unfinished' });
    new OpeningPackStore(localStorage).save('旧版观微', form);
    await talentLibrary.save(edited, original);
    await createProfileSave(repo, { ...form, saveId: 'save-b', customTalent: (await talentLibrary.list())[0] }, settings);
    await talentLibrary.remove(edited);
  });
  return { original, edited };
}

export function readDocuments() {
  const draft = readDocument(localStorage, creationKey, CreationDraftSchema);
  const pack = new OpeningPackStore(localStorage).list().packs[0];
  return { draft: draft?.customTalent, pack: applyOpeningPack(pack).customTalent };
}

export async function readPair() {
  return withRepo(async repo => {
    const read = async (id: string) => {
      const { state, draft } = await repo.loadGame(id);
      return {
        custom: state.protagonist.customTalent,
        story: talentContext(state.protagonist.talentId, 'story', state.protagonist.customTalent)?.definition,
        official: Object.hasOwn(state.protagonist, 'talentId'),
        turn: state.turnNumber, draft: draft?.turnKind,
      };
    };
    return { library: await talentLibrary.list(), a: await read('save-a'), b: await read('save-b') };
  });
}

export async function restoreTimeline() {
  return withRepo(async repo => {
    const advance = async () => {
      const draft = await completeDraft(repo, {
        narrative: '经过一分钟，林舟核对了两份合同。', summary: '核对合同',
        variables: await elapsedVariables(repo, '经过一分钟', 60),
        world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] },
      });
      return repo.commitTurn(submission(draft, ''));
    };
    const opening = await advance();
    await repo.bindTurnAction(opening.draft, '继续比对', true, true);
    const next = await advance();
    const bookmark = await repo.history.create('save-a', '核对完毕');
    const undo = await repo.undoTurn({
      saveId: 'save-a', expectedRevision: next.state.revision, expectedDraft: next.draft, operationId: 'undo-talent',
    });
    const preview = await repo.history.preview('save-a', { kind: 'manual', id: bookmark.id });
    const restored = await repo.history.restore(preview.confirmation, '带上合同去谈判', true, true);
    return [opening, next, undo, preview, restored].map(({ state }) => ({
      talent: state.protagonist.customTalent, turn: state.turnNumber,
    }));
  });
}

export async function portablePair() {
  return withRepo(async repo => serializeBackup(await repo.exportBackup(['save-a', 'save-b']), 'test'));
}

export async function importPair(text: string) {
  return withRepo(async repo => {
    const before = { library: await talentLibrary.list(), saves: await repo.list() };
    const backup = await readBackupFile(new File([text], 'talents.heijin.json', { type: 'application/json' }));
    for (const entry of backup.entries) {
      if (!entry.ok) throw new Error(entry.code);
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    }
    return { before, checksum: backup.checksum, count: backup.entries.length };
  });
}

export function conflictingBackup() {
  return withRepo(async repo => {
    // 保持天赋 ID 不变，只换掉机制并重新计算备份校验和，确认冲突来自建档绑定。
    const [entry] = await repo.exportBackup(['save-a']);
    const talent = entry.state.protagonist.customTalent;
    if (!talent) throw new Error('导出的存档缺少天赋');
    entry.state.protagonist.customTalent = { ...talent, mechanism: '导入时被替换的机制' };
    const altered = (await readBackupFile(new Blob([await serializeBackup([entry], 'test')]))).entries[0];
    if (!altered.ok) throw new Error(altered.code);
    try { return (await repo.compareBackup(altered)).kind; }
    catch (error) { if (error instanceof DataError) return error.code; throw error; }
  });
}
