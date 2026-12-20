import { z } from 'zod';
import { CountSchema, GameTimeSchema } from './common';
import { isCustomCityId, openingCity, openingCityIdentity } from './openingCity';
import type { GameState } from './state';

const text = z.string().min(1);
const response = z.strictObject({
  author: text,
  text,
  at: GameTimeSchema,
  region: text,
  likes: CountSchema,
  replyTo: text.optional(),
  byAuthor: z.boolean(),
});
const comment = response.extend({ replies: response.array().default([]) });
export const BookPost = z.strictObject({
  author: text,
  title: text,
  subtitle: text,
  body: text,
  tags: text.array().default([]),
  at: GameTimeSchema,
  location: text,
  likes: CountSchema,
  saves: CountSchema,
  comments: comment.array().default([]),
});
export type BookPost = z.infer<typeof BookPost>;
export interface BookSource {
  id: string;
  key: string;
  seedId: string;
  title: string;
  summary: string;
  related: boolean;
  at: string;
}

export function bookRefreshScope(state: GameState, instance: string | null) {
  return {
    saveId: state.saveId,
    instance,
    worldClock: state.worldClock,
    version: JSON.stringify([
      state.createdAt, instance, state.revision, state.npcManagementRevision ?? 0, state.worldClock,
    ]),
  };
}

export function bookCity(state: GameState) {
  const seen = new Set<string>();
  let place = state.locations[state.protagonist.locationId];
  let area: string | undefined;
  while (place && place.id !== 'china' && !seen.has(place.id)) {
    if (place.timeZone || openingCity(place.id) || isCustomCityId(place.id)) return place.name;
    seen.add(place.id);
    area = place.name;
    if (!place.parentId) break;
    place = state.locations[place.parentId];
  }
  return openingCityIdentity(state)?.name ?? (seen.size > 1 ? area : undefined);
}

export function bookSources(state: GameState, instance: string | null) {
  const topics = state.phone.topics
    .filter(t => Date.parse(t.expiresAt) > Date.parse(state.worldClock))
    .reverse()
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map(({ id, title, summary, related, at, expiresAt, eventId, eventVersion }): BookSource => ({
      id,
      seedId: id,
      title,
      summary,
      related,
      at,
      // Keep the existing topic key for cached posts, likes and phone read markers.
      key: JSON.stringify([
        state.saveId, state.createdAt, instance, 'topic', id,
        [expiresAt, eventId, eventVersion], title, summary, at, related,
      ]),
    }));
  return { topics };
}
