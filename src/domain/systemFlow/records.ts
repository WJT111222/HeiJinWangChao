import { requireData } from '../common';
import type { GameState } from '../state';
import type { SystemState } from './schema';

type Log = SystemState['records'][number];
export function systemPoints(system: SystemState) {
  return system.stats.find(stat => stat.id === 'points')!;
}

export function addSystemRecord(state: GameState, kind: Log['kind'], text: string,
  origin: Pick<Log, 'turnId' | 'operationId' | 'productId' | 'openingDelivery' | 'source' | 'taskId' | 'deliveryIndex' | 'reason'>) {
  const system = state.system;
  requireData(system, 'SYSTEM_UNBOUND', '此存档没有绑定系统');
  system.records.push({ id: 'sys-log-' + (system.records.length + 1), at: state.worldClock, kind, text,
    revision: state.revision, afterTurnNumber: state.turnNumber, ...origin });
}
