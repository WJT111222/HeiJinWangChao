import { allEntityIds, type DomainCommand } from './commands';
import type { TurnDraft } from './drafts';
import type { Organization } from './organizations/schema';
import type { GameState } from './state';
import { historicalPerspective } from './timePreflight';

function namedOrganization(id: string, name: string, position: string): Organization {
  const base = { id, name, description: `主角所属的${name}。`, protagonistRelation: position,
    relationHistory: [], keyNpcIds: [], currentTaskIds: [] };
  if (/(帮|帮派)$/u.test(name)) return { ...base, kind: 'gang', industries: [] };
  if (/(公司|商行|商号|集团)$/u.test(name)) return { ...base, kind: 'business', sectors: [], businessRelations: [] };
  if (/(政府|公安局|派出所|检察院|法院)$/u.test(name))
    return { ...base, kind: 'government', lawfulPowers: [], cases: [], administrativeAffairs: [] };
  return { ...base, kind: 'civil', activities: [] };
}

/** 创角预设与明确的设定指令由现场结算落实，优先复用本回合已有的建档及身份。其他表述由模型理解。 */
export function playerFactionCommands(state: GameState, draft: TurnDraft, commands: readonly DomainCommand[]): DomainCommand[] {
  const opening = draft.turnKind === 'opening' ? state.openingFaction : undefined;
  const input = draft.useVariableStage ? draft.userInput.trim() : '';
  const requested = Array.from(input.matchAll(/^[ \t]*【我的势力[：:]([^】\r\n]+)】[ \t]*$/gmu)).at(-1)?.[1].trim()
    || /^把(.+?)设为我的势力[。！!]?$/u.exec(input)?.[1].trim()
    || /^我加入([^，。！？；\s]+(?:帮|帮派|商会|协会|公司|集团))[。！!]?$/u.exec(input)?.[1];
  const name = requested || opening?.name;
  const leaving = /^(?:我(?:要)?退出当前势力|解除我当前的主势力)[。！!]?$/u.test(input);
  if ((!name && !leaving) || historicalPerspective(state, draft)) return [];

  const last = [...commands].reverse().find(command => command.type === 'RecordOrgRelation' && command.faction);
  if (leaving) {
    const effect = last?.type === 'RecordOrgRelation' ? last.faction?.action : undefined;
    const organizationId = effect === 'bind' && last?.type === 'RecordOrgRelation' ? last.organizationId
      : state.protagonistFaction?.organizationId;
    if (!organizationId || effect === 'unbind') return [];
    const reason = '玩家明确要求解除主势力';
    return [{ type: 'RecordOrgRelation', commandId: 'player-faction-unbind', organizationId,
      relation: '已退出', reason, evidence: reason, faction: { action: 'unbind' } }];
  }
  if (!name) return [];
  const created = commands.flatMap(command => command.type === 'CreateOrganization' ? [command.organization] : []);
  const current = state.protagonistFaction;
  const currentOrg = current && state.organizations[current.organizationId];
  const org = currentOrg?.name === name ? currentOrg
    : [...Object.values(state.organizations), ...created].find(row => row.name === name);
  const binding = last?.type === 'RecordOrgRelation' && last.organizationId === org?.id && last.faction?.action === 'bind'
    ? last.faction : undefined;
  const position = (opening?.name === name && opening.position) || binding?.position
    || (org && current?.organizationId === org.id ? current.position : '成员');
  if ((binding?.position === position) || (!last && org && current?.organizationId === org.id && current.position === position)) return [];

  const knownIds = org ? [] : [...allEntityIds(state), ...created.map(row => row.id)];
  // Reserve a deterministic ID for this turn's own generated organization.
  const prefix = `player-faction:${state.turnNumber}:`;
  let suffix = 0;
  while (!org && knownIds.includes(prefix + suffix)) suffix++;
  const organizationId = org?.id ?? prefix + suffix;
  const reason = requested ? '玩家在行动中指定主势力' : '玩家在创角时指定开局所属势力';
  return [
    ...(org ? [] : [{ type: 'CreateOrganization' as const, commandId: 'player-faction-create', evidence: reason,
      organization: namedOrganization(organizationId, name, position) }]),
    { type: 'RecordOrgRelation', commandId: 'player-faction-bind', evidence: reason,
      organizationId, relation: position, reason, faction: { action: 'bind', position,
        bondText: binding?.bondText ?? reason, ...(binding?.departmentId ? { departmentId: binding.departmentId } : {}) } },
  ];
}
