import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { DomainCommandSchema } from '../domain/commands';
import { createTurnDraft } from '../domain/drafts';
import { removeListEntry } from '../domain/listRemoval';
import { locationRemovalReason } from '../domain/locationRemoval';
import { GameStateSchema } from '../domain/state';
import { SystemTaskProposalSchema } from '../domain/systemFlow/schema';
import { SaveRepository } from '../services/storage/saveRepository';
import { commitListRemovalTurn } from './fixtures/listRemoval';
import { locationRemovalGame } from './fixtures/locationRemoval';

const target = (id: string) => ({ kind: 'location', id } as const);

it('删除普通地点，并把直接下级和现行结构化引用移到上级', () => {
  const state = locationRemovalGame();
  const withoutStop = removeListEntry(state, target('unused-stop'));
  expect(withoutStop.locations['unused-stop']).toBeUndefined();
  expect(withoutStop.locations.yard).toEqual(state.locations.yard);

  const next = removeListEntry(withoutStop, target('yard'));
  expect(next.locations.yard).toBeUndefined();
  expect(next.locations['yard-room'].parentId).toBe('chongqing');
  expect(next.npc.old.locationId).toBe('chongqing');
  expect(next.npc.colleague.usualLocations).toEqual([
    { locationId: 'village', role: 'home', knownToProtagonist: true },
    { locationId: 'chongqing', role: 'work', knownToProtagonist: false },
  ]);
  expect(next.events.other.locationId).toBe('chongqing');
  expect(next.events.visit.continuation).toMatchObject({ entry: { locationId: 'chongqing' } });
  expect(next.retiredEvents['old-event'].detail?.locationId).toBe('chongqing');
  expect(next.tasks.delivery.locationId).toBe('chongqing');
  expect(next.timeline[0]).toEqual({ ...state.timeline[0], locationId: 'chongqing' });
  expect(next.items.shirt.locationId).toBe('chongqing');
  expect(next.economy.vehicles.car.locationId).toBe('chongqing');
  expect(Object.values(next.organizations)[0].protagonistKnown?.[0].locationId).toBe('chongqing');
  expect(next.nearbyAssessment).toBeUndefined();
  expect(next.journal).toEqual(state.journal);
  expect(GameStateSchema.parse(next)).toEqual(next);
});

it('删除根地点后清除引用，保留房贷、事件文字、历史场景及终态签到', () => {
  const state = locationRemovalGame();
  const next = removeListEntry(state, target('village'));
  expect(next.locations.village).toBeUndefined();
  expect(next.locations['village-room'].parentId).toBeUndefined();
  expect(next.npc.colleague.locationId).toBeUndefined();
  expect(next.npc.colleague.onScene).toBe(false);
  expect(next.npc.colleague.usualLocations).toEqual([state.npc.colleague.usualLocations![1]]);
  expect(next.npc.colleague.memories).toEqual(state.npc.colleague.memories);
  expect(next.economy.properties.flat.locationId).toBeUndefined();
  expect(next.economy.properties.flat.mortgageDebtId).toBe('mortgage');
  expect(next.economy.debts).toEqual(state.economy.debts);
  expect(next.events.visit).toEqual({ ...state.events.visit, locationId: undefined, locationText: '郊外（旧村）' });
  expect(next.events.other.protagonistEntry?.locationId).toBeUndefined();
  expect(next.events.other.locationText).toBe('旧村');
  expect(next.journal[0].story).toEqual(state.journal[0].story);
  expect(next.journal[0].scene).toEqual({ worldClock: state.journal[0].scene!.worldClock,
    locationAtTurn: { id: 'village', name: '旧村' } });
  const checkin = next.system!.tasks.find(row => row.id === 'old-checkin')!;
  expect(checkin.status).toBe('completed');
  expect(checkin.locationId).toBeUndefined();
  const product = next.system!.shop.products.find(row => row.id === 'garage')!;
  expect(product.delivery).not.toHaveProperty('locationId');
  expect(GameStateSchema.parse(next)).toEqual(next);
  expect(SystemTaskProposalSchema.safeParse({ id: 'new-checkin', kind: checkin.kind,
    goal: checkin.goal, condition: checkin.condition, startsAt: checkin.startsAt,
    deadline: checkin.deadline, reward: checkin.reward }).success).toBe(false);
  expect(DomainCommandSchema.safeParse({ type: 'AcquireAsset', commandId: 'new-property',
    evidence: '登记房产', asset: next.economy.properties.flat }).success).toBe(false);
});

it('保护主角及祖先、进行中的系统任务与排队入场，并拒绝回合期间的直接删除', () => {
  const state = locationRemovalGame();
  for (const [id, reason] of [
    ['study', '主角当前所在地点'], ['chongqing', '上级地点'], ['checkin-hall', '待结算操作'],
  ]) {
    expect(locationRemovalReason(state, id)).toContain(reason);
    expect(() => removeListEntry(state, target(id))).toThrow(reason);
  }
  state.events.other.protagonistEntry = { id: 'entry-pending', sourceTurnId: 'evening',
    queuedAt: state.worldClock, status: 'pending', channel: '通知', cue: '待处理', locationId: 'yard' };
  expect(() => removeListEntry(state, target('yard'))).toThrow('待结算操作');
  const busy = createTurnDraft(state.saveId, state.revision, 'busy-location-turn', 'regular', '继续');
  expect(() => removeListEntry(state, target('unused-stop'), busy)).toThrow('当前回合');
});

it('事务校验最新版本并可重载、结算、比较历史和逐次撤回删除', async () => {
  const factory = new IDBFactory();
  let repo = await SaveRepository.open('location-removal', factory);
  const state = locationRemovalGame();
  try {
    const backup = { state, draft: createTurnDraft(state.saveId, state.revision, 'map-start', 'regular', '') };
    await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
    await commitListRemovalTurn(repo);
    const before = await repo.loadGame(state.saveId);
    await expect(repo.removeListEntry(before, target('chongqing'))).rejects.toMatchObject({ code: 'LOCATION_REMOVAL' });
    await expect(repo.removeListEntry(before, target('checkin-hall'))).rejects.toMatchObject({ code: 'LOCATION_REMOVAL' });
    const moved = await repo.removeListEntry(before, target('yard'));
    await expect(repo.removeListEntry(before, target('village'))).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    const deleted = await repo.removeListEntry(moved, target('village'));
    expect(await repo.turnComparison(deleted.state)).toEqual({ available: true, before: state });
    repo.close();
    repo = await SaveRepository.open('location-removal', factory);
    expect(await repo.loadGame(state.saveId)).toEqual(deleted);
    await commitListRemovalTurn(repo);
    async function undo() {
      const live = await repo.loadGame(state.saveId);
      return (await repo.undoTurn({ saveId: state.saveId, expectedRevision: live.state.revision,
        expectedDraft: live.draft, operationId: crypto.randomUUID() })).state;
    }
    expect((await undo()).locations).toEqual(deleted.state.locations);
    const restored = await undo();
    for (const key of ['locations', 'npc', 'items', 'economy', 'organizations', 'events', 'retiredEvents',
      'tasks', 'timeline', 'journal', 'system', 'nearbyAssessment'] as const) expect(restored[key], key).toEqual(state[key]);
  } finally { repo.close(); }
});
