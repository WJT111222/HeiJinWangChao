import type { GameState } from '../state';
import type { SystemState } from './schema';

type ShopRecord = SystemState['records'][number];
function beforeOpening(record: ShopRecord, placeholder: string) {
  return !!record.operationId && (record.kind === 'restocked' || record.kind === 'redeemed' || record.source === 'conversion')
    && record.at === placeholder;
}

/** Only these specific, already posted shop receipts may exist before an opening clock is chosen. */
export function validPendingShopIncome(state: GameState, placeholder: string) {
  const receipts = Object.values(state.economy.incomes);
  if (!receipts.length) return true;
  if (!state.system) return false;
  const allowed = new Set(state.system.records.filter(record => beforeOpening(record, placeholder)
    && record.kind === 'redeemed' && record.openingDelivery?.type === 'ReceiveIncome').map(record => record.openingDelivery!.id));
  return receipts.every(income => allowed.has(income.id) && income.receivedAt === placeholder
    && income.status === 'received' && income.source === '系统：' + state.system!.name);
}

/** Rebase the provisional copy only. Existing money and unrelated assets retain their own dates. */
export function resolveOpeningShopClock(base: GameState, placeholder: string): GameState {
  if (!base.system?.records.some(record => beforeOpening(record, placeholder))) return base;
  const system = structuredClone(base.system), economy = structuredClone(base.economy);
  for (const record of system.records) {
    if (!beforeOpening(record, placeholder)) continue;
    record.at = base.worldClock;
    if (record.kind === 'restocked' && system.shop.lastStockAt === placeholder) system.shop.lastStockAt = base.worldClock;
    const reference = record.openingDelivery;
    if (!reference) continue;
    const id = reference.id;
    if (reference.type === 'ReceiveIncome' && economy.incomes[id]?.receivedAt === placeholder)
      economy.incomes[id].receivedAt = base.worldClock;
    if (reference.type === 'AcquireAsset') {
      const asset = economy.properties[id] ?? economy.vehicles[id] ?? economy.otherAssets[id];
      if (asset?.acquiredAt === placeholder) asset.acquiredAt = base.worldClock;
    }
    delete record.openingDelivery;
  }
  return { ...base, system, economy };
}
