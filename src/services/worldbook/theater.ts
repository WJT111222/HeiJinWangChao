import type { TheaterRecord } from '../../domain/theater/record';
import { activeOfficialIds, officialIds, officialResources, type OfficialEdition } from '../../domain/worldbook/mainWorldbook';
import type { TheaterWorldbook } from '../../domain/worldbook/theater';
import { contextMessage } from '../../prompts/contextMessage';
import type { PlayerWorldbook } from '../../prompts/playerWorldbook';
import { AiError } from '../ai/errors';
import type { AiMessage } from '../ai/protocols';
import { officialTexts, prepareWorldbookRequest, settingText } from './injection';
import { withWorldbookLibrary } from './mainWorldview';

const scope = '仅作小说素材，世界观、人物和规则均可依本篇创作要求改写。';

export async function freezeTheaterWorldbook(edition?: OfficialEdition): Promise<TheaterWorldbook | undefined> {
  if (typeof indexedDB === 'undefined') return;
  // A blocked or outdated auxiliary database must not prevent novel creation.
  // Leave the snapshot absent, as for legacy works, rather than guessing slots.
  const capture = await withWorldbookLibrary(lib => lib.captureMainBooks(edition)).catch(error => {
    if (error instanceof AiError && error.code === 'storage') return undefined;
    throw error;
  });
  if (!capture) return;
  const { view, releases } = capture;
  const texts = await officialTexts(view);
  const ids = activeOfficialIds(view);
  return {
    ...view,
    officialOverrides: Object.fromEntries(ids.map((id, index) => [id, texts[index]])),
    books: view.books.map((book, index) => ({
      ...book,
      // Keep only the normalized trigger fields. No raw source file, extensions
      // or browser-side library pin is needed to restore a novel elsewhere.
      frozenKeywords: releases[index].entries
        .filter(entry => !entry.constant && !entry.disabled)
        .map(entry => ({ ...entry, sourceKey: null, sourceUid: null, inert: {}, extensions: {} })),
    })),
  };
}

function theaterFoundation(view: TheaterWorldbook): AiMessage | undefined {
  const slots = view.slots ?? officialIds.map(id => view.official[id]);
  const materials = slots.flatMap((slot, index) => {
    if (!slot) return [];
    if (slot === true) return [view.officialOverrides?.[officialResources(view.edition)[index]] ?? ''];
    return view.books.find(book => book.bookId === slot)?.entries.map(entry => entry.content) ?? [];
  });
  if (materials.length) return { role: 'user', content: contextMessage({ scope, materials }, 'MAIN_WORLDBOOK') };
}

function scanBackground(context: string) {
  // Match the author's strings (including escaped punctuation), not JSON keys.
  try { return settingText(JSON.parse(context.slice(context.indexOf('{'), context.lastIndexOf('}') + 1))); }
  catch { return context; }
}

export async function prepareTheaterWorldbook(
  record: TheaterRecord, action: 'initial' | 'continue' | 'reroll',
  messages: readonly AiMessage[], instruction?: string, signal?: AbortSignal,
): Promise<PlayerWorldbook | undefined> {
  const { context } = record.background;
  // Legacy works have no main-book snapshot. Scan today's ordinary library
  // without inventing a historical main book for an existing work.
  const view: TheaterWorldbook = record.background.worldbook ?? {
    official: { [officialIds[0]]: false, [officialIds[1]]: false },
    slots: [null, null], books: [],
  };
  const foundation = theaterFoundation(view);
  const continuing = action === 'continue';
  const recent = [continuing && instruction ? instruction + '\n' + record.theme : record.theme];
  if (continuing) recent.push(record.body);
  recent.push(scanBackground(context));
  try {
    const { playerWorldbook } = await prepareWorldbookRequest({
      channel: 'theater', view, messages, foundation, signal, output: record.config.route.maxOutputTokens,
      scan: {
        messages: recent, messageCount: continuing ? 3 : 1,
        trigger: continuing ? 'continue' : action === 'reroll' ? 'regenerate' : 'normal',
        seed: 'theater:' + record.id + ':' + record.revision + ':' + action,
      },
    });
    return { ...playerWorldbook, scope };
  } catch (error) {
    // A temporarily unavailable shelf must not remove the frozen foundation.
    if (error instanceof AiError && error.code === 'storage') return { foundation, scope };
    throw error;
  }
}
