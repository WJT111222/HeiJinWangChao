import { variableStatements } from '../../parsers/variableText/isolation';
import type { JsonValue } from '../../parsers/variableText';

const record = (value: unknown): value is Record<string, JsonValue> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const account = (value: JsonValue): JsonValue =>
  value === 'cash' || value === 'onlineBalance' ? { currencyId: 'CNY', kind: value } : value;

export function explicitFixtureOrganization(value: unknown) {
  if (!record(value)) return value;
  const copy = { ...value };
  for (const [field, currency] of [['funds','fundsCurrencyId'],['assetsEstimate','assetsCurrencyId'],['liquidityEstimate','liquidityCurrencyId']])
    if (Object.hasOwn(copy, field) && !Object.hasOwn(copy, currency)) copy[currency] = 'CNY';
  return copy;
}
export function explicitFixtureDelivery<T extends object>(value: T): T {
  if (!record(value)) return value;
  if (value.kind === 'asset') return { currencyId: 'CNY', ...value };
  if (value.kind === 'money') return { currencyId: 'CNY', account: 'onlineBalance', ...value };
  return value;
}
function explicitValue(path: string, value: JsonValue): JsonValue {
  if (/^items\[[^\]]+\]\.referenceValue$/u.test(path) && (typeof value === 'number' || value === null))
    return { currencyId: 'CNY', minor: value };
  if (!record(value)) return value;
  const next = { ...value };
  const tag = (field: string, key = 'currencyId') => {
    const row = next[field];
    if (record(row) && !Object.hasOwn(row, key)) next[field] = { [key]: 'CNY', ...row };
  };
  const ref = (...fields: string[]) => {
    for (const field of fields) if (Object.hasOwn(next, field)) next[field] = account(next[field]);
  };
  if (path === 'opening.initialState') {
    const balances = Array.isArray(next.balances) ? [...next.balances] : [];
    for (const kind of ['cash', 'onlineBalance']) if (Object.hasOwn(next, kind)) {
      balances.push({ account: { currencyId: 'CNY', kind }, amount: next[kind] });
      delete next[kind];
    }
    if (balances.length) next.balances = balances;
    if (Array.isArray(next.expectedIncomes))
      next.expectedIncomes = next.expectedIncomes.map(income => record(income) ? { currencyId:'CNY', ...income } : income);
  } else if (path.startsWith('economy.incomes[')) next.currencyId ??= 'CNY';
  else if (path.startsWith('economy.debts[')) {
    tag('debt');
    ref('account');
    if (path.endsWith('.increases') || path.endsWith('.terms') && ('principal' in next || 'outstanding' in next))
      next.currencyId ??= 'CNY';
  } else if (path === 'economy.transfers') ref('from', 'to');
  else if (path.endsWith('.purchase') && /^(economy\.|items\[)/u.test(path)) {
    ref('account');
    for (const field of ['vehicle', 'property', 'asset']) tag(field);
    if (record(next.item) && 'referenceValue' in next.item) tag('item', 'referenceCurrencyId');
  } else if (path.startsWith('economy.assets[')) {
    if (path.endsWith('.reacquisition')) ref('account');
    if (path.endsWith('.disposition')) tag('income');
  } else if (/^economy\.(properties|vehicles|otherAssets)\[[^\]]+\](?:\.valuation)?$/u.test(path)) next.currencyId ??= 'CNY';
  else if (/^items\[[^\]]+\]$/u.test(path) && 'referenceValue' in next) next.referenceCurrencyId ??= 'CNY';
  else if (path.startsWith('organizations[')) return explicitFixtureOrganization(next) as JsonValue;
  else if (path === 'system.restockShop' && Array.isArray(next.products)) {
    next.products = next.products.map(row => record(row) && record(row.delivery)
      ? { ...row, delivery: explicitFixtureDelivery(row.delivery) } : row);
  } else if (path === 'system.proposeTask' || path === 'system.updateTask') {
    const key = path === 'system.proposeTask' ? 'task' : 'changes';
    const row = next[key];
    if (record(row) && record(row.reward) && Array.isArray(row.reward.deliveries)) next[key] = {
      ...row, reward: { ...row.reward, deliveries: row.reward.deliveries.map(item => record(item) ? explicitFixtureDelivery(item) : item) },
    };
  }
  return next;
}

/** Upgrade only mocked executable output. Saved drafts/receipts and diagnostics stay in their original format. */
export function explicitMoneyFixture(text: string): string {
  const statements = variableStatements(text);
  if (!statements.ok) return text;
  let result = text;
  for (const { ast } of [...statements.value].reverse()) {
    if (!ast || ast.value === undefined) continue;
    const start = ast.source.start.offset, end = ast.source.end.offset;
    const statement = text.slice(start,end);
    const match = /^(\s*(?:set|add|push)\s+)([^=\s]+)(\s*=\s*)/u.exec(statement);
    if (!match) continue;
    const path = match[2].replace(/^(gameState\.)?economy\.(cash|onlineBalance)$/u, '$1economy.balances[CNY].$2');
    const value = explicitValue(path.replace(/^gameState\./u, ''), ast.value);
    if (path === match[2] && JSON.stringify(value) === JSON.stringify(ast.value)) continue;
    result = result.slice(0,start) + match[1] + path + match[3] + JSON.stringify(value) + result.slice(end);
  }
  return result;
}
