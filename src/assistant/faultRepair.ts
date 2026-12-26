import { domainRuleNames } from '../executors/variableText/aggregateDiagnostics';
import { openingTimeMessage } from '../domain/openingTimeDiagnostic';
import { browserCredentials } from '../services/ai/credentials';
import type { Fault } from '../ui/assistant/faultInbox';
import { readSession, type ReadHost } from './session';

function guidance({ incident, entry }: Fault) {
  if (incident.diagnostic?.openingTime) return openingTimeMessage(incident.diagnostic.openingTime);
  if (entry?.domainRule) return domainRuleNames[entry.domainRule] + '。请核对对应变量与本回合候选，保留已生成的正文。';
  if (incident.stage === 'storage') return '先检查本机空间、浏览器存储权限及其他标签页。保留本地数据，重新读档前先备份。';
  if (incident.stage === 'memory') return '核对记忆总结模型和待总结的范围。可在记忆设置里查看断点，再决定是否手动总结。';
  if (incident.code === 'tool_protocol') return '请核对本次已有回执，检查渠道的工具调用支持，或切换助手的工具协议后重新提问。';
  if (incident.code === 'tool_failed') return '请查看本次工具回执。先核实已执行的操作与当前存档，避免重复修改。';
  if (incident.classification === 'configuration') return '请核对所选渠道、模型和授权。密钥仅在本机设置中填写。';
  if (incident.classification === 'channel') return '先检查网络和渠道状态。服务恢复前请勿连续重发，已发出的请求可能计费。';
  if (incident.code === 'output_limit') return '请核对输出上限和思考预算，保留可用断点。';
  if (incident.code === 'TURN_TIME_REQUIRED' || incident.code.startsWith('time_'))
    return '请核对回合时钟、当地时区与变量候选时间，再决定是否补算主角与现场。';
  return '先核对当前阶段的错误记录和已保存结果。不要直接丢弃正文或覆盖存档。';
}

// Only the specific, labeled player action can invoke this closure. No generated plan or free-form arguments.
export async function inspectFault(host: ReadHost, fault: Fault, signal: AbortSignal) {
  const { incident, entry, turnId } = fault;
  const { stage } = incident;
  const lines = [guidance(fault)];
  const page = host.workflow;
  const game = page?.actions;
  const candidate = ['story', 'entities', 'variables', 'world', 'workflow', 'commit'].includes(stage);
  function applicable() {
    const current = host.workflow;
    return candidate && turnId && game?.draft?.turnId === turnId && entry && current?.entries.includes(entry)
      && !current.busy && current.actions?.draft === game.draft && current.actions?.state === game.state
      && current.actions.resume && !current.entries.some(item => item.id > entry.id &&
        (item.stage === stage || item.stage === 'workflow' || item.stage === 'commit'));
  }
  const session = readSession(host, [], '请直接继续未完成阶段并结算。', browserCredentials());
  if (['story', 'entities', 'variables', 'world', 'memory', 'assistant'].includes(stage)) {
    const route = await session.tools.find('model_routes')?.run({ stage }, signal);
    if (route) lines.push(route.evidence.excerpt.split('\n')[0]);
  }
  if (entry?.commandIndex) lines.push('请检查第 ' + entry.commandIndex + ' 条命令' + (entry.valuePath ? ' · ' + entry.valuePath : '') + '。');
  if (game && entry?.relatedNpcId) {
    const { npc, locations, protagonist } = game.state;
    const person = npc[entry.relatedNpcId];
    const place = (id?: string) => id ? locations[id]?.name ?? id : '未指定';
    lines.push('正式存档 · ' + (person?.name ?? entry.relatedNpcId) + '（' + place(person?.locationId) +
      '），主角（' + place(protagonist.locationId) + '）。请检查候选中的人物与地点引用。');
  }
  if (!candidate || !game) return { lines };
  const status = await session.tools.find('workflow_status')?.run({}, signal);
  if (status) lines.push(status.evidence.excerpt);
  if (['variables', 'entities', 'world', 'commit'].includes(stage)) {
    const check = await session.tools.find('settlement_get')?.run({ candidate: true }, signal);
    if (check?.evidence.kind === 'live') lines.push(check.evidence.excerpt
      .replace(/\bentities\b/g, '人物与实体').replace(/\bvariables\b/g, '主角与现场').replace(/\bworld\b/g, '场外与网络'));
  }
  const resume = session.tools.find('workflow_resume');
  if (!resume || !applicable()) return { lines };
  await session.beforeModel();
  return {
    lines,
    async resume() {
      if (!applicable()) return '工作流已变化，未重新发起请求。请重新核对当前回合。';
      const result = await resume.run({}, signal);
      // The workflow tool compares its own receipt against a fresh repository.loadGame.
      return result.evidence.operation?.detail ?? result.evidence.excerpt;
    },
  };
}
