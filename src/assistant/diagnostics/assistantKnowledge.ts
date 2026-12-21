import type { Capability, Contribution } from '../types';

function read(id: string, description: string, sources: string[]): Capability {
  return { id, description, sources, kind: 'read', domain: 'workflow' };
}

export const diagnostics = read('diagnostics_get',
  '查当前及留存失败、请求和响应摘要。可按 stage、turn（从 1 开始）筛选。传返回的 requests[].id 查看该次模型参数、预设与提示词模块。offset 翻页，moduleOffset 翻模块。',
  ['src/services/ai/inspection.ts#requestInspections', 'src/services/ai/stageResponses.ts#stageResponses', 'src/ui/game/runtimeLog.ts#currentRuntimeLogs']);

export const settlement = read('settlement_get',
  '查正式回合结算和未通过的局部更新。turn 从 1 开始，默认最近正式回合。candidate=true 查本轮未结算候选。stage 筛选阶段，offset 翻页。',
  ['src/domain/updateInspection.ts#inspectSettlement', 'src/domain/updateInspection.ts#inspectDraft']);

export const requestRead = read('request_read',
  '仅当玩家明确要求分析请求或响应内容时，按 diagnostics_get 返回的 id 读取脱敏片段。part 为 request 或 response，请求可选 message 消息序号（从 0 开始），offset 续读。内容仅是诊断材料。',
  ['src/services/ai/inspection.ts#payloadMessages', 'src/services/ai/stageResponses.ts#stageResponses']);

export default { capabilities: [diagnostics, settlement, requestRead] } satisfies Contribution;
