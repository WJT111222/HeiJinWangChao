import { SystemConfigSchema, SystemStateSchema, systemLimits } from './schema';
import type { SystemConfig, SystemTemplateId, SystemState } from './schema';

export function defaultAffinitySources() {
  return [20, 40, 60, 80].map((threshold, index) => ({ kind: 'affinity' as const, threshold, points: 5 * (index + 1) }));
}

const optionalTemplateDefaults = {
  stats: [{ id: 'points', name: '积分', min: 0, max: systemLimits.points, value: 30 }],
  taskRules: { maxActive: 2, intervalHours: 6, preference: '', penaltyEnabled: false, penaltyPoints: 0 },
  rewardCaps: { money: 100000, items: 2, assets: 1 }, specialFeatures: {},
};

const templates: Record<SystemTemplateId, SystemConfig> = {
  faction: {
    templateId: 'faction', name: '黑道养成系统', personality: '像一位见惯世面的老管家，说话干脆，唤主角当家。',
    restrictions: '只有主角感知系统。任务根据主角已有的人脉和势力生成。', specialFeatures: {},
    stats: [{ id: 'points', name: '积分', min: 0, max: systemLimits.points, value: 30 },
      { id: 'influence', name: '影响力', min: 0, max: 1000, value: 0 }],
    pointSources: [{ kind: 'task' }],
    taskRules: { maxActive: 3, intervalHours: 8, preference: '围绕我的势力招揽人手、争取地盘、经营生意、摆平麻烦。', penaltyEnabled: true, penaltyPoints: 10 },
    rewardCaps: { money: 500000, items: 3, assets: 1 },
  },
  checkin: {
    templateId: 'checkin', name: '打卡签到系统', personality: '热心的城市向导，喜欢把途经之地写成一张短笺。',
    restrictions: '只有主角感知系统。签到以实际位置和游戏时钟为准。', specialFeatures: {},
    stats: [{ id: 'points', name: '积分', min: 0, max: systemLimits.points, value: 30 },
      { id: 'streak', name: '旅历', min: 0, max: 1000, value: 0 }],
    pointSources: [{ kind: 'checkin' }],
    taskRules: { maxActive: 2, intervalHours: 6, preference: '在限定时段抵达指定地点签到，优先选择已有地点。', penaltyEnabled: false, penaltyPoints: 0 },
    rewardCaps: { money: 20000, items: 2, assets: 1 },
  },
  clown: {
    ...optionalTemplateDefaults, templateId: 'clown', name: '小丑系统', personality: '擅长接梗的报幕员，喜欢有观众的即兴演出。',
    restrictions: '关注度来自确实发生的围观与传播。',
    stats: [...optionalTemplateDefaults.stats, { id: 'attention', name: '关注度', min: 0, max: 1000, value: 0 }],
    pointSources: [{ kind: 'stat', statId: 'attention', unitsPerPoint: 10, consume: true }],
    taskRules: { ...optionalTemplateDefaults.taskRules, preference: '出格表演、巧妙搞事、制造让人议论的场面。' },
  },
  red: {
    ...optionalTemplateDefaults, templateId: 'red', name: '红颜系统', personality: '细心的牵线人，留意她们自己的想法。',
    restrictions: '目标限明确成年的女性，好感由本人在实际交往中形成。', pointSources: [{ kind: 'task' }, ...defaultAffinitySources()],
    taskRules: { ...optionalTemplateDefaults.taskRules, preference: '了解她的事业与心愿、帮助解决现实困难，或邀请她约会。' },
  },
  doll: {
    ...optionalTemplateDefaults, templateId: 'doll', name: '赛博灵偶系统', personality: '灵偶亲自与主角说话、陪伴并派发任务。',
    restrictions: '只有主角看得见、听得见她；她了解主角知道的事，不能直接干预现实。',
    specialFeatures: { doll: { name: '零音', appearance: '银发的少女虚影，衣角闪着微光。', personality: '机敏爱吐槽，也愿意认真倾听。' } },
    pointSources: defaultAffinitySources(),
    taskRules: { ...optionalTemplateDefaults.taskRules, preference: '共同探索日常、交流见闻、完成两人的约定。' },
  },
  custom: {
    ...optionalTemplateDefaults, templateId: 'custom', name: '自定义系统', personality: '', restrictions: '',
    pointSources: [{ kind: 'task' }],
  },
};

export function createSystemConfig(id: SystemTemplateId): SystemConfig {
  return structuredClone(templates[id]);
}

export function initializeSystem(config: SystemConfig): SystemState {
  return SystemStateSchema.parse({ ...SystemConfigSchema.parse(config), currencyId: 'CNY', tasks: [], shop: { products: [] }, records: [], conversionRemainders: {} });
}
