// Node 24 built-in only: resilient Playwright browser & Ubuntu system dependency installer.
// Handles warm/cold/incomplete caches, root process-group timeout cleanup, apt/dpkg lock release
// verification (never deleting lock files), mirror failover, and real headless browser launch check.
import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const APT_LOCK_FILES = [
  '/var/lib/dpkg/lock-frontend',
  '/var/lib/dpkg/lock',
  '/var/cache/apt/archives/lock',
  '/var/lib/apt/lists/lock',
];

export const BACKUP_UBUNTU_MIRRORS = [
  'http://archive.ubuntu.com/ubuntu',
  'https://mirrors.edge.kernel.org/ubuntu',
];

/**
 * Runs a command inside a dedicated root process group (`sudo` outside `setsid` + process group),
 * guaranteeing that on timeout the entire root process tree (including apt-get, http workers, dpkg)
 * receives SIGTERM followed by SIGKILL. Never leaves background root apt-get holding locks.
 */
export function runTimedCommand(
  command,
  args,
  {
    cwd = process.cwd(),
    env = process.env,
    timeoutMs = 180_000,
    killGraceMs = 8_000,
    asRoot = false,
    onLog = (chunk) => process.stdout.write(chunk),
  } = {},
) {
  return new Promise((resolvePromise) => {
    const finalEnv = {
      ...env,
      DEBIAN_FRONTEND: 'noninteractive',
    };
    const timeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000));
    const graceSec = Math.max(1, Math.ceil(killGraceMs / 1000));

    // Ubuntu 24.04 enables `Defaults use_pty` and `Defaults secure_path=...` in /etc/sudoers.
    // Running GNU `timeout` INSIDE `sudo` ensures `timeout` (uid=0) owns the inner PTY process group (-pgid)
    // and terminates apt-get + http method workers + dpkg together, while `/usr/bin/env` restores Node 24 PATH.
    const envPairs = [
      `PATH=${finalEnv.PATH || process.env.PATH || ''}`,
      'DEBIAN_FRONTEND=noninteractive',
    ];
    if (finalEnv.PLAYWRIGHT_BROWSERS_PATH) {
      envPairs.push(`PLAYWRIGHT_BROWSERS_PATH=${finalEnv.PLAYWRIGHT_BROWSERS_PATH}`);
    }
    if (finalEnv.HOME) {
      envPairs.push(`HOME=${finalEnv.HOME}`);
    }
    const spawnCmd = asRoot ? 'sudo' : command;
    const spawnArgs = asRoot
      ? [
          'timeout',
          '--signal=TERM',
          `--kill-after=${graceSec}s`,
          `${timeoutSec}s`,
          '/usr/bin/env',
          ...envPairs,
          command,
          ...args,
        ]
      : args;

    const child = spawn(spawnCmd, spawnArgs, {
      cwd,
      env: finalEnv,
      detached: !asRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    let timedOut = false;
    let killTimer = null;

    const handleData = (buf) => {
      const text = buf.toString();
      output += text;
      onLog(text);
    };
    child.stdout?.on('data', handleData);
    child.stderr?.on('data', handleData);

    const terminateNonRootGroup = (signal) => {
      if (!child.pid || asRoot) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        try {
          process.kill(child.pid, signal);
        } catch {
          // Already exited.
        }
      }
    };

    const outerTimeoutMs = asRoot ? timeoutMs + killGraceMs + 15_000 : timeoutMs;
    const timer = setTimeout(() => {
      timedOut = true;
      if (asRoot && child.pid) {
        try {
          execFileSync('sudo', ['kill', '-s', 'TERM', String(child.pid)], { stdio: 'ignore' });
        } catch {
          // Ignore if exited.
        }
      } else {
        terminateNonRootGroup('SIGTERM');
        killTimer = setTimeout(() => {
          terminateNonRootGroup('SIGKILL');
        }, killGraceMs);
      }
    }, outerTimeoutMs);

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      if (!asRoot) terminateNonRootGroup('SIGKILL');
      // GNU timeout returns 124 on TERM timeout and 137 (128+9) when --kill-after escalated to SIGKILL.
      const gnuTimedOut = asRoot && (code === 124 || code === 137);
      const didTimeOut = timedOut || gnuTimedOut;
      resolvePromise({
        ok: !didTimeOut && code === 0,
        code: code ?? -1,
        signal: signal ?? null,
        timedOut: didTimeOut,
        output,
      });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolvePromise({
        ok: false,
        code: -1,
        signal: null,
        timedOut: false,
        output: output + '\n' + err.message,
      });
    });
  });
}

/**
 * Checks whether all apt/dpkg locks are currently free by probing BOTH:
 * - POSIX `fcntl(F_SETLK)` record locks (`fcntl.lockf`, used by `apt-get` `GetLock()` and `dpkg`)
 * - BSD `flock(2)` locks (`fcntl.flock`)
 * Opens existing lock files with `O_RDWR` (never `O_TRUNC`, never deleting or unlinking lock files).
 */
export function areAptLocksFree(lockFiles = APT_LOCK_FILES, useSudo = true) {
  const existing = lockFiles.filter((p) => existsSync(p));
  if (existing.length === 0) return true;
  const pyProbe = [
    'import fcntl, os, sys',
    'for p in sys.argv[1:]:',
    '  if not os.path.exists(p): continue',
    '  fd = os.open(p, os.O_RDWR)',
    '  try:',
    '    fcntl.lockf(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)',
    '    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)',
    '  except OSError:',
    '    sys.exit(1)',
    '  finally:',
    '    os.close(fd)',
  ].join('\n');
  try {
    const cmd = useSudo ? 'sudo' : 'python3';
    const args = useSudo ? ['python3', '-c', pyProbe, ...existing] : ['-c', pyProbe, ...existing];
    execFileSync(cmd, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Waits for any exiting apt/dpkg process to release all kernel locks.
 * Never deletes lock files. Throws if locks remain held beyond `maxWaitMs`.
 */
export async function waitForAptLocksReleased({
  lockFiles = APT_LOCK_FILES,
  useSudo = true,
  maxWaitMs = 30_000,
  pollIntervalMs = 400,
} = {}) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    if (areAptLocksFree(lockFiles, useSudo)) return true;
    await sleep(pollIntervalMs);
  }
  throw new Error(
    `等待 apt/dpkg 锁释放超时（${maxWaitMs}ms），仍有进程持有系统包管理器锁，拒绝强删锁文件并中止安装`,
  );
}

/**
 * Rewrites Ubuntu apt source files to point to the selected backup mirror URL.
 */
export function switchUbuntuMirror(
  targetMirror,
  sourceFiles = ['/etc/apt/sources.list.d/ubuntu.sources', '/etc/apt/sources.list'],
  useSudo = true,
) {
  const deb822UriLinePattern = /^(\s*URIs:\s*)https?:\/\/\S+/gim;
  const legacyListMirrorPattern =
    /https?:\/\/(?:[a-z0-9.-]+\.)?(?:archive\.ubuntu\.com|security\.ubuntu\.com|mirrors\.edge\.kernel\.org)\/ubuntu\/?/gi;
  const normalizedTarget = targetMirror.replace(/\/+$/, '');
  const updatedFiles = [];

  for (const file of sourceFiles) {
    if (!existsSync(file)) continue;
    const original = readFileSync(file, 'utf8');
    let replaced = original;
    if (file.endsWith('.sources')) {
      replaced = replaced.replace(deb822UriLinePattern, `$1${normalizedTarget}`);
    }
    replaced = replaced.replace(legacyListMirrorPattern, normalizedTarget);
    if (replaced !== original) {
      if (useSudo) {
        const tmp = join(homedir(), `.ci-apt-source-${process.pid}.tmp`);
        writeFileSync(tmp, replaced, 'utf8');
        execFileSync('sudo', ['mv', tmp, file], { stdio: 'ignore' });
        execFileSync('sudo', ['chmod', '644', file], { stdio: 'ignore' });
      } else {
        writeFileSync(file, replaced, 'utf8');
      }
      updatedFiles.push(file);
    }
  }
  return updatedFiles;
}

/**
 * Launches the installed Playwright browser headlessly and renders a minimal document
 * to verify all shared libraries (.so), sandbox permissions, and browser binaries work.
 */
export async function verifyBrowserLaunch(browserName, cwd = process.cwd()) {
  if (browserName !== 'chromium' && browserName !== 'webkit') {
    throw new Error(`不支持的浏览器类型：${browserName}`);
  }
  const req = createRequire(join(resolve(cwd), 'package.json'));
  const pw = req('@playwright/test');
  const browserType = pw[browserName];
  if (!browserType || typeof browserType.launch !== 'function') {
    throw new Error(`无法从 ${cwd} 加载 Playwright ${browserName} 驱动`);
  }
  const browser = await browserType.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setContent('<!doctype html><title>playwright-ready</title><p>ok</p>');
    const title = await page.title();
    if (title !== 'playwright-ready') {
      throw new Error(`浏览器页面渲染校验异常：title=${title}`);
    }
    await context.close();
  } finally {
    await browser.close();
  }
}

function listNonEmptyDebs(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.deb'))
    .map((name) => join(dir, name))
    .filter((fullPath) => {
      try {
        return statSync(fullPath).isFile() && statSync(fullPath).size > 64;
      } catch {
        return false;
      }
    });
}

function configureAptResilience() {
  try {
    execFileSync('sudo', ['rm', '-f', '/etc/apt/apt.conf.d/docker-clean'], { stdio: 'ignore' });
    const conf = [
      'Acquire::Retries "2";',
      'Acquire::http::Timeout "15";',
      'Acquire::https::Timeout "15";',
      'Binary::apt::APT::Keep-Downloaded-Packages "true";',
      '',
    ].join('\n');
    const tmp = join(homedir(), `.ci-apt-conf-${process.pid}.tmp`);
    writeFileSync(tmp, conf, 'utf8');
    execFileSync('sudo', ['mv', tmp, '/etc/apt/apt.conf.d/99-ci-playwright'], { stdio: 'ignore' });
    execFileSync('sudo', ['chmod', '644', '/etc/apt/apt.conf.d/99-ci-playwright'], { stdio: 'ignore' });
  } catch (error) {
    process.stderr.write(`::warning::写入 apt 配置失败：${error instanceof Error ? error.message : String(error)}\n`);
  }
}

/**
 * Orchestrates full Playwright browser binary + OS dependency installation with:
 * 1) Binary installation/verification (`npx playwright install <browser>`)
 * 2) Warm `.deb` offline installation + completeness check
 * 3) Online `apt` installation with root process-group timeout, lock-release verification, and mirror failover
 * 4) `.deb` cache archival
 * 5) Real headless browser smoke-launch verification
 */
export async function installPlaywrightBrowser({
  browser,
  cwd = process.cwd(),
  aptCacheDir = join(homedir(), `.cache/playwright-apt-${browser}`),
  aptCacheHit = false,
  primaryTimeoutMs = 180_000,
  mirrorTimeoutMs = 240_000,
  mirrors = BACKUP_UBUNTU_MIRRORS,
  onLog = (chunk) => process.stdout.write(chunk),
  // Dependency injection hooks for deterministic & fault-injection testing
  ops = {},
} = {}) {
  const runCmd = ops.runTimedCommand ?? runTimedCommand;
  const waitLocks = ops.waitForAptLocksReleased ?? waitForAptLocksReleased;
  const switchMirror = ops.switchUbuntuMirror ?? switchUbuntuMirror;
  const smokeVerify = ops.verifyBrowserLaunch ?? verifyBrowserLaunch;
  const setupAptConf = ops.configureAptResilience ?? configureAptResilience;
  const systemArchiveDir = ops.systemArchiveDir ?? '/var/cache/apt/archives';

  mkdirSync(aptCacheDir, { recursive: true });

  const pwCliCandidates = [
    join(resolve(cwd), 'node_modules/playwright/cli.js'),
    join(resolve(cwd), 'node_modules/@playwright/test/cli.js'),
  ];
  const pwCliPath = ops.playwrightCliPath !== undefined ? ops.playwrightCliPath : pwCliCandidates.find((p) => existsSync(p)) ?? null;
  const pwCommand = pwCliPath ? process.execPath : 'npx';
  const pwArgsPrefix = pwCliPath ? [pwCliPath] : ['playwright'];

  // Step 1: Ensure Playwright browser binary is complete (0.3s no-op on complete cache hit; repairs partial binary cache).
  onLog(`[setup-ci] 校验/安装 Playwright ${browser} 浏览器二进制...\n`);
  let binRes = await runCmd(pwCommand, [...pwArgsPrefix, 'install', browser], {
    cwd,
    asRoot: false,
    timeoutMs: 180_000,
    env: { ...process.env, PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: '30000' },
    onLog,
  });
  if (!binRes.ok) {
    onLog(`::warning::首次校验/下载 ${browser} 二进制未成功，5 秒后重试一次...\n`);
    await sleep(5_000);
    binRes = await runCmd(pwCommand, [...pwArgsPrefix, 'install', browser], {
      cwd,
      asRoot: false,
      timeoutMs: 180_000,
      env: { ...process.env, PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: '30000' },
      onLog,
    });
    if (!binRes.ok) {
      throw new Error(`Playwright ${browser} 浏览器二进制安装失败（code=${binRes.code}）`);
    }
  }

  // Step 2: Try offline `.deb` cache installation when available, then verify real browser launch!
  const cachedDebs = listNonEmptyDebs(aptCacheDir);
  const markerFile = join(aptCacheDir, '.no-extra-debs-needed');
  if (aptCacheHit && (cachedDebs.length > 0 || existsSync(markerFile))) {
    if (cachedDebs.length > 0) {
      onLog(`[setup-ci] 命中本地系统依赖缓存（${cachedDebs.length} 个 .deb），尝试离线安装...\n`);
      await waitLocks();
      const dpkgRes = await runCmd('dpkg', ['-i', ...cachedDebs], {
        cwd,
        asRoot: true,
        timeoutMs: 90_000,
        onLog,
      });
      if (dpkgRes.ok) {
        try {
          await smokeVerify(browser, cwd);
          onLog(`[setup-ci] 离线缓存安装成功且 ${browser} 无头启动验证通过。\n`);
          return { mode: 'warm-cache', mirrorUsed: null };
        } catch (launchErr) {
          onLog(
            `::warning::离线 .deb 安装后浏览器启动校验未通过（${launchErr instanceof Error ? launchErr.message : String(launchErr)}），回退在线补齐依赖...\n`,
          );
        }
      } else {
        onLog(`::warning::离线 .deb 缓存不完整或与基础镜像存在依赖差异，清理半配置状态并回退在线补齐...\n`);
        await waitLocks();
        await runCmd('dpkg', ['--configure', '-a'], { cwd, asRoot: true, timeoutMs: 60_000, onLog });
      }
    } else {
      try {
        await smokeVerify(browser, cwd);
        onLog(`[setup-ci] 基础镜像已具备全部系统依赖且 ${browser} 无头启动验证通过。\n`);
        return { mode: 'warm-no-debs', mirrorUsed: null };
      } catch {
        onLog(`::warning::基础镜像缓存标记失效，执行在线依赖安装...\n`);
      }
    }
  }

  // Step 3: Online apt installation with root process-group timeout, lock verification, and mirror failover.
  setupAptConf();
  await waitLocks();
  if (existsSync(systemArchiveDir) && ops.clearSystemArchives !== false) {
    for (const oldDeb of listNonEmptyDebs(systemArchiveDir)) {
      try {
        execFileSync('sudo', ['rm', '-f', oldDeb], { stdio: 'ignore' });
      } catch {
        // Ignore cleanup errors on non-writable test dirs.
      }
    }
  }

  const runOnlineInstallAttempt = async (timeoutMs, refreshIndex) => {
    await waitLocks();
    await runCmd('dpkg', ['--configure', '-a'], { cwd, asRoot: true, timeoutMs: 60_000, onLog });
    if (refreshIndex) {
      await waitLocks();
      await runCmd('apt-get', ['clean'], { cwd, asRoot: true, timeoutMs: 30_000, onLog });
      const updateRes = await runCmd('apt-get', ['update'], {
        cwd,
        asRoot: true,
        timeoutMs: Math.min(timeoutMs, 120_000),
        onLog,
      });
      if (!updateRes.ok) {
        await waitLocks();
        return updateRes;
      }
    }
    await waitLocks();
    // Fix any partial dependency state left by an incomplete cache dpkg -i first
    await runCmd('apt-get', ['-y', '-f', 'install', '--no-install-recommends'], {
      cwd,
      asRoot: true,
      timeoutMs: Math.min(timeoutMs, 120_000),
      onLog,
    });
    await waitLocks();
    // Run Playwright CLI install-deps directly as root (uid=0) inside the timeout group so no nested sudo is spawned
    const installRes = await runCmd(pwCommand, [...pwArgsPrefix, 'install-deps', browser], {
      cwd,
      asRoot: true,
      timeoutMs,
      onLog,
    });
    await waitLocks();
    return installRes;
  };

  onLog(`[setup-ci] 通过默认软件源安装 ${browser} 系统依赖（限时 ${Math.round(primaryTimeoutMs / 1000)}s）...\n`);
  let onlineRes = await runOnlineInstallAttempt(primaryTimeoutMs, false);
  let mirrorUsed = 'default';

  if (!onlineRes.ok) {
    for (const backupMirror of mirrors) {
      onLog(
        `::warning::软件源安装${onlineRes.timedOut ? '超时' : '失败'}（code=${onlineRes.code}），已确认原进程退出且 apt/dpkg 锁释放，切换备用镜像 ${backupMirror} 重试...\n`,
      );
      await waitLocks();
      switchMirror(backupMirror);
      mirrorUsed = backupMirror;
      onlineRes = await runOnlineInstallAttempt(mirrorTimeoutMs, true);
      if (onlineRes.ok) break;
    }
  }

  if (!onlineRes.ok) {
    throw new Error(
      `安装 Playwright ${browser} 系统依赖失败（最后尝试源：${mirrorUsed}，timedOut=${onlineRes.timedOut}，code=${onlineRes.code}）`,
    );
  }

  // Step 4: Archive downloaded `.deb` files for future runs
  const downloadedDebs = listNonEmptyDebs(systemArchiveDir);
  for (const stale of listNonEmptyDebs(aptCacheDir)) {
    rmSync(stale, { force: true });
  }
  if (downloadedDebs.length > 0) {
    rmSync(markerFile, { force: true });
    for (const debPath of downloadedDebs) {
      copyFileSync(debPath, join(aptCacheDir, debPath.split('/').pop()));
    }
    onLog(`[setup-ci] 已归档 ${downloadedDebs.length} 个系统依赖包至缓存目录 ${aptCacheDir}。\n`);
  } else {
    writeFileSync(markerFile, new Date().toISOString() + '\n', 'utf8');
  }

  // Step 5: Mandatory real headless browser smoke-launch verification
  await smokeVerify(browser, cwd);
  onLog(`[setup-ci] ${browser} 安装完成且真实无头启动验证通过（源：${mirrorUsed}）。\n`);
  return { mode: mirrorUsed === 'default' ? 'cold-primary' : 'cold-failover', mirrorUsed };
}

function parseCliArgs(argv) {
  const opts = {
    browser: '',
    cwd: process.cwd(),
    aptCacheDir: '',
    aptCacheHit: false,
    primaryTimeoutMs: 180_000,
    mirrorTimeoutMs: 240_000,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--browser') opts.browser = argv[++i] ?? '';
    else if (a === '--cwd') opts.cwd = resolve(argv[++i] ?? '.');
    else if (a === '--apt-cache-dir') opts.aptCacheDir = resolve(argv[++i] ?? '');
    else if (a === '--apt-cache-hit') opts.aptCacheHit = argv[++i] === 'true';
    else if (a === '--primary-timeout-ms') opts.primaryTimeoutMs = Number(argv[++i] ?? 180_000);
    else if (a === '--mirror-timeout-ms') opts.mirrorTimeoutMs = Number(argv[++i] ?? 240_000);
  }
  if (!opts.aptCacheDir && opts.browser) {
    opts.aptCacheDir = join(homedir(), `.cache/playwright-apt-${opts.browser}`);
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!opts.browser || opts.browser === 'none') {
    process.exit(0);
  }
  installPlaywrightBrowser(opts).catch((error) => {
    process.stderr.write(
      `::error title=Playwright 浏览器环境安装失败::${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  });
}
