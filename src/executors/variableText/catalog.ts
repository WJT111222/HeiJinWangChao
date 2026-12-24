import { ClockInputSchema } from '../../domain/travelTime';
import generatedSchemas from '../../services/validation/commandCatalogSchemas.json';
import { StoryPhoneInput } from '../../domain/phone';
import { PureLoveChangesSchema, type RelationshipMode } from '../../domain/pureLove/schema';
import { commandsForPhase } from '../../domain/stageCommands';
import { phoneContactPath } from '../../domain/npc/contacts';
import { describeTimeFormats } from '../../services/validation/catalogCompaction';
import { HaremChangesSchema } from '../../domain/harem/schema';
import { PromotionProfileSchema } from '../../domain/npc/schema';
import { z } from 'zod';
import { OpeningInitialStateSchema } from '../../domain/openingInitialization';
import { ActorRefSchema, GameTimeSchema, MoneySchema, TextSchema } from '../../domain/common';
import { OrdinaryNpcCreationSchema, SpecialNpcCreationSchema } from '../../domain/npc/schema';
import { GovernmentOrgSchema, CivilOrgSchema, OrganizationChangesSchema, FinancialBasisSchema, StoredOrganizationSchema, organizationChangeFields } from '../../domain/organizations/schema';
import { AccountSchema, AccountRefSchema, CurrencyIdSchema, CurrencySchema, MinorUnitsSchema } from '../../domain/economy/money';
import { ExchangeSchema } from '../../domain/economy/exchange';
import { assetTables, AssetDetailsSchema, AssetDispositionSchema, AssetReacquisitionSchema, AssetValuationSchema, IncomeRecordSchema,
  DebtIncreaseSchema, DebtRecordSchema, DebtTermsSchema, ExpectedIncomeChangesSchema, OtherAssetSchema, PropertyAssetSchema, VehicleAssetSchema } from '../../domain/economy/schema';
import { OwnedItemCommandSchema } from '../../domain/items/schema';
import { itemDetailFields, itemCategoryGroup } from '../../domain/items/details';
import { EquipmentSchema } from '../../domain/protagonist/schema';
import { LocationSchema, SaveShape } from '../../domain/state';
import { LocationChangesSchema, NpcProfileChangesSchema, variableCommandSchemas } from '../../domain/variableCommands';
import { SceneDescriptionField, type DomainCommand } from '../../domain/commands';
import type { VariableOperation } from '../../parsers/variableText';
import { variableTextLimits } from '../../parsers/variableText';
import { affinityChangeInput, memoryInputSchema, orgKnowledgeInputSchema, textInputSchema } from './entities';
import { SceneEventCreationSchema, SceneEventStateSchema, WorldTaskSchema } from '../../domain/events/schema';

const positive = MoneySchema.refine(n=>n>0);
const creationOmit = {id:true,departments:true,members:true,protagonistKnown:true} as const;
// 展示用的扁平结构；正式校验仍按 FactionBindingSchema 区分 bind（需 position/bondText）、update、unbind。
const factionDisplay = z.strictObject({action:z.enum(['bind','update','unbind']),position:TextSchema.optional(),bondText:TextSchema.optional(),departmentId:z.string().nullable().optional()});
const npcChanges = variableCommandSchemas[1].shape.changes.shape;
const heroChanges = variableCommandSchemas[0].shape.changes.shape;
// 直接登记资产与对应购买命令里的资产值结构完全相同；目录只写一次完整结构，这里给出指向说明，控制主角与现场的目录字数。
const currencyField = { currencyId: CurrencyIdSchema };
const tradeId = ActorRefSchema.shape.id.optional();
const acquiredProperty = PropertyAssetSchema.omit({id:true}).extend(currencyField);
const acquiredVehicle = VehicleAssetSchema.omit({id:true}).extend(currencyField);
const acquiredOther = OtherAssetSchema.omit({id:true}).extend(currencyField);
const acquiredAssetSchemas = new Map<z.ZodType, string>([
  [acquiredProperty, 'economy.properties[id].purchase 的 property'],
  [acquiredVehicle, 'economy.vehicles[id].purchase 的 vehicle'],
  [acquiredOther, 'economy.otherAssets[id].purchase 的 asset'],
]);
const acquiredAssetSchema = (source: string) => ({ type: 'object',
  description: `结构与 ${source} 完全相同（完整资产去掉 id）；原本持有或无偿得到，不扣款、不加余额。` });
const incomeScheduleValue = ExpectedIncomeChangesSchema.required({currencyId:true}).nullable();
// The same field specifications are expanded in the economy group; compact display
// schemas keep the dedicated-stage budget while the compiler uses the strict schemas.
const economyValueDescriptions = new Map<z.ZodType, string>([
  [incomeScheduleValue, '{source,amount,currencyId,account,scheduleText,expectedAt?}；null终止。'],
  [AssetDetailsSchema, '{kind,changes}。房产name/ownershipText，车辆name/model/plate/locationId，其他name/category/details。'],
  [AssetDispositionSchema, '{action,reason,to?,income?}。sold的income为{id,source,amount,currencyId,account,receivedAt}，只填实际到账；transferred需to。'],
  [AssetReacquisitionSchema, '{action,reason,statusText}；purchased需from/account/price，returned需from，found无额外字段。'],
  [DebtTermsSchema, '{creditor?,dueAt?,repaymentTerms?,collateralAssetIds?,mortgagePropertyIds?,autoPaymentAuthorized?,status?,principal?,outstanding?,currencyId?}；补null金额须填债务币种。'],
  [DebtIncreaseSchema, '{currencyId,amount,kind:"interest"|"penalty"|"additional"|"other",reason,account?}；仅追加且实际到账时填账户对象。'],
]);
function economyValueSchema(value: z.ZodType) {
  return { type: value === incomeScheduleValue ? ['object', 'null'] : 'object', description: economyValueDescriptions.get(value) };
}
interface Entry { operation:VariableOperation; path:string; commandType:DomainCommand['type']; value:z.ZodType }
// 领域命令需要内部引用。文本输出只描述关系事实，关联由本批次的 NPC 写入生成。
const partnerInput = z.array(z.union(PureLoveChangesSchema.element.options.map((option: z.ZodObject) =>
  'relationshipCommandId' in option.shape ? option.omit({ relationshipCommandId: true }) : option))).min(1);
const slotFields = ['topItemId','bottomItemId','shoesItemId','primaryWeaponItemId','secondaryWeaponItemId','currentVehicleAssetId'];
const entries:Entry[] = [
  {operation:'push',path:'npc[id].phoneMessages',commandType:'RecordPhoneMessage',value:StoryPhoneInput},
  {operation:'set',path:'harem.changes',commandType:'ApplyHaremChanges',value:HaremChangesSchema},
  {operation:'set',path:'pureLove.changes',commandType:'ApplyPureLoveChanges',value:partnerInput},
  {operation:'set',path:'opening.initialState',commandType:'InitializeOpeningState',value:z.strictObject({
    weatherText: OpeningInitialStateSchema.shape.weatherText, environmentText: OpeningInitialStateSchema.shape.environmentText,
    balances: OpeningInitialStateSchema.shape.balances,
    expectedIncomes: OpeningInitialStateSchema.shape.expectedIncomes.unwrap().element.required({currencyId:true}).array().max(30).optional(),
  })},
  {operation:'set',path:'protagonist',commandType:'UpdateProtagonist',value:variableCommandSchemas[0].shape.changes},
  {operation:'push',path:'protagonist.skills',commandType:'UpdateProtagonist',value:TextSchema},
  {operation:'set',path:'protagonist.skills[index]',commandType:'UpdateProtagonist',value:TextSchema},
  {operation:'delete',path:'protagonist.skills[index]',commandType:'UpdateProtagonist',value:z.null()},
  {operation:'push',path:'npc[id].activeGoals',commandType:'UpdateNpc',value:TextSchema},
  {operation:'set',path:'npc[id].activeGoals[index]',commandType:'UpdateNpc',value:TextSchema},
  {operation:'delete',path:'npc[id].activeGoals[index]',commandType:'UpdateNpc',value:z.null()},
  {operation:'set',path:'npc[id].affinityChange',commandType:'UpdateNpc',value:affinityChangeInput},
  {operation:'set',path:'items[id].quantity',commandType:'UpdateItem',value:z.number().int().nonnegative()},
  {operation:'delete',path:'items[id]',commandType:'UpdateItem',value:z.null()},
  ...slotFields.flatMap((slot):Entry[]=>[
    {operation:'set',path:`protagonist.currentWear.${slot}`,commandType:'SetEquipment',value:ActorRefSchema.shape.id},
    {operation:'delete',path:`protagonist.currentWear.${slot}`,commandType:'SetEquipment',value:z.null()}]),
  {operation:'push',path:'protagonist.currentWear.accessoryItemIds',commandType:'SetEquipment',value:ActorRefSchema.shape.id},
  {operation:'delete',path:'protagonist.currentWear.accessoryItemIds[index]',commandType:'SetEquipment',value:z.null()},
  {operation:'set',path:'events[id]',commandType:'SaveEvent',value:SceneEventCreationSchema},
  {operation:'set',path:'events[id].sceneState',commandType:'SaveEvent',value:SceneEventStateSchema},
  {operation:'set',path:'tasks[id]',commandType:'SaveTask',value:WorldTaskSchema.omit({id:true})},
  ...Object.entries(heroChanges).map(([field,value]):Entry=>({operation:'set',path:`protagonist.${field}`,commandType:'UpdateProtagonist',
    value:['healthText','emotionText'].includes(field)?textInputSchema:value.unwrap()})),
  {operation:'set',path:'worldClock',commandType:'SetWorldClock',value:ClockInputSchema},
  {operation:'set',path:'locations[id]',commandType:'CreateLocation',value:LocationSchema.omit({id:true,timeZone:true})},
  {operation:'set',path:'locations[id].state',commandType:'UpdateLocation',value:LocationChangesSchema},
  ...Object.entries(NpcProfileChangesSchema.shape).map(([field,value]):Entry=>({
    operation:'set',path:`npc[id].${field}`,commandType:'UpdateNpcProfile',value:value.unwrap(),
  })),
  ...Object.entries(npcChanges).map(([field,value]):Entry=>({operation:'set',path:`npc[id].${field}`,commandType:'UpdateNpc',
    value:['healthText','relationshipText'].includes(field)?textInputSchema:value.unwrap()})),
  ...(['memories','knownInformation'] as const).map((field):Entry=>({operation:'push',path:`npc[id].${field}`,commandType:'RecordNpcMemory',value:memoryInputSchema})),
  {operation:'set',path:'npc[id]',commandType:'CreateNpc',value:z.union([OrdinaryNpcCreationSchema.omit({id:true}),SpecialNpcCreationSchema.omit({id:true,longTermMemories:true})])},
  {operation:'set',path:'npc[id].activeGoals',commandType:'UpdateNpc',value:variableCommandSchemas[1].shape.activeGoals.unwrap()},
  {operation:'set',path:'npc[id].specialProfile',commandType:'PromoteNpc',value:z.union([PromotionProfileSchema,z.strictObject({})])},
  // 创建只展示基础字段；部门、成员在创建后用state补充，主角已知只能逐条push，避免四类结构重复展示。
  {operation:'set',path:'organizations[id]',commandType:'CreateOrganization',value:z.union([
    StoredOrganizationSchema.options[0].omit(creationOmit),GovernmentOrgSchema.omit(creationOmit),CivilOrgSchema.omit(creationOmit),StoredOrganizationSchema.options[3].omit(creationOmit)])},
  {operation:'set',path:'organizations[id].state',commandType:'UpdateOrganization',value:OrganizationChangesSchema.safeExtend({financialBasis:FinancialBasisSchema.optional()})},
  {operation:'set',path:'organizations[id].protagonistRelation',commandType:'RecordOrgRelation',value:z.strictObject({relation:TextSchema,reason:TextSchema,faction:factionDisplay.optional()})},
  {operation:'push',path:'organizations[id].protagonistKnown',commandType:'RecordOrgKnowledge',value:orgKnowledgeInputSchema},
  {operation:'set',path:'economy.currencies[id]',commandType:'RegisterCurrency',value:CurrencySchema.omit({id:true})},
  {operation:'push',path:'economy.exchanges',commandType:'ExchangeFunds',value:ExchangeSchema.extend({tradeId})},
  ...AccountSchema.options.flatMap((field): Entry[]=>[
    {operation:'set',path:`economy.balances[id].${field}`,commandType:'EstablishBalance',value:MoneySchema.describe('只初始化未知或未建立余额，已知零也不覆盖。')},
    {operation:'add',path:`economy.balances[id].${field}`,commandType:'SpendFunds',value:z.int().negative()},
  ]),
  {operation:'set',path:'economy.incomes[id]',commandType:'ReceiveIncome',value:IncomeRecordSchema.omit({id:true}).extend({...currencyField,amount:positive.describe('实际到账增量，用原币整数最小单位。'),status:z.literal('received'),receivedAt:GameTimeSchema})},
  {operation:'set',path:'economy.incomes[id].expected',commandType:'SetExpectedIncome',value:incomeScheduleValue},
  {operation:'set',path:'economy.debts[id].terms',commandType:'UpdateDebtTerms',value:DebtTermsSchema},
  {operation:'push',path:'economy.debts[id].increases',commandType:'IncreaseDebt',value:DebtIncreaseSchema},
  {operation:'set',path:'economy.assets[id].details',commandType:'UpdateAssetDetails',value:AssetDetailsSchema},
  {operation:'set',path:'economy.assets[id].disposition',commandType:'DisposeAsset',value:AssetDispositionSchema},
  {operation:'set',path:'economy.assets[id].reacquisition',commandType:'ReacquireAsset',value:AssetReacquisitionSchema},
  {operation:'push',path:'economy.transfers',commandType:'TransferFunds',value:z.strictObject({from:AccountRefSchema,to:AccountRefSchema,amount:positive})},
  {operation:'set',path:'economy.debts[id]',commandType:'Borrow',value:z.strictObject({account:AccountRefSchema,debt:DebtRecordSchema.omit({id:true}).extend({...currencyField,principal:positive,outstanding:positive,status:z.literal('active')})})},
  {operation:'push',path:'economy.debts[id].repayments',commandType:'RepayDebt',value:z.strictObject({account:AccountRefSchema,amount:positive})},
  {operation:'set',path:'items[id]',commandType:'AcquireItem',value:OwnedItemCommandSchema.omit({id:true})},
  {operation:'set',path:'items[id].purchase',commandType:'PurchaseItem',value:z.strictObject({account:AccountRefSchema,price:positive,tradeId,item:OwnedItemCommandSchema.omit({id:true})})},
  {operation:'set',path:'items[id].transfer',commandType:'TransferItem',value:z.strictObject({from:ActorRefSchema.nullable(),to:ActorRefSchema})},
  {operation:'set',path:'items[id].loss',commandType:'LoseItem',value:variableCommandSchemas[7].omit({type:true,commandId:true,evidence:true,expectedRevision:true,itemId:true})},
  {operation:'add',path:'items[id].quantity',commandType:'UpdateItem',value:z.number().int().refine(n=>n!==0)},
  ...(['name','conditionText','locationId','description','itemDetails','category','questItem'] as const).map((field):Entry=>({operation:'set',path:`items[id].${field}`,commandType:'UpdateItem',value:variableCommandSchemas[6].shape.changes.shape[field].unwrap()})),
  {operation:'set',path:'items[id].referenceValue',commandType:'UpdateItem',value:z.strictObject({...currencyField,minor:MinorUnitsSchema.nullable()})},
  {operation:'set',path:'protagonist.currentWear',commandType:'SetEquipment',value:EquipmentSchema},
  {operation:'set',path:'economy.vehicles[id].purchase',commandType:'PurchaseVehicle',value:z.strictObject({account:AccountRefSchema,price:positive,tradeId,vehicle:acquiredVehicle})},
  {operation:'set',path:'economy.properties[id].purchase',commandType:'PurchaseProperty',value:z.strictObject({account:AccountRefSchema,price:positive,tradeId,property:acquiredProperty})},
  {operation:'set',path:'economy.otherAssets[id].purchase',commandType:'PurchaseOtherAsset',value:z.strictObject({account:AccountRefSchema,price:positive,tradeId,asset:acquiredOther})},
  {operation:'set',path:'economy.properties[id]',commandType:'AcquireAsset',value:acquiredProperty},
  {operation:'set',path:'economy.vehicles[id]',commandType:'AcquireAsset',value:acquiredVehicle},
  {operation:'set',path:'economy.otherAssets[id]',commandType:'AcquireAsset',value:acquiredOther},
  ...assetTables.map((table): Entry => ({
    operation:'set', path:`economy.${table}[id].valuation`, commandType:'UpdateAssetValuation', value:AssetValuationSchema.required({currencyId:true}),
  })),
];
// The nine operations share IDs, timestamps and reasons. Keep the wire schema
// resolvable while sending these definitions only once per catalog.
const haremValueSchema = describeTimeFormats(z.toJSONSchema(HaremChangesSchema, {
  target: 'draft-7', unrepresentable: 'any', reused: 'ref',
}));
const haremSceneValueSchema = describeTimeFormats(z.toJSONSchema(
  z.array(z.union(HaremChangesSchema.element.options.filter(option =>
    ['join', 'score', 'leave'].includes(option.shape.op.value)))).min(1),
  { target: 'draft-7', unrepresentable: 'any', reused: 'ref' },
));
const partnerValueSchema = describeTimeFormats(z.toJSONSchema(partnerInput, {
  target: 'draft-7', unrepresentable: 'any', reused: 'ref',
}));
/** 正式及离线文本组装共用的值结构目录；不执行、审批或写入状态。 */
export function textVariableCatalog(mode: 'opening' | 'regular' = 'regular', phase?: 'entities' | 'scene', relationship: RelationshipMode = 'harem') {
  const sceneEntries = mode === 'regular' ? SceneDescriptionField.options.map((path): Entry => ({
    operation: 'set', path, commandType: 'SetSceneDescription', value: SaveShape[path],
  })) : [];
  const forPhase = (phase: 'entities' | 'scene') => commandsForPhase(phase, mode, false, false, relationship);
  const allowed = new Set(phase ? forPhase(phase) : [...forPhase('entities'), ...forPhase('scene')]);
  const activeEntries = [...entries, ...sceneEntries].filter(entry => allowed.has(entry.commandType) || entry.path === phoneContactPath);
  return { protocol:'VARIABLE_TEXT_V1', valueSchemaDialect:'http://json-schema.org/draft-07/schema#', currencyUnit:'INTEGER_MINOR_UNITS_BY_CURRENCY_ID', limits:variableTextLimits,
    ...(phase !== 'entities' ? { organizationUpdateFields: organizationChangeFields,
    itemDetailsGuide: { categoryGroups: itemCategoryGroup, suggestedStringFields: itemDetailFields } } : {}),
    entries: activeEntries.map(({value, ...entry}) => {
      const schema = value === HaremChangesSchema ? phase === 'scene' ? haremSceneValueSchema : haremValueSchema
        : value === partnerInput ? partnerValueSchema
        : acquiredAssetSchemas.has(value) ? acquiredAssetSchema(acquiredAssetSchemas.get(value)!)
        : economyValueDescriptions.has(value) ? economyValueSchema(value)
        : describeTimeFormats(z.toJSONSchema(value, {target:'draft-7', unrepresentable:'any'}));
      const valueSchema = {...schema};
      // This dialect applies to every entry. Keep command-specific constraints on the wire.
      Reflect.deleteProperty(valueSchema, '$schema');
      if (entry.commandType === 'SaveTask') Object.assign(valueSchema, {
        anyOf: [{required:['dueAt']}, {required:['completionCondition'], properties:{completionCondition:{type:'string', pattern:'\\S'}}}],
      });
      return {...entry, ...(entry.operation === 'delete' ? {valueRequired:false} : {}), valueSchema};
    }),
    usageExamples: {
      ...(phase !== 'scene' ? {
      addressing: 'set npc[example-npc].addressing = {"npcToPlayer":"老大"}；根据本回合剧情更新适用方向。playerToNpc 是主角称呼该人物，npcToPlayer 是该人物称呼主角。省略的方向保持原值。',
      affinityChange: 'set npc[example-npc].affinityChange = {"to":35,"reason":"共同核对材料后彼此更信任","relationshipText":"愿意继续协作"}',
      memory: 'push npc[example-npc].memories = {"text":"自己与对方核对材料并约定继续合作，尚有问题待确认。","knowledgeKind":"observed","knowledgeSource":"本人参与本轮交谈","visibility":"npc_private"}',
      } : {}),
      ...(phase !== 'entities' ? {exchange: 'push economy.exchanges = {"from":{"currencyId":"HKD","kind":"cash"},"to":{"currencyId":"CNY","kind":"cash"},"sourceMinor":10000,"quote":{"fromCurrencyId":"HKD","toCurrencyId":"CNY","rate":"0.92","asOf":"2026-03-01T12:00:00+08:00","source":"player","note":"玩家明确成交报价"}}'} : {}),
      ...(phase !== 'entities' ? {faction: 'set organizations[example-org].protagonistRelation = {"relation":"正式成员","reason":"拜码头入会","faction":{"action":"bind","position":"看场","bondText":"经引荐入会看场"}}；bind需position与bondText。',} : {}),
      ...(phase !== 'scene' ? {caution: '示例只说明结构，替换人物ID、数值和剧情。好感只用set npc[id].affinityChange={to,reason,relationshipText}：to为变化后的好感终值（-100～100），reason写本回合具体剧情原因，relationshipText写当前关系与态度，三项都不可省略；前值由程序读取正式状态（同批连续更新按上一笔结果），不要填写from。可与healthText、lastInteractionAt及四字段记忆同批写入。记忆ID、来源回合、时间和人物引用由程序生成。',} : {}),
    },
    rules:[
      ...(relationship === 'harem' ? [phase === 'scene'
        ? '后宫登记、退出和地位只用 set harem.changes，含 join（npcId、identityKey、to、reason）、leave（npcId、from、reason）或 score（npcId、from、to、reason）。依据玩家要求直接补登已有成年人物；人物阶段已登记时不要重复。连续变更的 from 取前一次结果。'
        : '回应玩家明确的后宫登记、退出或地位要求，可直接 set harem.changes。使用真实 npcId 和 identityKey，按地位实际前值连续更新。后宫地位不写入 NPC。'] : []),
      ...(phase !== 'entities' ? ['events[id].sceneState只写本轮Story实际成立且满足现场权限的变化；active仍为active不是变化，提及、讨论风险、等待发展均不授予介入权限。eventNarration.mode=enter与既有eventInteraction沿用正式语义，mention不授权，不得靠改状态绕过权限。没有合法事件变化省略此命令，其他合法人物、情绪、好感和记忆仍完整记录。合法现场更新和提前结案不禁用；后台推进属于World。无经济变化不生成经济命令。'] : []),
      ...(phase !== 'entities' ? ['新增物品和购买的item都必须明确填写ownerRef。购买和转账使用完整复合命令，不另写扣款，不从说明推导交易。'] : []),
      ...(phase !== 'entities' ? ['物品description是稳定外观/功能/背景，conditionText是当前状态；referenceValue为单件最小单位整数，伴随referenceCurrencyId；未知省略或null，不用0代替未知，独立于付款price；改参考价用{currencyId,minor}。不可交易证件不编造市价。itemDetails复用字符串附加资料，按itemDetailsGuide选适用字段，未知省略；set items[id].itemDetails替换该记录，保留仍有效的旧属性，不支持任意深层赋值。tool为工具类，weapon仍为武器；旧other不按名称猜类。questItem仅在确有任务用途时标true。'] : []),
      phase === 'scene'
        ? '玩家明确要求添加时，若人物与实体遗漏且目标已建档，应set npc[id].phoneContact={"status":"known"}。无需在场、互动、好感、联系方式或理由。状态正确不重复写。'
        : '玩家明确要求添加时，应set npc[id].phoneContact={"status":"known"}。未建档先建后登记或在建档对象填phoneContact。场外登记不入接触名单，不代表出场，无需互动、好感、联系方式或理由。',
      '同一次响应依次输出完整<thinking>、<说明>、<命令>。只执行命令块；set/add/push 路径 = JSON值；delete 路径，无操作数。以换行分隔，值可多行。不输出DomainCommand JSON、commandId、evidence、expectedRevision。',
      '可选gameState.前缀与源仓库一致，根和字段仍以本目录为准；[index]仅用于列明的普通数组，NPC/实体表必须用稳定ID。[id]替换为真实稳定ID；创建对象省略id，由路径注入。条目是有限操作入口，不是任意深层赋值。',
      ...(phase !== 'scene' ? ['建档须有Story/正式设定明确姓名及持续关系/事件追踪价值，由AI判断；玩家明确指定添加即有追踪价值，姓名可来自玩家行动；不编造无名路人姓名，不以角色称呼建档，不按次数或职业地位机械升级。specialProfile为PromoteNpc入口：升级或完善profilePending，已有休眠档案用空对象恢复；AI不得降级或覆盖玩家ordinary选择。常驻地点/专属关系字段仅在人物与实体阶段更新，私密档案仍按原privateProfile路径和初次经历保护。'] : []),
      ...(phase !== 'scene' ? ['记忆内容遵守共享协议的人物原始记忆内容质量：以本人认知保留背景、经过、自身行动、结果与持续影响，不写成事件标题，不补造事实；长度仅为弹性参考，普通/特殊同标，不强迫每回合写入。'] : []),
      ...(phase !== 'scene' ? ['内联NPC初始记忆保持空；用push记忆路径新增，由程序填充当前回合、人物引用和游戏时间。knownInformation同时记录一条个人记忆。'] : []),
      ...(phase !== 'scene' ? ['所有普通/特殊NPC统一push npc[id].memories；不选择记忆层，不因special强制增加条目，无值得保存的新经历时可不写。knownInformation仍是知晓状态入口，push会同时建立唯一原始记忆，同一事实不要再重复push memories。两入口使用{text,knowledgeKind,knowledgeSource,visibility}四项。存档中的source/learnedAt只读，不是命令格式；不填id/sourceTurnIds/createdAtGameTime/affectedEntityRefs。亲历、转述和推测由模型区分，不由程序猜测补全。'] : []),
      ...(phase !== 'entities' ? ['组织state仅合并白名单当前字段，id/kind及关系历史只读；按组织类型使用organizationUpdateFields。金额仅gang.funds、business.assetsEstimate/liquidityEstimate，分别配fundsCurrencyId/assetsCurrencyId/liquidityCurrencyId，需同值内financialBasis={at,note}且不晚于当前时钟；不改变主角余额。leadership公开姓名或null，关联须稳定NPC ID；relations每目标唯一、可空、可单向。无变化不输出更新，不自动创建NPC。'] : []),
      ...(phase !== 'entities' ? ['只能更新目录内字段。历史债务无到账登记仍写说明，不伪造交易。events[id].sceneState仅更新已存在现场事件的实际状态和结果；所选Story的eventNarration.enter可明确授权该事件实际介入，mention无此权限，提前结案用实际at且保留fixedEndAt，程序保留旧规划并填写来源；set events[id]可记录当场新事件；后台排期、延期、承接及清理由场外阶段处理。tasks仍须截止时间或非空完成条件，不套用事件新规。'] : []),
      ...(phase !== 'entities' && mode === 'opening' ? ['opening.initialState仅供带openingInitializationPending=true的新游戏开局，一批最多一条set。填写缺失weatherText/environmentText、原有balances[{account:{currencyId,kind},amount}]及expectedIncomes，不覆盖明确数据。expectedIncomes内每条需稳定id、source、整数amount、currencyId、status=expected、account、scheduleText，可选expectedAt不早于当前候选游戏时间；不是到账，不填receivedAt/sourceTurnId，不增加余额。普通回合及无标记旧档禁用。先初始化再处理真实交易。'] : []),
      '数组set替换、push追加一个元素、delete按当前索引删除；同一数组多个delete按索引从大到小输出，程序按文本顺序执行，不静默重排。NPC整体/原始记忆、账目记录、地点和组织整体删除没有安全领域命令，明确拒绝；不采用任意深合并。',
      ...(phase !== 'entities' ? ['开局待定时按当地时间写本幕起止时钟，已确定的 Story 时间不重复计时。普通回合set worldClock为当地ISO时间，跨区抵达用对象且同步地点，实际时间不倒退；需要推进时明确输出set worldClock，程序会将时钟优先应用，互动、记忆和实际到账使用本批最终时钟；其他命令保持文本顺序。lastInteractionAt不晚于执行时钟且不早于本人已有互动时间；receivedAt不晚于执行时钟。'] : []),
      ...(phase !== 'entities' && mode === 'regular' ? [
        '结合本回合玩家行动、正文和当前存档，在天气或环境有实质变化时按需分别 set weatherText、set environmentText；没有变化就省略。天气约10个汉字，写清可辨认的天气，如“小雨，微风，略有凉意”；环境约30个汉字，概括场景、人流、光线或持续影响，避免重复天气和铺陈无关物件。字数仅供参考，不按现实天气、设备时间、季节或固定回合数强制更新。',
      ] : []),
    ] };
}

/** Model wire form. The shared definitions are generated by catalog:refresh. */
export function sceneTextCatalog(mode: 'opening' | 'regular', relationship?: RelationshipMode) {
  const catalog = textVariableCatalog(mode, 'scene', relationship);
  const generated = (generatedSchemas as Record<string, unknown>)[(relationship === 'pureLove' ? 'scene-' : 'scene-harem-') + mode] as
    { oneOf: typeof catalog.entries[number]['valueSchema'][]; definitions: object };
  return { ...catalog, definitions: generated.definitions,
    entries: catalog.entries.map((entry, index) => ({ ...entry, valueSchema: generated.oneOf[index] })),
    rules: [...catalog.rules, 'valueSchema中的$ref引用本目录definitions。'],
  };
}
