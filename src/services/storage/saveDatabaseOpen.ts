import { DataError } from '../../domain/common';

interface DatabaseErrorDetails {
  name: string;
  message: string;
}

export interface SaveDatabaseUpgradeDiagnostic {
  oldVersion: number;
  newVersion: number | null;
  lastStep: string;
  transactionError: DatabaseErrorDetails | null;
  requestError?: DatabaseErrorDetails;
  requestStep?: string;
  exception?: DatabaseErrorDetails;
  openError: DatabaseErrorDetails;
}

export interface SaveDatabaseOpenDiagnostic extends DatabaseErrorDetails {
  attempt: number;
  userAgent: string;
  upgrade?: SaveDatabaseUpgradeDiagnostic;
}

export interface UpgradeProgress {
  step: (name: string) => void;
  request: <T>(name: string, start: () => IDBRequest<T>) => IDBRequest<T>;
  abort: (error: unknown) => void;
}

export function migrationRequest<T>(progress: UpgradeProgress | undefined, name: string, start: () => IDBRequest<T>) {
  return progress ? progress.request(name, start) : start();
}

export function databaseErrorDetails(error: unknown) {
  if (error instanceof Error || error instanceof DOMException) {
    return { name: error.name, message: error.message };
  }
  return { name: 'Unknown', message: typeof error === 'string' ? error : '' };
}

function requiresBrowserAction(error: unknown) {
  return error instanceof DataError && (error.code === 'STORAGE_BLOCKED' || error.code === 'STORAGE_SCHEMA');
}

export function saveDatabaseOpenMessage(error: unknown, upgrade?: SaveDatabaseUpgradeDiagnostic) {
  if (error instanceof DataError && requiresBrowserAction(error)) return error.message;
  const { name, message } = upgrade?.transactionError ?? upgrade?.requestError ?? upgrade?.exception ?? databaseErrorDetails(error);
  if (name === 'VersionError')
    return '本机存档库已升级，旧版无法读取。请等生成结束后关闭其他旧标签页。请刷新并使用新版游戏，原存档未修改。';
  if (name === 'QuotaExceededError' || /quota exceeded/i.test(message))
    return '本地存档无法打开，浏览器存储空间不足。请释放一些设备空间后重试。';
  if (name === 'SecurityError' || /private (?:browsing|mode)|incognito|inprivate/i.test(message))
    return '本地存档无法打开。若正在使用无痕或隐私浏览，请切换到普通标签页；也可以检查网站的存储权限后重试。';
  if (name === 'UnknownError' || /connection to (?:the )?indexed\s*database server (?:was )?lost/i.test(message))
    return '本地存档无法打开，浏览器与本地存档的连接可能已断开。请关闭浏览器后重新打开。';
  return '本地存档无法打开，请检查浏览器存储权限后重试。';
}

function waitForOpenRetry(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

const retryDelays = [300, 1000];

export async function openSaveDatabase<T>(
  open: (onUpgradeFailure: (diagnostic: SaveDatabaseUpgradeDiagnostic) => void) => Promise<T>,
  signal: AbortSignal,
  onFailure: (diagnostic: SaveDatabaseOpenDiagnostic) => void,
): Promise<T> {
  // Let React's development-only setup/cleanup finish before starting an IDB request.
  await Promise.resolve();
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    let upgrade: SaveDatabaseUpgradeDiagnostic | undefined;
    try {
      return await open(diagnostic => { upgrade = diagnostic; });
    } catch (error) {
      signal.throwIfAborted();
      onFailure({ attempt, userAgent: globalThis.navigator?.userAgent ?? '', ...(upgrade?.openError ?? databaseErrorDetails(error)), ...(upgrade && { upgrade }) });
      const delay = retryDelays[attempt - 1];
      if (delay === undefined || requiresBrowserAction(error) || databaseErrorDetails(error).name === 'VersionError') throw error;
      await waitForOpenRetry(delay, signal);
    }
  }
}
