import { DataError } from './common';
import { describeScaleIssue, openingScaleIssue, type CityScaleDiagnostic } from './openingScale';
import type { DomainCommand } from './commands';
import type { GameState } from './state';

function hasOrganizationActivity(org: GameState['organizations'][string]) {
  if (org.members?.length || org.keyNpcIds.length || org.leadership?.length || org.relations?.length ||
      org.departments?.some(department => department.duty.trim())) return true;
  switch (org.kind) {
    case 'government': return org.cases.length > 0 || org.administrativeAffairs.length > 0;
    case 'business': return org.sectors.length > 0 || org.businessRelations.length > 0;
    case 'civil': return org.activities.length > 0;
    case 'gang': return org.industries.length > 0;
  }
}

// The state schema has already validated organization text lists and actor references.
export function missingCityFramework(state: GameState) {
  const organizations = Object.values(state.organizations);
  const hasDuties = organizations.some(org => org.kind === 'government' &&
    (org.lawfulPowers.some(text => text.trim()) || org.jurisdictionText?.trim() || org.departments?.some(d => d.duty.trim())));
  const hasActivity = organizations.some(hasOrganizationActivity) ||
    Object.values(state.tasks).some(task => task.actorRef.kind !== 'protagonist' && ['planned','active','blocked'].includes(task.status)) ||
    Object.values(state.events).some(event => ['scheduled','active','blocked'].includes(event.status) && event.actorRefs.some(actor => actor.kind !== 'protagonist'));
  if (!hasDuties && !hasActivity) return 'both';
  if (!hasDuties) return 'government';
  if (!hasActivity) return 'activity';
}

export const frameworkMessages = {
  city_scale_mismatch: '开局规模未满足。请按差额补算场外，若上游已超额或需调整核心人物，请重做人物与实体，再重新生成下游。原存档和已选正文保留。',
  city_scale_blueprint: '原稿与指定规模无法同时成立。请核对原稿后重做人物阶段；如需更改已锁定的设定，请在新存档调整并重新确认。',
  city_framework_both: '开局缺少有职责的官方机构和城市运作记录。请补算场外候选，也可重做人物与实体。',
  city_framework_government: '开局缺少有管辖范围或职责的官方机构。请补算场外候选，也可重做人物与实体。',
  city_framework_activity: '开局缺少组织人员、部门、业务、事务或有场外主体的任务与事件。请补算场外候选，也可重做人物与实体。',
};

export class OpeningCityError extends DataError {
  constructor(readonly reason: keyof typeof frameworkMessages, readonly cityScale?: CityScaleDiagnostic) {
    super(reason, frameworkMessages[reason] + describeScaleIssue(cityScale));
  }
}

export function validateOpeningCity(projected: GameState, plan?: string, unresolved?: readonly string[]) {
  const issue = openingScaleIssue(projected, plan, unresolved);
  if (issue) throw new OpeningCityError('differences' in issue ? 'city_scale_mismatch' : 'city_scale_blueprint', issue);
  const missing = missingCityFramework(projected);
  if (missing) throw new OpeningCityError(`city_framework_${missing}`);
}

export function frameworkFailureMessage(code: string) {
  return Object.hasOwn(frameworkMessages, code) ? frameworkMessages[code as keyof typeof frameworkMessages] : undefined;
}

type CreatedNpc = Extract<DomainCommand, { type: 'CreateNpc' }>['npc'];

function sourcedRelationship(state: GameState, npc: CreatedNpc) {
  if (state.playMode?.kind !== 'adventure') return true;
  const quote = npc.relationshipText.trim().replace(/[。！？!?；;]+$/u,'').trim();
  if (['未接触','尚未接触','未相识','陌生人','素未谋面','互不相识'].includes(quote)) return true;
  // Bind the relationship to a named, complete passage in the confirmed setup. Model-authored
  // evidence, NPC biography, the current Story and CITY_PLAN cannot grant contact privileges.
  const sentences = [state.turnNumber === 0 ? state.playMode.cityWorldview : '', state.protagonist.background ?? ''].flatMap(text => text.split(/[。！？!?；;\n]/u));
  return quote.length > 0 && sentences.some(sentence => {
    const source = sentence.trim();
    return (source === quote && quote !== npc.name && quote.includes(npc.name)) ||
      [':','：'].some(separator => source.startsWith(npc.name + separator) &&
        source.slice(npc.name.length + 1).trim() === quote);
  });
}

export function offscreenCreationViolation(state: GameState, npc: CreatedNpc) {
  if (npc.addressing) return 'addressing';
  if (npc.onScene) return 'onScene';
  if (npc.lastInteractionAt) return 'lastInteractionAt';
  if (npc.affinity !== 0) return 'affinity';
  if (npc.affinityConfirmed) return 'affinityConfirmed';
  if (npc.memories.length) return 'memories';
  if (npc.knownInformation.length) return 'knownInformation';
  if (npc.kind === 'special' && npc.longTermMemories?.length) return 'longTermMemories';
  if (!sourcedRelationship(state, npc)) return 'relationshipText';
}
