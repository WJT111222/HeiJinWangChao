import { describe, expect, it } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import { selectVariableDomains } from '../prompts/variableDomains';
import { assertWorldCoverage, selectWorldDomains } from '../prompts/worldDomains';
import {
  createOrganization, organizationDomainFixture as fixture, organizationEvidence as evidence, organizationKinds as kinds,
} from './fixtures/organizationDomainScenarios';
import type { OrganizationKind as Kind } from './fixtures/organizationDomainScenarios';
import { expectBaselineBytes, readBaseline } from './fixtures/promptBaselineBytes';

// The selection records from PR #339 are independent of prompt body text.
const baseline = readBaseline(new URL('./fixtures/organization-domains-baseline.json.br', import.meta.url));

const selectionCases = [
  { name: 'empty', saved: [], candidate: [] },
  ...kinds.map(kind => ({ name: `formal-${kind}`, saved: [kind], candidate: [] })),
  ...kinds.map(kind => ({ name: `candidate-${kind}`, saved: [], candidate: [kind] })),
  { name: 'all-formal', saved: kinds, candidate: [] },
  { name: 'all-candidate', saved: [], candidate: kinds },
  { name: 'duplicates', saved: ['gang', 'gang'], candidate: ['gang', 'gang'] },
  { name: 'overlap-and-new', saved: ['business', 'civil'], candidate: ['government', 'business', 'gang'] },
] as const satisfies readonly { name: string; saved: readonly Kind[]; candidate: readonly Kind[] }[];

describe.each(['exploration', 'adventure'] as const)('%s 组织域选择', mode => {
  it.each([0, 2])('已结算 %i 回合时保留完整顺序、覆盖理由及去重', turns => {
    const output = selectionCases.map(({ name, saved, candidate }) => {
      const { state, draft } = fixture(mode, turns, saved, candidate);
      return {
        name,
        entities: selectVariableDomains(state, draft, 'entities'),
        variables: selectVariableDomains(state, draft, 'variables'),
        unspecified: selectVariableDomains(state, draft),
        world: selectWorldDomains(state, draft),
      };
    });
    expectBaselineBytes(baseline, `selection/${mode}/${turns}`, output);
  });
});

describe('World 组织权限边界', () => {
  it.each(kinds)('已有 %s 的更新及关系变化仅允许对应类型域', kind => {
    const { state } = fixture('exploration', 2, [kind], []);
    const organizationId = `formal-${kind}-0`;
    const update: DomainCommand = { type: 'UpdateOrganization', commandId: 'update', organizationId, evidence, expectedRevision: 2, changes: { description: '只记确认信息' } };
    const relation: DomainCommand = { type: 'RecordOrgRelation', commandId: 'relation', organizationId, evidence, relation: '接洽', reason: evidence };
    const wrongDomain = kind === 'gang' ? 'org_civil' : 'org_gang';
    for (const command of [update, relation]) {
      expect(() => assertWorldCoverage([`org_${kind}`], state, [command])).not.toThrow();
      expect(() => assertWorldCoverage([], state, [command])).toThrow(expect.objectContaining({ code: 'permission' }));
      expect(() => assertWorldCoverage([wrongDomain], state, [command])).toThrow(expect.objectContaining({ code: 'permission' }));
      const missing = { ...command, organizationId: 'missing-org' };
      expect(() => assertWorldCoverage([], state, [missing])).not.toThrow();
      expect(() => assertWorldCoverage([], state, [createOrganization(kind, 'missing-org'), missing])).not.toThrow();
    }
    expect(() => assertWorldCoverage([], state, [createOrganization(kind, 'new-org')])).not.toThrow();
    expect(() => assertWorldCoverage([], state, [createOrganization(kind, 'new-org'), update])).toThrow(expect.objectContaining({ code: 'permission' }));
  });
});
