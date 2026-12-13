import { isInitialCompanion } from './npc/initialCompanions';
import { z } from 'zod';
import type { GameState } from './state';

export const scaleKeys = ['government', 'business', 'civil', 'gang', 'coreNpc', 'worldEvent'] as const;
export type ScaleKey = typeof scaleKeys[number];
export const scaleLabels: Record<ScaleKey, string> = {
  government: '官方势力', business: '商业势力', civil: '民间势力', gang: '地下势力',
  coreNpc: '初始核心 NPC', worldEvent: '初始世界事件',
};
// Missing keys leave the target to the model.
const scaleTarget = z.number().optional();
export const OpeningScaleSchema = z.object({
  government: scaleTarget, business: scaleTarget, civil: scaleTarget, gang: scaleTarget,
  coreNpc: scaleTarget, worldEvent: scaleTarget,
});
export type OpeningScale = z.infer<typeof OpeningScaleSchema>;

export const scaleCountingRule = '按不同正式 ID 计数。四类势力沿用组织 kind。coreNpc 只计 special 人物，排除玩家在创角配置的初始同伴，日常普通人物不计。worldEvent 只计至少有一名非主角行动者的城市主事件（eventKind=main），任务、子事件、个人日常与历史记录不计。';
export function openingPopulation(state: GameState): Record<ScaleKey, number> {
  const counts = { government: 0, business: 0, civil: 0, gang: 0, coreNpc: 0, worldEvent: 0 };
  for (const org of Object.values(state.organizations)) counts[org.kind]++;
  counts.coreNpc = Object.values(state.npc).filter(npc => npc.kind === 'special' && !isInitialCompanion(state, npc.id)).length;
  counts.worldEvent = Object.values(state.events).filter(event =>
    event.eventKind === 'main' && event.actorRefs.some(actor => actor.kind !== 'protagonist')).length;
  return counts;
}
