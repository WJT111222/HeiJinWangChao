import { promptManifest } from './manifest';
import { organizationDomains } from './organizationDomains';
import type { GameState } from '../domain/state';
import type { TurnDraft } from '../domain/drafts';

// 四类组织的建档规则在共享实体输出常驻。这里按存档和上游候选选择类型专属规则。
export function selectVariableDomains(state: GameState, draft: TurnDraft, stage?: 'entities' | 'variables') {
  const reasons = new Map<string, string>();
  const add = (domain: string, reason: string) => reasons.set(domain, reason);
  for (const domain of ['protagonist', 'npc_ordinary', 'npc_special', 'items', 'economy'])
    add(domain, '现场基础覆盖：指导可能遗漏人物、消费、物品与时间地点事实');
  if (state.playMode?.kind === 'adventure' && stage === 'entities')
    for (const kind of ['government', 'business', 'civil', 'gang'] as const) add(organizationDomains[kind], '城市规划可建立各类客观组织');
  const organizations = [
    ...Object.values(state.organizations),
    ...(draft.entities?.result.commands ?? []).flatMap(command =>
      command.type === 'CreateOrganization' ? [command.organization] : []),
  ];
  for (const org of organizations) add(organizationDomains[org.kind], '存档或前段候选包含该类组织');
  const domains = [
    ...new Set(
      promptManifest.modules.flatMap((m) => (m.domain && reasons.has(m.domain) && (!stage || m.applicableStages.includes(stage)) ? [m.domain] : [])),
    ),
  ];
  return {
    domains,
    reasons: domains.map((domain) => ({ domain, reason: reasons.get(domain) ?? '保守覆盖' })),
  };
}
