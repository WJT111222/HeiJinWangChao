import { OpeningScaleSchema } from './openingScale';
import { z } from 'zod';
import { requireData } from './common';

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
