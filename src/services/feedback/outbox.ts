import { z } from 'zod';
import { request, transaction } from '../storage/idb';
import { feedbackSubmissionSchema } from './contract';
import { incidentKey, previewIncidents, type Incident } from './incidents';

const minute = 60_000;
const ttl = 24 * 60 * minute;
const maxTasks = 24;
// No eviction within a live aggregate: dropping an older key would count replays again.
const maxOccurrences = 1_024;
const retryDelays = [minute, 5 * minute];

const taskSchema = z.strictObject({
  submission: feedbackSubmissionSchema,
  // Local only. Older tasks can recover at least the two endpoints from their report.
  timestamps: z.array(z.int()).max(maxOccurrences).optional(),
  attempts: z.int().min(0).max(retryDelays.length + 1),
  due: z.int().nonnegative(),
  expires: z.int().nonnegative(),
  closed: z.boolean(),
});
type Task = z.infer<typeof taskSchema>;
export type Result = { submissionId: string; retry: boolean };

function automaticIncident(task: Task) {
  const { feedback } = task.submission;
  if (feedback.kind !== 'error' || feedback.source !== 'automatic' || feedback.errors.length !== 1) return;
  // feedbackSubmissionSchema applied the stricter technical allowlist before this cast.
  return feedback.errors[0] as Incident;
}

function collect(tasks: Task[], incident: Incident, now: number) {
  const feedback = previewIncidents([incident]);
  feedback.source = 'automatic';
  const error = feedback.errors[0];
  const at = Date.parse(error.time);
  error.time = new Date(at).toISOString();
  const match = tasks.find(task => {
    const other = task.submission.feedback;
    return other.version === feedback.version && other.build === feedback.build
      && incidentKey(automaticIncident(task)!) === incidentKey(incident);
  });
  if (match) {
    // Never reuse an ID with changed contents after an attempt, even if its response was lost.
    if (match.attempts) return;
    const previous = automaticIncident(match)!;
    const times = match.timestamps ??= previous.firstAt
      ? [Date.parse(previous.firstAt), Date.parse(previous.time)] : [Date.parse(previous.time)];
    const count = previous.count ?? 1;
    if (count >= maxOccurrences || times.length >= maxOccurrences || times.includes(at)) return;
    times.push(at);
    previous.count = count + 1;
    previous.firstAt = new Date(Math.min(Date.parse(previous.firstAt ?? previous.time), at)).toISOString();
    if (at > Date.parse(previous.time)) previous.time = error.time;
    return;
  }
  if (tasks.length === maxTasks) return;
  // A capture always represents one event. Only this transaction can aggregate occurrences.
  delete error.count;
  delete error.firstAt;
  tasks.push({ submission: { submissionId: crypto.randomUUID(), feedback }, timestamps: [at], attempts: 0, closed: false,
    due: now + 1_500, expires: now + ttl });
}

function finish(task: Task, now: number, retry: boolean) {
  const delay = retryDelays[task.attempts - 1];
  if (retry && delay) {
    task.due = now + delay;
    return;
  }
  task.closed = true;
  const type = automaticIncident(task)!.classification;
  task.expires = now + (type === 'channel' || type === 'configuration' ? 360 : 30) * minute;
}

async function openOutbox() {
  const open = indexedDB.open('heijin.feedback-outbox', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('queue');
  const db = await request(open);
  db.onversionchange = () => db.close();
  return db;
}

// IDB read-write transactions serialize all tabs. Persist the claim before doing network I/O,
// so a tab crash can resume the identical submission after the lease, never a second report.
export async function advanceOutbox(grant: string, online: boolean, event?: Incident | Result) {
  const db = await openOutbox();
  try {
    return await transaction(db, ['queue'], 'readwrite', async tx => {
      const store = tx.objectStore('queue');
      const stored: unknown = await request(store.get(grant));
      const now = Date.now();
      const tasks: Task[] = [];
      if (Array.isArray(stored)) for (const raw of stored.slice(0, maxTasks)) {
        const item = taskSchema.safeParse(raw).data;
        if (!item || item.expires <= now || !automaticIncident(item)) continue;
        if (event && 'submissionId' in event && event.submissionId === item.submission.submissionId) {
          finish(item, now, event.retry);
        }
        if (!item.closed && item.attempts > retryDelays.length && item.due <= now) finish(item, now, false);
        tasks.push(item);
      }
      if (event && 'stage' in event) collect(tasks, event, now);
      const ready = tasks.filter(item => {
        if (item.closed) return false;
        const incident = automaticIncident(item)!;
        return incident.classification !== 'channel' || (incident.count ?? 1) >= 3;
      }).sort((a, b) => a.due - b.due);
      const next = ready[0];
      const claim = online && next?.due <= now ? next : undefined;
      if (claim) {
        delete claim.timestamps; // Claim freezes the payload; retries no longer aggregate.
        claim.attempts++;
        claim.due = now + 30_000; // Longer than the feedback transport deadline.
      }
      if (tasks.length) await request(store.put(tasks, grant));
      else if (stored !== undefined) await request(store.delete(grant));
      const wake = online && ready.length ? Math.min(...ready.map(item => item.due)) : undefined;
      return { submission: claim?.submission, wake };
    });
  } finally { db.close(); }
}

export async function clearOutbox(grant: string) {
  const db = await openOutbox();
  try {
    await transaction(db, ['queue'], 'readwrite', tx => request(tx.objectStore('queue').delete(grant)));
  } finally { db.close(); }
}
