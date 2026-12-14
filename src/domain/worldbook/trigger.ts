import { defaultWorldbookPreferences, triggerSettings } from './preferences';
import { KeyMatcher, ScanLimitReached, WORK_WEIGHTS, WorkMeter, type MatchOptions } from './keyMatch';
import type { SafeRegexReason } from './safeRegex';
import { ENTRY_POSITIONS, type WorldbookEntry } from './schema';
import { evaluateTimed, recordActivations, type TimedEntry, type TimedState } from './timedEffects';
import { conservativeTokens, countChars, entryFingerprint, parseDecorators, seededRandom, tokensOf, type CharCounts } from './triggerSupport';

/**
 * 世界书触发引擎（阶段 B）：纯函数，不读写存档、不联网、不调用模型。
 *
 * 行为以 SillyTavern 1.19.0 为兼容参照，按 docs/WORLDBOOK_COMPATIBILITY.md「阶段 B」的行为说明独立实现。
 * 王朝适配的差异（计时单位、安全正则、硬预算上限、预览也读取计时状态）同样记录在该文档里。
 * 同一输入（含 seed）永远得到同一结果，因此触发预览与正式生成一致，且预览不会改变任何状态。
 */
export interface TriggerSettings {
  /** 默认扫描最近几条逻辑消息。 */
  scanDepth: number;
  /** 预算占模型上下文窗口的百分比。 */
  budgetPercent: number;
  /** 所有新增可选世界书合计的 Token 上限。 */
  budgetCap: number;
  recursive: boolean;
  caseSensitive: boolean;
  matchWholeWords: boolean;
  useGroupScoring: boolean;
  /** 0 表示不限（仍受引擎内部安全上限约束）。 */
  maxRecursionSteps: number;
  minActivations: number;
  minActivationsDepthMax: number;
  /**
   * 单次扫描的工作量上限（约等于处理的字符数；正则按 文本长度 × 状态数 计）。
   * 超出时停止扫描，已选出的条目照常处理，未判断的条目标为 scan_limit_reached。
   */
  maxScanWork: number;
}
/** 默认单次扫描工作量上限，标定依据见 docs/WORLDBOOK_COMPATIBILITY.md「扫描工作量」。 */
export const MAX_SCAN_WORK_DEFAULT = 100_000_000;
export const DEFAULT_TRIGGER_SETTINGS: TriggerSettings = {
  ...triggerSettings(defaultWorldbookPreferences),
  useGroupScoring: false, minActivations: 0, minActivationsDepthMax: 0,
  maxScanWork: MAX_SCAN_WORK_DEFAULT,
};

export type TriggerMode = 'normal' | 'continue' | 'regenerate' | 'swipe' | 'impersonate' | 'quiet';
export interface TriggerBook { main?: boolean; bookId: string; versionId: string; entries: readonly WorldbookEntry[] }
export interface TriggerInput {
  books: readonly TriggerBook[];
  /** 可扫描的逻辑消息，最新的在前（玩家行动、已结算正文等；不含隐藏状态）。 */
  messages: readonly string[];
  settings?: Partial<TriggerSettings>;
  /** 模型上下文窗口（Token）。 */
  contextTokens: number;
  /** Story 请求在基础提示词装配后实际剩余的输入预算（Token）。 */
  storyRemainingTokens: number;
  trigger: TriggerMode;
  /** 当前逻辑消息数，见 logicalMessageCount。 */
  messageCount: number;
  timedState: TimedState;
  /** 随机种子，例如“存档 + 回合 + 第几次尝试”。 */
  seed: string;
  estimateTokens?: (text: string) => number;
  /** 宏替换钩子；阶段 B 默认原样（宏解析与白名单在正文集成阶段设计）。 */
  substitute?: (text: string) => string;
}

export interface ActivatedEntry {
  key: string; bookId: string; versionId: string; entryId: string; comment: string;
  content: string; order: number; position: number; depth: number; role: number; outletName: string;
  tokens: number; loop: number; reason: DecisionReason; detail?: string;
  /** 是否进入了插入计划（正文为空、未知位置、Outlet 无名称时不进入）。 */
  placed: boolean;
  ignoreBudget?: true;
}
export interface InjectionPlan {
  before: string[]; after: string[]; authorNoteTop: string[]; authorNoteBottom: string[];
  exampleMessages: Array<{ position: 'before' | 'after'; content: string }>;
  atDepth: Array<{ depth: number; role: number; contents: string[] }>;
  /**
   * Outlet 名称 → 内容。无原型字典：名称是条目里的任意文本（可能是 "__proto__"、"constructor" 等），
   * 只作为自有数据键使用。可直接 JSON 序列化；读取时请用 Object.hasOwn 判断。
   */
  outlets: Record<string, string[]>;
}
export type DecisionReason =
  | 'constant' | 'sticky' | 'decorator_activate' | 'primary_match' | 'secondary_match'
  | 'disabled' | 'trigger_filtered' | 'delay' | 'cooldown' | 'delay_until_recursion' | 'exclude_recursion'
  | 'decorator_suppress' | 'no_keys' | 'no_primary_match' | 'secondary_failed'
  | 'group_sticky' | 'group_timed' | 'group_scoring' | 'group_already_active' | 'group_priority' | 'group_weighted'
  | 'probability_failed' | 'budget_exceeded' | 'hard_budget_exceeded' | 'not_scanned' | 'scan_limit_reached';
export const DECISION_TEXT: Record<DecisionReason, string> = {
  constant: '常驻条目', sticky: 'Sticky 持续中', decorator_activate: '正文开头 @@activate 强制激活',
  primary_match: '命中主关键词', secondary_match: '命中主关键词且满足副关键词逻辑',
  disabled: '条目已停用', trigger_filtered: '触发模式不符', delay: '延迟期内', cooldown: '冷却期内',
  delay_until_recursion: '等待递归层级', exclude_recursion: '不可被递归激活', decorator_suppress: '正文开头 @@dont_activate 抑制',
  no_keys: '没有关键词', no_primary_match: '未命中主关键词', secondary_failed: '副关键词逻辑不满足',
  group_sticky: '同组有 Sticky 条目', group_timed: '冷却或延迟中，被移出分组', group_scoring: '分组评分较低',
  group_already_active: '同组已有条目激活', group_priority: '同组有优先条目', group_weighted: '分组按权重抽选未中',
  probability_failed: '概率检定未通过', budget_exceeded: '超出世界书预算', hard_budget_exceeded: '超出王朝硬性 Token 上限',
  not_scanned: '扫描已结束，未轮到该条目',
  scan_limit_reached: '超出单次扫描工作量上限，未完成判断',
};
export interface EntryDecision {
  key: string; bookId: string; entryId: string; comment: string;
  status: 'activated' | 'not_activated';
  reason: DecisionReason; detail?: string; loop?: number;
}
export interface TriggerResult {
  activated: ActivatedEntry[];
  plan: InjectionPlan;
  /** 每个条目一条，按扫描顺序。 */
  decisions: EntryDecision[];
  budget: { soft: number; hard: number; limit: number; used: number; overflowed: boolean };
  /** 扫描工作量。exhausted 存在时表示在该轮、该条目处停止，结果不完整（每个受影响条目都有 scan_limit_reached）。 */
  work: { limit: number; used: number; exhausted?: { loop: number; key: string } };
  loops: number;
  scannedMessages?: number;
  /** 不在安全子集内、因此未运行的正则关键词。 */
  unsupportedKeys: Array<{ key: string; reason: SafeRegexReason }>;
  /** 本次生成若正式结算，应保存的计时状态。预览、失败、取消、重试时丢弃即可。 */
  nextTimedState: TimedState;
}

const Scan = { None: 0, Initial: 1, Recursion: 2, MinActivations: 3 } as const;
type Scan = typeof Scan[keyof typeof Scan];
const MAX_SCAN_MESSAGES = 1000;

interface Item {
  key: string; bookId: string; versionId: string; entry: WorldbookEntry;
  content: string; decorators: string[]; index: number; fingerprint: string; level: number;
}
const emptyPlan = (): InjectionPlan => ({
  before: [], after: [], authorNoteTop: [], authorNoteBottom: [], exampleMessages: [], atDepth: [], outlets: Object.create(null) as Record<string, string[]>,
});
/** 往无原型字典里追加；名称只作自有数据键，不会触及任何原型。 */
function appendOwn(target: Record<string, string[]>, name: string, value: string) {
  if (Object.hasOwn(target, name)) target[name].push(value);
  else Object.defineProperty(target, name, { value: [value], enumerable: true, writable: true, configurable: true });
}
const levelOf = (value: boolean | number) => value === true ? 1 : value === false ? 0 : value;

/** Rebuild the same ST placement after pruning by key, retaining activation order for ties. */
export function planForEntries(entries: readonly ActivatedEntry[]) {
  const plan = emptyPlan();
  const placed = new Set<string>();
  const depthGroups = new Map<string, InjectionPlan['atDepth'][number]>();
  const ordered = [...entries].sort((a, b) => b.order - a.order);
  for (const e of ordered) {
    const { content } = e;
    if (!content) continue;
    // 各位置内越晚处理越靠前：先按处理顺序追加，最后统一反转（逐条前插是平方级）。
    switch (e.position) {
      case ENTRY_POSITIONS.before: plan.before.push(content); break;
      case ENTRY_POSITIONS.after: plan.after.push(content); break;
      case ENTRY_POSITIONS.authorNoteTop: plan.authorNoteTop.push(content); break;
      case ENTRY_POSITIONS.authorNoteBottom: plan.authorNoteBottom.push(content); break;
      case ENTRY_POSITIONS.exampleTop: plan.exampleMessages.push({ position: 'before', content }); break;
      case ENTRY_POSITIONS.exampleBottom: plan.exampleMessages.push({ position: 'after', content }); break;
      case ENTRY_POSITIONS.atDepth: {
        const slot = `${e.depth}|${e.role}`;
        let group = depthGroups.get(slot);
        if (!group) { group = { depth: e.depth, role: e.role, contents: [] }; depthGroups.set(slot, group); plan.atDepth.push(group); }
        group.contents.push(content);
        break;
      }
      case ENTRY_POSITIONS.outlet:
        if (!e.outletName) continue;
        appendOwn(plan.outlets, e.outletName, content);
        break;
      default: continue;
    }
    placed.add(e.key);
  }
  for (const list of [plan.before, plan.after, plan.authorNoteTop, plan.authorNoteBottom, plan.exampleMessages]) list.reverse();
  for (const group of plan.atDepth) group.contents.reverse();
  return { plan, placed };
}

export function runWorldbookTrigger(input: TriggerInput): TriggerResult {
  const settings: TriggerSettings = { ...DEFAULT_TRIGGER_SETTINGS, ...input.settings };
  const estimate = input.estimateTokens ?? conservativeTokens;
  const substitute = input.substitute ?? ((text: string) => text);
  const rng = seededRandom(input.seed);
  const meter = new WorkMeter(settings.maxScanWork);
  const matcher = new KeyMatcher(meter);

  // 1. 合并所有书的条目，按 order 从高到低稳定排序；解析正文开头的前缀指令。
  const merged: Item[] = [];
  for (const book of input.books) for (const entry of book.entries) {
    const parsed = parseDecorators(entry.content);
    merged.push({
      key: `${book.bookId}#${entry.entryId}`, bookId: book.bookId, versionId: book.versionId, entry,
      content: parsed.content, decorators: parsed.decorators, index: 0,
      fingerprint: '', level: levelOf(entry.delayUntilRecursion),
    });
  }
  const primary = new Set(input.books.filter(b => b.main).map(b => b.bookId));
  const items = merged.map((item, i) => ({ item, i })).sort((a, b) => b.item.entry.order - a.item.entry.order || a.i - b.i).map(({ item }) => item);
  items.forEach((item, index) => { item.index = index; });
  const decisions = new Map<string, EntryDecision>();
  const decide = (item: Item, reason: DecisionReason, loop: number, detail?: string, status: EntryDecision['status'] = 'not_activated') => {
    decisions.set(item.key, {
      key: item.key, bookId: item.bookId, entryId: item.entry.entryId, comment: item.entry.comment,
      status, reason, loop, ...(detail !== undefined ? { detail } : {}),
    });
  };
  for (const item of items) decide(item, 'not_scanned', 0);

  // 准备阶段（计入工作量）：
  // - 登记普通关键词（未停用条目的主副关键词，按各自的大小写模式），扫描时一次走完；
  // - 计时效果只需要设置了 Sticky / 冷却 / 延迟的条目的指纹（指纹覆盖条目全部内容，其他条目不可能对上已有记录）。
  // 准备阶段就超限时不做任何扫描，所有条目标明原因，计时状态原样返回。
  const timedEntries = new Map<string, TimedEntry>();
  let preparing: Item | undefined;
  try {
    for (const item of items) {
      preparing = item;
      const e = item.entry;
      if (!e.disabled) {
        const caseSensitive = e.caseSensitive ?? settings.caseSensitive;
        for (const key of [...e.keys, ...e.secondaryKeys]) {
          const substituted = substitute(key);
          if (substituted) matcher.register(substituted.trim(), caseSensitive);
        }
      }
      if (e.sticky === null && e.cooldown === null && e.delay === null) continue;
      meter.charge((e.content.length + e.comment.length + 200) * WORK_WEIGHTS.fingerprintChar);
      item.fingerprint = entryFingerprint(item.bookId, e);
      timedEntries.set(item.key, { key: item.key, fingerprint: item.fingerprint, sticky: e.sticky, cooldown: e.cooldown, delay: e.delay });
    }
  } catch (error) {
    if (!(error instanceof ScanLimitReached)) throw error;
    for (const rest of items) decide(rest, 'scan_limit_reached', 0, '准备阶段');
    return {
      activated: [], plan: emptyPlan(), decisions: items.map((i) => decisions.get(i.key)!),
      budget: { soft: 0, hard: 0, limit: 0, used: 0, overflowed: false },
      work: { limit: meter.limit, used: meter.used, exhausted: { loop: 0, key: preparing!.key } },
      loops: 0, unsupportedKeys: [],
      nextTimedState: { sticky: { ...input.timedState.sticky }, cooldown: { ...input.timedState.cooldown } },
    };
  }

  // 2. 计时效果（只读输入状态）。
  const timed = evaluateTimed(input.timedState, [...timedEntries.values()], input.messageCount);
  const isSticky = (item: Item) => timed.sticky.has(item.key);

  // 3. 预算：酒馆语义的软预算 + 王朝硬上限（合计上限与 Story 剩余预算取小）。
  const soft = Math.floor(settings.budgetPercent * input.contextTokens / 100);
  const hard = Math.max(0, Math.floor(Math.min(settings.budgetCap, input.storyRemainingTokens)));
  const budget = Math.min(soft, hard);
  let used = 0, overflowed = false;
  // Ordinary hits are provisional across recursive rounds. Reclaim them in reverse
  // admission order, never spending a second scan or rerolling a group/probability.
  const ordinary: Item[] = [];
  let mainUsed = 0, mainOverflowed = false;
  let mainRemaining = items.filter(i => primary.has(i.bookId)).length;

  const messages = input.messages.slice(0, MAX_SCAN_MESSAGES).map((m) => m.trim());
  const recurse = new Map<number, Map<string, string>>();
  let skew = 0, scannedMessages = 0;
  // 扫描文本只取决于深度、是否带递归缓冲；同一轮内按这两项缓存，拼接时计入工作量。
  let textCache = new Map<string, string>();
  const scanText = (item: Item, state: Scan) => {
    let depth = item.entry.scanDepth ?? settings.scanDepth + skew;
    if (depth <= 0) return '';
    depth = Math.min(Math.trunc(depth), MAX_SCAN_MESSAGES);
    scannedMessages = Math.max(scannedMessages, Math.min(messages.length, depth));
    const withRecursion = recurse.size > 0 && state !== Scan.MinActivations;
    const cacheKey = `${depth}|${withRecursion ? 1 : 0}`;
    const cached = textCache.get(cacheKey);
    if (cached !== undefined) return cached;
    let text = `\u0001${messages.slice(0, depth).join('\n\u0001')}`;
    if (withRecursion) text += `\n\u0001${Array.from(recurse.values(), group => [...group.values()].join('\n')).join('\n\u0001')}`;
    meter.charge(text.length * WORK_WEIGHTS.textChar);
    textCache.set(cacheKey, text);
    return text;
  };
  const optionsOf = (item: Item): MatchOptions => ({
    caseSensitive: item.entry.caseSensitive ?? settings.caseSensitive,
    matchWholeWords: item.entry.matchWholeWords ?? settings.matchWholeWords,
  });
  const keyHits = (text: string, key: string, options: MatchOptions) => {
    const substituted = substitute(key);
    return !!substituted && matcher.matches(text, substituted.trim(), options);
  };
  /** 分组评分：命中的主关键词数（满足条件时加上副关键词数）。不做宏替换与去空白，与参照版本一致。 */
  const score = (item: Item, state: Scan) => {
    const text = scanText(item, state), options = optionsOf(item), { keys, secondaryKeys, selectiveLogic } = item.entry;
    if (!keys.length) return 0;
    const primary = keys.filter((k) => matcher.matches(text, k, options)).length;
    const secondary = secondaryKeys.filter((k) => matcher.matches(text, k, options)).length;
    if (secondaryKeys.length) {
      if (selectiveLogic === 0) return primary + secondary;
      if (selectiveLogic === 3) return secondary === secondaryKeys.length ? primary + secondary : primary;
    }
    return primary;
  };

  const activated = new Map<string, { item: Item; content: string; tokens: number; loop: number; reason: DecisionReason; detail?: string }>();
  const excluded = new Set<string>();
  let allActivatedText = '', mainActivatedText = '';
  // 默认估算器（conservativeTokens）按码点分类计数后取整，可以分段累加；自定义估算器仍整段计算。
  // 各段都以换行分隔，拼接处不会把两个代理码元拼成一个码点，所以累加结果与整段估算完全一致。
  const incremental = input.estimateTokens === undefined;
  const allCounts: CharCounts = { ascii: 0, other: 0 };
  const mainCounts: CharCounts = { ascii: 0, other: 0 };
  const delayLevels = [...new Set(items.filter((i) => i.entry.delayUntilRecursion).map((i) => i.level))].sort((a, b) => a - b);
  let currentLevel = delayLevels.shift() ?? 0;
  const safetyLimit = items.length + delayLevels.length + messages.length + 5;

  let exhausted: { loop: number; key: string } | undefined;
  let state: Scan = Scan.Initial;
  let loop = 0;

  /** 判断单个条目本轮能否成为候选；可能因工作量超限抛出 ScanLimitReached。 */
  function evaluate(item: Item, state: Scan): { item: Item; reason: DecisionReason; detail?: string } | null {
    meter.charge(WORK_WEIGHTS.entry);
    const e = item.entry;
    if (e.disabled) { decide(item, 'disabled', loop); return null; }
    if (e.triggers.length && !e.triggers.includes(input.trigger)) { decide(item, 'trigger_filtered', loop); return null; }
    const sticky = isSticky(item);
    if (timed.delay.has(item.key)) { decide(item, 'delay', loop); return null; }
    if (timed.cooldown.has(item.key) && !sticky) { decide(item, 'cooldown', loop); return null; }
    if (state !== Scan.Recursion && e.delayUntilRecursion && !sticky) { decide(item, 'delay_until_recursion', loop); return null; }
    if (state === Scan.Recursion && e.delayUntilRecursion && item.level > currentLevel && !sticky) { decide(item, 'delay_until_recursion', loop, `层级 ${item.level}`); return null; }
    if (state === Scan.Recursion && settings.recursive && e.excludeRecursion && !sticky) { decide(item, 'exclude_recursion', loop); return null; }
    if (item.decorators.includes('@@activate')) return { item, reason: 'decorator_activate' };
    if (item.decorators.includes('@@dont_activate')) { decide(item, 'decorator_suppress', loop); return null; }
    if (e.constant) return { item, reason: 'constant' };
    if (sticky) return { item, reason: 'sticky' };
    if (!e.keys.length) { decide(item, 'no_keys', loop); return null; }
    const text = scanText(item, state), options = optionsOf(item);
    const primary = e.keys.find((k) => keyHits(text, k, options));
    if (primary === undefined) { decide(item, 'no_primary_match', loop); return null; }
    if (!(e.selective && e.secondaryKeys.length)) return { item, reason: 'primary_match', detail: primary };
    const hits = e.secondaryKeys.map((k) => keyHits(text, k, options));
    const ok = e.selectiveLogic === 0 ? hits.some(Boolean)
      : e.selectiveLogic === 1 ? hits.some((hit) => !hit)
      : e.selectiveLogic === 2 ? !hits.some(Boolean)
      : e.selectiveLogic === 3 ? hits.every(Boolean)
      : false;
    if (!ok) { decide(item, 'secondary_failed', loop, primary); return null; }
    return { item, reason: 'secondary_match', detail: primary };
  }

  while (state !== Scan.None) {
    if (settings.maxRecursionSteps && settings.maxRecursionSteps <= loop) break;
    if (loop >= safetyLimit) break;
    loop++;
    textCache = new Map();
    let next: Scan = Scan.None;
    const found: Array<{ item: Item; reason: DecisionReason; detail?: string }> = [];

    // 4. 找出本轮可以激活的条目。工作量超限时停止，本轮未判断的条目逐条标明原因。
    for (let k = 0; k < items.length; k++) {
      const item = items[k];
      if (excluded.has(item.key) || activated.has(item.key)) continue;
      try {
        const hit = evaluate(item, state);
        if (hit) {
          meter.charge(WORK_WEIGHTS.candidate); // 预付收尾开销；扣不下时与未判断的条目同样处理
          found.push(hit);
        }
      } catch (error) {
        if (!(error instanceof ScanLimitReached)) throw error;
        exhausted ??= { loop, key: item.key };
        for (const rest of items.slice(k)) {
          if (!excluded.has(rest.key) && !activated.has(rest.key)) decide(rest, 'scan_limit_reached', loop);
        }
        break;
      }
    }

    // 本轮判断未完成时，属于分组的候选无法与没轮到的组员比较，不作为正常候选（不属于分组的照常处理）。
    // 一次线性过滤（此时工作量已耗尽，后续步骤都必须是线性的）。
    if (exhausted?.loop === loop) {
      let kept = 0;
      for (const hit of found) {
        if (hit.item.entry.group) decide(hit.item, 'scan_limit_reached', loop, '同组条目未判断完');
        else found[kept++] = hit;
      }
      found.length = kept;
    }

    // 5. 排序（主书优先，同类 Sticky 优先，其余保持扫描顺序）→ 分组互斥 → 概率与预算。
    const candidates = found.slice().sort((a, b) => Number(primary.has(b.item.bookId)) - Number(primary.has(a.item.bookId)) || Number(isSticky(b.item)) - Number(isSticky(a.item)) || a.item.index - b.item.index);
    const why = new Map(candidates.map((c) => [c.item.key, c]));
    const list = candidates.map((c) => c.item);
    filterGroups(list, state);

    const allTokens = incremental ? tokensOf(allCounts) : estimate(allActivatedText);
    const mainTokens = incremental ? tokensOf(mainCounts) : estimate(mainActivatedText);
    let pending = '';
    const pendingCounts: CharCounts = { ascii: 0, other: 0 };
    let ignoresLeft = list.filter((i) => i.entry.ignoreBudget).length;
    for (let k = 0; k < list.length; k++) {
      const item = list[k], e = item.entry;
      if (e.ignoreBudget) ignoresLeft--;
      const main = primary.has(item.bookId);
      if ((main ? mainOverflowed : overflowed) && !e.ignoreBudget) {
        decide(item, 'budget_exceeded', loop);
        if (ignoresLeft > 0) continue;
        for (const rest of list.slice(k + 1)) decide(rest, 'budget_exceeded', loop);
        break;
      }
      if (e.useProbability && e.probability !== 100 && !isSticky(item)) {
        const roll = rng() * 100;
        if (!(roll <= e.probability)) { excluded.add(item.key); decide(item, 'probability_failed', loop, `掷出 ${roll.toFixed(2)}，需要 ≤ ${e.probability}`); continue; }
      }
      item.content = substitute(item.content);
      // 软预算按“已激活文本 + 本轮累积文本”整体估算（参照版本语义）。默认估算器可加性计数，
      // 逐条累加与整段重算结果完全相同，避免每条都重扫已累积的全文（平方级）。
      let contentCounts: CharCounts | undefined;
      if (incremental) {
        contentCounts = countChars(item.content);
        pendingCounts.ascii += contentCounts.ascii + 1; // 末尾换行
        pendingCounts.other += contentCounts.other;
      } else pending += `${item.content}\n`;
      // Optional entries are JSON strings inside a quoted user data block.
      // Count escape expansion too, so a long run of '<' cannot evict the base request.
      const cost = incremental && /[<>&"\\\n\r\t\f\b]/.test(item.content)
        ? conservativeTokens(JSON.stringify(JSON.stringify(item.content).replace(/[<>&]/g, '\\u0000')))
        : contentCounts ? tokensOf(contentCounts) : estimate(item.content);
      const tokens = cost + 1;
      // Main candidates precede all ordinary candidates in this round, so pending
      // still contains only main text when checking a main hit.
      const committed = main ? mainUsed : used;
      if (!e.ignoreBudget && ((main ? mainTokens : allTokens) + (incremental ? tokensOf(pendingCounts) : estimate(pending)) >= budget
        || committed + tokens > budget)) {
        overflowed = true;
        if (main) mainOverflowed = true;
        excluded.add(item.key);
        decide(item, hard < soft && committed + tokens > hard ? 'hard_budget_exceeded' : 'budget_exceeded', loop, `预算 ${budget}`);
        continue;
      }
      if (committed + tokens > hard) {
        decide(item, 'hard_budget_exceeded', loop, `上限 ${hard}，已用 ${committed}，本条约 ${tokens}`);
        continue;
      }
      if (main) {
        const limit = e.ignoreBudget ? hard : budget;
        while (used + tokens > limit) {
          const last = ordinary.pop()!;
          const dropped = activated.get(last.key)!;
          used -= dropped.tokens;
          activated.delete(last.key);
          excluded.add(last.key);
          const group = recurse.get(dropped.loop);
          if (group?.delete(last.key) && !group.size) recurse.delete(dropped.loop);
          overflowed = true;
          decide(last, limit === hard ? 'hard_budget_exceeded' : 'budget_exceeded', loop, '为递归命中的主书条目让出预算');
        }
        mainUsed += tokens;
        mainRemaining--;
      } else if (primary.size) ordinary.push(item);
      used += tokens;
      const reason = why.get(item.key)!;
      activated.set(item.key, { item, content: item.content, tokens, loop, reason: reason.reason, ...(reason.detail !== undefined ? { detail: reason.detail } : {}) });
      decide(item, reason.reason, loop, reason.detail, 'activated');
    }

    // 6. 决定是否继续扫描（递归、最少激活数、延迟到递归的层级）。
    // 有意与参照版本不同：只有本轮真正激活、且未设置阻止递归的条目提供递归文本。
    // 参照版本会把被预算拒绝的条目也放进递归缓冲；王朝有硬上限，被拒绝的条目不得间接激活其他条目。
    const forRecursion = list.filter((i) => activated.get(i.key)?.loop === loop && !i.entry.preventRecursion);
    const canContinue = !overflowed || (mainRemaining > 0 && !mainOverflowed);
    if (settings.recursive && canContinue && forRecursion.length) next = Scan.Recursion;
    if (settings.recursive && canContinue && state === Scan.MinActivations && recurse.size) next = Scan.Recursion;
    if (next === Scan.None && canContinue && settings.minActivations > 0 && activated.size < settings.minActivations) {
      const depth = settings.scanDepth + skew;
      const overMax = settings.minActivationsDepthMax > 0 && depth > settings.minActivationsDepthMax || depth > input.messages.length;
      if (!overMax) { next = Scan.MinActivations; skew++; }
    }
    if (next === Scan.None && delayLevels.length) { next = Scan.Recursion; currentLevel = delayLevels.shift()!; }
    if (exhausted) next = Scan.None;
    state = next;
    if (state !== Scan.None) {
      const text = forRecursion.map((i) => i.content).join('\n');
      if (text) {
        recurse.set(loop, new Map(forRecursion.map(i => [i.key, i.content])));
        if (mainRemaining > 0) {
          const mainText = forRecursion.filter(i => primary.has(i.bookId)).map(i => i.content).join('\n');
          if (mainText && incremental) {
            const counts = countChars(mainText);
            mainCounts.ascii += counts.ascii + 1;
            mainCounts.other += counts.other;
          } else if (mainText) mainActivatedText = `${mainText}\n${mainActivatedText}`;
        }
        if (incremental) { const counts = countChars(text); allCounts.ascii += counts.ascii + 1; allCounts.other += counts.other; }
        else allActivatedText = `${text}\n${allActivatedText}`;
      }
    }
  }

  const activatedList: ActivatedEntry[] = [...activated.values()].map(({ item, content, tokens, loop: at, reason, detail }) => ({
    key: item.key, bookId: item.bookId, versionId: item.versionId, entryId: item.entry.entryId, comment: item.entry.comment,
    content, order: item.entry.order, position: item.entry.position, depth: item.entry.depth, role: item.entry.role,
    outletName: item.entry.outletName, tokens, loop: at, reason, ...(detail !== undefined ? { detail } : {}), placed: false,
    ...(item.entry.ignoreBudget ? { ignoreBudget: true } : {}),
  }));
  const { plan, placed } = planForEntries(activatedList);
  for (const entry of activatedList) entry.placed = placed.has(entry.key);
  const nextTimedState = recordActivations(timed.working, [...activated.keys()].flatMap((key) => timedEntries.get(key) ?? []), input.messageCount);

  return {
    activated: activatedList,
    plan,
    decisions: items.map((item) => decisions.get(item.key)!),
    budget: { soft, hard, limit: budget, used, overflowed },
    work: { limit: meter.limit, used: meter.used, ...(exhausted ? { exhausted } : {}) },
    loops: loop, scannedMessages,
    unsupportedKeys: [...matcher.unsupported].map(([key, reason]) => ({ key, reason })),
    nextTimedState,
  };

  /**
   * 分组互斥（就地修改 list）。组名按逗号拆分，一个条目可属于多个组。
   * 有意与参照版本不同的一处：移出列表时如果条目已经不在列表里，什么也不做
   * （参照版本此时会误删列表最后一个无关条目）。
   *
   * 工作量：拆分组名按字符计费，每个“条目 × 组名”成员和每个组名在登记时预付后续筛选、移出、抽选的开销，
   * 优先条目排序按比较步计费，分组评分走关键词匹配的计费。任何一步超限时，停止全部分组处理：
   * 正在评分的组标为“评分未完成”，其余仍在列表里的分组条目标为“分组处理未完成”并移出，
   * 不留下只处理了一部分的抽选结果。不属于分组的条目不受影响。
   */
  function filterGroups(list: Item[], scanState: Scan) {
    const grouped = list.filter((item) => item.entry.group);
    if (!grouped.length) return;
    const removed = new Set<Item>();
    const remove = (item: Item, reason: DecisionReason, detail?: string) => {
      if (removed.has(item)) return;
      removed.add(item);
      decide(item, reason, loop, detail);
    };
    const removeAllBut = (group: Item[], keep: Item | null, reason: DecisionReason, name: string) => {
      for (const item of group) if (item !== keep) remove(item, reason, `组「${name}」`);
    };
    const finish = () => {
      if (!removed.size) return;
      let w = 0;
      for (const item of list) if (!removed.has(item)) list[w++] = item;
      list.length = w;
    };
    let at: Item = grouped[0];
    const stop = () => {
      exhausted ??= { loop, key: at.key };
      for (const item of grouped) remove(item, 'scan_limit_reached', '分组处理未完成');
      finish();
    };

    // 登记（计费）。
    const groups: Record<string, Item[]> = Object.create(null);
    const activeGroups = new Set<string>();
    try {
      let overrides = 0;
      for (const item of grouped) {
        at = item;
        meter.charge(item.entry.group.length * WORK_WEIGHTS.groupChar);
        for (const name of item.entry.group.split(/,\s*/)) {
          if (!name) continue;
          meter.charge(WORK_WEIGHTS.groupMember);
          let group = groups[name];
          if (!group) { meter.charge(WORK_WEIGHTS.group); groups[name] = group = []; }
          group.push(item);
          if (item.entry.groupOverride) overrides++;
        }
      }
      meter.charge(overrides * Math.ceil(Math.log2(overrides + 2)) * WORK_WEIGHTS.groupSortStep);
      // 与参照版本一致：拿已激活条目的完整组字符串与组名比较（多组条目因此可能不被识别）。
      for (const a of activated.values()) {
        meter.charge(a.item.entry.group.length * WORK_WEIGHTS.groupChar + WORK_WEIGHTS.groupMember);
        activeGroups.add(a.item.entry.group);
      }
    } catch (error) {
      if (!(error instanceof ScanLimitReached)) throw error;
      stop();
      return;
    }
    const names = Object.keys(groups);

    // 计时效果：有 Sticky 的组只留 Sticky 条目；冷却、延迟中的条目移出。
    const hasSticky = new Map<string, boolean>();
    for (const name of names) {
      const group = groups[name];
      const sticky = group.some(isSticky);
      hasSticky.set(name, sticky);
      if (sticky) for (const item of group) if (!isSticky(item)) remove(item, 'group_sticky', `组「${name}」`);
      for (const item of group) if (timed.cooldown.has(item.key) || timed.delay.has(item.key)) remove(item, 'group_timed', `组「${name}」`);
    }
    // 分组评分：只保留得分最高的条目（仅对开启评分的条目生效）。低分条目同时移出该组，不参加后面的抽选。
    for (const name of names) {
      const group = groups[name];
      if (!settings.useGroupScoring && !group.some((i) => i.entry.useGroupScoring)) continue;
      if (hasSticky.get(name)) continue;
      let scores: number[];
      try {
        scores = group.map((item) => { at = item; return score(item, scanState); });
      } catch (error) {
        if (!(error instanceof ScanLimitReached)) throw error;
        exhausted ??= { loop, key: at.key };
        for (const item of group) remove(item, 'scan_limit_reached', `组「${name}」评分未完成`);
        stop();
        return;
      }
      // 迭代求最大值：组员数量没有上限，Math.max(...scores) 超过约 12 万个参数会触发 V8 的 RangeError。
      let max = -Infinity;
      for (const value of scores) if (value > max) max = value;
      const kept: Item[] = [];
      for (let k = 0; k < group.length; k++) {
        if ((group[k].entry.useGroupScoring ?? settings.useGroupScoring) && scores[k] < max)
          remove(group[k], 'group_scoring', `组「${name}」得分 ${scores[k]} < ${max}`);
        else kept.push(group[k]);
      }
      groups[name] = kept;
    }
    for (const name of names) {
      const group = groups[name];
      if (hasSticky.get(name)) continue;
      if (activeGroups.has(name)) { removeAllBut(group, null, 'group_already_active', name); continue; }
      if (group.length <= 1) continue;
      const priority = group.filter((i) => i.entry.groupOverride).map((item, i) => ({ item, i }))
        .sort((a, b) => b.item.entry.order - a.item.entry.order || a.i - b.i).map(({ item }) => item);
      if (priority.length) { removeAllBut(group, priority[0], 'group_priority', name); continue; }
      const total = group.reduce((sum, item) => sum + (item.entry.groupWeight ?? 100), 0);
      const roll = rng() * total;
      let acc = 0, winner: Item | null = null;
      for (const item of group) {
        acc += item.entry.groupWeight ?? 100;
        if (roll <= acc) { winner = item; break; }
      }
      if (!winner) continue;
      removeAllBut(group, winner, 'group_weighted', name);
    }
    finish();
  }
}
