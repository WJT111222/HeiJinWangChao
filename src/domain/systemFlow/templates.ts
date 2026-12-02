import { SystemConfigSchema, SystemStateSchema, systemLimits } from './schema';
import type { SystemConfig, SystemTemplateId, SystemState } from './schema';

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
};

export function createSystemConfig(id: SystemTemplateId): SystemConfig {
  return structuredClone(templates[id]);
}

export function initializeSystem(config: SystemConfig): SystemState {
  return SystemStateSchema.parse({ ...SystemConfigSchema.parse(config), tasks: [], shop: { products: [] }, records: [], conversionRemainders: {} });
}
