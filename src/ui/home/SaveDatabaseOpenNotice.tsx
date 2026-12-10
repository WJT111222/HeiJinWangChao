import type { SaveDatabaseOpenDiagnostic } from '../../services/storage/saveDatabaseOpen';
import type { StoragePersistence } from '../../services/storage/storagePersistence';
import './save-database-open.css';

export function SaveDatabaseOpenDiagnostics({ entries = [], persistence }: {
  entries?: readonly SaveDatabaseOpenDiagnostic[];
  persistence?: StoragePersistence;
}) {
  return <details className="save-database-diagnostics">
    <summary>存档库诊断</summary>
    {persistence !== undefined && <p>浏览器持久化存储 · <code>{persistence}</code></p>}
    {entries.length > 0 && <ol>
      {entries.map(({ attempt, name, message, userAgent, upgrade }, index) => <li key={index}>
        第 {attempt} 次打开 · <code>{name}{message && ` · ${message}`}</code>
        {userAgent && <p>浏览器 User-Agent · <code>{userAgent}</code></p>}
        {upgrade ? <dl>
          <dt>数据库版本</dt><dd>{upgrade.oldVersion} → {upgrade.newVersion ?? '未知'}</dd>
          <dt>最后执行步骤</dt><dd>{upgrade.lastStep}</dd>
          <dt>升级事务错误</dt><dd>{upgrade.transactionError ? <code>{upgrade.transactionError.name} · {upgrade.transactionError.message}</code> : '浏览器未提供'}</dd>
          {upgrade.requestStep && <><dt>失败的迁移请求</dt><dd><code>{upgrade.requestStep}</code></dd></>}
          {upgrade.requestError && <><dt>事务内请求错误</dt><dd><code>{upgrade.requestError.name} · {upgrade.requestError.message}</code></dd></>}
          {upgrade.exception && <><dt>升级回调异常</dt><dd><code>{upgrade.exception.name} · {upgrade.exception.message}</code></dd></>}
        </dl> : <p>未观察到升级事务中止。</p>}
      </li>)}
    </ol>}
  </details>;
}

export function SaveDatabaseOpenNotice({ message, entries, persistence, onRetry }: {
  message: string;
  entries: readonly SaveDatabaseOpenDiagnostic[];
  persistence?: StoragePersistence;
  onRetry: () => void;
}) {
  return <section className="save-database-open-error mh-error">
    <div className="save-database-open-actions">
      <span role="alert">{message}</span>
      <button type="button" onClick={onRetry}>重试</button>
    </div>
    <SaveDatabaseOpenDiagnostics entries={entries} persistence={persistence}/>
  </section>;
}
