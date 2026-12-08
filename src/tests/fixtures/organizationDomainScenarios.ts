import type { DomainCommand } from '../../domain/commands';
import { createTurnDraft, rerollStory } from '../../domain/drafts';
import type { Organization } from '../../domain/organizations/schema';
import { GameStateSchema } from '../../domain/state';
import { npc, organizations, story } from './game';
import { historyState } from './history';

export type OrganizationKind = Organization['kind'];
export type OrganizationMode = 'exploration' | 'adventure';
export const organizationKinds = ['civil', 'business', 'gang', 'government'] as const;
export const organizationEvidence = '在城内核对既有组织登记';

function organization(kind: OrganizationKind, id: string) {
  const template = organizations.find(org => org.kind === kind)!;
  return { ...structuredClone(template), id, name: id, description: '虚构的组织档案' };
}
export function createOrganization(kind: OrganizationKind, id: string): Extract<DomainCommand, { type: 'CreateOrganization' }> {
  return { type: 'CreateOrganization', commandId: `create-${id}`, evidence: organizationEvidence, organization: organization(kind, id) };
}
export function organizationDomainFixture(mode: OrganizationMode, turns: number, saved: readonly OrganizationKind[], candidate: readonly OrganizationKind[]) {
  const state = historyState(turns);
  const turnKind = turns ? 'regular' : 'opening';
  state.playMode = mode === 'adventure' ? { kind: mode, cityWorldview: '这座城市的社区档案对公众开放。' } : { kind: mode };
  state.openingCityId = 'chongqing';
  state.worldClock = new Date(Date.parse(state.worldClock) + turns * 600_000).toISOString();
  state.npc['scene-person'] = npc('scene-person');
  for (const [i, kind] of saved.entries()) {
    const id = `formal-${kind}-${i}`;
    state.organizations[id] = organization(kind, id);
  }
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, `next-${turns}`, turnKind, `第 ${turns + 1} 回合记录\n  核对登记。`),
    { ...story, turnKind, narrative: '主角查看组织的公开登记，没有改动现有记录。' });
  if (candidate.length) {
    draft.entities = {
      storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0, validation: 'structural',
      contactedNpcIds: [],
      result: { commands: candidate.map((kind, i) => createOrganization(kind, `candidate-${kind}-${i}`)), unresolved: [], rejectedSuggestions: [] },
    };
    draft.stageStatus.entities = 'ready';
  }
  return { state: GameStateSchema.parse(state), draft };
}
