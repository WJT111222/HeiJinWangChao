import type { Contribution } from './types';

/** Collect independent business modules without importing any game action handlers. */
export function registerKnowledge(modules: readonly Contribution[]) {
  const knowledge = modules.flatMap(module => module.knowledge ?? []);
  const capabilities = modules.flatMap(module => module.capabilities ?? []);
  const ids = new Set<string>();
  for (const item of [...knowledge, ...capabilities]) {
    if (ids.has(item.id)) throw new Error(`Duplicate assistant definition: ${item.id}`);
    ids.add(item.id);
  }
  return { knowledge, capabilities };
}
