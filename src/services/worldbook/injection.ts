import { officialIds, type MainWorldview } from '../../domain/worldbook/mainWorldbook';
import { triggerSettings } from '../../domain/worldbook/preferences';
import { DECISION_TEXT, planForEntries, type InjectionPlan } from '../../domain/worldbook/trigger';
import { conservativeTokens } from '../../domain/worldbook/triggerSupport';
import { ENTRY_POSITIONS } from '../../domain/worldbook/schema';
import { promptManifest } from '../../prompts/manifest';
import { readEffectivePrompt } from '../../prompts/loader';
import type { AiMessage } from '../ai/protocols';
import { insertPlayerWorldbook, type PlayerWorldbook } from '../../prompts/playerWorldbook';
import { capacity, fitSerialized, requireCapacity, wireLimit } from './capacity';
import { withWorldbookLibrary } from './mainWorldview';
import { prepareStoryWorldbook, type StoryWorldbookInput } from './storyWorldbook';

export async function officialTexts(view: MainWorldview) {
  return Promise.all(
    officialIds.filter((id) => view.official[id]).map((id) => readEffectivePrompt(id, view.officialOverrides ?? {}))
  );
}

type Row = {
  title: string;
  reason: string;
  loop: number;
  included: boolean;
  tokens: number;
  position?: number;
  depth?: number;
};
export interface InjectionReport {
  channel: string;
  slots: string[];
  sources: string[];
  budget: ReturnType<typeof capacity>;
  foundationTokens: number;
  used: number;
  scanned: number;
  scanDepth: number;
  loops: number;
  stop: string;
  notes: string[];
  rows: Row[];
  total: number;
  included?: number;
  wireTokens?: number;
  optionalTokens?: number;
  via?: 'worker' | 'main-thread';
}
// Local-only, bounded view. Never attach these names or observations to error uploads.
let reports: InjectionReport[] = [];
const listeners = new Set<() => void>();
export const recentInjections = () => reports;
export function watchInjections(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
function publish(report: InjectionReport) {
  reports = [report, ...reports.filter((r) => r.channel !== report.channel)].slice(0, 16);
  listeners.forEach((fn) => fn());
}

// Community jf's field traversal. Scan the completed task input, never the prompt,
// injected foundation, credentials, or a truncated prefix of the player's edits.
export function settingText(input: unknown) {
  const parts: string[] = [];
  function collect(value: unknown) {
    if (typeof value === 'string') {
      if (value.trim()) parts.push(value.trim());
    } else if (value && typeof value === 'object') {
      for (const child of Object.values(value)) collect(child);
    }
  }
  collect(input);
  return parts.join('\n');
}

// Creation has no chat history. Flatten only supported locations and de-duplicate
// there, without changing ST placement or repeated entries in an actual turn.
function creationPlan(plan: InjectionPlan): InjectionPlan {
  const contents = [
    ...plan.before,
    ...plan.after,
    ...plan.authorNoteTop,
    ...plan.authorNoteBottom,
    ...plan.exampleMessages.map((e) => e.content),
    ...plan.atDepth.flatMap((e) => e.contents),
  ];
  return {
    before: [...new Set(contents.filter(Boolean))],
    after: [],
    authorNoteTop: [],
    authorNoteBottom: [],
    atDepth: [],
    exampleMessages: [],
    outlets: {},
  };
}

function describeSlots(view: MainWorldview) {
  const legacy = [...view.books];
  const slots = view.slots ?? officialIds.map((id) => (view.official[id] ? true : legacy.shift()?.bookId));
  const describe = (book: MainWorldview['books'][number]) => book.title + ' · 书库 · ' + book.versionId;
  return [
    ...slots.map((slot, index) => {
      if (!slot) return '停用';
      if (slot === true) {
        const module = promptManifest.modules.find((m) => m.id === officialIds[index])!;
        return (
          module.title +
          ' · ' +
          (view.officialOverrides?.[officialIds[index]] === undefined ? '官方' : '本地修改') +
          ' v' +
          module.version
        );
      }
      return describe(view.books.find((book) => book.bookId === slot)!);
    }),
    ...(!view.slots ? legacy.map(describe) : []),
  ];
}

interface RequestInput {
  channel: string;
  view: MainWorldview;
  scan: Pick<StoryWorldbookInput, 'messages' | 'trigger' | 'messageCount' | 'seed'>;
  messages: readonly AiMessage[];
  foundation?: AiMessage;
  talent?: AiMessage;
  history?: readonly AiMessage[];
  output?: number;
  signal?: AbortSignal;
  preview?: boolean;
  creation?: boolean;
}

export async function prepareWorldbookRequest(input: RequestInput) {
  const { view, foundation, talent, scan, messages, output, signal, preview } = input;
  const prefs = await withWorldbookLibrary((lib) => lib.preferences());
  const required = talent ? [...messages, talent] : messages;
  const budget = capacity(prefs, foundation ? [...required, foundation] : required, output);
  const texts = await officialTexts(view);
  const report: InjectionReport = {
    channel: input.channel,
    slots: describeSlots(view),
    sources: [],
    budget,
    foundationTokens:
      texts.reduce((sum, t) => sum + conservativeTokens(t), 0) +
      (foundation
        ? conservativeTokens(foundation.content)
        : input.creation
          ? conservativeTokens(JSON.stringify(view.books))
          : 0),
    used: 0,
    scanned: 0,
    scanDepth: prefs.scanDepth,
    loops: 0,
    stop: '没有启用需要扫描的世界书',
    notes: [],
    rows: [],
    total: 0,
  };
  const check = (remaining: number) => {
    if (remaining < 0) {
      const stop = '必要上下文与输出预留超过容量，本次未发送';
      if (!preview) publish({ ...report, stop });
      requireCapacity(remaining);
    }
  };
  const playerWorldbook: PlayerWorldbook = { foundation, ...(talent && { talent }), history: input.history };
  const limit = wireLimit(budget, required.length);
  if (preview && budget.input > limit) {
    report.stop = '容量不足';
    report.notes.push('必要输入与输出预留超过容量，正式请求将停止发送。这里仅预览必要输入，未追加触发条目。');
    return { playerWorldbook, verifyWire, report };
  }
  const result = await prepareStoryWorldbook(
    {
      ...scan,
      mainBooks: view.books,
      settings: triggerSettings(prefs),
      contextTokens: prefs.contextTokens,
      storyRemainingTokens: Math.max(0, budget.remaining),
    },
    { signal }
  ).catch(() => ({ status: 'skipped' as const, message: '世界书触发扫描失败，本次未插入补充条目。' }));
  if (result.status === 'ok') {
    playerWorldbook.plan = input.creation ? creationPlan(result.plan) : result.plan;
    const details = result.result;
    const names = new Map(result.books.map((b) => [b.ref.bookId, b.title]));
    report.sources = result.books.map(
      (b) => b.title + ' · ' + (b.ref.keywordsOnly ? '主书关键词' : '普通') + ' · ' + b.ref.versionId
    );
    report.via = result.via;
    report.loops = details?.loops ?? 1;
    report.scanned = details?.scannedMessages ?? 0;
    report.total = details?.decisions.length ?? 0;
    const hits = new Map(result.activated.map((a) => [a.key, a]));
    const main = new Set(view.books.map(b => b.bookId));
    // Keep ST placement independent of removal priority. Identical text in two
    // positions is still two distinct entries, except for creation's flat list.
    const eligible = result.activated.filter(a => a.placed && a.position !== ENTRY_POSITIONS.outlet);
    const priorityOrder = [...eligible.filter(a => main.has(a.bookId)), ...eligible.filter(a => !main.has(a.bookId))];
    const seen = new Set<string>();
    const selected = priorityOrder.filter(a => {
      if (!input.creation) return true;
      if (seen.has(a.content)) return false;
      seen.add(a.content);
      return true;
    });
    report.included = selected.length;
    report.used = selected.reduce((sum, a) => sum + a.tokens, 0);
    const rank = new Map(selected.map((a, i) => [a.key, i]));
    const rowKeys: string[] = [];
    const rows = details?.decisions ?? [];
    const overflow = rows.some((d) => d.reason === 'hard_budget_exceeded' || d.reason === 'budget_exceeded');
    if (result.missing) report.notes.push(`有 ${result.missing} 本启用的书缺少书目或版本摘要，已跳过。请检查本地书库。`);
    if (result.incomplete) report.notes.push('世界书达到扫描工作量上限，本次使用已找到的资料。');
    if (overflow) report.notes.push('世界书预算不足，部分命中条目未注入。');
    if (details?.unsupportedKeys.length) report.notes.push('部分正则不在安全支持范围内，已跳过。');
    report.stop = result.incomplete
      ? '扫描工作量达到上限'
      : overflow
        ? '预算不足'
        : !prefs.recursive
          ? '递归关闭'
          : prefs.maxRecursionSteps && report.loops >= prefs.maxRecursionSteps
            ? '达到递归轮数'
            : '没有新的可递归条目';
    // Keep hits and omissions visible even in very large libraries.
    const priority = (d: (typeof rows)[number]) =>
      rank.get(d.key) ?? selected.length + (hits.has(d.key) ? 0 : d.reason.endsWith('budget_exceeded') ? 1 : 2);
    for (const d of rows.length > 500 ? [...rows].sort((a, b) => priority(a) - priority(b)) : rows) {
      if (report.rows.length >= 500) break;
      const entry = hits.get(d.key);
      const eligible = !!entry?.placed && entry.position !== ENTRY_POSITIONS.outlet;
      const duplicate = eligible && !rank.has(d.key);
      rowKeys.push(d.key);
      report.rows.push({
        title: (names.get(d.bookId) ?? '') + ' · ' + (d.comment || d.entryId),
        loop: d.loop ?? 0,
        included: eligible && !duplicate,
        tokens: entry?.tokens ?? 0,
        position: entry?.position,
        depth: entry?.depth,
        reason: duplicate ? '重复内容已合并' : entry && !eligible ? '空正文或无可用注入位置' : DECISION_TEXT[d.reason],
      });
    }
    if (selected.length) {
      const soft = Math.floor((prefs.contextTokens * prefs.budgetPercent) / 100);
      const hasExempt = selected.some(a => a.ignoreBudget);
      const planAt = (n: number, skipExempt = false) => {
        const retained = eligible.filter(a => (rank.get(a.key) ?? Infinity) < n && !(skipExempt && a.ignoreBudget));
        const { plan } = planForEntries(retained);
        return input.creation ? creationPlan(plan) : plan;
      };
      if (input.creation && selected.length < eligible.length) playerWorldbook.plan = planAt(selected.length);
      let count = selected.length;
      playerWorldbook.fit = render => {
        const fitted = fitSerialized(count, (n, skip) => render(planAt(n, skip)), limit, prefs.budgetCap, soft, hasExempt);
        report.optionalTokens = fitted.optionalTokens;
        report.included = fitted.count;
        report.used = selected.slice(0, fitted.count).reduce((sum, a) => sum + a.tokens, 0);
        if (fitted.count < count) {
          count = fitted.count;
          playerWorldbook.plan = planAt(count);
          report.stop = '封装后预算不足';
          report.notes.push(`按实际请求预算保留 ${count} 条补充资料，优先保留主书关键词。`);
          report.rows.forEach((row, i) => {
            if (row.included && rank.get(rowKeys[i])! >= count) {
              row.included = false;
              row.reason = '封装后超出世界书预算';
            }
          });
        }
        return fitted.wire;
      };
      if (preview) {
        playerWorldbook.fit(plan => ({
          init: { body: JSON.stringify(insertPlayerWorldbook(messages, { ...playerWorldbook, plan })) },
        }));
      }
    }
  } else if (result.status === 'skipped') {
    report.stop = '未完成扫描';
    report.notes.push(result.message.replace('本次未使用玩家世界书', '本次未插入触发条目，基础资料已保留'));
  }
  if ('omitted' in result && result.omitted?.length) {
    report.sources.push(...result.omitted.map(b => b.title + ' · ' + b.ref.versionId + ' · 数量上限未扫描'));
    report.notes.push(`优先保留本回合冻结的主世界书，因扫描数量上限，${result.omitted.length} 本普通世界书未参与扫描。`);
  }
  function verifyWire(body: string) {
    const wireTokens = conservativeTokens(body);
    check(limit - wireTokens);
    if (!preview) publish({ ...report, wireTokens });
  }
  return { playerWorldbook, verifyWire, report };
}
