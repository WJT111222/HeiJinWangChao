import { huluHostAdapter } from '../huluhulu/hostAdapter';
import { wave1203HostAdapter } from '../wave1203/hostAdapter';

interface HostAdapter {
  id: string;
  context(): object;
  install(realm: Window): void;
  ready(realm: Window): void;
  dispose(): void;
}
const adapters = new Map<string, HostAdapter>([ [huluHostAdapter.id, huluHostAdapter], [wave1203HostAdapter.id, wave1203HostAdapter] ]);
export function presetHostAdapter(id: string) { return adapters.get(id); }
