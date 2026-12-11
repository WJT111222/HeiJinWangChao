import { huluHostAdapter } from '../huluhulu/hostAdapter';
import { wave1203HostAdapter } from '../wave1203/hostAdapter';
import { corridorHostAdapter } from '../corridor/hostAdapter';

interface HostAdapter {
  id: string;
  context(): object;
  install(realm: Window): void;
  ready(realm: Window): void;
  dispose(): void;
}
const adapters = new Map<string, HostAdapter>([huluHostAdapter, wave1203HostAdapter, corridorHostAdapter].map(adapter => [adapter.id, adapter]));
export function presetHostAdapter(id: string) { return adapters.get(id); }
