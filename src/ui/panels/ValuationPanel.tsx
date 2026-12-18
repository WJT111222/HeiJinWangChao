import { useMemo, useState } from 'react';
import { DomainCommandSchema } from '../../domain/commands';
import { FxQuoteSchema, playerValuationEntries, valueHoldings, type FxQuote, type ValuationEntry } from '../../domain/economy/exchange';
import type { GameState } from '../../domain/state';
import { dateTime, recordMoney } from './playerView';
import { accountLabels } from './economyView';

const scopes = { account: '流动资金', asset: '资产', debt: '未偿债务' } as const;
const origins = { story: '剧情报价', player: '玩家输入', ai_estimate: 'AI 估算' } as const;

function latestQuotes(state: GameState) {
  const quotes = new Map<string, FxQuote>();
  for (const receipt of state.appliedCommands) {
    if (!receipt.exchange) continue;
    try {
      const command = DomainCommandSchema.safeParse(JSON.parse(receipt.fingerprint));
      if (!command.success || command.data.type !== 'ExchangeFunds') continue;
      const { quote } = command.data;
      const direction = quote.fromCurrencyId + '/' + quote.toCurrencyId;
      if (Date.parse(quote.asOf) > Date.parse(state.worldClock)) continue;
      const prior = quotes.get(direction);
      if (!prior || Date.parse(quote.asOf) >= Date.parse(prior.asOf)) quotes.set(direction, quote);
    } catch {
      // Undecodable historical receipts do not provide a usable quotation.
    }
  }
  return quotes;
}

function label(state: GameState, entry: ValuationEntry) {
  if (entry.kind === 'account') {
    const kind = entry.id.endsWith(':cash') ? 'cash' : 'onlineBalance';
    return `${entry.currencyId} ${accountLabels[kind]}`;
  }
  const { properties, vehicles, otherAssets, debts } = state.economy;
  return entry.kind === 'debt' ? debts[entry.id]?.creditor ?? entry.id
    : (properties[entry.id] ?? vehicles[entry.id] ?? otherAssets[entry.id])?.name ?? entry.id;
}

export function ValuationPanel({ state }: { state: GameState }) {
  const [target, setTarget] = useState('');
  const entries = useMemo(() => playerValuationEntries(state), [state]);
  const previous = useMemo(() => latestQuotes(state), [state]);
  return <section className="economy-valuation" aria-label="折合估值">
    <h3>折合估值</h3>
    <label>目标币种<select value={target} onChange={event => setTarget(event.target.value)}>
      <option value="">选择币种</option>
      {Object.values(state.economy.currencies).map(currency =>
        <option key={currency.id} value={currency.id}>{currency.name}（{currency.id}）</option>)}
    </select></label>
    {target && <ValuationForm key={target} state={state} entries={entries} target={target} previous={previous} />}
  </section>;
}

function ValuationForm({ state, entries, target, previous }: {
  state: GameState;
  entries: ValuationEntry[];
  target: string;
  previous: Map<string, FxQuote>;
}) {
  const [rates, setRates] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Record<string, FxQuote>>({});
  const [calculated, setCalculated] = useState(false);
  const { currencies } = state.economy;
  const sources = [...new Set(entries.map(entry => entry.currencyId))].filter(id => id !== target);
  const quote = (id: string) => FxQuoteSchema.safeParse(picked[id] ?? {
    fromCurrencyId: id, toCurrencyId: target, rate: rates[id] ?? '', asOf: state.worldClock,
    source: 'player', note: '本次折合估值手动输入',
  });
  const validQuotes = sources.flatMap(id => {
    const result = quote(id);
    return result.success ? [result.data] : [];
  });
  const invalid = calculated ? sources.filter(id => rates[id]?.trim() && !quote(id).success) : [];
  const result = calculated ? computeValuation(state, entries, target, validQuotes) : undefined;
  const converted = new Map(result?.all.converted.map(row => [row.kind + ':' + row.id, row]));
  const show = (amount: number | bigint | null, id: string) => recordMoney(amount, id, currencies);
  return <form onSubmit={event => { event.preventDefault(); setCalculated(true); }}>
    {sources.map(id => {
      const historical = previous.get(id + '/' + target);
      return <div key={id} className="valuation-rate">
        <label>{id} → {target}
          <input value={rates[id] ?? ''} inputMode="decimal" maxLength={37}
            aria-label={`1 ${id} 等于多少 ${target}`}
            aria-invalid={invalid.includes(id) || undefined}
            onChange={event => {
              setRates({ ...rates, [id]: event.target.value });
              const next = { ...picked };
              delete next[id];
              setPicked(next);
              setCalculated(false);
            }} />
        </label>
        {historical && <button type="button" onClick={() => {
          setRates({ ...rates, [id]: historical.rate });
          setPicked({ ...picked, [id]: historical });
          setCalculated(false);
        }}>使用 {id} → {target} 的历史成交报价</button>}
        {picked[id] && <small>{origins[picked[id].source]} · {dateTime(picked[id].asOf)} · {picked[id].note}</small>}
      </div>;
    })}
    <button type="submit">计算折合估值</button>
    {invalid.length > 0 && <p role="alert">请为 {invalid.join('、')} 输入有效的正十进制汇率。</p>}
    {result === null && <p role="status">折合金额超出计算范围。</p>}
    {result && <>
      <dl className="valuation-totals" aria-label="折合估值汇总">
        {Object.entries(scopes).map(([kind, heading]) => {
          const group = result.groups[kind as ValuationEntry['kind']];
          const minor = BigInt(group.partialMinor) * (kind === 'debt' ? -1n : 1n);
          return <div key={kind}><dt>{heading}</dt><dd>{show(minor, target)}{!group.complete && ' · 部分'}</dd></div>;
        })}
        <div><dt>净资产</dt><dd>{result.all.totalMinor === null ? '不完整' : show(BigInt(result.all.totalMinor), target)}</dd></div>
      </dl>
      {!result.all.complete && <p role="status">有金额未确认或缺少汇率，当前仅列出已知部分。</p>}
      <ul className="valuation-entries" aria-label="逐项折合">
        {entries.map(entry => {
          const row = converted.get(entry.kind + ':' + entry.id);
          return <li key={entry.kind + ':' + entry.id}>
            <strong>{label(state, entry)}</strong>
            <span>原币 {show(entry.minor ?? null, entry.currencyId)}</span>
            <span>{row ? `折合 ${show(row.value.minor, target)}` : entry.minor == null ? '原币金额未确认' : '缺少适用汇率'}</span>
            {row?.quote && <small>1 {row.quote.fromCurrencyId} = {row.quote.rate} {row.quote.toCurrencyId} · {dateTime(row.quote.asOf)} · {origins[row.quote.source]} · {row.quote.note}</small>}
          </li>;
        })}
      </ul>
    </>}
  </form>;
}

function computeValuation(state: GameState, entries: ValuationEntry[], target: string, quotes: FxQuote[]) {
  const { currencies } = state.economy;
  try {
    const all = valueHoldings(currencies, entries, target, quotes);
    const groups = {
      account: valueHoldings(currencies, entries.filter(entry => entry.kind === 'account'), target, quotes),
      asset: valueHoldings(currencies, entries.filter(entry => entry.kind === 'asset'), target, quotes),
      debt: valueHoldings(currencies, entries.filter(entry => entry.kind === 'debt'), target, quotes),
    };
    return { all, groups };
  } catch {
    return null;
  }
}
