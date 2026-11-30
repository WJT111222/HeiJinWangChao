import type { SaveDatabaseOpenDiagnostic } from '../../services/storage/saveDatabaseOpen';
import './save-database-open.css';

export function SaveDatabaseOpenDiagnostics({ entries }: { entries: readonly SaveDatabaseOpenDiagnostic[] }) {
  return <details className="save-database-diagnostics">
    <summary>存档库诊断</summary>
    <ol>
      {entries.map(({ attempt, name, message }, index) => <li key={index}>
        第 {attempt} 次打开 · <code>{name}{message && ` · ${message}`}</code>
      </li>)}
    </ol>
  </details>;
}

export function SaveDatabaseOpenNotice({ message, entries, onRetry }: {
  message: string;
  entries: readonly SaveDatabaseOpenDiagnostic[];
  onRetry: () => void;
}) {
  return <section className="save-database-open-error mh-error">
    <div className="save-database-open-actions">
      <span role="alert">{message}</span>
      <button type="button" onClick={onRetry}>重试</button>
    </div>
    <SaveDatabaseOpenDiagnostics entries={entries}/>
  </section>;
}
