import type { GameState } from '../state';
import { IncreaseDebtCommandSchema } from './schema';

/** Use the committed receipts as the adjustment ledger, including in timeline snapshots. */
export function appliedDebtIncreases(receipts: GameState['appliedCommands']) {
  return receipts.flatMap(({ fingerprint, turnId }) => {
    if (!fingerprint.includes('"type":"IncreaseDebt"')) return [];
    try {
      const command = IncreaseDebtCommandSchema.safeParse(JSON.parse(fingerprint));
      return command.success ? [{ ...command.data, turnId }] : [];
    } catch {
      return [];
    }
  });
}
