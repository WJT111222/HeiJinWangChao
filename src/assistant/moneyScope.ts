import { currencyFor, parseAmount, type Currency } from '../domain/economy/money';
import { atPath, parsePointer, pointer, variableRecord } from '../domain/playerVariables';
import type { GameState } from '../domain/state';
import { labels } from '../ui/settings/variableSections';
import { chineseNumber, places } from './valueScope';

type Row = Record<string, unknown>;
type Batch = readonly unknown[];
const pathOf = (row: Row) => typeof row.path === 'string' ? row.path.replace(/^variable:/u, '') : '';

/** Only inspect earlier changes affecting the currency binding. A batch may create an asset
 * and then adjust it, or replace its currency before adjusting its value. */
function fieldAt(state: GameState, path: string[], rows: Batch, index: number): unknown {
  if (index) {
    const field = pointer(path);
    for (let i = index - 1; i >= 0; i--) {
      const row = rows[i];
      if (!variableRecord(row) || row.op === 'add') continue;
      const parent = pathOf(row);
      if (!parent || !(field === parent || field.startsWith(parent + '/'))) continue;
      const prefix = parsePointer(parent);
      const rest = path.slice(prefix.length);
      if (row.op === 'push') {
        const current = fieldAt(state, prefix, rows, i);
        if (!Array.isArray(current)) return;
        if (!rest.length) return [...current, row.value];
        if (Number(rest[0]) === current.length) return atPath(row.value, rest.slice(1));
        continue;
      }
      return row.op === 'delete' ? undefined : atPath(row.value, rest);
    }
  }
  return atPath(state, path);
}

export function currencyAtPath(state: GameState, path: string[], rows: Batch = [], index = rows.length) {
  const [root, table, id, account] = path;
  if (root === 'economy' && table === 'balances' && path.length === 4 && ['cash', 'onlineBalance'].includes(account)) return id;
  const field = path.at(-1);
  if (!field) return;
  const key = field === 'referenceValue' ? 'referenceCurrencyId'
    : ['amount', 'principal', 'outstanding', 'estimatedValue', 'minor'].includes(field) ? 'currencyId' : undefined;
  if (!key) return;
  const currency = fieldAt(state, [...path.slice(0, -1), key], rows, index);
  return typeof currency === 'string' ? currency : undefined;
}

export function moneyCurrencyId(row: Row, state: GameState, rows: Batch = [], index = rows.length) {
  try { return currencyAtPath(state, parsePointer(pathOf(row)), rows, index); }
  catch { return; }
}

/** Preserve parseAmount errors in the editor. Invalid representations cannot become replay keys. */
export function majorToMinor(value: unknown, id: string | undefined, state: GameState) {
  if (!id || (typeof value !== 'string' && typeof value !== 'number')) throw new Error('需要明确的金额路径、币种和金额。');
  const text = String(value).trim();
  const amount = parseAmount(text.replace(/^[+-]/u, ''), currencyFor(state.economy.currencies, id));
  return text.startsWith('-') ? -amount.minor : amount.minor;
}

export function moneyMinor(row: Row, state: GameState, rows: Batch = [], index = rows.length): number | undefined {
  const id = moneyCurrencyId(row, state, rows, index);
  if (!id || !Object.hasOwn(state.economy.currencies, id) || (row.op !== 'set' && row.op !== 'add')) return;
  const { value, unit } = row;
  if (unit === 'minor' || unit === undefined)
    return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
  if (unit !== 'major') return;
  try { return majorToMinor(value, id, state); }
  catch { return; }
}

export function balanceMinor(row: Row, state: GameState) {
  if (pathOf(row).startsWith('/economy/balances/')) return moneyMinor(row, state);
}

const cash = /现金|现钞|纸币|零钱|cash/iu;
const online = /线上|在线|电子余额|存款|银行卡|网银|onlineBalance/iu;
const increase = /增加|新增|加|提高|补发|补给|补上|补\s*\d|存入|充值|\+|add|increase/iu;
const decrease = /减少|减|降低|扣|移除|取出|subtract|deduct|decrease/iu;
const absolute = /(?:修改|设置|设定|调整).*(?:为|到|成|至)|(?:加|减|增|改|调|设|降|升|补)(?:加|少|整|置|定)?(?:为|成|到|至)|改成|换成|清零|清空|归零|=|\bset\b/iu;
const aliases: Record<string, RegExp> = {
  CNY: /RMB|人民币|块钱/iu, USD: /美金|美刀/iu, JPY: /日币/iu, HKD: /港元/iu, TWD: /台币/iu,
};

function currencyIn(clause: string, state: GameState, fallback?: string, account?: string) {
  const currencies = Object.values(state.economy.currencies);
  const upper = clause.toUpperCase();
  const named = currencies.filter(c => new RegExp(`(?:^|[^A-Z0-9_-])${c.id}(?![A-Z0-9_-])`, 'u').test(upper) || upper.includes(c.name.toUpperCase())
    || (Object.hasOwn(aliases, c.id) && aliases[c.id].test(clause)));
  if (named.length) return named.length === 1 ? [named[0].id] : [];
  // Prefer HK$ / JP¥ over their single-character suffixes.
  const symbols = currencies.map(c => ({ id: c.id, value: c.symbol.normalize('NFKC').toUpperCase() }))
    .filter(c => upper.includes(c.value)).sort((a, b) => b.value.length - a.value.length);
  if (symbols.length) return symbols[0].value.length > (symbols[1]?.value.length ?? 0) ? [symbols[0].id] : [];
  if (/\p{Sc}/u.test(clause)) return [];
  if (fallback) return [fallback];
  // A requested account can supply its unit only when exactly one live balance
  // matches. Null is an existing balance; a missing account is not a candidate.
  const existing = Object.entries(state.economy.balances).filter(([, balance]) =>
    account !== undefined && Object.hasOwn(balance, account));
  return existing.length === 1 ? [existing[0][0]] : [];
}

function requestedMinor(clause: string, currency: Currency, explicitPath: boolean) {
  if (/清零|清空|归零/u.test(clause)) return 0;
  const number = /[+-]?(?:\d+(?:\.\d+)?[十百千万亿]?|[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二三四五六七八九]+)?)(?![\d次下])/gu;
  const parts = [...clause.matchAll(number)];
  const last = parts.at(-1);
  if (!last) return;
  if (/^(?:%|倍)/u.test(clause.slice(last.index + last[0].length).trim())) return NaN;
  let text = last[0].replace(/^[+-]/u, '');
  let precision = /最小单位|minor|\d分(?!钟)/iu.test(clause) || (explicitPath && !/元|块|主单位|major/iu.test(clause))
    ? 0 : currency.precision;
  if (/^\d/u.test(text)) {
    const place = places[text.at(-1)!];
    if (place) {
      precision += Math.log10(place);
      text = text.slice(0, -1);
    }
  } else text = chineseNumber(text);
  try {
    const value = parseAmount(text, { ...currency, precision }).minor;
    return last[0].startsWith('-') ? -value : value;
  } catch { return NaN; }
}

const fields: Record<string, RegExp> = {
  principal: /本金|principal/iu, outstanding: /未偿|余额|尚欠|剩余|outstanding/iu,
  amount: /收入|工资|薪资|报酬|奖励|amount/iu, estimatedValue: /资产|估值|房产|车辆|estimatedValue/iu,
  referenceValue: /物品|参考价|referenceValue/iu, minor: /金额|minor/iu,
};

function subject(clause: string, parts: string[], state: GameState) {
  const key = parts.at(-1)!;
  const owner = atPath(state, parts.slice(0, -1));
  const namedIn = (entry: unknown) => variableRecord(entry) && [entry.id, entry.name, entry.creditor, entry.source]
    .some(value => typeof value === 'string' && !!value && clause.includes(value));
  const named = namedIn(owner);
  if (!named) {
    const table = atPath(state, parts.slice(0, -2));
    if (variableRecord(table) && Object.values(table).some(namedIn)) return false;
  }
  if (key === 'estimatedValue') {
    const tables = ['vehicles', 'properties', 'otherAssets'].filter(table => clause.includes(labels[table]));
    if (tables.length && !tables.includes(parts[1])) return false;
  }
  if (key === 'outstanding' || key === 'principal') {
    if (!named && /余额/u.test(clause) && !/债务|借款|负债|欠款|贷款/u.test(clause)) return false;
    if (fields.principal.test(clause) || fields.outstanding.test(clause)) return fields[key].test(clause);
    return named || /债务|借款|负债|欠款|贷款/u.test(clause);
  }
  return named || fields[key]?.test(clause);
}

/** Match each instruction against this amount path before comparing prices.
 * Another asset or another field cannot grant or override a price for this row. */
export function permitsMoney(text: string, row: Row, state: GameState, rows: Batch = [], index = rows.length): boolean | undefined {
  const path = pathOf(row);
  const balance = path.startsWith('/economy/balances/');
  const id = moneyCurrencyId(row, state, rows, index);
  if (!id) return balance || path === '/economy/balances' ? false : undefined;
  if (!Object.hasOwn(state.economy.currencies, id)) return false;
  const currency = state.economy.currencies[id];
  const parts = parsePointer(path);
  const minor = moneyMinor(row, state, rows, index);
  const clauses = text.normalize('NFKC').replace(/(\d),(?=\d{3}(?:\D|$))/gu, '$1')
    .replace(/([元钱块\d])(?:再|并|和)/gu, '$1,')
    .split(/[,;。\n]|然后|并且|同时|\band\b/iu);
  let open = false, specifiedAmount = false;
  const matched = clauses.some(clause => {
    const specified = clause.match(/\/[\w~-]+(?:\/[\w~-]+)*/gu);
    const explicit = !!specified?.includes(path);
    if (specified && !explicit) return false;
    if (balance) {
      if (!explicit && !cash.test(clause) && !online.test(clause)
        && (!/余额|资金|钱|币|元|块|账户/iu.test(clause) || /债务|收入|资产|估值|物品|本金|未偿|参考价/u.test(clause))) return false;
      if (parts[3] === 'cash' ? online.test(clause) && !cash.test(clause) : !online.test(clause)) return false;
    } else if (!explicit && !subject(clause, parts, state)) return false;
    const instruction = clause.replace(path, '');
    const sameCurrency = currencyIn(instruction, state, balance && !explicit ? undefined : id,
      balance && (cash.test(clause) || online.test(clause)) ? parts[3] : undefined).includes(id);
    if (row.op === 'delete') return sameCurrency && /删除|移除|去掉|删掉|delete|remove/iu.test(clause);
    if (row.op === 'set' && row.value === null) return sameCurrency && /未知|未确定|未设定|null/iu.test(clause);
    if (minor === undefined) return false;
    const denominated = instruction.includes(currency.name) || instruction.toUpperCase().includes(id)
      || instruction.includes(currency.symbol);
    const request = instruction.replace(currency.name, '');
    const amount = requestedMinor(request, currency, explicit && !denominated);
    if (amount === undefined) {
      // A delegated appraisal need not state a price. Never fall back here for a malformed explicit amount.
      if (!sameCurrency || balance || /\d/u.test(request)) return false;
      open ||= increase.test(request) || decrease.test(request)
        ? row.op === 'add' && (decrease.test(request) ? minor < 0 : minor > 0)
        : /调整|修改|修正|更新|重估|校正|自行|酌情/u.test(request);
      return false;
    }
    specifiedAmount = true;
    if (!sameCurrency) return false;
    if (absolute.test(request)) return row.op === 'set' && amount === minor;
    if (row.op !== 'add') return false;
    if (decrease.test(request)) return minor === -Math.abs(amount);
    return (increase.test(request) || amount < 0) && minor === amount;
  });
  // Multiple explicit changes may target the same field. Keep each match,
  // and consult a general instruction only if there was no specified amount.
  return matched || open && !specifiedAmount;
}

export function permitsBalance(text: string, row: Row, state: GameState) {
  return pathOf(row).startsWith('/economy/balances/') && !!permitsMoney(text, row, state);
}
