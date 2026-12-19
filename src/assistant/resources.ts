import { readPromptResource } from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';
import type { Knowledge } from './types';

export interface OfficialResource {
  text: string;
  offset: number;
  total: number;
  nextOffset?: number;
  source: string;
}

/** Only registered, original prompt material. Never evaluate a preset or read the player's overrides. */
export async function readOfficialResource(detail: Knowledge, offset = 0, limit?: number): Promise<OfficialResource | undefined> {
  if (!detail.id.startsWith('prompt:')) return;
  try {
    const id = detail.id.slice('prompt:'.length);
    const metadata = promptManifest.modules.find(item => item.id === id);
    if (!metadata) return;
    const source = 'prompts/' + metadata.path;
    if (!detail.sources.includes(source)) return;
    const characters = Array.from(await readPromptResource(id));
    const start = Math.max(0, Math.trunc(offset));
    const end = limit === undefined ? characters.length : Math.min(characters.length, start + Math.trunc(limit));
    if (!(start < end)) return;
    return {
      text: characters.slice(start, end).join(''), offset: start, total: characters.length,
      ...(end < characters.length && { nextOffset: end }), source,
    };
  } catch {
    // The game and other sources remain available if an official chunk cannot be loaded.
    return;
  }
}
