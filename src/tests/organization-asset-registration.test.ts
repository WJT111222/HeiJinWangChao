import { describe, expect, it } from 'vitest';
import { commitCommands } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { composePrompt } from '../prompts/composer';
import { selectVariableDomains } from '../prompts/variableDomains';
import { assertWorldCoverage, selectWorldDomains } from '../prompts/worldDomains';
import { parseEntities, parseTextVariables, parseWorld } from '../services/validation/aiOutputs';
import { defaultSettings } from '../ui/settings/model';
import { organizations } from './fixtures/game';
import { organizationState, organizationWorld } from './fixtures/organizations';

function current() {
  const state = organizationState();
  state.organizations = {};
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'catalog-turn', 'regular', '登记资产：麻将馆'),
    { turnKind: 'regular', narrative: '主角收到麻将馆的交接钥匙，街坊成立了互助会，市里成立了社区事务处。', summary: '店铺接手与组织成立', variableGuide: [] });
  return { state, draft };
}

describe('组织建档权限与实际提示词', () => {
  it.each([false, true])('常规存档 %s 含已有企业时，仍能成立四类组织', async (withBusiness) => {
    const { state, draft } = current();
    if (withBusiness) state.organizations.existing = { ...organizations[3], id: 'existing', name: '既有企业' };
    const domains = selectVariableDomains(state, draft, 'entities').domains;
    const worldDomains = selectWorldDomains(state, draft).domains;
    expect(domains.filter(name => name.startsWith('org_'))).toEqual(withBusiness ? ['org_business'] : []);
    expect(worldDomains.filter(name => name.startsWith('org_'))).toEqual(withBusiness ? ['org_business'] : []);

    const settings = defaultSettings();
    const entity = await composePrompt({ state, draft, userInput: draft.userInput, settings, stage: 'entities', mode: 'regular', domains });
    const world = await composePrompt({ state, draft, userInput: draft.userInput, settings, stage: 'world', mode: 'regular', domains: worldDomains });
    expect(entity.messages.map(message => message.content).join('\n')).toContain('黑帮gang补industries，政府government补lawfulPowers/cases/administrativeAffairs，民间civil补activities，企业business补sectors/businessRelations');
    expect(world.messages.map(message => message.content).join('\n')).toContain('任何模式均可用CreateOrganization建立gang、government、civil、business任一类型');
    expect(entity.modules.some(module => module.id === 'variableGroups.org_business.update')).toBe(withBusiness);
    expect(world.modules.some(module => module.id === 'variableGroups.org_business.offscreen')).toBe(withBusiness);

    const kinds = organizations.map(({ id: _id, ...value }) => {
      void _id;
      return { ...value, name: '新组织-' + value.kind, relationHistory: [] };
    });

    const parsedEntities = await parseEntities('<接触者>[]</接触者><命令>\n' + kinds.map(org =>
      `set organizations[new-${org.kind}] = ${JSON.stringify(org)}`).join('\n') + '\n</命令>', state, draft);
    const settledEntities = commitCommands(state, draft.turnId, state.revision, parsedEntities.commands);
    expect(Object.values(settledEntities.organizations).map(org => org.id)).toEqual([
      ...(withBusiness ? ['existing'] : []), 'new-gang', 'new-government', 'new-civil', 'new-business',
    ]);

    const result = parseWorld(JSON.stringify(organizationWorld(kinds.map(org => ({
      commandId: 'world-' + org.kind, type: 'CreateOrganization', evidence: '场外组织正式成立',
      organization: { ...org, id: 'new-' + org.kind },
    })))), state, draft);
    expect(() => assertWorldCoverage(worldDomains, state, result.worldCommands)).not.toThrow();
    const settledWorld = commitCommands(state, draft.turnId, state.revision, result.worldCommands);
    expect(settledWorld.organizations).toEqual(settledEntities.organizations);
  });

  it('冒险模式维持四组专属说明，普通模式的既有类型仍走原更新权限', () => {
    const { state, draft } = current();
    state.playMode = { kind: 'adventure', cityWorldview: '港务局负责港口事务。' };
    for (const domains of [selectVariableDomains(state, draft, 'entities').domains, selectWorldDomains(state, draft).domains])
      expect(domains.filter(domain => domain.startsWith('org_')).sort()).toEqual(['org_business','org_civil','org_gang','org_government']);
  });
});

it('登记麻将馆并用后来确认的价格修正估算，账目和持有身份保持原样', async () => {
  const { state, draft } = current();
  const asset = { currencyId: 'CNY', kind: 'other', name: '街角麻将馆', category: '店铺经营权', details: '承接的社区麻将馆经营权',
    ownerRef: { kind: 'protagonist', id: state.protagonist.id }, estimatedValue: 9000000, source: '玩家明确要求登记',
    statusText: '估算：北京海淀临街小店同类转让约9万元，月净收益约6000元。' };
  const register = await parseTextVariables('<thinking></thinking><说明></说明><命令>\nset economy.otherAssets[mahjong] = ' + JSON.stringify(asset) + '\n</命令>', state, draft);
  const next = commitCommands(state, draft.turnId, state.revision, register.commands);
  expect(next.economy).toEqual({ ...state.economy, otherAssets: { mahjong: { ...asset, id: 'mahjong', currencyId: 'CNY' } } });

  const confirmed = { currencyId: 'CNY', estimatedValue: 8000000, statusText: '正式交割单8万元，已核实月净收益5500元。' };
  const nextDraft = rerollStory(createTurnDraft(next.saveId, next.revision, 'confirmation-turn', 'regular', '核对交割单'),
    { turnKind: 'regular', narrative: '交割单写明8万元，月净收益5500元。', summary: '确认资产金额', variableGuide: [] });
  const update = await parseTextVariables('<thinking></thinking><说明></说明><命令>\nset economy.otherAssets[mahjong].valuation = ' + JSON.stringify(confirmed) + '\n</命令>', next, nextDraft);
  const after = commitCommands(next, nextDraft.turnId, next.revision, update.commands);
  expect(after.economy).toEqual({ ...state.economy, otherAssets: { mahjong: { ...asset, ...confirmed, id: 'mahjong', currencyId: 'CNY' } } });
  await expect(parseTextVariables('<thinking></thinking><说明></说明><命令>\nset economy.vehicles[mahjong].valuation = ' +
    JSON.stringify(confirmed) + '\n</命令>', next, nextDraft)).rejects.toBeDefined();
});
