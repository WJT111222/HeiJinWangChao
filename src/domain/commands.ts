import { ArrivalSchema, confirmedClock, confirmSceneZone } from './travelTime';
import { worldCalendarClock } from './localTime';
import { keepRecordedTimes } from './events/recordedTimes';
import { appendHistory } from './history/recording';
import { isInitialCompanion } from './npc/initialCompanions';
import { RegisterContactInputSchema, setNpcPhoneContact } from './npc/contacts';
import { hasSystemCapability } from './systemFlow/capabilities';
import { dollCommand } from './systemFlow/dollCommands';
import { isProtagonistOnly } from './systemFlow/publicity';
import { systemCommandSchemas } from './systemFlow/schema';
import { applySystemCommand, isSystemCommand, validateSystemCurrencies, type SystemDeliveryCommand } from './systemFlow/rules';
import { applyMomentCommand, MomentCommentInput, MomentLikeInput, MomentPublishInput, isMomentCommand, retainRecentMoments } from './phoneMoments';
import { TopicInput, seedTopic } from './phoneTopic';
import { PureLoveCommandSchema } from './pureLove/schema';
import { applyPureLove } from './pureLove/apply';
import { PureLoveBackgroundCommandSchema, applyPureLoveBackground } from './pureLove/background';
import { assertRelationshipMode } from './pureLove/validation';
import { HaremBackgroundCommandSchema, HaremCommandSchema, haremGenderPreference, haremJoinGenderAllowed } from './harem/schema';
import { applyHarem, applyHaremBackground } from './harem/apply';
import type { SceneIntervention } from './events/narration';
import { decisionConsequenceTime, validateStageWrite } from './events/stages';
import { z } from 'zod';
import { postAmount, readBalance, setBalance, transferAmount } from './economy/accounts';
import { commandAccount, commandCurrencyId, commandItem, commandOrganization, organizationMoneyFields } from './economy/legacy';
import { adjustMinor, CurrencySchema, registerCurrency, type AccountKind, type AccountRef } from './economy/money';
import { commandCurrency, CommandAccountSchema, assetTables, AssetDetailsSchema, AssetDispositionSchema, AssetReacquisitionSchema, AssetValuationSchema,
  DebtRecordSchema, DebtTermsSchema, ExpectedIncomeChangesSchema, IncreaseDebtCommandSchema, OtherAssetSchema, PropertyAssetSchema,
  CommandIncomeSchema, VehicleAssetSchema } from './economy/schema';
import { ActorRefSchema, CommandDataError, DataError, CountSchema, IdSchema, MoneySchema, TextSchema, GameTimeSchema, requireData } from './common';
import { EquipmentSchema } from './protagonist/schema';
import { OwnedItemCommandSchema } from './items/schema';
import { NpcCreationSchema, NpcSchema } from './npc/schema';
import { fillBirthday, refreshBirthday } from './birthdays';
import { FactionBindingSchema, FinancialBasisSchema, OrganizationChangesSchema, StoredOrganizationSchema, ProtagonistOrgKnowledgeSchema, organizationChangeFields } from './organizations/schema';
import { StoredWorldEventSchema, WorldTaskSchema, HistoryRecordSchema } from './events/schema';
import { GameStateSchema } from './state';
import type { GameState } from './state';
import { variableCommandSchemas, applyVariableCommand, assertImportantItem, unequipItem } from './variableCommands';
import { validateTaskTransitions } from './npc/lifecycle';
import { deleteEvent, validateEventLinks, validateEventWrite } from './events/lifecycle';
import { maintainSceneTransition, sceneProtagonistLocation } from './sceneTransitions';
import { completeTaskEventLinks } from './events/taskLinks';
import { playerMoneyCommandTypes } from './economy/commandContract';
import { ExchangeSchema, settleExchange } from './economy/exchange';
import { OpeningInitialStateSchema, initializeOpeningState } from './openingInitialization';

import { recordPhone, schedulePhone, ScheduledPhoneInput, StoryPhoneInput } from './phone';

const base = { commandId: IdSchema, evidence: TextSchema };
const trade = { tradeId: IdSchema.optional() };
const positiveMoney = MoneySchema.refine((amount) => amount > 0, '金额必须为正');
const DisposeAssetCommandSchema = z.strictObject({ ...base, type: z.literal('DisposeAsset'), assetId: IdSchema, disposition: AssetDispositionSchema });
export const SceneDescriptionField = z.enum(['weatherText', 'environmentText']);
const CommandPropertySchema = PropertyAssetSchema.extend(commandCurrency);
const CommandVehicleSchema = VehicleAssetSchema.extend(commandCurrency);
const CommandOtherAssetSchema = OtherAssetSchema.extend(commandCurrency);
export const DomainCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('RegisterCurrency'), currency: CurrencySchema }),
  ExchangeSchema.extend({ ...base, ...trade, type: z.literal('ExchangeFunds') }),
  z.strictObject({ ...base, type: z.literal('InitializeOpeningState'), changes: OpeningInitialStateSchema }),
  z.strictObject({ ...base, ...trade, type: z.literal('PurchaseItem'), account: CommandAccountSchema, price: positiveMoney, item: OwnedItemCommandSchema }),
  z.strictObject({ ...base, ...trade, type: z.literal('PurchaseVehicle'), account: CommandAccountSchema, price: positiveMoney, vehicle: CommandVehicleSchema }),
  z.strictObject({ ...base, ...trade, type: z.literal('PurchaseProperty'), account: CommandAccountSchema, price: positiveMoney, property: CommandPropertySchema }),
  z.strictObject({ ...base, ...trade, type: z.literal('PurchaseOtherAsset'), account: CommandAccountSchema, price: positiveMoney, asset: CommandOtherAssetSchema }),
  // 原本持有、继承、受赠等不经本回合付款的资产登记；不改变余额。
  z.strictObject({ ...base, type: z.literal('AcquireAsset'), asset: z.discriminatedUnion('kind', [CommandPropertySchema, CommandVehicleSchema, CommandOtherAssetSchema]) }),
  z.strictObject({ ...base, type: z.literal('UpdateAssetValuation'), table: z.enum(assetTables), assetId: IdSchema, valuation: AssetValuationSchema }),
  z.strictObject({ ...base, type: z.literal('UpdateAssetDetails'), assetId: IdSchema, details: AssetDetailsSchema }),
  DisposeAssetCommandSchema,
  z.strictObject({ ...base, type: z.literal('ReacquireAsset'), assetId: IdSchema, reacquisition: AssetReacquisitionSchema }),
  z.strictObject({ ...base, type: z.literal('SetExpectedIncome'), incomeId: IdSchema, schedule: ExpectedIncomeChangesSchema.nullable() }),
  z.strictObject({ ...base, type: z.literal('UpdateDebtTerms'), debtId: IdSchema, terms: DebtTermsSchema }),
  IncreaseDebtCommandSchema,
  z.strictObject({ ...base, type: z.literal('EstablishBalance'), account: CommandAccountSchema, amount: MoneySchema }),
  z.strictObject({ ...base, type: z.literal('TransferFunds'), from: CommandAccountSchema, to: CommandAccountSchema, amount: positiveMoney }),
  z.strictObject({ ...base, type: z.literal('ReceiveIncome'), income: CommandIncomeSchema }),
  z.strictObject({ ...base, type: z.literal('Borrow'), account: CommandAccountSchema, debt: DebtRecordSchema.extend({ ...commandCurrency, principal: positiveMoney, outstanding: positiveMoney, status: z.literal('active') }) }),
  z.strictObject({ ...base, type: z.literal('RepayDebt'), account: CommandAccountSchema, debtId: IdSchema, amount: positiveMoney }),
  z.strictObject({ ...base, type: z.literal('CreateNpc'), npc: NpcCreationSchema }),
  z.strictObject({ ...base, type: z.literal('SetEquipment'), equipment: EquipmentSchema }),
  z.strictObject({ ...base, type: z.literal('TransferItem'), itemId: IdSchema, from: ActorRefSchema.nullable(), to: ActorRefSchema }),
  z.strictObject({ ...base, type: z.literal('SetSceneDescription'), field: SceneDescriptionField, value: z.string() }),
  z.strictObject({ ...base, type: z.literal('SetWorldClock'), worldClock: GameTimeSchema, arrival: ArrivalSchema.optional() }),
  z.strictObject({ ...base, type: z.literal('SaveEvent'), event: StoredWorldEventSchema }),
  z.strictObject({ ...base, type: z.literal('DeleteEvent'), eventId: IdSchema, expectedStatus: z.enum(['resolved','cancelled']), reason: TextSchema }),
  z.strictObject({ ...base, type: z.literal('RecordHistory'), entry: HistoryRecordSchema }),
  z.strictObject({ ...base, type: z.literal('SaveTask'), task: WorldTaskSchema }),
  z.strictObject({ ...base, type: z.literal('CreateOrganization'), organization: StoredOrganizationSchema }),
  z.strictObject({ ...base, type: z.literal('UpdateOrganization'), organizationId: IdSchema, expectedRevision: CountSchema, changes: OrganizationChangesSchema, financialBasis: FinancialBasisSchema.optional() }),
  z.strictObject({ ...base, type: z.literal('RecordOrgRelation'), organizationId: IdSchema, relation: TextSchema, reason: TextSchema, faction: FactionBindingSchema.optional() }),
  z.strictObject({ ...base, type: z.literal('RecordOrgKnowledge'), organizationId: IdSchema, entry: ProtagonistOrgKnowledgeSchema }),
  z.strictObject({ ...base, type: z.literal('RecordPhoneMessage'), npcId: IdSchema, ...StoryPhoneInput.shape }),
  z.strictObject({ ...base, type: z.literal('SeedTopic'), ...TopicInput.shape }),
  z.strictObject({ ...base, type: z.literal('PublishMoment'), ...MomentPublishInput.shape }),
  z.strictObject({ ...base, type: z.literal('LikeMoment'), ...MomentLikeInput.shape }),
  z.strictObject({ ...base, type: z.literal('CommentMoment'), ...MomentCommentInput.shape }),
  z.strictObject({ ...base, type: z.literal('SchedulePhoneMessage'), ...ScheduledPhoneInput.shape }),
  z.strictObject({ ...base, type: z.literal('RegisterContact'), npcId: IdSchema, ...RegisterContactInputSchema.shape }),
  // Parse historical drafts/receipts, but never authorize a fresh deletion.
  ...variableCommandSchemas,
  ...systemCommandSchemas,
  HaremCommandSchema,
  HaremBackgroundCommandSchema,
  PureLoveCommandSchema,
  PureLoveBackgroundCommandSchema,
]);
export type DomainCommand = z.infer<typeof DomainCommandSchema>;

// 确定性编码：字段顺序变化不影响幂等比较，数组顺序仍有语义。
export function fingerprint(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(fingerprint).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${fingerprint(v)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

export function allEntityIds(s: GameState): string[] {
  return [s.protagonist.id, ...s.timeline.map(entry => entry.id), ...[s.npc, s.items, s.organizations, s.events, s.retiredEvents, s.tasks, s.locations,
    s.economy.incomes, s.economy.debts, s.economy.properties, s.economy.vehicles, s.economy.otherAssets].flatMap(Object.keys)];
}
function newEntity(s: GameState, id: string) {
  requireData(!allEntityIds(s).includes(id), 'DUPLICATE_ID', `实体 ID 已存在：${id}`);
}
function balance(s: GameState, account: AccountRef | AccountKind, change: number, currencyId?: string) {
  const ref = commandAccount(account);
  postAmount(s.economy, ref, { currencyId: currencyId ?? ref.currencyId, minor: Math.abs(change) }, change < 0 ? -1 : 1);
}
function valued<T extends { currencyId?: string }>(s: GameState, record: T) {
  return { ...record, currencyId: commandCurrencyId(s.economy.currencies, record.currencyId) };
}
function ownedByProtagonist(s: GameState, ref: z.infer<typeof ActorRefSchema> | undefined) {
  requireData(ref?.kind === 'protagonist' && ref.id === s.protagonist.id, 'OWNERSHIP', '购买对象必须归主角持有');
}
function receiveIncome(s: GameState, income: z.infer<typeof CommandIncomeSchema>) {
  newEntity(s, income.id);
  requireData(Date.parse(income.receivedAt) <= Date.parse(s.worldClock), 'FUTURE_INCOME', '未来收入不能提前入账');
  const record = valued(s, income);
  balance(s, { kind: record.account, currencyId: record.currencyId }, record.amount);
  s.economy.incomes[record.id] = record;
}
function assetById(s: GameState, id: string) {
  const table = [s.economy.properties, s.economy.vehicles, s.economy.otherAssets].find(assets => Object.hasOwn(assets, id));
  const asset = table?.[id];
  requireData(asset, 'NOT_FOUND', '资产不存在');
  return asset;
}
function ownedAsset(s: GameState, id: string) {
  const asset = assetById(s, id);
  requireData(asset.ownerRef?.kind === 'protagonist' && asset.ownerRef.id === s.protagonist.id,
    'OWNERSHIP', '只能变更主角当前持有的资产');
  return asset;
}
const dispositionLabel = { sold: '出售', transferred: '转让', lost: '遗失', destroyed: '损毁' };
function disposeAsset(s: GameState, command: Extract<DomainCommand, { type: 'DisposeAsset' }>, turnId: string) {
  const asset = ownedAsset(s, command.assetId);
  const action = command.disposition;
  const recipient = 'to' in action ? action.to : undefined;
  const recipients = recipient?.kind === 'npc' ? s.npc : s.organizations;
  const holder = recipient && Object.hasOwn(recipients, recipient.id) ? recipients[recipient.id] : undefined;
  requireData(!recipient || holder, 'NOT_FOUND', '资产接收方不存在');
  if (action.action === 'sold' && action.income) receiveIncome(s, {
    ...action.income, status: 'received', sourceTurnId: turnId,
  });
  const priorStatus = asset.statusText;
  asset.statusText = '已' + dispositionLabel[action.action] + '。' + action.reason;
  if (recipient) asset.ownerRef = recipient;
  else delete asset.ownerRef;
  if (s.protagonist.currentWear.currentVehicleAssetId === asset.id) delete s.protagonist.currentWear.currentVehicleAssetId;

  recordAssetChange(s, asset, turnId, 'disposition', dispositionLabel[action.action], action.reason, priorStatus,
    holder ? '接收方：' + holder.name : '', recipient);
}

function recordAssetChange(s: GameState, asset: ReturnType<typeof assetById>, turnId: string,
  change: 'disposition' | 'reacquisition', label: string, reason: string, priorStatus: string,
  participantText: string, participant?: z.infer<typeof ActorRefSchema>) {
  const occupied = new Set(allEntityIds(s));
  let recordIndex = s.timeline.length;
  let id = `asset-${change}:${s.revision}:${recordIndex}`;
  while (occupied.has(id)) id = `asset-${change}:${s.revision}:${++recordIndex}`;
  appendHistory(s, {
    id, title: label + ' · ' + asset.name,
    summary: [reason, participantText, priorStatus ? (change === 'disposition' ? '处置前状态：' : '取回前状态：') + priorStatus : ''].filter(Boolean).join('。'),
    occurredAt: s.worldClock, recordedAt: s.worldClock, sourceTurnId: turnId,
    knowledgeKind: 'established', actorRefs: [{ kind: 'protagonist', id: s.protagonist.id }, ...(participant ? [participant] : [])],
    ...('locationId' in asset && asset.locationId ? { locationId: asset.locationId } : {}),
    relatedEntryIds: [],
  });
}

function priorAssetDisposition(s: GameState, assetId: string) {
  // The verified command receipt is already part of each timeline snapshot. Free
  // text status and history entries may describe disposal without actually doing it.
  const idField = `"assetId":${JSON.stringify(assetId)},`;
  for (let index = s.appliedCommands.length - 1; index >= 0; index -= 1) {
    const receipt = s.appliedCommands[index];
    if (!receipt.fingerprint.includes('"type":"DisposeAsset"') || !receipt.fingerprint.includes(idField)) continue;
    try {
      const parsed = DisposeAssetCommandSchema.safeParse(JSON.parse(receipt.fingerprint));
      if (parsed.success && parsed.data.assetId === assetId) return parsed.data.disposition.action;
    } catch { /* Legacy receipts need not have a JSON fingerprint. */ }
  }
}

const reacquisitionLabel = { purchased: '回购', returned: '返还', found: '找回' };
function reacquireAsset(s: GameState, command: Extract<DomainCommand, { type: 'ReacquireAsset' }>, turnId: string) {
  const asset = assetById(s, command.assetId);
  const action = command.reacquisition;
  const previous = priorAssetDisposition(s, asset.id);
  requireData(action.action === 'found' ? previous === 'lost' : previous === 'sold' || previous === 'transferred',
    'ASSET_DISPOSITION', '只能按此前已结算的处置类型重新取得资产');
  const holder = 'from' in action ? action.from ?? undefined : undefined;
  requireData(fingerprint(asset.ownerRef) === fingerprint(holder), 'OWNERSHIP', '资产当前持有人不符');
  if (action.action === 'purchased') balance(s, action.account, -action.price);
  const priorStatus = asset.statusText;
  asset.ownerRef = { kind: 'protagonist', id: s.protagonist.id };
  asset.statusText = action.statusText;
  const name = holder && (holder.kind === 'npc' ? s.npc : s.organizations)[holder.id]?.name;
  recordAssetChange(s, asset, turnId, 'reacquisition', reacquisitionLabel[action.action], action.reason, priorStatus,
    name ? '原持有人：' + name : '', holder);
}

function updateDebtTerms(s: GameState, command: Extract<DomainCommand, { type: 'UpdateDebtTerms' }>) {
  const debt = s.economy.debts[command.debtId];
  requireData(debt && (debt.status === 'active' || debt.status === 'disputed'),
    'DEBT_STATUS', '只能变更尚未结清或取消的债务');
  const { dueAt, mortgagePropertyIds, currencyId, ...terms } = command.terms;
  if (currencyId !== undefined || terms.principal !== undefined || terms.outstanding !== undefined)
    requireData(debt.currencyId === (currencyId ?? 'CNY'), 'CURRENCY_MISMATCH', '条款金额须采用债务币种');
  requireData((terms.principal === undefined || debt.principal === null) &&
    (terms.outstanding === undefined || debt.outstanding === null), 'DEBT_AMOUNT', '只能补填尚未确定的债务金额');
  const collateral = terms.collateralAssetIds ?? debt.collateralAssetIds;
  const mortgages = mortgagePropertyIds ? new Set(mortgagePropertyIds) : undefined;
  for (const id of mortgages ?? []) {
    const property = Object.hasOwn(s.economy.properties, id) ? s.economy.properties[id] : undefined;
    requireData(property && collateral.includes(id), 'MORTGAGE_REFERENCE', '房贷关联必须指向这笔债务抵押物中的房产');
    const previousId = property.mortgageDebtId;
    if (previousId && previousId !== debt.id) {
      const previous = s.economy.debts[previousId];
      requireData(previous?.status === 'repaid' || previous?.status === 'cancelled',
        'MORTGAGE_CONFLICT', '房产已关联尚未终结的房贷');
    }
  }
  Object.assign(debt, terms);
  if (dueAt === null) delete debt.dueAt;
  else if (dueAt !== undefined) debt.dueAt = dueAt;
  if (mortgages || terms.collateralAssetIds) for (const property of Object.values(s.economy.properties)) {
    if (mortgages?.has(property.id)) property.mortgageDebtId = debt.id;
    else if (property.mortgageDebtId === debt.id && (mortgages || !collateral.includes(property.id))) delete property.mortgageDebtId;
  }
}
/** 本批新登记的房产关联了房贷时，由程序把房产补进该房贷的抵押物；不因模型漏写而拒绝。只处理本批新登记的房产。 */
function linkMortgages(s: GameState, commands: readonly DomainCommand[]) {
  for (const c of commands) {
    const property = c.type === 'PurchaseProperty' ? c.property : c.type === 'AcquireAsset' && c.asset.kind === 'property' ? c.asset : undefined;
    const mortgageDebtId = property && s.economy.properties[property.id]?.mortgageDebtId;
    const debt = mortgageDebtId ? s.economy.debts[mortgageDebtId] : undefined;
    if (property && debt && !debt.collateralAssetIds.includes(property.id)) debt.collateralAssetIds.push(property.id);
  }
}
// A declared exchange-for-purchase is one scene operation. Existing batch
// isolation groups its two source statements, and commit also checks the link.
function checkLinkedTrades(scene: readonly DomainCommand[]) {
  const exchanges = new Map<string, Extract<DomainCommand, { type: 'ExchangeFunds' }>>();
  const purchases = new Set<string>();
  for (const command of scene) {
    if (!('tradeId' in command) || !command.tradeId) continue;
    if (command.type === 'ExchangeFunds') {
      requireData(!exchanges.has(command.tradeId), 'FX_TRADE', '一个组合交易只能指定一笔兑换');
      exchanges.set(command.tradeId, command);
    } else {
      const exchange = exchanges.get(command.tradeId);
      const account = commandAccount(command.account);
      requireData(exchange && exchange.to.currencyId === account.currencyId && exchange.to.kind === account.kind
        && !purchases.has(command.tradeId), 'FX_TRADE', '组合购买须在指定到账账户完成兑换后结算');
      purchases.add(command.tradeId);
    }
  }
  requireData(exchanges.size === purchases.size, 'FX_TRADE', '组合兑换缺少对应购买');
}

export function applySystemDelivery(state: GameState, command: SystemDeliveryCommand, turnId: string) {
  const parsed = DomainCommandSchema.safeParse(command);
  requireData(parsed.success && ['ReceiveIncome', 'AcquireItem', 'AcquireAsset'].includes(parsed.data.type),
    'SYSTEM_DELIVERY', '系统发货数据无效');
  apply(state, parsed.data, turnId, new Set());
}

function apply(s: GameState, c: DomainCommand, turnId: string, acknowledgedReceipts: ReadonlySet<string>,
  pendingSceneClock = false, worldStart?: string, systemBase?: GameState, sceneLocation = s.protagonist.locationId,
  rejectPregnancy?: Parameters<typeof applyHarem>[4]) {
  if (hasSystemCapability(s.system?.templateId, 'privateCompanion')) {
    const allowed = dollCommand(s, c, 'variables', pendingSceneClock ? null : sceneLocation);
    requireData(allowed, 'STAGE_PERMISSION', '仅主角可见的人物不能写入他人认知或独立更改所在位置');
    c = allowed;
  }
  if (isSystemCommand(c)) {
    requireData(systemBase?.system, 'STAGE_PERMISSION', '系统命令仅属于已绑定的主角与现场阶段');
    applySystemCommand(s, c, turnId, applySystemDelivery, systemBase.worldClock, systemBase.system);
    return;
  }
  assertRelationshipMode(s, c);
  switch (c.type) {
    case 'ApplyPureLoveBackground': throw new DataError('STAGE_PERMISSION', '伴侣动态只能随场外阶段结算');
    case 'ApplyPureLoveChanges': throw new DataError('STAGE_PERMISSION', '关系变更只能随人物阶段结算');
    case 'ApplyHaremChanges': applyHarem(s,c,turnId,pendingSceneClock,rejectPregnancy); break;
    case 'ApplyHaremBackground': applyHaremBackground(s,c,turnId); break;
    case 'RegisterCurrency': s.economy.currencies = registerCurrency(s.economy.currencies, c.currency); break;
    case 'ExchangeFunds': {
      const { from, to, sourceMinor, quote, fee, targetMinor } = c;
      return settleExchange(s.economy, { from, to, sourceMinor, quote, fee, targetMinor }, s.worldClock);
    }
    case 'InitializeOpeningState': initializeOpeningState(s, c.changes, (id) => newEntity(s, id)); break;
    case 'PurchaseItem':
      newEntity(s, c.item.id); ownedByProtagonist(s, c.item.ownerRef); assertImportantItem(s, c.item);
      balance(s, c.account, -c.price); s.items[c.item.id] = commandItem(s.economy.currencies, c.item); break;
    case 'PurchaseVehicle':
      newEntity(s, c.vehicle.id); ownedByProtagonist(s, c.vehicle.ownerRef);
      balance(s, c.account, -c.price); s.economy.vehicles[c.vehicle.id] = valued(s, c.vehicle); break;
    case 'PurchaseProperty':
      newEntity(s, c.property.id); ownedByProtagonist(s, c.property.ownerRef);
      balance(s, c.account, -c.price); s.economy.properties[c.property.id] = valued(s, c.property); break;
    case 'PurchaseOtherAsset':
      newEntity(s, c.asset.id); ownedByProtagonist(s, c.asset.ownerRef);
      balance(s, c.account, -c.price); s.economy.otherAssets[c.asset.id] = valued(s, c.asset); break;
    case 'AcquireAsset':
      newEntity(s, c.asset.id); ownedByProtagonist(s, c.asset.ownerRef);
      if (c.asset.kind === 'property') s.economy.properties[c.asset.id] = valued(s, c.asset);
      else if (c.asset.kind === 'vehicle') s.economy.vehicles[c.asset.id] = valued(s, c.asset);
      else s.economy.otherAssets[c.asset.id] = valued(s, c.asset);
      break;
    case 'UpdateAssetValuation': {
      const asset = s.economy[c.table][c.assetId];
      requireData(asset, 'NOT_FOUND', '资产不存在');
      ownedByProtagonist(s, asset.ownerRef);
      const currencyId = commandCurrencyId(s.economy.currencies, c.valuation.currencyId, asset.currencyId);
      Object.assign(asset, c.valuation, { currencyId });
      break;
    }
    case 'DisposeAsset': disposeAsset(s, c, turnId); break;
    case 'ReacquireAsset': reacquireAsset(s, c, turnId); break;
    case 'UpdateAssetDetails': {
      const asset = ownedAsset(s, c.assetId);
      const { kind, changes } = c.details;
      requireData(asset.kind === kind, 'ASSET_KIND', '资产类型与变更字段不符');
      if (kind === 'vehicle' && asset.kind === 'vehicle') {
        const { plate, locationId, ...rest } = changes;
        Object.assign(asset, rest);
        if (plate === null) delete asset.plate;
        else if (plate !== undefined) asset.plate = plate;
        if (locationId === null) delete asset.locationId;
        else if (locationId !== undefined) {
          requireData(Object.hasOwn(s.locations, locationId), 'NOT_FOUND', '资产地点不存在');
          asset.locationId = locationId;
        }
      } else Object.assign(asset, changes);
      break;
    }
    case 'SetExpectedIncome': {
      const prior = Object.hasOwn(s.economy.incomes, c.incomeId) ? s.economy.incomes[c.incomeId] : undefined;
      if (!prior) newEntity(s, c.incomeId);
      requireData(!prior || prior.status === 'expected', 'INCOME_STATUS', '只能修改仍有效的预期收入');
      if (c.schedule === null) {
        requireData(prior, 'NOT_FOUND', '预期收入不存在');
        prior.status = 'cancelled';
      } else {
        if (c.schedule.expectedAt) {
          const due = Date.parse(c.schedule.expectedAt);
          const previousDue = prior?.expectedAt && Date.parse(prior.expectedAt);
          requireData(due === previousDue || due >= Date.parse(s.worldClock),
            'INCOME_TIME', '新设的预期收入日期不能早于当前游戏时间');
        }
        const currencyId = commandCurrencyId(s.economy.currencies, c.schedule.currencyId, prior?.currencyId);
        requireData(!prior || prior.currencyId === currencyId, 'CURRENCY_MISMATCH', '预期收入币种不能改变');
        s.economy.incomes[c.incomeId] = { id: c.incomeId, status: 'expected', ...c.schedule, currencyId };
      }
      break;
    }
    case 'UpdateDebtTerms': updateDebtTerms(s, c); break;
    case 'EstablishBalance': {
      const account = commandAccount(c.account);
      requireData(readBalance(s.economy, account) == null, 'BALANCE_EXISTS', '余额已经确定，不能重新设定');
      setBalance(s.economy, account, c.amount);
      break;
    }
    case 'IncreaseDebt': {
      const debt = s.economy.debts[c.debtId];
      requireData(debt && (debt.status === 'active' || debt.status === 'disputed') && debt.outstanding !== null,
        'DEBT_AMOUNT', '只能增加尚未结清且金额已确定的债务');
      requireData(debt.currencyId === (c.currencyId ?? 'CNY'), 'CURRENCY_MISMATCH', '应以债务币种追加本金或利息');
      requireData(c.amount <= Number.MAX_SAFE_INTEGER - debt.outstanding, 'DEBT_AMOUNT', '未偿金额超出安全范围');
      if (c.kind === 'additional') {
        requireData(debt.principal !== null && c.amount <= Number.MAX_SAFE_INTEGER - debt.principal,
          'DEBT_AMOUNT', '追加借款需要已确定且有效的本金');
        if (c.account !== undefined) balance(s, c.account, c.amount, debt.currencyId);
        debt.principal = adjustMinor(debt.principal, c.amount);
      }
      debt.outstanding = adjustMinor(debt.outstanding, c.amount);
      break;
    }
    case 'TransferFunds': {
      const from = commandAccount(c.from);
      transferAmount(s.economy, from, commandAccount(c.to), { currencyId: from.currencyId, minor: c.amount });
      break;
    }
    case 'ReceiveIncome': receiveIncome(s, c.income); break;
    case 'Borrow': {
      newEntity(s, c.debt.id);
      requireData(c.debt.principal === c.debt.outstanding, 'DEBT_AMOUNT', '新借款本金与未偿金额不一致');
      const record = valued(s, c.debt);
      balance(s, c.account, record.principal, record.currencyId);
      s.economy.debts[record.id] = record; break;
    }
    case 'RepayDebt': {
      const debt = s.economy.debts[c.debtId];
      requireData(debt && debt.status === 'active' && debt.outstanding !== null
        && debt.outstanding >= c.amount, 'DEBT_AMOUNT', '债务不存在、未定或还款金额过大');
      balance(s, c.account, -c.amount, debt.currencyId); debt.outstanding = adjustMinor(debt.outstanding, -c.amount);
      if (debt.outstanding === 0) debt.status = 'repaid';
      break;
    }
    case 'CreateNpc': {
      const npc = NpcSchema.parse(c.npc.kind === 'special'
        ? { ...c.npc, memories: [...c.npc.memories, ...(c.npc.longTermMemories ?? [])], longTermMemories: [] } : c.npc);
      fillBirthday(npc, `${s.saveId}:${npc.identityKey}`, pendingSceneClock ? undefined : worldCalendarClock(s.worldClock, s.timeZone));
      // 重要成年男性或女性特殊 NPC 可携带私密档案
      if (npc.kind === 'special' && npc.privateProfile) {
        const adult = npc.age === undefined || npc.age >= 18;
        requireData((npc.gender === 'female' || npc.gender === 'male') && adult,
          'NPC_KIND', '仅重要成年男性或女性 NPC 可持有私密档案');
        if (npc.gender === 'male' && npc.privateProfile.pussyDescription !== undefined)
          requireData(false, 'NPC_KIND', '男性私密档案不得包含 pussyDescription');
        if (npc.gender === 'female' && npc.privateProfile.penisDescription !== undefined)
          requireData(false, 'NPC_KIND', '女性私密档案不得包含 penisDescription');
        const gender = npc.gender === 'female' || npc.gender === 'male' || npc.gender === 'unknown' ? npc.gender : undefined;
        if (!haremJoinGenderAllowed(haremGenderPreference(s), gender)) delete npc.privateProfile;
      }
      newEntity(s, c.npc.id);
      requireData(!Object.values(s.npc).some((npc) => npc.identityKey === c.npc.identityKey), 'DUPLICATE_NPC', 'NPC 稳定身份已存在');
      requireData(!Object.values(s.npc).some((npc) => npc.aliases.includes(c.npc.name)
        || c.npc.aliases.includes(npc.name) || npc.aliases.some((alias) => c.npc.aliases.includes(alias))
        || (isInitialCompanion(s, npc.id) && npc.name === c.npc.name)),
        'AMBIGUOUS_NPC', '别名或初始同伴身份重叠，需先确认已有稳定 ID');
      s.npc[npc.id] = npc;
      if (npc.phoneContact) setNpcPhoneContact(s, npc, npc.phoneContact);
      break;
    }
    case 'RecordPhoneMessage': recordPhone(s, c.npcId, c, turnId, pendingSceneClock); break;
    case 'SeedTopic': seedTopic(s,c,turnId); break;
    case 'PublishMoment': case 'LikeMoment': case 'CommentMoment':
      requireData(worldStart !== undefined, 'MOMENT_PERMISSION', '朋友圈命令仅可由场外与网络执行');
      applyMomentCommand(s, c, worldStart); break;
    case 'SchedulePhoneMessage': schedulePhone(s, c, turnId); break;
    case 'RegisterContact': {
      const person = s.npc[c.npcId];
      requireData(Object.hasOwn(s.npc, c.npcId) && person, 'NOT_FOUND', '联系人不存在');
      requireData(!isProtagonistOnly(person), 'PHONE_TARGET', '仅主角可见的人物不会登记为联系人');
      setNpcPhoneContact(s, person, { ...person.phoneContact, status: 'known' });
      break;
    }
    case 'SetEquipment': s.protagonist.currentWear = c.equipment; break;
    case 'TransferItem': {
      const item = s.items[c.itemId];
      requireData(item && (c.from === null ? item.ownerRef === undefined : fingerprint(item.ownerRef) === fingerprint(c.from)), 'OWNERSHIP', '物品前持有人不符');
      item.ownerRef = c.to;
      if (c.to.kind !== 'protagonist' || c.to.id !== s.protagonist.id) {
        unequipItem(s, item.id);
      }
      break;
    }
    case 'SetSceneDescription':
      requireData(s.turnNumber > 0, 'OPENING_INITIALIZATION', '开局天气与环境须通过开局初始化写入');
      s[c.field] = c.value;
      break;
    case 'SetWorldClock': {
      const previousClock = worldCalendarClock(s.worldClock, s.timeZone);
      s.worldClock = confirmedClock(s, c.worldClock, c.arrival);
      if (c.arrival) s.timeZone = c.arrival.timeZone;
      refreshBirthday(s.protagonist, s.worldClock, previousClock, s);
      for (const npc of Object.values(s.npc)) refreshBirthday(npc, s.worldClock, previousClock, s);
      break;
    }
    case 'SaveEvent': {
      const old = s.events[c.event.id];
      const event = keepRecordedTimes(old, c.event);
      if (!old) newEntity(s, event.id);
      requireData(!old || !['resolved', 'cancelled'].includes(old.status) || fingerprint(old) === fingerprint(event),
        'TERMINAL_EVENT', '已结案或取消事件不能再次变更');
      const previous = old?.protagonistEntry, entry = event.protagonistEntry;
      const sameEntry = fingerprint(previous) === fingerprint(entry);
      requireData(previous?.status !== 'acknowledged' || sameEntry, 'EVENT_ENTRY', '已收悉的回执不可改写');
      if (entry?.status === 'acknowledged' && !sameEntry) {
        requireData(acknowledgedReceipts.has(c.commandId)
          && (old?.entryIntent === 'notification' || (old?.entryIntent === undefined && old?.eventKind === 'sub'
            && previous?.status === 'presented' && entry.recoverySource === 'player-confirmed-legacy-notification'))
          && previous?.id === entry.id && (previous.status === 'pending' || previous.status === 'presented'),
          'EVENT_ENTRY', '收悉状态只能来自本轮合法 Story 回执');
      }
      validateEventWrite(old,event);
      s.events[event.id] = event; break;
    }
    case 'DeleteEvent': deleteEvent(s,c.eventId,c.expectedStatus,turnId); break;
    case 'RecordHistory':
      newEntity(s, c.entry.id);
      appendHistory(s, { ...c.entry, recordedAt: s.worldClock, sourceTurnId: turnId }); break;
    case 'SaveTask': {
      requireData(c.task.dueAt || c.task.completionCondition?.trim(),'TASK_PLAN','任务新写入需要截止时间或完成条件');
      const old = s.tasks[c.task.id];
      const task = keepRecordedTimes(old, c.task);
      if (!old) newEntity(s, task.id);
      requireData(!old || !['completed', 'cancelled'].includes(old.status) || fingerprint(old) === fingerprint(task),
        'TERMINAL_TASK', '已完成或取消任务不能再次变更');
      s.tasks[task.id] = task; break;
    }
    case 'CreateOrganization':
      newEntity(s, c.organization.id);
      requireData(!c.organization.protagonistKnown?.length, 'ORGANIZATION_KNOWLEDGE', '主角已知条目只能用RecordOrgKnowledge逐条记录');
      requireData(!Object.values(s.organizations).some(org => org.kind === c.organization.kind && org.name === c.organization.name), 'DUPLICATE_ORGANIZATION', '同类组织名称已存在，应复用稳定ID');
      s.organizations[c.organization.id] = commandOrganization(s.economy.currencies, c.organization); break;
    case 'UpdateOrganization': {
      const old = s.organizations[c.organizationId];
      requireData(old, 'NOT_FOUND', '组织不存在');
      requireData(s.revision === c.expectedRevision, 'ENTITY_CONFLICT', '组织更新版本冲突');
      requireData(Object.keys(c.changes).every(key => organizationChangeFields[old.kind].includes(key)), 'ORGANIZATION_FIELD', '字段不属于该类组织');
      if (c.changes.name !== undefined) requireData(!Object.values(s.organizations).some(org => org.id !== old.id && org.kind === old.kind && org.name === c.changes.name), 'DUPLICATE_ORGANIZATION', '同类组织名称已存在');
      const financial = organizationMoneyFields.some(([key]) => Object.hasOwn(c.changes, key));
      requireData(!financial || c.financialBasis, 'ORGANIZATION_FINANCE', '组织金额更新需要结构化时间与依据说明');
      if (c.financialBasis) requireData(Date.parse(c.financialBasis.at) <= Date.parse(s.worldClock), 'FUTURE_ORGANIZATION_FINANCE', '组织财务依据时间不能晚于当前游戏时间');
      // These are organization-owned figures, never player transactions or income.
      const changes = { ...c.changes };
      if (changes.departments) {
        // 部门撤销或重组：指向已撤销部门的成员与主角部门归属同步清空，职位保留，不让正常重组卡住整回合。
        // 只处理原有、本次被撤销的部门；从未存在的部门引用仍按坏数据拒绝。
        const kept = new Set(changes.departments.map(row => row.id));
        const removed = new Set((old.departments ?? []).map(row => row.id).filter(id => !kept.has(id)));
        const members = changes.members ?? old.members;
        if (members && removed.size) changes.members = members.map(({ departmentId, ...row }) => departmentId && removed.has(departmentId) ? row : { ...row, ...(departmentId ? { departmentId } : {}) });
        const faction = s.protagonistFaction;
        if (faction?.organizationId === old.id && faction.departmentId && removed.has(faction.departmentId)) {
          const { departmentId: _removed, ...rest } = faction; void _removed;
          s.protagonistFaction = rest;
        }
      }
      s.organizations[old.id] = StoredOrganizationSchema.parse({ ...old, ...commandOrganization(s.economy.currencies, changes, old) });
      break;
    }
    case 'RecordOrgRelation': {
      const org = s.organizations[c.organizationId];
      requireData(org, 'NOT_FOUND', '组织不存在');
      org.protagonistRelation = c.relation; org.relationHistory.push(c.reason);
      if (c.faction) applyFactionBinding(s, org.id, c.faction);
      break;
    }
    case 'RecordOrgKnowledge': {
      const org = s.organizations[c.organizationId];
      requireData(org, 'NOT_FOUND', '组织不存在');
      requireData(!(org.protagonistKnown ?? []).some(row => row.id === c.entry.id), 'DUPLICATE_ORGANIZATION_KNOWLEDGE', '已知条目ID重复');
      requireData(Date.parse(c.entry.learnedAt) <= Date.parse(s.worldClock), 'ORGANIZATION_KNOWLEDGE', '得知时间不能晚于当前游戏时间');
      org.protagonistKnown = [...(org.protagonistKnown ?? []), c.entry];
      break;
    }
    default: applyVariableCommand(s, c, turnId, (id) => newEntity(s, id), (account, amount) => balance(s, account, -amount), pendingSceneClock);
  }
}

/** 主势力绑定只有一份：绑定新势力即解除旧势力，旧组织关系历史留一条程序记录。 */
function applyFactionBinding(s: GameState, organizationId: string, binding: z.infer<typeof FactionBindingSchema>) {
  const current = s.protagonistFaction, org = s.organizations[organizationId];
  if (binding.action === 'bind') {
    if (current && current.organizationId !== organizationId)
      s.organizations[current.organizationId]?.relationHistory.push(`主角改以「${org.name}」为主势力，不再以本组织为主势力`);
    s.protagonistFaction = { organizationId, position: binding.position, bondText: binding.bondText,
      ...(binding.departmentId ? { departmentId: binding.departmentId } : {}),
      joinedAt: current?.organizationId === organizationId ? current.joinedAt : s.worldClock };
    return;
  }
  requireData(current?.organizationId === organizationId, 'FACTION_BINDING', '主角当前不以该组织为主势力');
  if (binding.action === 'unbind') { delete s.protagonistFaction; return; }
  const { departmentId, ...rest } = current;
  s.protagonistFaction = { ...rest,
    ...(binding.position !== undefined ? { position: binding.position } : {}),
    ...(binding.bondText !== undefined ? { bondText: binding.bondText } : {}),
    ...(binding.departmentId === null ? {} : binding.departmentId !== undefined ? { departmentId: binding.departmentId } : departmentId ? { departmentId } : {}) };
}

/** Provisional entity state retains the formal revision. The scene supplies the upper time bound at settlement. */
export function projectEntityChanges(state: GameState, turnId: string, commands: readonly DomainCommand[],
  rejectPregnancy?: (commandId: string, index: number, reason: string) => void) {
  const projected = structuredClone(state);
  const receipts = new Set<string>();
  const family = commands.filter(command => command.type === 'ApplyHaremChanges' || command.type === 'ApplyPureLoveChanges');
  requireData(family.filter(c => c.type === 'ApplyPureLoveChanges').length <= 1, 'HAREM_BATCH', '同阶段只能提交一组伴侣变更');
  for (const command of [...commands.filter(command => command.type !== 'ApplyHaremChanges' && command.type !== 'ApplyPureLoveChanges'), ...family]) {
    try {
      if (command.type === 'ApplyPureLoveChanges') applyPureLove(projected, PureLoveCommandSchema.parse(command), turnId, commands, true);
      else apply(projected, structuredClone(command), turnId, receipts, true, undefined, undefined, undefined,
        rejectPregnancy && ((index, reason) => rejectPregnancy(command.commandId, index, reason)));
    } catch (error) {
      if (error instanceof DataError) throw new CommandDataError(error, commands.indexOf(command), command.type);
      throw error;
    }
  }
  return projected;
}

export function commitCommands(state: GameState, turnId: string, expectedRevision: number,
  commands: readonly DomainCommand[], now = new Date().toISOString(),
  sceneAuthority: ReadonlyMap<string,SceneIntervention> = new Map(),
  acknowledgedReceipts: ReadonlySet<string> = new Set(),
  worldCommands: readonly DomainCommand[] = [],
  sceneHooks?: {
    entityCommands?: readonly DomainCommand[];
    complete?: (projected: Readonly<GameState>) => readonly DomainCommand[];
    after?: (projected: GameState) => void;
  }): GameState {
  const current = GameStateSchema.parse(state);
  requireData(!current.openingTimePending, 'OPENING_TIME', '开局时间待确认，不能将内部占位时钟用于命令执行');
  IdSchema.parse(turnId);
  CountSchema.parse(expectedRevision);
  const parsed = z.array(DomainCommandSchema).parse([...commands, ...worldCommands]);
  for (const command of parsed) assertRelationshipMode(current, command);
  requireData(!commands.some(c => c.type === 'ApplyPureLoveBackground'), 'STAGE_PERMISSION', '现场不能更新伴侣动态');
  requireData(!worldCommands.some(c => c.type === 'ApplyPureLoveChanges' || c.type === 'ApplyHaremChanges'), 'STAGE_PERMISSION', '场外不能直接更新伴侣关系或后宫名单');
  const commandIds = new Set(parsed.map(c => c.commandId));
  requireData(commandIds.size === parsed.length, 'DUPLICATE_COMMAND', '同批命令 ID 重复');
  const unapplied = (command: DomainCommand) => {
    const prior = current.appliedCommands.find((c) => c.turnId === turnId && c.commandId === command.commandId);
    if (!prior) return true;
    requireData(prior.fingerprint === fingerprint(command), 'COMMAND_CONFLICT', '相同命令 ID 的内容发生变化');
    return false;
  };
  const fresh = parsed.filter(unapplied);
  if (parsed.length > 0 && fresh.length === 0) return current;
  requireData(current.revision === expectedRevision, 'REVISION_CONFLICT', '存档版本已变化，请重新读取');
  // 事件清理在引用写入后执行。
  const cleanup = (c: DomainCommand) => c.type==='DeleteEvent';
  // Family references and timestamps use the final NPCs and clock of this batch.
  // Variables 的家庭变更先落地，World 的场外推进在其结果上执行。
  const household = fresh.filter(c => c.type === 'ApplyHaremChanges' || c.type === 'ApplyPureLoveChanges'), background = fresh.filter(c => c.type === 'ApplyHaremBackground' || c.type === 'ApplyPureLoveBackground');
  requireData(household.filter(c => c.type === 'ApplyPureLoveChanges').length <= 1 && background.length <= 1, 'HAREM_BATCH', '同一批次每个阶段只能提交一组家庭变更');
  const ordinary = new Set<DomainCommand>(fresh.filter(c => !cleanup(c) && c.type !== 'ApplyPureLoveChanges' && c.type !== 'ApplyHaremChanges' && c.type !== 'ApplyHaremBackground' && c.type !== 'ApplyPureLoveBackground'));
  const scene = parsed.slice(0, commands.length).filter(c => ordinary.has(c));
  const sceneLocation = sceneProtagonistLocation(current, scene);
  function execute(command: DomainCommand, worldStart?: string, systemBase?: GameState, location?: string) {
    let netTargetMinor: number | undefined;
    try {
      if (command.type === 'ApplyPureLoveChanges') {
        const entityIds = new Set(sceneHooks?.entityCommands?.map(c => c.commandId));
        requireData(household.includes(command) && entityIds.has(command.commandId),
          'STAGE_PERMISSION', '伴侣变更须来自动作对应的人物候选');
        applyPureLove(current, command, turnId, scene.filter(c => entityIds.has(c.commandId)));
      } else if (command.type === 'ApplyPureLoveBackground') {
        requireData(background.includes(command), 'STAGE_PERMISSION', '伴侣动态须来自场外候选');
        applyPureLoveBackground(current, command, turnId);
      } else netTargetMinor = apply(current, command, turnId, acknowledgedReceipts, false, worldStart, systemBase, location);
    }
    catch (error) {
      if (error instanceof DataError) throw new CommandDataError(error, parsed.indexOf(command), command.type);
      throw error;
    }
    current.appliedCommands.push({ turnId, commandId: command.commandId, fingerprint: fingerprint(command),
      ...(netTargetMinor === undefined ? {} : { exchange: { at: current.worldClock, netTargetMinor } }),
    });
  }
  checkLinkedTrades(scene);
  for (const command of scene) {
    if (isSystemCommand(command)) {
      try { validateSystemCurrencies(current, command); }
      catch (error) {
        if (error instanceof DataError) throw new CommandDataError(error, parsed.indexOf(command), command.type);
        throw error;
      }
    } else execute(command, undefined, undefined, sceneLocation);
  }
  confirmSceneZone(state, current, scene);
  // 发货和任务时间以本回合有效现场为准，开放标记仍来自请求时的正式快照。
  scene.filter(isSystemCommand).forEach(c => execute(c, undefined, state));
  // Program-authored follow-ups see the already-applied scene. Keep the original
  // command indices for diagnostics, including when World follows this scene.
  const followups = sceneHooks?.complete?.(current);
  for (const command of followups?.length ? z.array(DomainCommandSchema).parse(followups) : []) {
    requireData(!commandIds.has(command.commandId), 'DUPLICATE_COMMAND', '同批命令 ID 重复');
    commandIds.add(command.commandId);
    if (!unapplied(command)) continue;
    execute(command);
    fresh.push(command);
  }
  sceneHooks?.after?.(current);
  if (fresh.length === 0) return current;
  const world = parsed.slice(commands.length).filter(c => ordinary.has(c));
  requireData(!world.some(c => c.type === 'SetWorldClock' || c.type === 'UpdateProtagonist' && c.changes.locationId !== undefined),
    'STAGE_PERMISSION', '场外阶段不能改写主角所在地和世界时钟');
  for (const command of world) if (playerMoneyCommandTypes.has(command.type))
    throw new CommandDataError(new DataError('STAGE_PERMISSION', '场外阶段不能结算主角资金'), parsed.indexOf(command), command.type);
  // 排期须看到场外提示词使用的现场状态。仍在本次私有投影内，后续命令照原顺序校验和记账。
  if (world.some(c => c.type === 'SchedulePhoneMessage')) maintainSceneTransition(state, current, scene);
  for (const command of parsed.slice(commands.length)) {
    if (!dollCommand(current, command, 'world')) throw new CommandDataError(
      new DataError('STAGE_PERMISSION', '场外不能更新仅主角可见的人物或将她写入其他人物与组织的认知'), parsed.indexOf(command), command.type);
  }
  const ordinaryWorld = world.filter(c => !isMomentCommand(c.type));
  ordinaryWorld.filter(c => c.type !== 'SeedTopic').forEach(c => execute(c));
  ordinaryWorld.filter(c => c.type === 'SeedTopic').forEach(c => execute(c));
  world.filter(c => c.type === 'PublishMoment').forEach(c => execute(c, state.worldClock));
  world.filter(c => c.type === 'LikeMoment' || c.type === 'CommentMoment').forEach(c => execute(c, state.worldClock));
  retainRecentMoments(current.phone);
  [...household, ...background, ...fresh.filter(cleanup)].forEach(c => execute(c));
  linkMortgages(current, fresh);
  validateTaskTransitions(state, current, fresh.flatMap((c) => c.type === 'SaveTask' ? [c.task] : []));
  completeTaskEventLinks(state, current);
  maintainSceneTransition(state, current, fresh);
  const worldWrites = new Set(world);
  for (const command of fresh) if (command.type === 'SaveEvent') {
    const old = state.events[command.event.id];
    const timeout = worldWrites.has(command) && Boolean(command.event.resolvedAt
      && decisionConsequenceTime(old, command.event.resolvedAt, state.worldClock, current.worldClock));
    validateStageWrite(old, command.event, current.worldClock, turnId, sceneAuthority.get(command.commandId),
      acknowledgedReceipts.has(command.commandId), timeout);
  }
  validateEventLinks(current);
  // A first committed batch consumes the opening-only right even if the model omitted initialization.
  // Projections mutate only this parsed copy; failed/cancelled drafts keep the formal marker.
  delete current.openingInitializationPending;
  current.revision += 1;
  current.updatedAt = now;
  return GameStateSchema.parse(current);
}
