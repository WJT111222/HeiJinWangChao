import { huluHostAdapter } from '../huluhulu/hostAdapter';

const adapters = new Map([ [huluHostAdapter.id, huluHostAdapter] ]);
export function presetHostAdapter(id: string) { return adapters.get(id); }
