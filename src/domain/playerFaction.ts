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
export function playerFactionCommands(state: Readonly<GameState>, before: GameState, draft: TurnDraft,
  commands: readonly DomainCommand[]): DomainCommand[] {
  const opening = draft.turnKind === 'opening' ? before.openingFaction : undefined;
  const input = draft.useVariableStage ? draft.userInput.trim() : '';
  const requested = Array.from(input.matchAll(/^[ \t]*【我的势力[：:]([^】\r\n]+)】[ \t]*$/gmu)).at(-1)?.[1].trim()
    || /^把(.+?)设为我的势力[。！!]?$/u.exec(input)?.[1].trim()
    || /^我加入([^，。！？；\s]+(?:帮|帮派|商会|协会|公司|集团))[。！!]?$/u.exec(input)?.[1];
  const name = requested || opening?.name;
  const leaving = /^(?:我(?:要)?退出当前势力|解除我当前的主势力)[。！!]?$/u.test(input);
  if ((!name && !leaving) || historicalPerspective(before, draft)) return [];
  const current = state.protagonistFaction;
  if (leaving) {
    if (!current) return [];
    const reason = '玩家明确要求解除主势力';
    return [{ type: 'RecordOrgRelation', commandId: 'player-faction-unbind', organizationId: current.organizationId,
      relation: '已退出', reason, evidence: reason, faction: { action: 'unbind' } }];
  }

  if (!name) return [];
  const exact = Object.values(state.organizations).filter(org => org.name === name);
  // A name visible when the player typed the action still points to the same
  // organization if this scene renamed it. Prefer positive ID evidence to a name alone.
  const matchingIds = new Set([...exact, ...Object.values(before.organizations).filter(org => org.name === name)].map(org => org.id));
  const confirmed = new Set(commands.flatMap(command => command.type === 'RecordOrgRelation' &&
    command.faction && command.faction.action !== 'unbind' && matchingIds.has(command.organizationId)
    ? [command.organizationId] : []));
  const resolvedId = current && matchingIds.has(current.organizationId) ? current.organizationId
    : confirmed.size === 1 ? [...confirmed][0]
    : exact.length === 1 ? exact[0].id : matchingIds.size === 1 ? [...matchingIds][0] : undefined;
  const org = resolvedId ? state.organizations[resolvedId] : undefined;
  if (!org && matchingIds.size > 0) return [];

  const position = (opening?.name === name && opening.position) || (org?.id === current?.organizationId && current?.position) || '成员';
  const reason = requested ? '玩家在行动中指定主势力' : '玩家在创角时指定开局所属势力';
  if (current && org?.id === current.organizationId) {
    return current.position === position ? [] : [
      { type: 'RecordOrgRelation', commandId: 'player-faction-position', evidence: reason,
        organizationId: org.id, relation: org.protagonistRelation, reason, faction: { action: 'update', position } },
    ];
  }

  const knownIds = org ? [] : allEntityIds(state);
  const prefix = `player-faction:${state.turnNumber}:`;
  let suffix = 0;
  while (!org && knownIds.includes(prefix + suffix)) suffix++;
  const organizationId = org?.id ?? prefix + suffix;
  const relation = org && commands.some(command =>
    (command.type === 'CreateOrganization' && command.organization.id === org.id) ||
    (command.type === 'RecordOrgRelation' && command.organizationId === org.id))
    ? org.protagonistRelation : position;
  return [
    ...(org ? [] : [{ type: 'CreateOrganization' as const, commandId: 'player-faction-create', evidence: reason,
      organization: namedOrganization(organizationId, name, position) }]),
    { type: 'RecordOrgRelation', commandId: 'player-faction-bind', evidence: reason,
      organizationId, relation, reason,
      faction: { action: 'bind', position, bondText: reason } },
  ];
}
