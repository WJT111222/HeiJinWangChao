import { OpeningScaleSchema } from './openingScale';
import { z } from 'zod';
import { requireData } from './common';
import { sameCustomTalent, type CustomTalent } from './protagonist/customTalent';
import { relationshipMode, type RelationshipMode } from './pureLove/schema';

export const PlayModeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('exploration') }),
  z.object({ kind: z.literal('adventure'), initialScale: OpeningScaleSchema.optional(), cityWorldview: z.string() }),
]);
type ModeOwner = { playMode?: z.infer<typeof PlayModeSchema> };
export function samePlayMode(current: ModeOwner, incoming: ModeOwner) {
  return (current.playMode?.kind ?? 'exploration') === (incoming.playMode?.kind ?? 'exploration');
}
export function assertPlayMode(current: ModeOwner, incoming: ModeOwner) {
  requireData(samePlayMode(current, incoming), 'PLAY_MODE_CONFLICT', '同一存档的游玩模式不一致，原存档已保留。');
}

type RelationshipModeOwner = { relationshipMode?: RelationshipMode };
export function assertSameRelationshipMode(current: RelationshipModeOwner, incoming: RelationshipModeOwner) {
  requireData(relationshipMode(current) === relationshipMode(incoming),
    'RELATIONSHIP_MODE_CONFLICT', '同一存档的情感模式不一致，原存档已保留。');
}

type BoundSave = ModeOwner & RelationshipModeOwner & {
  system?: { templateId: string };
  protagonist: { customTalent?: CustomTalent };
};
export function assertSaveBindings(current: BoundSave, incoming: BoundSave) {
  assertPlayMode(current, incoming);
  assertSameRelationshipMode(current, incoming);
  requireData(current.system?.templateId === incoming.system?.templateId,
    'SYSTEM_BINDING_CONFLICT', '同一存档的绑定系统不一致，原存档已保留。');
  requireData(sameCustomTalent(current.protagonist.customTalent, incoming.protagonist.customTalent),
    'TALENT_BINDING_CONFLICT', '自定义天赋与建档时的记录不一致，请选择同一份存档的备份或历史。原存档已保留。');
}
