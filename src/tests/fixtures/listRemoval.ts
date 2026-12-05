import { recordPhone } from '../../domain/phone';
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
  state.tasks.delivery = { ...task('delivery'), actorRef: peer, linkedEventId: 'handoff', goal: '交接上衣' };
  state.events.handoff = { ...event('handoff'), actorRefs: [peer], linkedTaskIds: ['delivery'], sourceTurnIds: ['evening'] };
  state.journal[0].relatedActorRefs = [peer];
  state.journal[0].story.variableGuide.push({ group: 'items', subjectHint: 'spare', observedFact: '交接时收下备用上衣。' });
  state.npc.colleague.memories.push({
    id: 'handoff-memory', text: '许舟记下了交接上衣的约定。', sourceTurnIds: ['evening'],
    affectedEntityRefs: [peer], visibility: 'npc_private', knowledgeSource: '亲历', createdAtGameTime: state.worldClock,
  });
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
