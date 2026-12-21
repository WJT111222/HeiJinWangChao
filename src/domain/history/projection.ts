import type { TimelineEntry } from '../events/schema';
import { compareHistoryTime, historyTimeKey, historyTimeLabel, historyYear } from './time';
import type { Chronicle } from './schema';
export type ChronicleEntry = TimelineEntry & { chronicle: Chronicle };
export interface HistorySlot { key: string; label: string; year?: number; entries: ChronicleEntry[] }
export const historyPageSize = 12;
const byId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
function entryTime(entry: TimelineEntry) {
  return entry.chronicle?.time ?? (entry.occurredAt ? { precision: 'instant' as const, at: entry.occurredAt }
    : { precision: 'unknown' as const, text: entry.occurredTimeText ?? '' });
}
export function compareHistoryEntries(a: TimelineEntry, b: TimelineEntry) {
  return compareHistoryTime(entryTime(a), entryTime(b))
    || Date.parse(a.recordedAt) - Date.parse(b.recordedAt) || byId(a.id, b.id);
}
export function historyProjection(timeline: readonly TimelineEntry[]) {
  const ordered = timeline.filter((entry): entry is ChronicleEntry => Boolean(entry.chronicle)).sort(compareHistoryEntries);
  const slots: HistorySlot[] = [], groups = new Map<string, HistorySlot>();
  for (const entry of ordered) {
    const time = entry.chronicle.time;
    // Unknown dates share a slot only for the same explicitly identified milestone, not all undated facts.
    const key = time.precision === 'unknown' ? `unknown:${entry.chronicle.milestoneId}` : historyTimeKey(time);
    let slot = groups.get(key);
    if (!slot) {
      slot = { key, label: historyTimeLabel(time), year: historyYear(time), entries: [] };
      groups.set(key, slot); slots.push(slot);
    }
    slot.entries.push(entry);
  }
  return { slots, records: timeline.filter(entry => !entry.chronicle).sort(compareHistoryEntries) };
}
