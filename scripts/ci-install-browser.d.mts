export const APT_LOCK_FILES: readonly string[];
export const BACKUP_UBUNTU_MIRRORS: readonly string[];

export interface TimedCommandResult {
  ok: boolean;
  code: number;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  output: string;
}

export interface TimedCommandOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  killGraceMs?: number;
  asRoot?: boolean;
  onLog?: (chunk: string) => void;
}

export function runTimedCommand(
  command: string,
  args: readonly string[],
  options?: TimedCommandOptions,
): Promise<TimedCommandResult>;

export function areAptLocksFree(lockFiles?: readonly string[], useSudo?: boolean): boolean;

export function waitForAptLocksReleased(options?: {
  lockFiles?: readonly string[];
  useSudo?: boolean;
  maxWaitMs?: number;
  pollIntervalMs?: number;
}): Promise<boolean>;

export function switchUbuntuMirror(
  targetMirror: string,
  sourceFiles?: readonly string[],
  useSudo?: boolean,
): string[];

export function verifyBrowserLaunch(browserName: 'chromium' | 'webkit' | string, cwd?: string): Promise<void>;

export interface InstallBrowserOptions {
  browser: 'chromium' | 'webkit' | string;
  cwd?: string;
  aptCacheDir?: string;
  aptCacheHit?: boolean;
  primaryTimeoutMs?: number;
  mirrorTimeoutMs?: number;
  mirrors?: readonly string[];
  onLog?: (chunk: string) => void;
  ops?: {
    runTimedCommand?: typeof runTimedCommand;
    waitForAptLocksReleased?: typeof waitForAptLocksReleased;
    switchUbuntuMirror?: typeof switchUbuntuMirror;
    verifyBrowserLaunch?: typeof verifyBrowserLaunch;
    configureAptResilience?: () => void;
    systemArchiveDir?: string;
    clearSystemArchives?: boolean;
    playwrightCliPath?: string | null;
  };
}

export function installPlaywrightBrowser(
  options: InstallBrowserOptions,
): Promise<{ mode: 'warm-cache' | 'warm-no-debs' | 'cold-primary' | 'cold-failover'; mirrorUsed: string | null }>;
