export interface OracleRequestScope { saveId: string; revision: number; historyIds: string[] }

// This cache is page memory only. GameState and its historical snapshots are the
// source of truth; a missing or damaged preset cache is always rebuilt.
export class OracleRequestCache {
  private records = new Map<string, { scope: OracleRequestScope; metadata: Record<string, unknown> }>();

  read(scope: OracleRequestScope): Record<string, unknown> {
    const previous = this.records.get(scope.saveId);
    if (!previous || previous.scope.revision >= scope.revision ||
      !previous.scope.historyIds.every((id, index) => scope.historyIds[index] === id) ||
      scope.historyIds.length !== previous.scope.historyIds.length + 1) return {};
    try { return structuredClone(previous.metadata); } catch { return {}; }
  }

  write(scope: OracleRequestScope, metadata: Record<string, unknown>) {
    try { this.records.set(scope.saveId, { scope: structuredClone(scope), metadata: structuredClone(metadata) }); }
    catch { this.records.delete(scope.saveId); }
  }
}

export const oracleRequestCache = new OracleRequestCache();
