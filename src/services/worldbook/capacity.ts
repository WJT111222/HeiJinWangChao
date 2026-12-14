import type { WorldbookPreferences } from '../../domain/worldbook/preferences';
import { conservativeTokens } from '../../domain/worldbook/triggerSupport';
import type { AiMessage } from '../ai/protocols';
import { defaultMaxOutputTokens } from '../ai/configuration';
import { AiError } from '../ai/errors';

export function capacity(prefs: WorldbookPreferences, messages: readonly AiMessage[], output = defaultMaxOutputTokens) {
  const { contextTokens, budgetCap, budgetPercent } = prefs;
  // Count all assembled messages, including the foundation, exactly once.
  const input = conservativeTokens(JSON.stringify(messages));
  const overhead = 512 + messages.length * 12 + Math.ceil(input * 0.05);
  const remaining = contextTokens - input - output - overhead;
  const hard = Math.max(0, Math.min(remaining, budgetCap));
  const limit = Math.min(Math.floor((contextTokens * budgetPercent) / 100), hard);
  return { contextTokens, input, output, overhead, remaining, hard, limit };
}
export function requireCapacity(remaining: number) {
  if (remaining < 0) throw new AiError('configuration', undefined, { fieldPath: 'worldbook.capacity' });
}

/** The pre-scan wrapper reserve is an estimate. Only the actual provider body
 * (including tool definitions) and mandatory per-message/output allowance gate delivery. */
export function wireLimit(budget: ReturnType<typeof capacity>, messageCount: number) {
  return budget.contextTokens - budget.output - 12 * messageCount;
}

/** Fit a priority-ordered prefix offline. Rebuild only when the full set does not fit.
 * The empty selection still contains the entire mandatory request; verifyWire checks it. */
export function fitSerialized<T extends { init: { body: string } }>(
  count: number,
  render: (count: number, skipExempt?: boolean) => T,
  limit: number,
  cap: number,
  soft: number,
  hasExempt: boolean,
) {
  const base = render(0);
  const baseTokens = conservativeTokens(base.init.body);
  const candidate = (n: number) => {
    const wire = render(n);
    const tokens = conservativeTokens(wire.init.body);
    const optionalTokens = tokens - baseTokens;
    if (tokens > limit || optionalTokens > cap) return;
    if (optionalTokens > soft && (!hasExempt || conservativeTokens(render(n, true).init.body) - baseTokens > soft)) return;
    return { count: n, wire, optionalTokens };
  };
  let best = { count: 0, wire: base, optionalTokens: 0 };
  if (!count || baseTokens >= limit) return best;
  const full = candidate(count);
  if (full) return full;
  let high = count;
  while (high - best.count > 1) {
    const mid = Math.floor((best.count + high) / 2);
    const attempt = candidate(mid);
    if (attempt) best = attempt;
    else high = mid;
  }
  return best;
}
