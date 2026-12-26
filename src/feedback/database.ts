import { feedbackSchema } from '../services/feedback/contract';
import type { SummaryKind } from '../domain/memories/configuration';
import type { FeedbackClassification, FeedbackPayload, FeedbackSource, FeedbackStatus, feedbackErrorStages } from '../services/feedback/contract';

type SqlValue = string | number | null;
interface Statement {
  bind(...values: SqlValue[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface FeedbackDatabase { prepare(sql: string): Statement }
interface Receipt { id: string; digest: string }
const minute = 60_000;
export const feedbackPerMinute = 30;

async function digest(text: string) {
  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(data)].map(value => value.toString(16).padStart(2, '0')).join('');
}

export async function insertFeedback(db: FeedbackDatabase, submissionId: string, feedback: FeedbackPayload) {
  const payload = JSON.stringify(feedback);
  const hash = await digest(payload);
  const id = crypto.randomUUID();
  // D1 timestamps the receipt in the write statement, so preparation time does not backdate an insert past a digest cutoff.
  const result = await db.prepare(`
    WITH receipt(now_ms) AS (SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER))
    INSERT INTO feedback (id, submission_id, digest, created_at, kind, category, payload)
    SELECT ?, ?, ?, now_ms, ?, ?, ? FROM receipt
    WHERE NOT EXISTS (SELECT 1 FROM feedback WHERE submission_id = ?)
      AND (SELECT count(*) FROM feedback WHERE created_at >= now_ms - ?) < ?
  `).bind(id, submissionId, hash, feedback.kind, feedback.kind === 'suggestion' ? feedback.category : null,
    payload, submissionId, minute, feedbackPerMinute).run();
  if (result.meta.changes === 1) return { kind: 'created' as const, id };
  const prior = await db.prepare('SELECT id, digest FROM feedback WHERE submission_id = ?')
    .bind(submissionId).first<Receipt>();
  if (prior?.digest === hash) return { kind: 'duplicate' as const, id: prior.id };
  return { kind: prior ? 'conflict' as const : 'limited' as const };
}

interface RecordRow { id: string; created_at: number; status: FeedbackStatus; note: string; payload: string }
export async function getFeedback(db: FeedbackDatabase, id: string) {
  const row = await db.prepare('SELECT id, created_at, status, note, payload FROM feedback WHERE id = ?').bind(id).first<RecordRow>();
  if (!row) return;
  return { ...row, payload: feedbackSchema.parse(JSON.parse(row.payload)) };
}
export async function updateFeedback(db: FeedbackDatabase, id: string, status: FeedbackStatus, note: string) {
  return (await db.prepare('UPDATE feedback SET status = ?, note = ? WHERE id = ?').bind(status, note, id).run()).meta.changes > 0;
}
export async function deleteFeedback(db: FeedbackDatabase, id: string) {
  return (await db.prepare('DELETE FROM feedback WHERE id = ?').bind(id).run()).meta.changes > 0;
}

export interface FeedbackFilters {
  q: string; type: string; model: string; code: string; stage?: keyof typeof feedbackErrorStages; memoryTask?: SummaryKind; order: 'newest' | 'oldest'; page: number;
  source?: FeedbackSource; classification?: FeedbackClassification; version?: string;
}
export interface ListRow {
  id: string; created_at: number; status: FeedbackStatus; kind: 'suggestion' | 'error';
  category: string | null; excerpt: string | null; source: FeedbackSource; version: string;
}
const sourceSql = "coalesce(json_extract(payload, '$.source'), 'manual')";
export const pageSize = 25;
export async function listFeedback(db: FeedbackDatabase, filter: FeedbackFilters) {
  const conditions: string[] = [];
  const params: SqlValue[] = [];
  if (filter.type === 'error') conditions.push("kind = 'error'");
  else if (filter.type) { conditions.push('category = ?'); params.push(filter.type); }
  if (filter.source) { conditions.push(`${sourceSql} = ?`); params.push(filter.source); }
  if (filter.version) { conditions.push("json_extract(payload, '$.version') = ?"); params.push(filter.version); }
  if (filter.q) {
    conditions.push("instr(lower(coalesce(json_extract(payload, '$.text'), '')), lower(?)) > 0");
    params.push(filter.q);
  }
  const logs = [];
  for (const [field, value] of [['model', filter.model], ['code', filter.code],
    ['stage', filter.stage], ['memory.task', filter.memoryTask], ['classification', filter.classification]] as const) {
    if (!value) continue;
    logs.push(`json_extract(value, '$.${field}') = ?`);
    params.push(value);
  }
  if (logs.length) conditions.push(`EXISTS (SELECT 1 FROM json_each(payload, '$.errors') WHERE ${logs.join(' AND ')})`);
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const order = filter.order === 'oldest' ? 'ASC' : 'DESC';
  const { results } = await db.prepare(`
    SELECT id, created_at, status, kind, category, substr(json_extract(payload, '$.text'), 1, 120) AS excerpt,
      ${sourceSql} AS source, json_extract(payload, '$.version') AS version
    FROM feedback ${where} ORDER BY created_at ${order}, id ${order} LIMIT ? OFFSET ?
  `).bind(...params, pageSize + 1, (filter.page - 1) * pageSize).all<ListRow>();
  return { rows: results.slice(0, pageSize), more: results.length > pageSize };
}

// Aggregate occurrences, not receipts. Legacy logs lack count/firstAt and represent a single occurrence.
async function frequentFaults(db: FeedbackDatabase) {
  const { results } = await db.prepare(`
    SELECT json_extract(payload, '$.version') AS version, json_extract(err.value, '$.stage') AS stage,
      json_extract(err.value, '$.code') AS code, json_extract(err.value, '$.classification') AS classification,
      json_extract(err.value, '$.protocol') AS protocol, json_extract(err.value, '$.httpStatus') AS httpStatus,
      json_extract(err.value, '$.domainRule') AS domainRule, json_extract(err.value, '$.storyRule') AS storyRule,
      json_extract(err.value, '$.diagnostic.openingTime.reason') AS timeRule,
      json_extract(err.value, '$.worldRule') AS worldRule, json_extract(err.value, '$.variableStep') AS variableStep,
      sum(coalesce(json_extract(err.value, '$.count'), 1)) AS occurrences,
      min(strftime('%Y-%m-%dT%H:%M:%fZ', coalesce(json_extract(err.value, '$.firstAt'), json_extract(err.value, '$.time')))) AS firstAt,
      max(strftime('%Y-%m-%dT%H:%M:%fZ', json_extract(err.value, '$.time'))) AS lastAt
    FROM feedback, json_each(payload, '$.errors') AS err
    GROUP BY version, stage, code, classification, protocol, httpStatus, domainRule, storyRule, timeRule, worldRule, variableStep
    ORDER BY occurrences DESC, lastAt DESC LIMIT 10
  `).all<{
    version: string; stage: keyof typeof feedbackErrorStages; code: string; classification: FeedbackClassification | null;
    protocol: string | null; httpStatus: number | null; domainRule: string | null;
    storyRule: string | null; timeRule: string | null; worldRule: string | null; variableStep: string | null;
    occurrences: number; firstAt: string; lastAt: string;
  }>();
  return results;
}

export async function feedbackOverview(db: FeedbackDatabase) {
  const counts = db.prepare('SELECT status, count(*) AS count FROM feedback GROUP BY status')
    .all<{ status: FeedbackStatus; count: number }>();
  const recent = listFeedback(db, { type: '', q: '', model: '', code: '', order: 'newest', page: 1 });
  // Scan the report JSON once for all four dimensions. Keep attachment text out of the projection.
  const stats = db.prepare(`
    WITH ranked AS (
      SELECT field.key AS dimension, field.value AS label, count(*) AS count,
        row_number() OVER (PARTITION BY field.key ORDER BY count(*) DESC, field.value ASC) AS rank
      FROM feedback, json_each(payload, '$.errors') AS err,
        json_each(json_extract(err.value, '$.code', '$.model', '$.stage', '$.memory.task')) AS field
      WHERE kind = 'error' AND field.value IS NOT NULL GROUP BY field.key, field.value
    )
    SELECT dimension, label, count FROM ranked WHERE rank <= 10 ORDER BY dimension, rank
  `).all<{ dimension: number; label: string; count: number }>();
  const [totals, newest, distribution, faults] = await Promise.all([counts, recent, stats, frequentFaults(db)]);
  const groups = [0, 1, 2, 3].map(index => distribution.results
    .filter(row => row.dimension === index).map(({ label, count }) => ({ label, count })));
  return { totals: totals.results, newest: newest.rows.slice(0, 5), groups, faults };
}
