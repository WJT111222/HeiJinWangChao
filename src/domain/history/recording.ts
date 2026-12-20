import type { TimelineEntry } from '../events/schema';
import type { GameState } from '../state';
import type { HistoryTime } from './time';

// Bare Z is already in old saves as an instant on the fixed +08 calendar.
// Keep new UTC inputs unambiguous without changing any other part of the stamp.
function explicitUtc(at: string, previous?: string) {
  return at === previous ? at : at.replace(/Z$/, '+00:00');
}

function setTimeOffsets(time: HistoryTime, previous?: HistoryTime) {
  if (time.precision === 'instant') {
    time.at = explicitUtc(time.at, previous?.precision === 'instant' ? previous.at : undefined);
  } else if (time.precision === 'range') {
    const range = previous?.precision === 'range' ? previous : undefined;
    setTimeOffsets(time.from, range?.from);
    setTimeOffsets(time.to, range?.to);
  }
}

/** Only on a private copy of a new or edited row in a save with a confirmed zone. */
export function setNewHistoryOffsets(entry: TimelineEntry, previous?: TimelineEntry) {
  entry.recordedAt = explicitUtc(entry.recordedAt, previous?.recordedAt);
  if (entry.occurredAt) entry.occurredAt = explicitUtc(entry.occurredAt, previous?.occurredAt);
  if (entry.chronicle) {
    setTimeOffsets(entry.chronicle.time, previous?.chronicle?.time);
    if (entry.chronicle.endTime) setTimeOffsets(entry.chronicle.endTime, previous?.chronicle?.endTime);
  }
}

export function appendHistory(state: GameState, entry: TimelineEntry) {
  // Nested times may still belong to a command used to calculate a replay receipt.
  if (state.timeZone) {
    entry = structuredClone(entry);
    setNewHistoryOffsets(entry);
  }
  state.timeline.push(entry);
}
