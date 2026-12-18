import { GameStateSchema } from '../../domain/state';
import { appendGroup, type GroupExchange } from '../../domain/phoneGroup';
import { organizations } from './game';
import { listRemovalGame } from './listRemoval';

export function npcRemovalGame(saveId = 'save-a') {
  const state = listRemovalGame();
  state.saveId = saveId;
  state.npc.old.onScene = false;
  const id = 'colleague', name = state.npc[id].name, ref = { kind: 'npc', id } as const;
  const time = state.worldClock;
  const org = {
    ...organizations[3], id: 'business', name: '交接公司', keyNpcIds: [id],
    leadership: [{ position: '经理', publicName: name, npcId: id }],
    departments: [{ id: 'front', name: '前台', duty: '处理交接', headPublicName: name, headNpcId: id }],
    members: [{ npcId: id, position: '经理', departmentId: 'front' }],
  };
  state.organizations[org.id] = org;
  state.timeline.push({ id: 'departure-record', title: '许舟完成交接', summary: '保留的历史正文。', knowledgeKind: 'established',
    sourceText: '许舟亲口说明', sourceRef: ref, actorRefs: [ref], relatedEntryIds: [], recordedAt: time, sourceTurnId: 'evening' });
  state.retiredEvents.retired = { id: 'retired', status: 'resolved', retiredAt: time, sourceTurnIds: [], linkedTaskIds: [],
    predecessorEventIds: [], detail: { title: '许舟交接', startAt: time, actorRefs: [ref], visibility: 'known',
      impact: 'minor', resolutionText: '许舟此前完成了交接。' } };
  state.items.spare.ownerRef = ref;
  state.economy.otherAssets.shop = { currencyId: 'CNY', id: 'shop', name: '旧工坊', kind: 'other', category: '经营权',
    ownerRef: ref, estimatedValue: 50000, source: '历史记录', statusText: '仍保留', details: '原场地' };
  state.memories.long.push({ id: 'long-colleague', text: '许舟过去的事。', sourceTurnIds: ['evening'],
    affectedEntityRefs: [ref], visibility: 'player_known', createdAtGameTime: time });
  state.memories.npcSummaries[id] = [{ ...state.memories.long[0], id: 'summarized-colleague', visibility: 'npc_private' }];
  const core = state.npc.core;
  if (core.kind !== 'special') throw new Error('Expected special NPC');
  core.relationshipNetwork = [{ name, relationship: '同事', description: '合作过。', npcId: id }];
  core.memories.push({ ...state.npc[id].memories[0], id: 'another-remembers',
    affectedEntityRefs: [ref, { kind: 'npc', id: 'core' }] });

  const groupId = '00000000-0000-4000-8000-000000000701';
  const row: GroupExchange = { kind: 'group', id: groupId, groupId, at: time, baseTurnId: 'evening',
    action: { type: 'create', name: '交接群', category: '工作', invitees: [id, 'old'] },
    audience: [id, 'old'], outcomes: [{ npcId: id, status: 'joined' }, { npcId: 'old', status: 'joined' }] };
  state.phone.groups = {};
  appendGroup(state.phone.groups, row, 'evening', state.npc);
  appendGroup(state.phone.groups, { ...row, id: '00000000-0000-4000-8000-000000000702',
    action: { type: 'message', text: '有空再联系' }, outcomes: [{ npcId: id, status: 'replied', text: ' 我记下了。 ' }] }, 'evening', state.npc);
  state.phone.moments = [{ id: 'colleague-post', author: { kind: 'npc', id }, at: time, text: '许舟的历史动态',
    npcLikes: [id], npcComments: [{ npcId: id, at: time, text: '许舟的历史评论' }] }];
  return GameStateSchema.parse(state);
}
