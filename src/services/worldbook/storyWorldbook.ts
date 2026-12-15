import { defaultWorldbookPreferences, triggerSettings, type WorldbookPreferences } from '../../domain/worldbook/preferences';
import { TRIGGER_RESOURCE_LIMITS } from '../../domain/worldbook/triggerRequest';
import { capacity } from './capacity';
import { withWorldbookLibrary } from './mainWorldview';
import { logicalMessageCount } from '../../domain/worldbook/timedEffects';
import type { WorldbookEntry } from '../../domain/worldbook/schema';
import type { MainWorldview } from '../../domain/worldbook/mainWorldbook';
import type { ComposeInput } from '../../prompts/context';
import type { GenerationType } from '../../presets/tavern/events';
import { EMPTY_TIMED_STATE } from '../../domain/worldbook/timedEffects';
import type { ActivatedEntry, InjectionPlan, TriggerMode, TriggerResult } from '../../domain/worldbook/trigger';
import { clampTimeout, type BookRef } from '../../domain/worldbook/triggerRequest';
import { WorldbookLibrary, worldbookVersionMessages, type EnabledBook, type LibraryFailureCode } from '../storage/worldbookLibrary';
import { libraryFallback } from './libraryFallback';
import type { PauseReason } from './triggerExecutor';
import { WorldbookTriggerHost, type MainThreadFallback, type TriggerOutcome } from './triggerHost';

/**
 * 各阶段共用的世界书扫描入口。
 *
 * - 读取全局启用的书（对所有存档生效），交给触发 Worker 扫描，返回插入计划。
 * - 扫描失败时跳过补充资料，已捕获的主世界书常驻资料仍随请求发出。
 * - 两本内置书由提示词选择器按本轮快照装配。
 * - 计时效果（Sticky / Cooldown）简化版不跨回合保存：每次都以空计时状态运行；Delay 照常按 messageCount 判断。
 */
/**
 * 正文是否已经调用 prepareStoryWorldbook。接入正文的提交把它改为 true；
 * 管理界面据此告诉玩家启用后是否立即生效。
 */
export const STORY_WORLDBOOK_CONNECTED: boolean = true;

export interface StoryWorldbookInput {
  settings?: ReturnType<typeof triggerSettings>;
  mainBooks?: (MainWorldview['books'][number] & { frozenKeywords?: WorldbookEntry[] })[];
  /** 可扫描的逻辑消息，最新的在前（玩家行动、已结算正文；不含隐藏状态）。 */
  messages: readonly string[];
  /** 世界书预算参考值（Token）。 */
  contextTokens: number;
  /** Story 请求装配基础提示词后实际剩余的输入预算（Token）。 */
  storyRemainingTokens: number;
  /** 默认 'normal'。重新生成 / 继续等按实际情况传入。 */
  trigger?: TriggerMode;
  /** 当前逻辑消息数，用于 Delay；见 logicalMessageCount。 */
  messageCount: number;
  /** 概率类条目的随机种子，建议“存档 ID + 回合 ID + 第几次尝试”，保证同一次尝试结果可复现。 */
  seed: string;
}
/** 正式请求和离线预览共用扫描上下文、种子和回合类型。 */
export function storyTriggerInput(captured: ComposeInput, type: GenerationType, prefs = defaultWorldbookPreferences): StoryWorldbookInput {
  const { state, draft } = captured;
  const failedAttempts = draft?.failures.filter(failure => failure.stage === 'story') ?? [];
  const retry = draft?.stageStatus.story === 'failed' || failedAttempts.some(f => f.storyRevision === draft?.storyRevision);
  const recent = [draft?.userInput ?? captured.userInput];
  if (captured.stage !== 'story' && draft?.story) recent.unshift(draft.story.narrative);
  // Feed explicit per-entry scan depths too, without widening the model's memory window.
  let chars = recent.reduce((sum,m) => sum + m.length, 0);
  for (let i = state.journal.length - 1; i >= 0 && recent.length < TRIGGER_RESOURCE_LIMITS.maxMessages; i--) {
    const text = state.journal[i].story.narrative;
    chars += text.length;
    if (chars > TRIGGER_RESOURCE_LIMITS.maxMessageChars) break;
    recent.push(text);
  }
  return {
    mainBooks: captured.worldview?.books,
    messages: recent,
    contextTokens: prefs.contextTokens,
    settings: triggerSettings(prefs),
    storyRemainingTokens: prefs.budgetCap,
    trigger: captured.stage !== 'story' ? 'normal' : type === 'continue' ? type : retry ? 'normal' : type,
    messageCount: logicalMessageCount(state.turnNumber),
    seed: `${state.saveId}:${draft?.turnId ?? state.turnNumber}:${(draft?.storyRevision ?? 0) + failedAttempts.length + 1}`,
  };
}

export interface StoryWorldbookRun { signal?: AbortSignal; timeoutMs?: number }

export type StoryWorldbookOutcome =
  /** 没有启用任何玩家世界书：正常情况，不需要任何提示。 */
  | { status: 'off' }
  | {
    status: 'ok';
    result?: TriggerResult;
    plan: InjectionPlan;
    activated: ActivatedEntry[];
    books: EnabledBook[];
    missing?: number;
    omitted?: EnabledBook[];
    budget: TriggerResult['budget'];
    /** 扫描是否因工作量上限提前结束（结果不完整，但可以照常使用）。 */
    incomplete: boolean;
    via: 'worker' | 'main-thread';
  }
  /** 本次不使用玩家世界书，正文照常生成；message 可直接展示给玩家。 */
  | { status: 'skipped'; reason: StorySkipReason; message: string; book?: BookRef; omitted?: EnabledBook[] };

export type StorySkipReason = PauseReason | LibraryFailureCode | 'cancelled' | 'timeout' | 'invalid_request' | 'internal' | 'worker_error';

const SKIP_TEXT: Record<StorySkipReason, string> = {
  slots_full: '请在主世界书槽位中选择替换对象。',
  slot_duplicate: '两本主世界书不能重复。',
  slot_conflict: '旧主世界书配置需要重新确认。',
  too_large: '启用的世界书或上下文超过单次扫描上限，本次未使用玩家世界书。',
  missing_version: '有一本启用的世界书在本机书库中找不到，本次未使用玩家世界书。',
  hash_mismatch: '有一本世界书的内容校验未通过，本次未使用玩家世界书，请重新导入。',
  library_unavailable: '本地书库暂不可用，本次未使用玩家世界书。',
  library_missing: '本地书库不存在，本次未使用玩家世界书。',
  library_version_unsupported: worldbookVersionMessages.outdated,
  library_record_invalid: '本地书库记录损坏，本次未使用玩家世界书。',
  worker_unavailable: '浏览器无法在后台扫描世界书，且启用的书较大，本次未使用玩家世界书。',
  fallback_too_large: '浏览器无法在后台扫描世界书，且启用的书较大，本次未使用玩家世界书。',
  unavailable: '本地书库暂不可用，本次未使用玩家世界书。',
  ...worldbookVersionMessages,
  invalid: '本地书库记录损坏，本次未使用玩家世界书。',
  version_conflict: '本地书库读取失败，本次未使用玩家世界书。',
  library_full: '本地书库读取失败，本次未使用玩家世界书。',
  quota: '本地书库读取失败，本次未使用玩家世界书。',
  failed: '本地书库读取失败，本次未使用玩家世界书。',
  not_found: '本地书库读取失败，本次未使用玩家世界书。',
  too_many_enabled: '本地书库读取失败，本次未使用玩家世界书。',
  cancelled: '已取消，本次未使用玩家世界书。',
  timeout: '世界书扫描超时，本次未使用玩家世界书。',
  invalid_request: '世界书请求无效，本次未使用玩家世界书。',
  internal: '世界书扫描出错，本次未使用玩家世界书。',
  worker_error: '世界书后台扫描出错，本次未使用玩家世界书。',
};
const skipped = (reason: StorySkipReason, book?: BookRef): StoryWorldbookOutcome =>
  ({ status: 'skipped', reason, message: SKIP_TEXT[reason], ...(book ? { book } : {}) });

export interface StoryWorldbookDeps {
  /** 只用于测试注入。 */
  openLibrary?: () => ReturnType<typeof WorldbookLibrary.open>;
  host?: Pick<WorldbookTriggerHost, 'run'>;
}

let sharedHost: WorldbookTriggerHost | undefined;
/** 整个页面共用一个触发宿主（一个 Worker，内部按请求排队）。降级时按需打开书库读取。 */
function defaultHost(): WorldbookTriggerHost {
  if (sharedHost) return sharedHost;
  let opened: Promise<MainThreadFallback | null> | undefined;
  const fallback = () => (opened ??= WorldbookLibrary.open().then((r) => (r.ok ? libraryFallback(r.library) : null)));
  sharedHost = new WorldbookTriggerHost({
    fallback: {
      async size(ref) { return (await fallback())?.size(ref) ?? null; },
      async load(ref) { const f = await fallback(); return f ? f.load(ref) : { ok: false, reason: 'unavailable' }; },
    },
  });
  return sharedHost;
}

function fromOutcome(outcome: TriggerOutcome, books: EnabledBook[]): StoryWorldbookOutcome {
  switch (outcome.status) {
    case 'ok': return { status: 'ok', result: outcome.result, plan: outcome.result.plan, activated: outcome.result.activated, books,
      budget: outcome.result.budget, incomplete: outcome.result.work.exhausted !== undefined, via: outcome.via };
    case 'paused': return skipped(outcome.reason, outcome.book);
    case 'cancelled': return skipped('cancelled');
    case 'timeout': return skipped('timeout');
    case 'failed': return skipped(outcome.reason);
  }
}

/**
 * 截止时间与取消的看守：从开始执行时建立，打开书库、读取启用列表都与它赛跑；扫描阶段把同一个截止时间交给触发宿主。
 */
function watch(run: StoryWorldbookRun, deadline: number) {
  let stop!: (why: 'cancelled' | 'timeout') => void;
  const stopped = new Promise<'cancelled' | 'timeout'>((resolve) => { stop = resolve; });
  const timer = setTimeout(() => stop('timeout'), Math.max(0, deadline - Date.now()));
  const onAbort = () => stop('cancelled');
  run.signal?.addEventListener('abort', onAbort, { once: true });
  return {
    /** 先完成的一方：步骤结果，或「已取消 / 已到期」。 */
    race: <T,>(step: Promise<T>) => Promise.race([step.then((value) => ({ value })), stopped]),
    dispose() { clearTimeout(timer); run.signal?.removeEventListener('abort', onAbort); },
  };
}

export async function prepareStoryWorldbook(
  input: StoryWorldbookInput, run: StoryWorldbookRun = {}, deps: StoryWorldbookDeps = {},
): Promise<StoryWorldbookOutcome> {
  if (run.signal?.aborted) return skipped('cancelled');
  // 统一截止时间：从这里开始算，后面每一步（打开书库、读启用列表、排队、执行、降级）共用。
  const deadline = Date.now() + clampTimeout(run.timeoutMs);
  const guard = watch(run, deadline);
  try {
    const opening = (deps.openLibrary ?? (() => WorldbookLibrary.open()))();
    const first = await guard.race(opening);
    if (typeof first === 'string') {
      // 到期或取消后才打开成功的书库：立即关闭，不留下迟到的连接。
      opening.then((late) => { if (late.ok) late.library.close(); }, () => undefined);
      return skipped(first);
    }
    const opened = first.value;
    // 第一次使用时这里会建立空书库（之后 enabledBooks 为空 → off）；打不开说明确实出错，要告诉玩家。
    if (!opened.ok) return skipped(opened.code);
    let books: EnabledBook[];
    let missing = 0;
    let omitted: EnabledBook[] = [];
    try {
      const second = await guard.race(opened.library.enabledBooks(true));
      if (typeof second === 'string') return skipped(second);
      if (!second.value.ok) return skipped(second.value.code);
      books = second.value.books;
      missing = second.value.missing ?? 0;
      if (input.mainBooks) {
        const mainIds = new Set(input.mainBooks.map(book => book.bookId));
        const frozen = input.mainBooks.map(({bookId,versionId,contentHash,title,frozenKeywords}) => {
          const current = books.find(b => b.ref.bookId === bookId && b.ref.contentHash === contentHash);
          return {title, maxScanDepth:current?.maxScanDepth, ref:{bookId,versionId,contentHash,keywordsOnly:true,
            ...(frozenKeywords && {frozenKeywords})}};
        });
        // The current shelf and the frozen turn each fit separately, but their union may not.
        const ordinary = books.filter(({ref}) => !ref.keywordsOnly && !mainIds.has(ref.bookId));
        const room = Math.max(0, TRIGGER_RESOURCE_LIMITS.maxBooks - frozen.length);
        omitted = ordinary.slice(room);
        books = [...frozen, ...ordinary.slice(0, room)];
      }
    } finally { opened.library.close(); }
    if (books.length === 0) return missing ? skipped('missing_version') : { status: 'off' };
    // Legacy summaries lack the maximum. Keep the full bounded input for those
    // releases so an explicit ST depth is never silently reduced.
    const scanDepth = books.reduce((depth,b) => Math.max(depth, b.maxScanDepth ?? input.messages.length),
      input.settings?.scanDepth ?? defaultWorldbookPreferences.scanDepth);
    const outcome = await (deps.host ?? defaultHost()).run({
      books: books.map((b) => b.ref),
      messages: input.messages.slice(0,Math.ceil(scanDepth)),
      contextTokens: input.contextTokens,
      storyRemainingTokens: input.storyRemainingTokens,
      trigger: input.trigger ?? 'normal',
      messageCount: input.messageCount,
      timedState: EMPTY_TIMED_STATE,
      seed: input.seed,
      settings: input.settings,
    }, { signal: run.signal, deadline });
    const result = fromOutcome(outcome, books);
    if (result.status === 'ok' && missing) result.missing = missing;
    if (result.status !== 'off' && omitted.length) result.omitted = omitted;
    return result;
  } catch {
    return skipped('internal');
  } finally {
    guard.dispose();
  }
}

export type WorldbookPreviewOutcome =
  | { status: 'ok'; result: TriggerResult; via: 'worker' | 'main-thread' }
  | { status: 'skipped'; reason: StorySkipReason; message: string };

/** 单书测试不模拟存档：延迟视为已满足；概率条目用固定种子抽签（实际生成时可能不同）。 */

/**
 * 触发预览（管理界面用）：把一段文字当作最新一条消息，看指定的书会触发哪些条目、每条为什么触发或没触发。
 * 与正文共用同一个 Worker 与资源上限；不读写存档，不保存任何状态。
 */
export async function previewWorldbook(
  books: readonly BookRef[], text: string, run: StoryWorldbookRun & {preferences?: WorldbookPreferences} = {}, deps: Pick<StoryWorldbookDeps, 'host'> = {},
): Promise<WorldbookPreviewOutcome> {
  try {
    if (run.signal?.aborted) return { status: 'skipped', reason: 'cancelled', message: SKIP_TEXT.cancelled };
    const prefs = run.preferences ?? await withWorldbookLibrary(lib => lib.preferences());
    const {contextTokens,remaining} = capacity(prefs, []);
    const outcome = await (deps.host ?? defaultHost()).run({
      books: [...books], messages: [text], contextTokens, storyRemainingTokens: remaining,
      trigger: 'normal', messageCount: 1_000_000, timedState: EMPTY_TIMED_STATE, seed: 'preview', settings: triggerSettings(prefs),
    }, run);
    if (outcome.status === 'ok') return { status: 'ok', result: outcome.result, via: outcome.via };
    const skip = fromOutcome(outcome, []);
    return skip.status === 'skipped' ? { status: 'skipped', reason: skip.reason, message: skip.message.replace('本次未使用玩家世界书', '预览未完成') } : { status: 'skipped', reason: 'internal', message: SKIP_TEXT.internal };
  } catch {
    return { status: 'skipped', reason: 'internal', message: '预览出错。' };
  }
}
