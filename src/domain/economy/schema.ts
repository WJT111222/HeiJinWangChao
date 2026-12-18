import { z } from 'zod';
import { IdSchema, IdsSchema, MoneySchema, TextSchema, GameTimeSchema, ActorRefSchema, entityTable } from '../common';

import { AccountRefSchema, AccountSchema, CurrencyIdSchema } from './money';
import { AccountsSchema } from './accounts';
export { AccountSchema } from './money';
// Saved candidates can contain the original RMB-only account string.
export const CommandAccountSchema = z.union([AccountRefSchema, AccountSchema]);
export const commandCurrency = { currencyId: CurrencyIdSchema.optional() };

export const IncomeRecordSchema = z.strictObject({
  id: IdSchema, source: TextSchema, amount: MoneySchema.nullable(),
  status: z.enum(['expected', 'received', 'cancelled']),
  account: AccountSchema, expectedAt: GameTimeSchema.optional(), receivedAt: GameTimeSchema.optional(),
  sourceTurnId: IdSchema.optional(), scheduleText: z.string().optional(),
});
export const DebtRecordSchema = z.strictObject({
  id: IdSchema, creditor: TextSchema, principal: MoneySchema.nullable(), outstanding: MoneySchema.nullable(),
  status: z.enum(['active', 'repaid', 'disputed', 'cancelled']),
  dueAt: GameTimeSchema.optional(), repaymentTerms: z.string(),
  collateralAssetIds: z.array(IdSchema), autoPaymentAuthorized: z.boolean(), source: TextSchema,
});
// 开局和后续收入安排共享字段；实际到账始终使用独立的原收入记录。
export const ExpectedIncomeSchema = IncomeRecordSchema.omit({ receivedAt: true, sourceTurnId: true }).extend({
  amount: MoneySchema, status: z.literal('expected'), scheduleText: TextSchema,
});
export const ExpectedIncomeChangesSchema = ExpectedIncomeSchema.omit({ id: true, status: true }).extend(commandCurrency);

export const DebtTermsSchema = DebtRecordSchema.pick({
  creditor: true, repaymentTerms: true, collateralAssetIds: true, autoPaymentAuthorized: true,
}).partial().extend({
  principal: MoneySchema.optional(), outstanding: MoneySchema.optional(), ...commandCurrency,
  dueAt: GameTimeSchema.nullable().optional(), status: z.enum(['active', 'disputed', 'cancelled']).optional(),
  mortgagePropertyIds: IdsSchema.optional(),
}).refine(value => Object.keys(value).length > 0, '至少提供一项债务变更');
export const DebtIncreaseSchema = z.strictObject({
  amount: MoneySchema.positive(), kind: z.enum(['interest', 'penalty', 'additional', 'other']),
  reason: TextSchema, account: CommandAccountSchema.optional(), ...commandCurrency,
}).refine(value => value.account === undefined || value.kind === 'additional', '仅实际到账的追加借款指定账户');
export const IncreaseDebtCommandSchema = DebtIncreaseSchema.safeExtend({
  type: z.literal('IncreaseDebt'), commandId: IdSchema, evidence: TextSchema, debtId: IdSchema,
});
const assetBase = {
  id: IdSchema, name: TextSchema, ownerRef: ActorRefSchema,
  estimatedValue: MoneySchema.nullable(), acquiredAt: GameTimeSchema.optional(),
  source: TextSchema, statusText: z.string(),
};
export const PropertyAssetSchema = z.strictObject({
  ...assetBase, kind: z.literal('property'), locationId: IdSchema, ownershipText: z.string(), mortgageDebtId: IdSchema.optional(),
});
export const VehicleAssetSchema = z.strictObject({
  ...assetBase, kind: z.literal('vehicle'), model: z.string(), plate: z.string().optional(), locationId: IdSchema.optional(),
});
export const OtherAssetSchema = z.strictObject({
  ...assetBase, kind: z.literal('other'), category: TextSchema, details: z.string(),
});
export const assetTables = ['properties', 'vehicles', 'otherAssets'] as const;
export const AssetValuationSchema = z.strictObject({ estimatedValue: MoneySchema, statusText: TextSchema, ...commandCurrency });
const assetNameChange = { name: TextSchema.optional() };
export const AssetDetailsSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('property'), changes: z.strictObject({ ...assetNameChange, ownershipText: z.string().optional() }) }),
  z.strictObject({ kind: z.literal('vehicle'), changes: z.strictObject({ ...assetNameChange,
    model: z.string().optional(), plate: z.string().nullable().optional(), locationId: IdSchema.nullable().optional() }) }),
  z.strictObject({ kind: z.literal('other'), changes: z.strictObject({ ...assetNameChange, category: TextSchema.optional(), details: z.string().optional() }) }),
]).refine(value => Object.keys(value.changes).length > 0, '至少提供一项资产变更');

export const ReceivedIncomeSchema = IncomeRecordSchema.extend({
  amount: MoneySchema.refine(amount => amount > 0, '金额必须为正'), status: z.literal('received'), receivedAt: GameTimeSchema,
});
export const CommandIncomeSchema = ReceivedIncomeSchema.extend(commandCurrency);
const recipient = ActorRefSchema.extend({ kind: z.enum(['npc', 'organization']) });
export const AssetDispositionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('sold'), reason: TextSchema, to: recipient.optional(),
    income: CommandIncomeSchema.omit({ status: true, sourceTurnId: true, expectedAt: true, scheduleText: true }).optional() }),
  z.strictObject({ action: z.literal('transferred'), reason: TextSchema, to: recipient }),
  z.strictObject({ action: z.literal('lost'), reason: TextSchema }),
  z.strictObject({ action: z.literal('destroyed'), reason: TextSchema }),
]);
const reacquisition = { reason: TextSchema, statusText: TextSchema };
export const AssetReacquisitionSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...reacquisition, action: z.literal('purchased'), from: recipient.nullable(), account: CommandAccountSchema,
    price: MoneySchema.refine(amount => amount > 0, '金额必须为正') }),
  z.strictObject({ ...reacquisition, action: z.literal('returned'), from: recipient.nullable() }),
  z.strictObject({ ...reacquisition, action: z.literal('found') }),
]);
export const LegacyEconomySchema = z.strictObject({
  cash: MoneySchema.nullable(), onlineBalance: MoneySchema.nullable(),
  incomes: entityTable(IncomeRecordSchema), debts: entityTable(DebtRecordSchema),
  // A saved property can outlive its map location. New acquisitions still
  // require a location through PropertyAssetSchema.
  properties: entityTable(PropertyAssetSchema.partial({ ownerRef: true, locationId: true })),
  vehicles: entityTable(VehicleAssetSchema.partial({ ownerRef: true })),
  otherAssets: entityTable(OtherAssetSchema.partial({ ownerRef: true })),
});
export const EconomySchema = AccountsSchema.extend({
  incomes: entityTable(IncomeRecordSchema.extend({ currencyId: CurrencyIdSchema })),
  debts: entityTable(DebtRecordSchema.extend({ currencyId: CurrencyIdSchema })),
  properties: entityTable(PropertyAssetSchema.partial({ ownerRef: true, locationId: true }).extend({ currencyId: CurrencyIdSchema })),
  vehicles: entityTable(VehicleAssetSchema.partial({ ownerRef: true }).extend({ currencyId: CurrencyIdSchema })),
  otherAssets: entityTable(OtherAssetSchema.partial({ ownerRef: true }).extend({ currencyId: CurrencyIdSchema })),
});
export type Economy = z.infer<typeof EconomySchema>;
