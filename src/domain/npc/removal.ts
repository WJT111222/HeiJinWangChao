import { isInitialCompanion } from './initialCompanions';
import { requireData, type ActorRef } from '../common';
import type { TurnDraft } from '../drafts';
import { participants } from '../phoneChat';
import type { GameState } from '../state';
import { isProtagonistOnly } from '../systemFlow/publicity';
import { cancelUnassignedTask } from './lifecycle';

export function npcRemovalReason(state: GameState, id: string, draft?: TurnDraft, { playerEdit = false } = {}) {
  const person = state.npc[id];
  if (!person) return '此人物档案已不存在。';
  if (!playerEdit && person.onScene) return '人物当前在场，离场后才能删除。';
  if (!playerEdit && isInitialCompanion(state, id)) return '创角同伴不可删除。';
  if (state.system?.specialFeatures.doll?.npcId === id || (!playerEdit && isProtagonistOnly(person)))
    return '系统绑定人物不可删除。';
  // 已归档的关系段落、日记和子女仍指向原人物，不能清理引用或改绑同名人物。
  const love = state.pureLove;
  if (love && (Object.values(love.segments).some(segment => segment.npcId === id)
    || love.children.some(child => child.parentNpcId === id || child.childNpcId === id)))
    return '此人物仍关联存档记录，无法删除。';

  const activeSystemTask = state.system?.tasks.some(task => task.status === 'active'
    && (task.npcId === id || task.participantNpcIds?.includes(id)));
  const pendingChat = draft?.phonePending?.some(row => participants(row).includes(id));
  const pendingMoment = draft?.momentPending?.some(row => 'momentId' in row && state.phone.moments?.some(post =>
    post.id === row.momentId && post.author.kind === 'npc' && post.author.id === id));
  if (activeSystemTask || pendingChat || pendingMoment) return '此人物涉及待结算操作，请先完成或取消相关操作。';
}

export function detachNpcReferences(state: GameState, id: string, draft?: TurnDraft, { playerEdit = false } = {}) {
  const reason = npcRemovalReason(state, id, draft, { playerEdit });
  requireData(!reason, 'NPC_REMOVAL', reason ?? '');
  const { name, memories, knownInformation } = state.npc[id];
  const keptActor = (ref: ActorRef) => ref.kind !== 'npc' || ref.id !== id;
  const keptId = (value: string) => value !== id;
  const detachMemory = (memory: { affectedEntityRefs: ActorRef[] }) => {
    memory.affectedEntityRefs = memory.affectedEntityRefs.filter(keptActor);
  };

  state.contactNpcIds = state.contactNpcIds.filter(keptId);
  const thread = state.phone.threads[id];
  if (thread) (state.phone.formerDirectThreads ??= []).push({ name, createdAt: thread.createdAt,
    createdTurnId: thread.createdTurnId, messages: thread.messages });
  delete state.phone.threads[id];
  state.phone.scheduled = state.phone.scheduled.filter(message => message.npcId !== id);
  for (const group of Object.values(state.phone.groups ?? {})) {
    group.members = group.members.filter(keptId);
    for (const row of group.history) {
      if (!row.audience.includes(id)) continue;
      row.detached = true;
      row.audience = row.audience.filter(keptId);
      if ('invitees' in row.action) row.action.invitees = row.action.invitees.filter(keptId);
      for (const reply of row.outcomes)
        if (reply.npcId === id && reply.status === 'replied') (row.formerReplies ??= []).push({ name, text: reply.text });
      row.outcomes = row.outcomes.filter(reply => reply.npcId !== id);
    }
  }
  for (const post of state.phone.moments ?? []) {
    if (post.author.kind === 'npc' && post.author.id === id) post.author = { kind: 'formerNpc', name };
    post.npcLikes = post.npcLikes.filter(keptId);
    post.npcComments = post.npcComments.map(comment => {
      if (!('npcId' in comment) || comment.npcId !== id) return comment;
      const { npcId: _id, ...remaining } = comment;
      void _id;
      return { ...remaining, formerName: name };
    });
  }

  for (const org of Object.values(state.organizations)) {
    org.keyNpcIds = org.keyNpcIds.filter(keptId);
    for (const leader of org.leadership ?? []) if (leader.npcId === id) delete leader.npcId;
    for (const department of org.departments ?? []) if (department.headNpcId === id) delete department.headNpcId;
    if (org.members) org.members = org.members.filter(member => member.npcId !== id);
  }
  for (const task of Object.values(state.tasks)) {
    if (!task.actorRef || keptActor(task.actorRef)) continue;
    delete task.actorRef;
    cancelUnassignedTask(task);
  }
  for (const event of Object.values(state.events)) event.actorRefs = event.actorRefs.filter(keptActor);
  for (const event of Object.values(state.retiredEvents))
    if (event.detail) event.detail.actorRefs = event.detail.actorRefs.filter(keptActor);
  for (const entry of state.timeline) {
    if (entry.sourceRef && !keptActor(entry.sourceRef)) delete entry.sourceRef;
    entry.actorRefs = entry.actorRefs.filter(keptActor);
  }
  for (const entry of state.journal) entry.relatedActorRefs = entry.relatedActorRefs.filter(keptActor);

  for (const record of [
    ...Object.values(state.items), ...Object.values(state.economy.vehicles),
    ...Object.values(state.economy.properties), ...Object.values(state.economy.otherAssets),
  ]) if (record.ownerRef && !keptActor(record.ownerRef)) delete record.ownerRef;

  const harem = state.harem;
  const member = harem?.members[id];
  const pairs = harem?.pairs.filter(row => row.leftNpcId === id || row.rightNpcId === id) ?? [];
  const children = harem?.children.filter(row => row.parentNpcId === id || row.childNpcId === id) ?? [];
  const notes: { text: string; turnId: string; at: string; visibility: 'player_known' | 'internal' }[] = [];
  const record = ({ reason, turnId, at }: { reason: string; turnId: string; at: string },
    visibility: 'player_known' | 'internal' = 'player_known') => notes.push({ text: reason, turnId, at, visibility });
  for (const change of member?.changes ?? []) record(change);
  if (member?.plan) record(member.plan, member.plan.visibility);
  if (member?.pregnancy) record(member.pregnancy, member.pregnancy.visibility);
  for (const row of pairs) {
    record({ ...row, reason: row.relationship }, row.visibility);
    record(row, row.visibility);
  }
  for (const child of children) {
    record(child, child.corrections ? 'internal' : child.visibility);
    for (const correction of child.corrections ?? []) record(correction, child.visibility === 'internal' ? 'internal' : correction.visibility);
    if (child.disclosure) record(child.disclosure, child.visibility);
  }
  const oldSummaries = state.memories.npcSummaries[id] ?? [];
  if (memories.length || oldSummaries.length || knownInformation.length || notes.length) {
    const summaries = oldSummaries.map(({ npcProvenance, ...memory }) => {
      void npcProvenance;
      return memory;
    });
    (state.memories.formerNpcMemories ??= []).push({ name, memories, summaries, knownInformation,
      ...(notes.length ? { relationshipNotes: notes } : {}) });
  }
  delete state.memories.npcSummaries[id];
  delete state.dormantNpcProfiles?.[id];
  delete state.npc[id];
  if (state.initialCompanionId === id) delete state.initialCompanionId;
  if (state.initialCompanionProfiles && Object.hasOwn(state.initialCompanionProfiles, id)) {
    delete state.initialCompanionProfiles[id];
    if (!Object.keys(state.initialCompanionProfiles).length) delete state.initialCompanionProfiles;
  }
  for (const person of [
    ...Object.values(state.npc).flatMap(person => person.kind === 'special' ? [person] : []),
    ...Object.values(state.dormantNpcProfiles ?? {}).map(archive => archive.profile),
  ]) {
    for (const relation of person.relationshipNetwork ?? []) if (relation.npcId === id) delete relation.npcId;
  }
  for (const entry of [
    ...state.memories.short, ...state.memories.medium, ...state.memories.long,
    ...Object.values(state.memories.npcSummaries).flat(),
    ...Object.values(state.npc).flatMap(person => person.memories),
    ...(state.memories.formerNpcMemories ?? []).flatMap(archive => [...archive.memories, ...archive.summaries]),
  ]) detachMemory(entry);

  if (harem) {
    delete harem.members[id];
    harem.pairs = harem.pairs.filter(row => !pairs.includes(row));
    harem.children = harem.children.filter(row => !children.includes(row));
  }
  if (state.system) {
    delete state.system.sourceProgress?.affinity?.[id];
    for (const task of state.system.tasks) {
      if (task.npcId === id) delete task.npcId;
      if (task.participantNpcIds) task.participantNpcIds = task.participantNpcIds.filter(keptId);
    }
  }
}
