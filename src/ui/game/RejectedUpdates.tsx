import { useState } from 'react';
import type { SkippedUpdate } from '../../domain/updateSettlement';
import { domainRuleNames } from '../../executors/variableText/aggregateDiagnostics';
import { entityDependencyReasons } from '../../domain/entityDependencyError';
import { eventEntryReasonNames, worldRuleNames } from '../../services/validation/worldDiagnostics';
import { cleanUpdateText } from '../../services/validation/updateDetails';
import { browserCredentials } from '../../services/ai/credentials';
import './workflow-rejections.css';

export const updateStageNames = { entities: '人物与实体', variables: '主角与现场', world: '场外与网络' } as const;
const kinds = {
  protagonist: '主角', npc: '人物', location: '地点', organization: '组织', item: '物品', asset: '资产',
  income: '收入安排', debt: '债务', task: '任务', event: '事件', system: '系统', scene: '现场', history: '世界纪事',
  phone: '手机资料', economy: '账目',
} as const;
const categories = { item: '物品', economy: '经济', person: '人物', task: '任务', event: '事件', world: '世界', state: '状态' };
const actions = { create: '新增', edit: '修改', delete: '删除或处置', append: '追加记录', adjust: '调整数值', set: '设置' };
const fieldNames: Readonly<Record<string, string>> = {
  evidence: '操作依据', name: '名称', title: '标题', aliases: '别名', identity: '身份', identityKey: '稳定身份', age: '年龄', gender: '性别',
  birthDate: '生日', appearance: '外貌', personality: '性格', temperament: '气质', locationId: '所在地点',
  parentId: '上级地点', usualLocations: '常驻地点', lastInteractionAt: '最近互动时间', onScene: '在场状态',
  healthText: '身体状况', emotionText: '心情', relationshipText: '关系描述', affinityChange: '好感', addressing: '称呼',
  activeGoals: '当前目标', privateProfile: '私密档案', phoneContact: '联系人状态', phoneMessages: '私聊消息',
  memories: '个人记忆', longTermMemories: '长期记忆', knownInformation: '知晓信息', createdAtGameTime: '记忆发生时间',
  protagonistRelation: '主角与组织关系', protagonistKnown: '主角掌握的组织资料', relations: '组织关系', leadership: '领导层', operatingStatus: '经营状态', ownershipText: '所有权说明',
  affinity: '好感', affinityConfirmed: '已确认好感', recalls: '回忆',
  detailedBackground: '详细背景', description: '说明', habits: '习惯', profession: '职业', skills: '技能', currentWear: '装备',
  weatherText: '天气', environmentText: '环境', worldClock: '游戏时钟', funds: '资金', amount: '金额', price: '价格',
  assetsEstimate: '资产估值', liquidityEstimate: '流动资金估值', receivedAt: '到账时间', expectedAt: '预计收入时间',
  currencyId: '币种', currencies: '货币登记', exchanges: '货币兑换', quote: '报价', fee: '手续费',
  cash: '现金', onlineBalance: '线上余额', ownerRef: '所有权', quantity: '数量', conditionText: '物品状态',
  itemDetails: '物品资料', referenceValue: '参考价值', outstanding: '未偿金额', repaymentTerms: '还款安排',
  actorRefs: '参与者', actorRef: '执行者', linkedEventId: '关联事件', linkedTaskIds: '关联任务',
  completionCondition: '完成条件', goal: '目标', goalText: '目标', status: '状态', sceneState: '现场状态',
  startAt: '开始时间', dueAt: '任务截止时间', deadline: '截止时间', endAt: '结束时间', estimatedEndAt: '预计结束时间',
  fixedEndAt: '固定结束时间', resolvedAt: '结案时间', result: '成果', resolutionText: '结案说明',
  protagonistEntry: '入场记录', entryIntent: '入场安排', at: '发生时间', visibility: '可见范围',
};
const reasons = {
  syntax: '这条命令的写法无法解析。',
  schema: '资料缺少必填项，或提供的值不符合格式。',
  permission: '本阶段在当前条件下不能执行这项操作。现有记录没有进一步说明具体条件。',
  reference: '命令引用的档案或关联记录不存在，或无法对应到有效的记录。',
  conflict: '这项更新与现有档案或同批更新冲突。',
  time: '这项更新涉及的时间不符合本回合的游戏时间规则。',
  constraint: '更新未通过状态检查，现有记录无法进一步定位具体条件。',
  dependency: '这项更新依赖的操作未执行，无法单独应用。',
  manual_restock: '玩家已手动进货，这条补货命令没有重复执行。',
  system_task_deadline: '系统任务截止时间必须晚于实际发布时间。',
};
const specific = {
  ...domainRuleNames, ...worldRuleNames, ...eventEntryReasonNames, ...entityDependencyReasons,
  contact_permission: '该人物未纳入本回合的接触名单，也不满足程序自动纳入接触的条件。',
  scene_write_conflict: '这个字段在本回合已经更新，程序保留前置阶段确认的结果。',
  domain_schema: '填写的资料未通过此操作的结构或关联校验，现有记录只能定位到所列资料。',
  after_scene_clock: '这条更新记录的时间晚于主角与现场阶段确定的本回合结束时间。',
  private_system_entity: '系统绑定人物受到保护，这项更新涉及的资料或关系在当前阶段不可写入。',
  reserved_field: '此资料由程序维护，模型命令不能直接填写。',
  path_identity: '对象中的身份和命令所指的稳定身份不一致。',
  required_field: '缺少此操作必填的资料。',
  invalid_type: '填写的值不是此资料要求的类型。',
  value_constraint: '此资料的值超出了允许范围，或格式不正确。',
  schema_constraint: '填写的资料未满足该操作要求的格式。',
  command_syntax: '命令需要按规定的写法逐行填写。',
  unknown_operation: '该命令使用了程序无法识别的操作。',
  forbidden_operation: '该命令使用了不允许的脚本或数组操作。',
  path_syntax: '命令中的字段路径有缺失或格式错误。',
  unsafe_path: '命令访问了程序保护的属性。',
  json_value: '填写的资料不是完整、有效的 JSON 值。',
  add_number: '调整数值的命令必须提供一个有效数字。',
  limit_exceeded: '命令超过了程序允许的长度或层级。',
  unknown_command: '程序无法识别这条命令的类型。',
};
const codeReasons = {
  unsupported_path: '程序没有为这个字段提供可用的命令路径。',
  unsupported_operation: '此字段不支持命令所用的新增、修改或删除方式。',
  entity_not_found: '命令所指的对象在当前存档和可用候选中不存在。',
  invalid_amount: '金额、资金余额或金额单位不符合规则。',
  invalid_quantity: '物品数量或调整后的数量不符合规则。',
  duplicate_or_conflicting_command: '操作使用了重复的身份、重复命令，或与同批更新冲突。',
};
const valueTypes: Readonly<Record<string, string>> = { string: '文字', number: '数字', integer: '整数', boolean: '是或否',
  object: '一组资料', array: '列表', undefined: '缺失', null: '空值' };
const lookup = (table: Readonly<Record<string, string>>, value?: string) => value && Object.hasOwn(table, value) ? table[value] : undefined;
export const updateFieldLabel = (key: string) => lookup(fieldNames, key);

export function rejectedUpdateReason(update: SkippedUpdate) {
  const detail = update.detail;
  if (detail?.rule === 'actor_permission') {
    const path = detail.path ?? '';
    if (detail.command === 'UpdateNpc' && (path.includes('.changes.') || path.startsWith('changes.') || path.endsWith('affinityChange')))
      return '场外与网络阶段不能直接修改所列人物资料。';
    if (detail.command === 'CreateNpc' && (path.includes('.npc.') || path.startsWith('npc.')))
      return '场外与网络新建人物时不能预填这项资料。';
    if ((detail.command === 'UpdateNpc' || detail.command === 'RecordNpcMemory') && /(?:^|\.)npcId$/u.test(path))
      return '该人物不存在，或受本回合的现场保护，不能由场外与网络阶段更新。';
    if (detail.command === 'SchedulePhoneMessage' && /(?:^|\.)npcId$/u.test(path))
      return '只有当前未在场且已经登记的人物才能安排私聊，纯回顾回合不能安排。';
    if ((detail.command === 'UpdateOrganization' || detail.command === 'RecordOrgRelation') && /(?:^|\.)organizationId$/u.test(path))
      return '这条命令所指的组织在当前存档和有效候选中不存在。';
    if (detail.command === 'SaveTask' && path.endsWith('task.actorRef'))
      return '任务须由有权限的已登记角色或组织执行，已有任务不能更换执行者。';
    if (detail.command === 'SaveEvent' && /(?:^|\.)event\.actorRefs\.\d+$/u.test(path))
      return '事件引用的参与者没有有效的角色或组织档案。';
    if (detail.command === 'SaveEvent' && path.endsWith('event.protagonistKnowledge'))
      return '场外更新不能改写主角已经掌握的事件资料。';
  }
  if (detail?.rule === 'invalid_type' && detail.expected) {
    const expected = lookup(valueTypes, detail.expected), actual = lookup(valueTypes, detail.actual);
    if (expected) return `此资料需要${expected}${actual ? `，实际收到${actual}` : ''}。`;
  }
  return lookup(specific, detail?.rule) ?? lookup(codeReasons, detail?.code) ?? reasons[update.reason];
}

function UpdateTechnicalDetails({ update }: { update: SkippedUpdate }) {
  const [open, setOpen] = useState(false);
  const { detail } = update;
  const clean = (text: string) => cleanUpdateText(text, browserCredentials());
  return <details className="wf-update-tech" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{detail?.target?.internal ? '技术详情 · 含内部资料' : '技术详情'}</summary>
    {open && <>
      <dl>
        <dt>命令位置</dt><dd>{update.group} · {update.groupIndex + 1}</dd>
        {detail?.command && <><dt>命令类型</dt><dd>{detail.command}</dd></>}
        {detail?.target?.internal && detail.target.name && <><dt>内部对象</dt><dd>{clean(detail.target.name)}</dd></>}
        {detail?.target?.id && <><dt>对象 ID</dt><dd>{clean(detail.target.id)}</dd></>}
        {(detail?.path || update.field) && <><dt>字段路径</dt><dd>{clean(detail?.path ?? update.field!)}</dd></>}
        <dt>错误码</dt><dd>{detail?.code ?? update.reason}{detail?.rule ? ` · ${detail.rule}` : ''}</dd>
      </dl>
      {detail?.source ? <><p>命令摘要（值已脱敏）</p>
        <code className="wf-update-source">{clean(detail.source)}</code></>
        : <p>此记录没有可安全展示的命令摘要。</p>}
    </>}
  </details>;
}

const updateStage = (update: SkippedUpdate) => update.group === 'entities' || update.group === 'variables' ? update.group : 'world';

export function SkippedUpdates({ skipped, settled }: { skipped: readonly SkippedUpdate[]; settled: boolean }) {
  if (!skipped.length) return null;
  const secrets = browserCredentials();
  const affected = new Map<string, number[]>();
  for (const update of skipped) if (update.detail?.dependsOn !== undefined) {
    const key = `${updateStage(update)}:${update.detail.dependsOn}`;
    const related = affected.get(key) ?? [];
    related.push(update.commandIndex + 1);
    affected.set(key, related);
  }
  return <ol className="wf-rejected-updates">
    {skipped.map((update, index) => {
      const stage = updateStage(update);
      const related = affected.get(`${stage}:${update.commandIndex}`);
      const detail = update.detail, target = detail?.target;
      const kind = target ? kinds[target.kind] : categories[update.category];
      const name = target?.name && !target.internal ? cleanUpdateText(target.name, secrets) : undefined;
      const action = detail?.action ? actions[detail.action] : undefined;
      const failedField = update.field ?? detail?.path?.split('.').at(-1);
      const fields = detail?.partial ? detail.fields ?? [] : [...(failedField ? [failedField] : []), ...(detail?.fields ?? [])];
      const labels = [...new Set(fields.map(updateFieldLabel).filter(Boolean))];
      return <li key={`${update.group}:${update.commandIndex}:${index}`}>
        <h6>第 {update.commandIndex + 1} 条 · {kind}{action ?? '更新'}{settled ? ` · ${updateStageNames[stage]}` : ''}</h6>
        <dl>
          <dt>操作对象</dt><dd>{target?.internal ? `内部${kind}` : name || (!target || target.id || !['scene', 'system', 'phone', 'economy'].includes(target.kind)
            ? `${kind}（未能确认名称）` : kind)}</dd>
          <dt>操作内容</dt><dd>{action ? `${action}${labels.length ? labels.join('、') : kind + '资料'}` : labels.length
            ? `涉及${labels.join('、')}，未能确认具体操作` : '无法从现有记录确认具体操作。'}</dd>
          <dt>未通过原因</dt><dd>{rejectedUpdateReason(update)}{detail?.dependsOn !== undefined && ` 关联第 ${detail.dependsOn + 1} 条命令。`}</dd>
          <dt>处理结果</dt><dd>{detail?.partial === true
            ? settled ? '所列资料未应用，其余通过的部分已按规则结算。' : '所列资料已从命令中移除，其余部分仍按候选校验。'
            : detail?.partial === false
              ? settled ? '本条更新未应用。' : '本条更新已从候选中隔离，现有正式资料未因此改变。'
              : '此命令存在未应用的更新，具体影响范围未保留。'}
            {update.reason === 'dependency' && ' 关联条件未成立，本条不会单独执行。'}
            {related?.length ? ` 依赖它的第 ${[...new Set(related)].join('、')} 条命令也未执行。` : ''}</dd>
        </dl>
        <UpdateTechnicalDetails update={update} />
      </li>;
    })}
  </ol>;
}
