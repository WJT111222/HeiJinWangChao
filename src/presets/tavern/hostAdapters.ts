import { huluHostAdapters } from '../huluhulu/hostAdapter';
import { waveHostAdapters } from '../wave1203/hostAdapter';
import { corridorHostAdapter } from '../corridor/hostAdapter';

interface HostAdapter {
  id: string;
  executionSource?(script: { id: string; content: string }): string;
  context(): object;
  install(realm: Window): void;
  ready(realm: Window): void;
  dispose(): void;
}
const adapters = new Map<string, HostAdapter>([...huluHostAdapters, ...waveHostAdapters, corridorHostAdapter].map(adapter => [adapter.id, adapter]));
export function presetHostAdapter(id: string) { return adapters.get(id); }
