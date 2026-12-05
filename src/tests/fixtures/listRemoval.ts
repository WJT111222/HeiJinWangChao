import type { SaveRepository } from '../../services/storage/saveRepository';
import { completeDraft, elapsedVariables, submission } from './turn';
import { recordPhone, schedulePhone } from '../../domain/phone';
import { setNpcImportance } from '../../domain/npc/profiles';
import { event, npc, purchase, task } from './game';
import { phoneGame } from './phone';

export function listRemovalGame(longLists = false) {
  const state = phoneGame();
  const shirt = purchase();
  if (shirt.type !== 'PurchaseItem') throw new Error('Invalid item fixture');
  state.items.shirt = shirt.item;
  state.items.spare = { ...shirt.item, id: 'spare', quantity: 3, questItem: true };
  state.protagonist.currentWear.topItemId = 'shirt';
  state.initialCompanionId = 'old';
  state.npc.core = { ...npc('core'), name: '沈言', phoneContact: { status: 'known' } };
  state.contactNpcIds.push('core');
  const peer = { kind: 'npc' as const, id: 'colleague' };
  const handoffAt = '2026-10-20T08:00:00+08:00';
  state.tasks.delivery = { ...task('delivery'), actorRef: peer, linkedEventId: 'handoff', goal: '交接上衣', startAt: handoffAt, dueAt: handoffAt };
  state.events.handoff = { ...event('handoff'), actorRefs: [peer], linkedTaskIds: ['delivery'], sourceTurnIds: ['evening'], startAt: handoffAt, estimatedEndAt: handoffAt };
  state.journal[0].relatedActorRefs = [peer];
  state.journal[0].story.variableGuide.push({ group: 'items', subjectHint: 'spare', observedFact: '交接时收下备用上衣。' });
  state.npc.colleague.memories.push({
    id: 'handoff-memory', text: '许舟记下了交接上衣的约定。', sourceTurnIds: ['evening'],
    affectedEntityRefs: [peer], visibility: 'npc_private', knowledgeSource: '亲历', createdAtGameTime: state.worldClock,
  });
  state.npc.colleague.onScene = false;
  state.npc.colleague.phoneContact = { status: 'known', note: '交换的工作号码' };
  schedulePhone(state, { messageId: 'waiting-letter', npcId: 'colleague', dueAt: '2027-01-01T08:00:00+08:00', text: '尚未送达的私聊约定' }, 'evening');
  recordPhone(state, 'colleague', { messageId: 'old-message', text: '历史消息：上衣已送到', sender: 'npc', medium: 'text' }, 'evening', false);
  if (longLists) {
    for (let index = 0; index < 48; index++) {
      const itemId = 'stock-' + index, npcId = 'peer-' + index;
      state.items[itemId] = { ...shirt.item, id: itemId, name: '备用上衣 ' + index };
      state.npc[npcId] = { ...npc(npcId), name: '测试联系人 ' + index, phoneContact: { status: 'known' } };
    }
  }
  return setNpcImportance(state, 'core', state.npc.core.identityKey, 'special');
}


// The browser and repository tests create genuine turn receipts and undo snapshots.
export async function commitListRemovalTurn(repo: SaveRepository) {
  const live = await repo.loadGame('save-a');
  await repo.bindTurnAction(live.draft!, '继续日常', true, true, true, live.instance);
  const draft = await completeDraft(repo, {
    variables: await elapsedVariables(repo, '继续日常', 60),
    world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] },
  });
  return repo.commitTurn(submission(draft, ''), live.instance);
}
