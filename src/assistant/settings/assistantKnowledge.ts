import type { Capability, Contribution } from '../types';

function read(id: string, description: string): Capability {
  return { id, description, kind: 'read', domain: 'settings', sources: ['src/assistant/settingsTools.ts#settingsTools'] };
}

export const settings = read('settings_read', '读取当前游戏偏好及对生成的影响。省略 section 查看概况，指定分区比较默认与当前值。未保存的设置草稿和历史请求另计。');
export const models = read('model_routes', '查当前模型分配、跟随链和渠道协议。传 stage 查单项参数，或 channelId 查单个渠道。当前参数不能证明历史请求实际发送值。');
export const presets = read('preset_read', '查当前正文文学预设、接管范围和条目。可传预设 id 看其它包，modifiedOnly 只列玩家修改，entry 传条目标识读原文，source=default 对比内置值。offset 按 nextOffset 翻页。');
export const prompts = read('prompt_read', '查当前提示词模板及玩家覆盖。省略 id 按 stage 列出模块，stage=action 查创角、手机、商城和日记模板，modifiedOnly 只列玩家修改。传 id 读取，另有 player-instructions、summary:short/medium/npc。source=default 查默认原文。按 nextOffset 续读。');
export default { capabilities: [settings, models, presets, prompts] } satisfies Contribution;
