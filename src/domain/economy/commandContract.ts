import { organizationMoneyFields } from './legacy';
import type { DomainCommand } from '../commands';
import type { SystemDelivery } from '../systemFlow/schema';

// Historical candidates use the same operations and engine. This predicate is
// only applied at new model ingress, before accepting a candidate or shop row.
export function explicitSystemDelivery(delivery: SystemDelivery): boolean {
  return delivery.kind === 'item' || (delivery.currencyId !== undefined &&
    (delivery.kind === 'asset' || delivery.account !== undefined));
}

function moneyPair(amount: unknown, currencyId: string | undefined) {
  return (amount === undefined) === (currencyId === undefined);
}
function organizationMoneyIsExplicit(record: object) {
  return organizationMoneyFields.every(([minor, currency]) => moneyPair(Reflect.get(record, minor), Reflect.get(record, currency)));
}

export const playerMoneyCommandTypes = new Set<DomainCommand['type']>([
  'RegisterCurrency', 'ExchangeFunds', 'InitializeOpeningState', 'EstablishBalance', 'SpendFunds', 'TransferFunds',
  'ReceiveIncome', 'SetExpectedIncome', 'Borrow', 'RepayDebt', 'IncreaseDebt', 'UpdateDebtTerms',
  'PurchaseItem', 'PurchaseProperty', 'PurchaseVehicle', 'PurchaseOtherAsset', 'AcquireAsset',
  'DisposeAsset', 'ReacquireAsset', 'UpdateAssetValuation',
]);

export function hasExplicitMoney(command: DomainCommand): boolean {
  switch (command.type) {
    case 'InitializeOpeningState':
      return command.changes.cash === undefined && command.changes.onlineBalance === undefined
        && (command.changes.expectedIncomes ?? []).every(income => income.currencyId !== undefined);
    case 'EstablishBalance':
    case 'SpendFunds':
    case 'RepayDebt': return typeof command.account === 'object';
    case 'TransferFunds': return typeof command.from === 'object' && typeof command.to === 'object';
    case 'ReceiveIncome': return command.income.currencyId !== undefined;
    case 'SetExpectedIncome': return command.schedule === null || command.schedule.currencyId !== undefined;
    case 'Borrow': return typeof command.account === 'object' && command.debt.currencyId !== undefined;
    case 'IncreaseDebt': return command.currencyId !== undefined
      && (command.account === undefined || typeof command.account === 'object');
    case 'UpdateDebtTerms': return moneyPair(command.terms.principal ?? command.terms.outstanding, command.terms.currencyId);
    case 'PurchaseItem': return typeof command.account === 'object' && moneyPair(command.item.referenceValue, command.item.referenceCurrencyId);
    case 'PurchaseProperty': return typeof command.account === 'object' && command.property.currencyId !== undefined;
    case 'PurchaseVehicle': return typeof command.account === 'object' && command.vehicle.currencyId !== undefined;
    case 'PurchaseOtherAsset': return typeof command.account === 'object' && command.asset.currencyId !== undefined;
    case 'AcquireAsset': return command.asset.currencyId !== undefined;
    case 'UpdateAssetValuation': return command.valuation.currencyId !== undefined;
    case 'DisposeAsset': return command.disposition.action !== 'sold' || !command.disposition.income || command.disposition.income.currencyId !== undefined;
    case 'ReacquireAsset': return command.reacquisition.action !== 'purchased' || typeof command.reacquisition.account === 'object';
    case 'AcquireItem': return moneyPair(command.item.referenceValue, command.item.referenceCurrencyId);
    case 'UpdateItem': return moneyPair(command.changes.referenceValue, command.changes.referenceCurrencyId);
    case 'CreateOrganization': return organizationMoneyIsExplicit(command.organization);
    case 'UpdateOrganization': return organizationMoneyIsExplicit(command.changes);
    case 'ProposeSystemTask': return command.task.reward.deliveries.every(explicitSystemDelivery);
    case 'UpdateSystemTask': return command.changes.reward?.deliveries.every(explicitSystemDelivery) ?? true;
    case 'RestockSystemShop': return command.products.every(product => explicitSystemDelivery(product.delivery));
    default: return true;
  }
}
