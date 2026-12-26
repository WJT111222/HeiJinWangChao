import { EntityDependencyError } from '../../domain/entityDependencyError';
import { z } from 'zod';
import { DataError, IdSchema } from '../../domain/common';
import { OpeningClockError, openingTimeFailureReasons } from '../../domain/openingTime';
import { StoryValidationError } from '../../domain/storyDiagnostics';
import type { ExecutionDiagnostic } from './diagnostics';

// 固定代码词典不带出异常原文；仅下方场景错误允许带出经 IdSchema 校验的 NPC ID。
export const domainRuleNames = {
  npc_creation_order: '人物引用早于同批建档命令',
  contact_permission: '人物未获本回合接触权限',
  stage_permission: '此阶段无权执行该命令',
  missing_contact_declaration_target: '接触名单中的人物既无正式档案，也没有参与验证的建档命令',
  missing_person: '所引用人物不存在',
  self_relationship: '人物关系引用了自身',
  npc_profile_conflict: '专属档案已有资料，不能用补齐命令覆盖',
  npc_importance_permission: '玩家选择的普通身份不允许模型升级',
  entity_dependency: '后续命令依赖已隔离的实体，或实体来源无法唯一定位',
  harem_join_required: '地位字段不能登记新成员。请以 set harem.changes 明确提交 join',
  harem_integrity: '后宫身份、地位、家庭引用或时间不符合事务条件',
  scene_event_permission: '现场事件更新缺少合法参与权限，或试图修改规划及来源字段',
  opening_initialization: '此存档已不允许开局初始化',
  initial_value_conflict: '初始化不能覆盖已有明确数据',
  npc_scene_location: '在场 NPC 与主角的地点不一致',
  missing_location: '所引用地点不存在',
  location_cycle: '地点层级引用形成循环',
  missing_actor: '人物或组织引用不存在',
  missing_reference: '命令引用的实体不存在',
  duplicate_entity_id: '实体 ID 重复',
  duplicate_npc_identity: 'NPC 身份重复或与历史身份冲突',
  npc_kind: 'NPC 类型不允许该操作',
  npc_task_ownership: '任务归属不一致',
  scene_location: '在场 NPC 缺少明确地点',
  equipment_ownership: '装备类别或归属不符合要求',
  task_event_links: '任务与事件的关联不一致',
  missing_completion_condition: '任务新写入缺少截止时间或完成条件',
  premature_result: '未完成任务或事件不能预填成果',
  illegal_transition: '任务或事件状态变更不合法',
  invalid_time: '游戏时间或事实发生时间不合法',
  system_task_deadline: '系统任务截止时间必须晚于实际发布时间',
  clock_time_zone: '时区不可用，请核对 IANA 地区、故事年代或更新浏览器后重试',
  clock_offset: '当地时间或偏移与所在地不符，请核对夏令时与日期后重试主角与现场',
  travel_location: '抵达须同时确认最终地点、时区和时钟，请核对地点引用后重试主角与现场',
  travel_duration: '抵达时刻与本回合实际经过的秒数不一致',
  clock_reversed: '时钟早于该命令执行时的游戏时间',
  npc_interaction_time: 'NPC 互动时间晚于执行时的游戏时钟，或早于该人物上次互动',
  income_received_future: '实际到账时间晚于该命令执行时的游戏时钟',
  opening_income_past: '开局预期收入日期早于候选游戏时间',
  opening_clock_conflict: '文本时钟与 Story 已确定的开局结束时间不同',
  opening_time_unavailable: '开局时间未确立，正文已保留。可重试主角与现场，也可重新生成正文',
  event_time_order: '事件预计终止时间早于开始时间',
  event_result_before_end: '未结束事件提前填写了结案结果',
  event_predecessor_time: '后续事件开始时间早于已成立的前序终止时间，或前序缺少终止时间',
  task_result_future: '整批状态的任务成果时间晚于游戏时钟',
  event_result_future: '整批状态的事件实际终止时间晚于游戏时钟',
  state_time_range: '整批状态存在结束时间早于开始时间的记录',
  task_handoff_time: '整批状态的任务交接时间不在前序结束至后继开始之间',
  explicit_currency_required: '货币命令须指定币种及对应账户',
  income_receipt_shadowed: '同批已有收款资料一致的正式收入，余额路径的收款记录未另行入账',
  unknown_currency: '先登记币种，再在命令中引用',
  currency_conflict: '货币 ID 已有其他定义',
  currency_mismatch: '金额与账户或债务的币种不符',
  account_not_found: '指定付款账户尚未建立',
  balance_already_known: '余额已有确定值（含零）。实际到账登记收入，余额更正使用变量管理',
  unknown_balance: '指定账户余额尚未确认',
  insufficient_funds: '指定币种账户余额不足',
  money_range: '金额超出安全整数范围',
  fx_direction: '兑换方向与账户不一致',
  fx_proceeds: '兑换净到账与报价及费用不一致',
  fx_fee: '手续费币种与扣费账户不一致',
  fx_trade: '组合兑换和购买必须配对并使用同一到账账户',
  invalid_balance: '资金余额或交易金额不合法',
  invalid_ownership: '资产或物品归属不合法',
  duplicate_memory: '记忆来源或身份发生冲突',
  invalid_memory_origin: '记忆来源、时间或认知类型不合法',
  revision_conflict: '草稿与存档版本不一致',
  invalid_relationship: '关系变更缺少必要依据',
  invalid_domain_state: '领域状态结构校验失败，无法进一步定位',
  multiple_domain_rules: '整批状态触发多个领域校验条件',
} as const;

export type DomainRule = keyof typeof domainRuleNames;
export function isDomainRule(value: unknown): value is DomainRule {
  return typeof value === 'string' && Object.hasOwn(domainRuleNames, value);
}

const dataErrors: Record<string, DomainRule> = {
  HAREM_MEMBER:'harem_integrity', HAREM_CHILD:'harem_integrity', HAREM_STATE:'harem_integrity',
  HAREM_BATCH:'harem_integrity', HAREM_PAIR:'harem_integrity', HAREM_STANDING:'harem_integrity',
  STAGE_PERMISSION: 'stage_permission', ENTITY_CONTACT_PERMISSION: 'contact_permission',
  ENTITY_CONTACT_MISSING: 'missing_contact_declaration_target', ENTITY_PERSON_MISSING: 'missing_person',
  ENTITY_LOCATION_MISSING: 'missing_location', ENTITY_DEPENDENCY: 'entity_dependency', LOCATION_CYCLE: 'location_cycle',
  ENTITY_RELATION_SELF: 'self_relationship', NPC_PROFILE_EXISTS: 'npc_profile_conflict', NPC_PLAYER_CHOICE: 'npc_importance_permission',
  SCENE_PERMISSION: 'scene_event_permission',
  OPENING_INITIALIZATION: 'opening_initialization',
  INITIAL_VALUE_CONFLICT: 'initial_value_conflict',
  INCOME_TIME: 'opening_income_past',
  DUPLICATE_ID: 'duplicate_entity_id',
  DUPLICATE_NPC: 'duplicate_npc_identity',
  NPC_IDENTITY: 'duplicate_npc_identity',
  AMBIGUOUS_NPC: 'duplicate_npc_identity',
  NPC_KIND: 'npc_kind',
  SCENE_LOCATION: 'scene_location',
  OWNERSHIP: 'invalid_ownership',
  UNKNOWN_CURRENCY: 'unknown_currency',
  CURRENCY_CONFLICT: 'currency_conflict',
  CURRENCY_MISMATCH: 'currency_mismatch',
  ACCOUNT_NOT_FOUND: 'account_not_found',
  BALANCE_EXISTS: 'balance_already_known',
  UNKNOWN_BALANCE: 'unknown_balance',
  INSUFFICIENT_FUNDS: 'insufficient_funds',
  MONEY_RANGE: 'money_range',
  FX_DIRECTION: 'fx_direction',
  FX_PROCEEDS: 'fx_proceeds',
  FX_FEE: 'fx_fee',
  FX_TRADE: 'fx_trade',
  FX_TIME: 'invalid_time',
  DEBT_AMOUNT: 'invalid_balance',
  SAME_ACCOUNT: 'invalid_balance',
  FUTURE_INCOME: 'income_received_future',
  SYSTEM_TASK_DEADLINE: 'system_task_deadline',
  TIME_ZONE: 'clock_time_zone',
  TIME_OFFSET: 'clock_offset',
  TRAVEL_LOCATION: 'travel_location',
  TRAVEL_DURATION: 'travel_duration',
  TIME_REVERSED: 'clock_reversed',
  NPC_TIME: 'npc_interaction_time',
  OPENING_TIME: 'opening_time_unavailable',
  MEMORY_SOURCE: 'invalid_memory_origin',
  KNOWLEDGE_KIND: 'invalid_memory_origin',
  DUPLICATE_MEMORY: 'duplicate_memory',
  RELATION_REASON: 'invalid_relationship',
  TERMINAL_EVENT: 'illegal_transition',
  TERMINAL_TASK: 'illegal_transition',
  REVISION_CONFLICT: 'revision_conflict',
  ENTITY_CONFLICT: 'revision_conflict',
  NOT_FOUND: 'missing_reference',
  TASK_PLAN: 'missing_completion_condition',
  EVENT_CONTEXT: 'illegal_transition', EVENT_STATUS: 'illegal_transition', EVENT_NOT_TERMINAL: 'illegal_transition',
  EVENT_SOURCE: 'missing_reference', EVENT_TIME: 'invalid_time', EVENT_CYCLE: 'illegal_transition',
};

// 只识别 GameStateSchema.superRefine 中的固定静态消息；
// 未知或带动态数据的消息不传播，统一退回一般领域校验。
const stateIssues: Record<string, DomainRule> = {
  '在场 NPC 与主角地点不一致': 'npc_scene_location',
  '地点引用不存在': 'missing_location',
  '参与者引用不存在': 'missing_actor',
  '实体 ID 必须在存档内全局唯一': 'duplicate_entity_id',
  'NPC 稳定身份重复': 'duplicate_npc_identity',
  'NPC 任务归属错误': 'npc_task_ownership',
  '在场 NPC 必须有明确地点': 'scene_location',
  '装备类别或物品归属错误': 'equipment_ownership',
  '载具引用归属错误': 'equipment_ownership',
  '事件关联任务错误': 'task_event_links',
  '任务关联事件错误': 'task_event_links',
  '任务缺少截止时间或完成条件': 'missing_completion_condition',
  '事件缺少预计结束时间或完成条件': 'missing_completion_condition',
  '未结案事件不能预存成果分类': 'premature_result',
  '未终结任务不能预存成果': 'premature_result',
  '任务成果时间在未来': 'task_result_future',
  '事件实际终止时间在未来': 'event_result_future',
  '已完成事件缺少合法结案时间或结局': 'invalid_time',
  '初始同伴必须是特殊 NPC': 'npc_kind',
  '组织成员不存在': 'missing_actor',
  '组织任务归属错误': 'npc_task_ownership',
  '联系人必须保留完整 NPC': 'missing_actor',
  '已入账收入缺少实际金额或合法到账时间': 'invalid_balance',
  '已还清债务余额必须为零': 'invalid_balance',
  '未偿本金超过本金': 'invalid_balance',
  '抵押资产不存在': 'missing_reference',
  '同一物品不能重复装备': 'equipment_ownership',
  '退场时间在未来': 'invalid_time',
  '结束时间早于开始时间': 'state_time_range',
  '任务交接存在环': 'task_event_links',
  '任务交接时间不合法': 'task_handoff_time',
  '交接时间不合法': 'task_handoff_time',
  '交接缺少已成立的前序成果': 'premature_result',
};

const timeRules = new Set<DomainRule>(['invalid_time', 'clock_reversed', 'clock_time_zone', 'clock_offset', 'travel_location', 'travel_duration', 'system_task_deadline', 'npc_interaction_time',
  'income_received_future', 'opening_income_past', 'opening_clock_conflict', 'opening_time_unavailable',
  'event_time_order', 'event_result_before_end', 'event_predecessor_time', 'task_result_future',
  'event_result_future', 'state_time_range', 'task_handoff_time']);
export const isTimeDomainRule = (rule: unknown): rule is DomainRule => isDomainRule(rule) && timeRules.has(rule);

// Only the simulator uses the full path. Diagnostics exposed to the caller use fixed field names.
export function stateIssueDiagnostic(issue: z.core.$ZodIssue) {
  const integrity = issue.code === 'custom' ? issue.params?.integrityRule : undefined;
  const rule: DomainRule = integrity === 'location_reference' ? 'missing_location'
    : integrity === 'location_cycle' ? 'location_cycle'
    : Object.hasOwn(stateIssues, issue.message) ? stateIssues[issue.message] : 'invalid_domain_state';
  const leaf = issue.path.at(-1);
  const valuePath = rule === 'missing_location' && (leaf === 'locationId' || leaf === 'parentId') ? leaf
    : rule === 'location_cycle' ? 'parentId' : undefined;
  return { rule, path: issue.path, valuePath };
}

export function aggregateDomainDiagnostic(error: z.ZodError | DataError): ExecutionDiagnostic {
  if (error instanceof EntityDependencyError)
    return { validationRule: 'domain_schema', domainRule: 'entity_dependency', dependencyReason: error.reason };
  let rule: DomainRule = 'invalid_domain_state';
  let relatedNpcId: string | undefined;
  if (error instanceof DataError) {
    rule = dataErrors[error.code] ?? rule;
    if (error.code === 'OPENING_TIME') {
      const storyRule = error instanceof StoryValidationError ? error.diagnostic.storyRule : undefined;
      if (storyRule === 'opening_clock_conflict' || error.message === '变量时钟与Story开局候选冲突') rule = 'opening_clock_conflict';
      const timeIssue: ExecutionDiagnostic['timeIssue'] = error instanceof OpeningClockError ? error.issue : {
        timeRule: openingTimeFailureReasons.find(value => value === storyRule)
          ?? (rule === 'opening_clock_conflict' ? 'opening_clock_conflict' : 'opening_unknown'),
      };
      return { validationRule: 'domain_schema', domainRule: rule, timeIssue };
    }
    if (error.code === 'EVENT_TIME') {
      // 固定领域分支的消息只用于映射，不输出原异常或任何模型文本。
      if (error.message === '预计终止早于开始') rule = 'event_time_order';
      if (error.message === '未结束事件不能预填结果') rule = 'event_result_before_end';
      if (error.message === '后续事件必须晚于已成立的前序终止') rule = 'event_predecessor_time';
    }
    // 只从 SCENE_* 的固定模板中提取 NPC ID，并用 IdSchema 二次校验后才允许带出。
    if (error.code === 'SCENE_LOCATION') {
      const match = error.message.match(/NPC（([^）]+)）/);
      const parsed = match ? IdSchema.safeParse(match[1]) : null;
      if (parsed?.success) relatedNpcId = parsed.data;
    }
  } else {
    const issues = error.issues.map(stateIssueDiagnostic);
    const distinct = new Set(issues.map(issue => issue.rule));
    if (distinct.size === 1) {
      rule = issues[0].rule;
      const field = issues[0].valuePath;
      if (field && issues.every(issue => issue.valuePath === field))
        return { validationRule: 'domain_schema', domainRule: rule, valuePath: field };
    }
    else if (distinct.size > 1) rule = 'multiple_domain_rules';
  }
  return { validationRule: 'domain_schema', domainRule: rule, ...(relatedNpcId ? { relatedNpcId } : {}) };
}
