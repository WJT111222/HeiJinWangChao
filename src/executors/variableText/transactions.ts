import { z } from 'zod';
import { DomainCommandSchema } from '../../domain/commands';
import type { DomainCommand } from '../../domain/commands';
import { IdSchema } from '../../domain/common';
import { AccountSchema, CurrencyIdSchema, type AccountRef } from '../../domain/economy/money';
import { CommandIncomeSchema } from '../../domain/economy/schema';
import type { ParsedVariableCommand, PathNode } from '../../parsers/variableText';
import { failed } from './model';
import { diagnosticForObject, diagnosticForSchema, diagnosticForRule, safeVariablePath } from './diagnostics';
import type { ExecutionResult } from './model';

type TransactionType = 'RegisterCurrency' | 'ExchangeFunds' | 'SpendFunds' | 'ReceiveIncome' | 'Borrow' | 'TransferFunds' | 'RepayDebt'
  | 'AcquireItem' | 'PurchaseItem' | 'TransferItem' | 'LoseItem' | 'PurchaseVehicle' | 'SetEquipment'
  | 'PurchaseProperty' | 'PurchaseOtherAsset' | 'AcquireAsset' | 'UpdateAssetValuation'
  | 'UpdateAssetDetails' | 'DisposeAsset' | 'ReacquireAsset' | 'SetExpectedIncome' | 'UpdateDebtTerms' | 'IncreaseDebt' | 'EstablishBalance';
// 资产表与资产kind一一对应；路径里的表决定登记到哪一类。
const assetTables = { properties: 'property', vehicles: 'vehicle', otherAssets: 'other' } as const;
type AssetTable = keyof typeof assetTables;
const isAssetTable = (name: string): name is AssetTable => Object.hasOwn(assetTables, name);
interface Target { type: TransactionType; operation: 'set' | 'push' | 'add'; id?: string; table?: AssetTable; account?: AccountRef | z.infer<typeof AccountSchema> }
const object = z.record(z.string(), z.unknown());
const balanceReceipt = CommandIncomeSchema.required({ currencyId: true })
  .omit({ expectedAt: true, scheduleText: true, sourceTurnId: true });

/** 余额的点路径与方括号路径引用同一个账户。 */
export function balancePathAccount(nodes: readonly PathNode[]): AccountRef | undefined {
  const [root, table, currency, field] = nodes;
  if (nodes.length !== 4 || (root?.kind !== 'root' && root?.kind !== 'field') || root.name !== 'economy'
      || table?.kind !== 'field' || table.name !== 'balances' || field?.kind !== 'field') return;
  const currencyId = currency?.kind === 'id' ? currency.id : currency?.kind === 'field' ? currency.name : undefined;
  const id = CurrencyIdSchema.safeParse(currencyId), kind = AccountSchema.safeParse(field.name);
  if (id.success && kind.success) return { currencyId: id.data, kind: kind.data };
}

export function parseBalanceReceipt(value: unknown, account: AccountRef) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
  const income = balanceReceipt.safeParse(value);
  if (!income.success) return income;
  return { ...income, matchesAccount: account.currencyId === income.data.currencyId && account.kind === income.data.account };
}

function target(command: ParsedVariableCommand): Target | undefined {
  const [root, second, third, fourth] = command.path.nodes, length = command.path.nodes.length;
  if (length === 2 && root.name === 'protagonist' && second?.kind === 'field' && second.name === 'currentWear')
    return {type:'SetEquipment',operation:'set'};
  if (root.name === 'items' && second?.kind === 'id' && IdSchema.safeParse(second.id).success) {
    if (length === 2) return {type:'AcquireItem',operation:'set',id:second.id};
    if (length === 3 && third?.kind === 'field') {
      if (third.name === 'purchase') return {type:'PurchaseItem',operation:'set',id:second.id};
      if (third.name === 'transfer') return {type:'TransferItem',operation:'set',id:second.id};
      if (third.name === 'loss') return {type:'LoseItem',operation:'set',id:second.id};
    }
  }
  if (root.name !== 'economy' || second?.kind !== 'field') return;
  if (length === 2 && command.operation === 'set' && (second.name === 'cash' || second.name === 'onlineBalance'))
    return {type:'EstablishBalance',operation:'set',account:second.name};
  if (length === 2 && second.name === 'exchanges') return {type:'ExchangeFunds',operation:'push'};
  if (length === 3 && second.name === 'currencies' && third?.kind === 'id' && CurrencyIdSchema.safeParse(third.id).success)
    return {type:'RegisterCurrency',operation:'set',id:third.id};
  const account = balancePathAccount(command.path.nodes);
  if (account) {
    const spending = command.operation === 'add';
    return {type:spending?'SpendFunds':'EstablishBalance',operation:spending?'add':'set',account};
  }
  if (length === 2 && second.name === 'transfers') return {type:'TransferFunds',operation:'push'};
  if (third?.kind !== 'id' || !IdSchema.safeParse(third.id).success) return;
  if (length === 3 && second.name === 'incomes') return {type:'ReceiveIncome',operation:'set',id:third.id};
  if (length === 3 && second.name === 'debts') return {type:'Borrow',operation:'set',id:third.id};
  if (length === 3 && isAssetTable(second.name)) return {type:'AcquireAsset',operation:'set',id:third.id,table:second.name};
  if (length === 4 && fourth?.kind === 'field') {
    if (second.name === 'assets' && fourth.name === 'disposition') return {type:'DisposeAsset',operation:'set',id:third.id};
    if (second.name === 'assets' && fourth.name === 'reacquisition') return {type:'ReacquireAsset',operation:'set',id:third.id};
    if (second.name === 'assets' && fourth.name === 'details') return {type:'UpdateAssetDetails',operation:'set',id:third.id};
    if (second.name === 'incomes' && fourth.name === 'expected') return {type:'SetExpectedIncome',operation:'set',id:third.id};
    if (second.name === 'debts' && fourth.name === 'terms') return {type:'UpdateDebtTerms',operation:'set',id:third.id};
    if (second.name === 'debts' && fourth.name === 'increases') return {type:'IncreaseDebt',operation:'push',id:third.id};
    if (isAssetTable(second.name) && fourth.name === 'valuation') return {type:'UpdateAssetValuation',operation:'set',id:third.id,table:second.name};
    if (second.name === 'debts' && fourth.name === 'repayments') return {type:'RepayDebt',operation:'push',id:third.id};
    if (second.name === 'vehicles' && fourth.name === 'purchase') return {type:'PurchaseVehicle',operation:'set',id:third.id};
    if (second.name === 'properties' && fourth.name === 'purchase') return {type:'PurchaseProperty',operation:'set',id:third.id};
    if (second.name === 'otherAssets' && fourth.name === 'purchase') return {type:'PurchaseOtherAsset',operation:'set',id:third.id};
  }
}
/** ID来自路径；其余数据完全交给原DomainCommandSchema，不复制经济/物品Schema。 */
function identified(value: unknown, id: string | undefined) {
  const parsed = object.safeParse(value);
  if (!parsed.success || id === undefined || Object.hasOwn(parsed.data, 'id')) return;
  return {...parsed.data,id};
}
export function compileTransaction(command: ParsedVariableCommand, common: {commandId:string; evidence:string}, expectedRevision: number): ExecutionResult<DomainCommand> | undefined {
  const path = target(command);
  if (!path) return;
  if (command.operation !== path.operation) return failed('unsupported_operation');
  // A complete receipt on a balance path is still a receipt. An absolute
  // balance has no direction, source or transaction identity to recover.
  const income = path.type === 'EstablishBalance' && typeof path.account === 'object'
    ? parseBalanceReceipt(command.value, path.account) : undefined;
  if (income) {
    if (!income.success) return failed('type_mismatch', null, [], diagnosticForSchema(command, income.error));
    if (!income.matchesAccount)
      return failed('type_mismatch', null, [], { ...diagnosticForRule(command, 'path_identity'), commandType: 'ReceiveIncome' });
    return { ok:true, value: { ...common, type:'ReceiveIncome', income: income.data } };
  }
  if (path.type === 'EstablishBalance' || path.type === 'SpendFunds') {
    const spend = path.type === 'SpendFunds';
    const amount = spend && typeof command.value === 'number' ? -command.value : command.value;
    const parsed = DomainCommandSchema.safeParse({...common,type:path.type,account:path.account,amount,
      ...(spend ? {purpose:'剧情消费'} : {})});
    return parsed.success ? {ok:true,value:parsed.data} : failed('invalid_amount');
  }
  const cancellingIncome = path.type === 'SetExpectedIncome' && command.value === null;
  const value = object.safeParse(cancellingIncome ? {} : command.value);
  if (!value.success) return failed('type_mismatch', null, [], diagnosticForObject(command));
  const data = value.data;
  // 这些是程序的命令身份/版本及路径绑定，不能被输入覆盖。不是剧情凭据或授权。
  if (['commandId','type','evidence','expectedRevision'].some((key) => Object.hasOwn(data,key))) return failed('type_mismatch', null, [], diagnosticForRule(command, 'reserved_field'));
  let raw: unknown;
  switch (path.type) {
    case 'RegisterCurrency':
      if (Object.hasOwn(data, 'id')) return failed('type_mismatch', null, [], diagnosticForRule(command, 'path_identity'));
      raw = {...common,type:path.type,currency:{...data,id:path.id}}; break;
    case 'ExchangeFunds': raw = {...data,...common,type:path.type}; break;
    case 'ReceiveIncome': {
      const income = identified(data,path.id); if (!income) return failed('type_mismatch', null, [], diagnosticForRule(command, 'path_identity'));
      raw = {...common,type:path.type,income}; break;
    }
    case 'AcquireItem': {
      const item = identified(data,path.id); if (!item) return failed('type_mismatch', null, [], diagnosticForRule(command, 'path_identity'));
      raw = {...common,type:path.type,item}; break;
    }
    case 'Borrow': {
      const debt = identified(data.debt,path.id); if (!debt) return failed('type_mismatch', null, [], diagnosticForRule(command, 'domain_schema'));
      raw = {...data,...common,type:path.type,debt}; break;
    }
    case 'PurchaseItem': {
      const item = identified(data.item,path.id); if (!item) return failed('type_mismatch', null, [], diagnosticForRule(command, 'domain_schema'));
      raw = {...data,...common,type:path.type,item}; break;
    }
    case 'PurchaseVehicle': {
      const vehicle = identified(data.vehicle,path.id); if (!vehicle) return failed('type_mismatch', null, [], diagnosticForRule(command, 'domain_schema'));
      raw = {...data,...common,type:path.type,vehicle}; break;
    }
    case 'PurchaseProperty': {
      const property = identified(data.property,path.id); if (!property) return failed('type_mismatch', null, [], diagnosticForRule(command, 'domain_schema'));
      raw = {...data,...common,type:path.type,property}; break;
    }
    case 'PurchaseOtherAsset': {
      const asset = identified(data.asset,path.id); if (!asset) return failed('type_mismatch', null, [], diagnosticForRule(command, 'domain_schema'));
      raw = {...data,...common,type:path.type,asset}; break;
    }
    case 'AcquireAsset': {
      const asset = identified(data,path.id); if (!asset) return failed('type_mismatch', null, [], diagnosticForRule(command, 'path_identity'));
      // kind 可省略，由路径补齐；写了就必须与路径的资产表一致。
      const kind = assetTables[path.table!];
      if (Object.hasOwn(asset,'kind') && Reflect.get(asset,'kind') !== kind) return failed('type_mismatch', null, [], diagnosticForRule(command, 'domain_schema'));
      raw = {...common,type:path.type,asset:{...asset,kind}}; break;
    }
    case 'UpdateAssetValuation': raw = {...common,type:path.type,table:path.table,assetId:path.id,valuation:data}; break;
    case 'UpdateAssetDetails': raw = {...common,type:path.type,assetId:path.id,details:data}; break;
    case 'DisposeAsset': raw = {...common,type:path.type,assetId:path.id,disposition:data}; break;
    case 'ReacquireAsset': raw = {...common,type:path.type,assetId:path.id,reacquisition:data}; break;
    case 'SetExpectedIncome': raw = {...common,type:path.type,incomeId:path.id,schedule:cancellingIncome ? null : data}; break;
    case 'UpdateDebtTerms': raw = {...common,type:path.type,debtId:path.id,terms:data}; break;
    case 'IncreaseDebt':
      if (Object.hasOwn(data,'debtId')) return failed('type_mismatch', null, [], diagnosticForRule(command, 'reserved_field'));
      raw = {...data,...common,type:path.type,debtId:path.id}; break;
    case 'LoseItem':
      if (Object.hasOwn(data,'itemId')) return failed('type_mismatch', null, [], diagnosticForRule(command, 'reserved_field'));
      raw = {...data,...common,type:path.type,itemId:path.id,expectedRevision}; break;
    case 'TransferItem':
      if (Object.hasOwn(data,'itemId')) return failed('type_mismatch', null, [], diagnosticForRule(command, 'reserved_field'));
      raw = {...data,...common,type:path.type,itemId:path.id}; break;
    case 'RepayDebt':
      if (Object.hasOwn(data,'debtId')) return failed('type_mismatch', null, [], diagnosticForRule(command, 'reserved_field'));
      raw = {...data,...common,type:path.type,debtId:path.id}; break;
    case 'TransferFunds': raw = {...data,...common,type:path.type}; break;
    case 'SetEquipment': raw = {...common,type:path.type,equipment:data}; break;
  }
  const parsed = DomainCommandSchema.safeParse(raw);
  if (parsed.success) return {ok:true,value:parsed.data};
  const valuePath = safeVariablePath(command);
  if (valuePath && (path.type === 'AcquireItem' || path.type === 'PurchaseItem')
    && parsed.error.issues.some(issue => issue.path[0] === 'item' && issue.path[1] === 'ownerRef'))
    return failed('type_mismatch', null, [], { validationRule: 'invalid_type', valuePath: `${valuePath}.ownerRef` });
  return failed('type_mismatch', null, [], diagnosticForRule(command, 'domain_schema'));
}
