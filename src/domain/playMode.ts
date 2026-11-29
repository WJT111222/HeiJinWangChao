import { z } from 'zod';
import { requireData } from './common';

export const PlayModeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('exploration') }),
  z.strictObject({ kind: z.literal('adventure'), cityWorldview: z.string().refine(text => text.trim().length > 0) }),
]);
type ModeOwner = { playMode?: z.infer<typeof PlayModeSchema> };
export function samePlayMode(current: ModeOwner, incoming: ModeOwner) {
  const before = current.playMode, after = incoming.playMode;
  return before?.kind === 'adventure'
    ? after?.kind === 'adventure' && before.cityWorldview === after.cityWorldview
    : after?.kind !== 'adventure';
}
export function assertPlayMode(current: ModeOwner, incoming: ModeOwner) {
  requireData(samePlayMode(current, incoming), 'PLAY_MODE_CONFLICT', '同一存档的游玩模式或已确认的城市世界观不一致，原存档已保留。');
}
