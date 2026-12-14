import type { WorldbookPreferences } from '../../domain/worldbook/preferences';
import { conservativeTokens } from '../../domain/worldbook/triggerSupport';
import type { AiMessage } from '../ai/protocols';
import { defaultMaxOutputTokens } from '../ai/configuration';

/** Estimate room for optional worldbook entries against the player's budget reference. */
export function capacity(prefs: WorldbookPreferences, messages: readonly AiMessage[], output = defaultMaxOutputTokens) {
  const { contextTokens, budgetCap, budgetPercent } = prefs;
  // Count all assembled messages, including the foundation, exactly once.
  const input = conservativeTokens(JSON.stringify(messages));
  const overhead = 512 + messages.length * 12 + Math.ceil(input * 0.05);
  const remaining = Math.max(0, contextTokens - input - output - overhead);
  const hard = Math.min(remaining, budgetCap);
  const soft = Math.floor((contextTokens * budgetPercent) / 100);
  return { contextTokens, input, output, overhead, remaining, hard, limit: Math.min(soft, hard), soft, budgetCap };
}

/** Fit a priority-ordered prefix using the serialized cost of optional entries.
 * The base request is always returned in full when there is no room for additions. */
export function fitSerialized<T extends { init: { body: string } }>(
  count: number,
  render: (count: number, skipExempt?: boolean) => T,
  budget: ReturnType<typeof capacity>,
  messageCount: number,
  hasExempt: boolean,
) {
  const base = render(0);
  const baseTokens = conservativeTokens(base.init.body);
  const referenceRoom = budget.contextTokens - budget.output - 12 * messageCount - baseTokens;
  const optionalLimit = Math.max(0, Math.min(budget.budgetCap, referenceRoom));
  const { soft } = budget;
  const candidate = (n: number) => {
    const wire = render(n);
    const optionalTokens = conservativeTokens(wire.init.body) - baseTokens;
    if (optionalTokens > optionalLimit) return;
    if (optionalTokens > soft && (!hasExempt || conservativeTokens(render(n, true).init.body) - baseTokens > soft)) return;
    return { count: n, wire, optionalTokens };
  };
  let best = { count: 0, wire: base, optionalTokens: 0 };
  if (!count || optionalLimit === 0) return best;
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
