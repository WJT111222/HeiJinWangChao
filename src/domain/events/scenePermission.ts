import { storyEventNarrations } from './narration';
import type { TurnDraft } from '../drafts';
import { requireData } from '../common';
import type { GameState } from '../state';
import type { WorldEvent } from './schema';
import { isSceneEntryReceipt, SceneEventStateSchema } from './schema';
import { fingerprint } from '../commands';

type SceneState = GameState;

/** Variables现场权限：只读正式现场与整批合法投影，不从正文或组织归属推断在场。 */
export function validateSceneEventUpdate(before: SceneState, after: SceneState, event: WorldEvent, turnId: string, story?:TurnDraft['story']) {
  const original = before.events[event.id];

  const presentNpc = (id: string) => before.npc[id]?.onScene === true || after.npc[id]?.onScene === true;
  const participants = (original ?? event).actorRefs;
  const sceneRelated = participants.some(ref =>
    ref.kind === 'protagonist' ? ref.id === before.protagonist.id : ref.kind === 'npc' && presentNpc(ref.id),
  );
  // 一名现场人物不能替混入的纯场外人物授予Variables权限。
  const allNpcsPresent = participants.every(ref => ref.kind !== 'npc' || presentNpc(ref.id));
  if (!original) {
    requireData(sceneRelated && allNpcsPresent && !event.protagonistEntry && !event.protagonistKnowledge &&
      !event.continuation && !event.eventKind && !event.predecessorEventIds && !event.entryIntent &&
      event.sourceTurnIds.length === 1 && event.sourceTurnIds[0] === turnId,
    'SCENE_PERMISSION', '新建现场事件仅能记录本回合现场参与者及事实');
    return;
  }
  const entry=original.protagonistEntry, actual=after.events[event.id]?.protagonistEntry;
  const intervention=original.eventKind==='sub' && entry && actual?.id===entry.id && actual.handledTurnId===turnId
    && isSceneEntryReceipt(actual.status);
  const authored=story && storyEventNarrations(before,story).some(g=>g.eventNarration?.mode==='enter' && g.eventNarration.eventId===event.id);
  if (original.entryIntent === 'decision' && (entry?.status === 'pending' || entry?.status === 'presented')) {
    const responded = entry.status === 'presented' && (authored || (actual?.id === entry.id
      && actual.handledTurnId === turnId && actual.status !== 'presented' && actual.status !== 'pending'));
    requireData(responded, 'STAGE_ENTRY', '抉择入场等待主角回应，事件暂不推进');
  }
  requireData((sceneRelated && allNpcsPresent) || intervention || authored, 'SCENE_PERMISSION', '变量只能更新与主角或本幕在场人物相关的现场事件');
  const mutable = new Set<string>([...SceneEventStateSchema.keyof().options, 'sourceTurnIds']);
  const fixed = (value: WorldEvent) => Object.fromEntries(Object.entries(value).filter(([key]) => !mutable.has(key)));
  requireData(fingerprint(fixed(original)) === fingerprint(fixed(event)), 'SCENE_PERMISSION', '变量不能修改事件规划、影响或关联字段');
  const sources = [...new Set([...original.sourceTurnIds, turnId])];
  requireData(fingerprint(event.sourceTurnIds) === fingerprint(sources), 'SCENE_PERMISSION', '现场来源只能由程序保留旧来源并追加本回合');
}
