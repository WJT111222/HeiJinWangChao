import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTurnDraft } from '../domain/drafts';
import { type GameState } from '../domain/state';
import { type SystemTemplateId } from '../domain/systemFlow/schema';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { game, gameTime } from './fixtures/game';

let repository: SaveRepository;
beforeEach(async () => { repository = await SaveRepository.open('systems', new IDBFactory()); });
afterEach(() => repository.close());

function systemSave(template: SystemTemplateId) {
  const state = game();
  const system = initializeSystem(createSystemConfig(template));
  system.tasks.push({ id: 'appointment', kind: 'normal', goal: '交付样货', condition: '货物签收',
    status: 'active', issuedAt: gameTime, deadline: gameTime, reward: { points: 3, deliveries: [] } });
  system.lastIssuedAt = gameTime;
  system.shop = { lastStockAt: gameTime, products: [
    { id: 'pen', name: '钢笔', description: '随身书写', price: 8, delivery: { kind: 'item', name: '钢笔', quantity: 1 } },
  ] };
  system.records.push({ id: 'record-1', at: gameTime, revision: state.revision, afterTurnNumber: state.turnNumber, kind: 'issued', text: '发布任务：交付样货', turnId: 'turn-first' });
  return { ...state, system };
}

it.each(['faction', 'checkin'] as const)('%s 系统随正式备份文件往返，任务、进货时钟、商品与记录完整，草稿按导入规则递增版本', async template => {
  const state = systemSave(template);
  await repository.create(state);
  await repository.saveDraft(createTurnDraft(state.saveId, state.revision, 'turn-next', 'regular', '去集合点'), null);
  const original = await repository.loadGame(state.saveId);
  const file = await serializeBackup(await repository.exportBackup([state.saveId]), 'systems');
  const [entry] = (await parseBackup(file)).entries;
  if (!entry.ok) throw new Error(entry.code);
  const restored = await SaveRepository.open('restored', new IDBFactory());
  try {
    await restored.importBackup(entry, (await restored.compareBackup(entry)).confirmation);
    const saved = await restored.loadGame(state.saveId);
    expect(saved.state.system).toEqual(state.system);
    expect(saved.draft).toEqual({ ...original.draft, draftRevision: original.draft!.draftRevision + 1 });
  } finally { restored.close(); }
});

it('无 system 的旧存档和旧备份不引入空系统字段', async () => {
  const state = game();
  await repository.create(state);
  const file = await serializeBackup(await repository.exportBackup([state.saveId]), 'legacy');
  const [entry] = (await parseBackup(file)).entries;
  if (!entry.ok) throw new Error(entry.code);
  const restored = await SaveRepository.open('restored', new IDBFactory());
  try {
    await restored.importBackup(entry, (await restored.compareBackup(entry)).confirmation);
    expect(await restored.load(state.saveId)).not.toHaveProperty('system');
  } finally { restored.close(); }
});

it.each([
  ['faction', 'checkin'], ['checkin', undefined], [undefined, 'faction'],
] as const)('同一存档的备份不能将 %s 替换为 %s，确认前即拒绝且保留草稿', async (from, to) => {
  const current = from ? systemSave(from) : game();
  await repository.create(current);
  await repository.saveDraft(createTurnDraft(current.saveId, current.revision, 'draft-locked', 'regular', '继续'), null);
  const before = await repository.loadGame(current.saveId);
  const incoming = to ? systemSave(to) : game();
  await expect(repository.compareBackup({ state: incoming })).rejects.toMatchObject({ code: 'SYSTEM_BINDING_CONFLICT' });
  expect(await repository.loadGame(current.saveId)).toEqual(before);
});

it('变量管理拒绝改绑、解绑、改积分；合法改动保留整个系统及原绑定', async () => {
  const state = systemSave('faction');
  await repository.create(state);
  const snapshot = await repository.loadVariableSnapshot(state.saveId);
  const noSystem: GameState = { ...state };
  delete noSystem.system;
  const edited = structuredClone(state);
  edited.system.stats.find(stat => stat.id === 'points')!.value++;
  for (const invalid of [noSystem, systemSave('checkin'), edited]) {
    await expect(repository.savePlayerVariables(snapshot, invalid)).rejects.toThrow(/只读|专用事务/u);
    expect(await repository.loadVariableSnapshot(state.saveId)).toEqual(snapshot);
  }
  const saved = await repository.savePlayerVariables(snapshot, { ...snapshot.state, weatherText: '小雨' });
  expect(saved.state.weatherText).toBe('小雨');
  expect(saved.state.system).toEqual(state.system);
});
