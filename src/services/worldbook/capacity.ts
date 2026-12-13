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
