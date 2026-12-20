import { parseAmount, type Currency } from '../domain/economy/money';
import type { GameState } from '../domain/state';

type Row = Record<string, unknown>;
function target(row: Row, state: GameState) {
  if (typeof row.path !== 'string') return;
  const path = row.path.replace(/^variable:/u, '');
  const match = /^\/economy\/balances\/([^/]+)\/(cash|onlineBalance)$/u.exec(path);
  if (!match || !Object.hasOwn(state.economy.currencies, match[1])) return;
  return { currency: state.economy.currencies[match[1]], account: match[2], path };
}

// Use the editor's exact decimal conversion for both authorization and replay keys.
export function balanceMinor(row: Row, state: GameState): number | undefined {
  const selected = target(row, state);
  if (!selected || (row.op !== 'set' && row.op !== 'add')) return;
  const { value, unit } = row;
  if (unit === 'minor' || unit === undefined)
    return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
  if (unit !== 'major' || (typeof value !== 'string' && typeof value !== 'number')) return;
  const text = String(value).trim();
  try {
    const amount = parseAmount(text.replace(/^[+-]/u, ''), selected.currency);
    return text.startsWith('-') ? -amount.minor : amount.minor;
  } catch { return; }
}

const cash = /现金|现钞|纸币|零钱|cash/iu;
const online = /线上|在线|电子余额|存款|银行卡|网银|onlineBalance/iu;
const increase = /增加|新增|加|提高|补发|补给|补上|补\s*\d|存入|充值|\+|add|increase/iu;
const decrease = /减少|减|降低|扣|移除|取出|subtract|deduct|decrease/iu;
const absolute = /(?:修改|设置|设定|调整).*(?:为|到|成|至)|(?:加|减|增|改|调|设|降|升|补)(?:加|少|整|置|定)?(?:为|成|到|至)|改成|换成|清零|清空|归零|=|\bset\b/iu;
const aliases: Record<string, RegExp> = {
  CNY: /RMB|人民币|块钱/iu, USD: /美金|美刀/iu, JPY: /日币/iu, HKD: /港元/iu, TWD: /台币/iu,
};

function currencyIn(clause: string, state: GameState) {
  const currencies = Object.values(state.economy.currencies);
  const upper = clause.toUpperCase();
  const named = currencies.filter(c => upper.includes(c.id) || upper.includes(c.name.toUpperCase())
    || (Object.hasOwn(aliases, c.id) && aliases[c.id].test(clause)));
  if (named.length) return named.map(c => c.id);
  // Prefer HK$ / JP¥ over their single-character suffixes.
  const symbol = currencies.filter(c => upper.includes(c.symbol.normalize('NFKC').toUpperCase()))
    .sort((a, b) => b.symbol.length - a.symbol.length)[0];
  if (symbol) return [symbol.id];
  const existing = Object.keys(state.economy.balances);
  return [existing.length === 1 && !/元|块/u.test(clause) ? existing[0] : 'CNY'];
}

const digits = '零一二三四五六七八九';
const places: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000, 亿: 100000000 };
function chineseNumber(text: string) {
  const [whole, decimal] = text.replaceAll('两', '二').replaceAll('〇', '零').split('点');
  let total = 0, group = 0, digit = 0;
  for (const ch of whole) {
    const place = places[ch];
    if (!place) digit = digit * 10 + digits.indexOf(ch);
    else {
      if (place < 10000) group += (digit || 1) * place;
      else { total += (group + digit) * place; group = 0; }
      digit = 0;
    }
  }
  return String(total + group + digit) + (decimal ? '.' + Array.from(decimal, ch => digits.indexOf(ch)).join('') : '');
}

function requestedMinor(clause: string, currency: Currency, explicitPath: boolean) {
  if (/清零|清空|归零/u.test(clause)) return 0;
  const number = /[+-]?(?:\d+(?:\.\d+)?[十百千万亿]?|[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二三四五六七八九]+)?)(?![\d次下])/gu;
  const parts = [...clause.matchAll(number)];
  const last = parts.at(-1);
  if (!last || /^(?:%|倍)/u.test(clause.slice(last.index + last[0].length).trim())) return;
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
  } catch { return; }
}

/** Match an individual instruction. A number, account or currency in another clause cannot expand this one. */
export function permitsBalance(text: string, row: Row, state: GameState): boolean {
  const selected = target(row, state);
  if (!selected) return false;
  const { currency, account, path } = selected;
  const minor = balanceMinor(row, state);
  const clauses = text.normalize('NFKC').replace(/(\d),(?=\d{3}(?:\D|$))/gu, '$1')
    .replace(/([元钱块\d])(?:再|并|和)/gu, '$1,')
    .split(/[,;。\n]|然后|并且|同时|\band\b/iu);
  return clauses.some(clause => {
    const explicit = clause.includes(path);
    if (!explicit && !cash.test(clause) && !online.test(clause) && !/余额|资金|钱|币|元|块|账户/iu.test(clause)) return false;
    if (!currencyIn(clause, state).includes(currency.id)) return false;
    if (account === 'cash' ? online.test(clause) && !cash.test(clause) : !online.test(clause)) return false;
    if (row.op === 'delete') return /删除|移除|去掉|删掉|delete|remove/iu.test(clause);
    if (row.op === 'set' && row.value === null) return /未知|未确定|未设定|null/iu.test(clause);
    if (minor === undefined) return false;
    const amount = requestedMinor(clause.replace(path, ''), currency, explicit);
    if (amount === undefined) return false;
    if (absolute.test(clause)) return row.op === 'set' && amount === minor;
    if (row.op !== 'add') return false;
    if (decrease.test(clause)) return minor === -Math.abs(amount);
    return (increase.test(clause) || amount < 0) && minor === amount;
  });
}
