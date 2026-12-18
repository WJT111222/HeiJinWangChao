import { z } from 'zod';
import { CountSchema, GameTimeSchema, IdSchema, TextSchema } from '../common';
import { AccountSchema, CurrencyIdSchema } from '../economy/money';
import { ItemCategorySchema } from '../items/schema';

export const systemTemplateIds = ['faction', 'checkin', 'clown', 'red', 'doll', 'custom'] as const;
export type SystemTemplateId = typeof systemTemplateIds[number];
export const systemPriceRanges = { faction: { min: 5, max: 120 }, checkin: { min: 2, max: 60 },
  clown: { min: 3, max: 60 }, red: { min: 5, max: 80 }, doll: { min: 5, max: 80 }, custom: { min: 2, max: 100 } } as const;
export const systemLimits = {
  points: 1_000_000, activeTasks: 20, intervalHours: 720,
  money: 100_000_000, items: 100, assets: 10,
} as const;

const Stat = z.strictObject({
  id: IdSchema, name: TextSchema, min: z.int(), max: z.int(), value: z.int(),
}).refine(s => s.min <= s.value && s.value <= s.max);
const Source = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('task') }), z.strictObject({ kind: z.literal('checkin') }),
  z.strictObject({ kind: z.literal('stat'), statId: IdSchema, unitsPerPoint: z.int().positive(), consume: z.literal(true).optional() }),
  z.strictObject({ kind: z.literal('affinity'), threshold: z.number().min(-100).max(100), points: CountSchema }),
  z.strictObject({ kind: z.literal('periodic'), intervalHours: z.number().positive(), points: CountSchema }),
]);

export const SystemConfigSchema = z.strictObject({
  templateId: z.enum(systemTemplateIds), name: TextSchema, personality: z.string(), restrictions: z.string(),
  stats: z.array(Stat).min(1).max(3), pointSources: z.array(Source),
  taskRules: z.strictObject({
    maxActive: CountSchema.max(systemLimits.activeTasks), intervalHours: z.number().min(0).max(systemLimits.intervalHours),
    preference: z.string(), penaltyEnabled: z.boolean(), penaltyPoints: CountSchema.max(systemLimits.points),
  }),
  rewardCaps: z.strictObject({
    money: CountSchema.max(systemLimits.money), items: CountSchema.max(systemLimits.items), assets: CountSchema.max(systemLimits.assets),
  }),
  specialFeatures: z.strictObject({
    doll: z.strictObject({ name: z.string(), appearance: z.string(), personality: z.string(), npcId: IdSchema.optional() }).optional(),
  }),
}).refine(config => {
  const points = config.stats.find(s => s.id === 'points');
  const ids = new Set(config.stats.map(s => s.id));
  return points?.min === 0 && points.max <= systemLimits.points && ids.size === config.stats.length
    && config.pointSources.every(s => s.kind !== 'stat' || (s.statId !== 'points' && ids.has(s.statId)))
    && new Set(config.pointSources.filter(s => s.kind === 'stat').map(s => s.statId)).size === config.pointSources.filter(s => s.kind === 'stat').length;
}, '积分或换算配置无效');
export type SystemConfig = z.infer<typeof SystemConfigSchema>;
// An unfinished creation form may leave the name blank. The opening uses the template name in that case.
export const SystemDraftConfigSchema = SystemConfigSchema.safeExtend({
  name: z.string(), stats: z.array(Stat.safeExtend({ name: z.string() })).min(1).max(3),
});

export const SystemDeliverySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('money'), amount: CountSchema, currencyId: CurrencyIdSchema.optional(), account: AccountSchema.optional() }),
  z.strictObject({ kind: z.literal('item'), name: TextSchema, quantity: z.int().positive(),
    category: ItemCategorySchema.optional(), description: z.string().optional() }),
  z.strictObject({ kind: z.literal('asset'), name: TextSchema, description: z.string().optional(),
    assetKind: z.enum(['property','vehicle','other']).optional(), locationId: IdSchema.optional(), value: CountSchema.optional(), currencyId: CurrencyIdSchema.optional() }),
]);
export type SystemDelivery = z.infer<typeof SystemDeliverySchema>;
export const SystemProductSchema = z.strictObject({
  id: IdSchema, name: TextSchema, description: z.string(), price: CountSchema, delivery: SystemDeliverySchema,
});
export type SystemProduct = z.infer<typeof SystemProductSchema>;
export const systemDeliveryFormat = 'delivery 三选一：{kind:"money",amount:整数最小单位,currencyId,account:"cash"|"onlineBalance"}、{kind:"item",name,quantity:正整数,category?,description?}、{kind:"asset",name,assetKind?:"property"|"vehicle"|"other",value?:整数最小单位,currencyId,locationId?,description?}。';

const RewardSchema = z.strictObject({ points: CountSchema, deliveries: z.array(SystemDeliverySchema) });
export type SystemReward = z.infer<typeof RewardSchema>;
const SystemTaskFields = z.strictObject({
  id: IdSchema, kind: z.enum(['normal','checkin']), goal: TextSchema, condition: TextSchema,
  deadline: GameTimeSchema, startsAt: GameTimeSchema.optional(), locationId: IdSchema.optional(), reward: RewardSchema,
  npcId: IdSchema.optional(), participantNpcIds: z.array(IdSchema).optional(),
});
const validCheckinWindow = (task: z.infer<typeof SystemTaskFields>) =>
  !!task.startsAt && Date.parse(task.startsAt) <= Date.parse(task.deadline);
export const SystemTaskProposalSchema = SystemTaskFields.refine(
  task => task.kind !== 'checkin' || (!!task.locationId && validCheckinWindow(task)), '签到需要地点和有效时段');
export const SystemTaskSchema = SystemTaskFields.extend({
  status: z.enum(['active','completed','failed','cancelled']), issuedAt: GameTimeSchema,
}).refine(task => task.kind !== 'checkin' || (validCheckinWindow(task) && (task.status !== 'active' || !!task.locationId)),
  '签到需要有效时段，活动签到需要地点');
export type SystemTask = z.infer<typeof SystemTaskSchema>;
const SystemTaskChangesSchema = SystemTaskFields.pick({ goal: true, condition: true, deadline: true, reward: true })
  .partial().extend({ startsAt: GameTimeSchema.nullable().optional(), locationId: IdSchema.nullable().optional() })
  .refine(changes => Object.keys(changes).length > 0, '至少提供一项任务变更');
const SystemRecord = z.strictObject({
  id: IdSchema, kind: z.enum(['issued','completed','failed','cancelled','redeemed','restocked','stat','reward_undelivered']), at: GameTimeSchema,
  text: z.string(), turnId: IdSchema.optional(), operationId: IdSchema.optional(), productId: IdSchema.optional(),
  revision: CountSchema, afterTurnNumber: CountSchema, afterStoryTurnId: IdSchema.optional(),
  source: z.enum(['affinity', 'periodic', 'decay', 'conversion']).optional(),
  taskId: IdSchema.optional(), deliveryIndex: CountSchema.optional(), reason: TextSchema.optional(),
  openingDelivery: z.strictObject({ id: IdSchema, type: z.enum(['ReceiveIncome','AcquireItem','AcquireAsset']) }).optional(),
});
export const SystemStateSchema = SystemConfigSchema.safeExtend({
  // Phase-one reward currency also supplies the historical default and cap denomination.
  currencyId: z.literal('CNY'),
  tasks: z.array(SystemTaskSchema), lastIssuedAt: GameTimeSchema.optional(),
  shop: z.strictObject({ products: z.array(SystemProductSchema), lastStockAt: GameTimeSchema.optional() }),
  records: z.array(SystemRecord), conversionRemainders: z.record(IdSchema, CountSchema),
  sourceProgress: z.strictObject({
    affinity: z.record(IdSchema, z.array(z.number())).optional(),
    periodic: z.record(z.string(), GameTimeSchema).optional(),
    decayAt: GameTimeSchema.optional(),
  }).optional(),
}).refine(system => new Set(system.tasks.map(t => t.id)).size === system.tasks.length
  && new Set(system.shop.products.map(p => p.id)).size === system.shop.products.length, '系统任务或商品 ID 重复');
export type SystemState = z.infer<typeof SystemStateSchema>;
const base = { commandId: IdSchema, evidence: TextSchema };
export const systemCommandSchemas = [
  z.strictObject({ ...base, type: z.literal('ProposeSystemTask'), task: SystemTaskProposalSchema }),
  z.strictObject({ ...base, type: z.literal('ResolveSystemTask'), taskId: IdSchema, outcome: z.enum(['completed','failed','cancelled']) }),
  z.strictObject({ ...base, type: z.literal('UpdateSystemTask'), taskId: IdSchema, changes: SystemTaskChangesSchema }),
  z.strictObject({ ...base, type: z.literal('AdjustSystemStat'), statId: IdSchema, delta: z.int() }),
  z.strictObject({ ...base, type: z.literal('RestockSystemShop'), products: z.array(SystemProductSchema).min(1) }),
] as const;
export type SystemCommand = z.infer<typeof systemCommandSchemas[number]>;
