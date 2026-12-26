import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { FeedbackDatabase } from '../../feedback/database';

// Run the Worker queries and real feedback migrations in an isolated SQLite database.
export function localFeedbackDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  const d1BindCounts: number[] = [];
  sqlite.exec(readFileSync(new URL('../../../migrations/feedback/0001_feedback.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../../../migrations/feedback/0002_feedback_digest.sql', import.meta.url), 'utf8'));
  const db: FeedbackDatabase = { prepare(sql) {
    const statement = sqlite.prepare(sql);
    function bind(...args: Parameters<ReturnType<FeedbackDatabase['prepare']>['bind']>): ReturnType<FeedbackDatabase['prepare']> {
      d1BindCounts.push(args.length);
      // SQLite permits more variables than a D1 prepared statement.
      if (args.length > 100) throw new Error(`D1 bind limit exceeded: ${args.length}`);
      return {
        bind,
        first: async <T>() => (statement.get(...args) as T | undefined) ?? null,
        all: async <T>() => ({ results: statement.all(...args) as T[] }),
        run: async () => ({ meta: { changes: Number(statement.run(...args).changes) } }),
      };
    }
    return bind();
  } };
  return { sqlite, db, d1BindCounts };
}
