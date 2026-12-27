import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { TurnDraft } from '../src/domain/drafts';
import { pureLoveNpcModule, pureLoveNpcText } from '../src/prompts/pureLoveText';
import { npc, purchase } from '../src/tests/fixtures/game';
import { createOrganization, organizationKinds } from '../src/tests/fixtures/organizationDomainScenarios';
import { variableReply } from '../src/tests/fixtures/variableReply';
import { openGameTools, waitForCommittedTurn } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const endpoint = 'https://adventure-groups.mock.invalid';
const narrative = '林舟向林晓和张宁问好，同事的气色好了许多。他花了二十五元买下上衣。';
const summary = '林舟与同事见面，买了一件上衣。';
const worldClock = '2026-10-18T08:20:00+08:00';
const action = '向同事问好，买一件上衣。';
const stages = ['story', 'entities', 'variables', 'world'];
const scenarios = [
  { name: '探索', adventure: false, pure: false, edit: false },
  { name: '冒险', adventure: true, pure: false, edit: false },
  { name: '冒险纯爱', adventure: true, pure: true, edit: false },
  { name: '冒险纯爱局部编辑', adventure: true, pure: true, edit: true },
  { name: '冒险共享协议局部编辑', adventure: true, pure: false, edit: false, shared: 'partial' },
  { name: '冒险共享协议等值与空白', adventure: true, pure: false, edit: false, shared: 'override' },
];
type Scenario = (typeof scenarios)[number];
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

// Reconstruct the former official transformation from the frozen audit, independently of the new resources.
const audit = readFileSync('docs/refactor-round2/phase1/evidence/replacement-adventure.csv', 'utf8')
  .split(/\r?\n/).map(line => line.split(','));
const bindings = audit.filter(([rule]) => ['A10', 'A11', 'A12'].includes(rule))
  .map(([rule, , id, path, from, to]) => ({ rule, id, from, to, source: readFileSync(path.split(':')[0], 'utf8') }));

const shared = ['shared.01_agency', 'shared.04_state_authority', 'shared.entity_output'].map(id => {
  const rules = audit.filter(row => row[2] === id);
  const source = readFileSync(rules[0][3].split(':')[0], 'utf8');
  const adventure = rules.reduce((text, [, , , , from, to]) => text.replace(from, to), source);
  return { id, rules, source, adventure, header: source.split('\n')[0] };
});

function expectedShared(scenario: Scenario, opening: boolean, overrides: Record<string, string>) {
  return shared.map(({ id, rules, source, adventure }) => {
    if (scenario.shared === 'override') overrides[id] = opening ? source : ' \t　\n';
    // Edit A06 or A14, leaving the other stock sentence on the same line intact.
    if (scenario.shared === 'partial') {
      const index = opening || rules.length === 1 ? 0 : 1;
      overrides[id] = source.replace(rules[index][4], '玩家编辑 ' + rules[index][0]);
    }
    return { id, content: overrides[id] ?? (scenario.adventure ? adventure : source) };
  });
}

function expectedGroups({ adventure, pure, edit }: Scenario, opening: boolean) {
  const overrides: Record<string, string> = {};
  const expected = bindings.filter(({ id }) => id.endsWith(opening ? '.init' : '.update')).map(({ rule, id, source, from, to }) => {
    const custom = edit && pureLoveNpcModule(id);
    if (custom) overrides[id] = source.replace('后宫专属事实', '玩家自定的记录');
    let content = overrides[id] ?? source;
    if (pure && pureLoveNpcModule(id)) content = pureLoveNpcText(content, source);
    if (adventure && !custom) content = content.replace(from, to);
    const models = rule === 'A10' ? (adventure ? ['entities', 'variables'] : [])
      : [id.includes('.npc_') ? 'entities' : 'variables'];
    return { id, content, models };
  });
  return { overrides, expected };
}

function replies(opening: boolean, adventure: boolean): Record<string, string> {
  const people = opening ? [
    { type: 'CreateNpc', npc: { ...npc('host'), name: '林晓' } },
    { type: 'CreateNpc', npc: { ...npc('medic'), name: '张宁', kind: 'special', detailedBackground: '值班医师',
      activeGoals: [], habits: [], longTermMemories: [], offscreenTaskIds: [] } },
  ] : [
    { type: 'UpdateNpc', npcId: 'scene-person', changes: { healthText: '气色好转' } },
    ...(adventure ? [{ type: 'CreateNpc', npc: { ...npc('remote'), name: '钱舟', onScene: false } }] : []),
  ];
  const organizations = adventure && opening ? organizationKinds.map(kind => createOrganization(kind, 'new-' + kind)) : [];
  const contacts = opening ? ['host', 'medic'] : ['scene-person'];
  return {
    story: `<正文>${narrative}</正文><短期记忆>${summary}</短期记忆><变量规划>[]</变量规划>`,
    entities: `<接触者>${JSON.stringify(contacts)}</接触者>` + variableReply({ commands: [...people, ...organizations] }),
    variables: variableReply({ commands: [
      { type: 'SetWorldClock', worldClock },
      { type: 'UpdateProtagonist', changes: { emotionText: '放松' } },
      purchase(),
    ] }),
    world: JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }),
  };
}

async function seed(page: Page, { adventure, pure }: Scenario, opening: boolean, overrides: Record<string, string>) {
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ endpoint, adventure, pure, opening, overrides }) => {
    const [{ SaveRepository }, { organizationDomainFixture, organizationKinds }, { talentAi }, { createTurnDraft },
      { saveAiConfig }, { CredentialVault }, { settingsKey }, { emptyPureLove }, { savePromptOverrides }] =
      await Promise.all(['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/organizationDomainScenarios.ts',
        '/src/tests/fixtures/talentAi.ts', '/src/domain/drafts.ts', '/src/services/ai/configuration.ts',
        '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts', '/src/domain/pureLove/schema.ts',
        '/src/prompts/overrides.ts'].map(path => import(path)));
    const { config, settings } = talentAi('openai');
    config.channels[0].baseUrl = endpoint + '/v1';
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(config.channels[0].id, 'synthetic-groups-key');
    settings.runtime.streamStory = true;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    savePromptOverrides(overrides);
    const { state } = organizationDomainFixture(adventure ? 'adventure' : 'exploration', opening ? 0 : 1,
      adventure && !opening ? organizationKinds : [], []);
    if (pure) {
      state.relationshipMode = 'pureLove';
      state.pureLove = emptyPureLove();
    }
    const repo = await SaveRepository.open();
    try {
      const draft = createTurnDraft(state.saveId, state.revision, 'groups-turn', opening ? 'opening' : 'regular', '');
      const entry = { state, draft };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    } finally { repo.close(); }
  }, { endpoint, adventure, pure, opening, overrides });
  await loadGameReader(page, () => page.goto('/#game/save-a'));
}

async function saved(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame('save-a');
      const { records } = await repo.exportRaw('save-a');
      return { state, draft, receipts: records.turnReceipts };
    } finally { repo.close(); }
  });
}

test.use({ fixedTime: '2026-10-18T01:50:00.000Z' });
for (const scenario of scenarios) for (const opening of [true, false]) {
  test(`变量组 ${scenario.name}${opening ? '开局' : '普通回合'} 四阶段出站、候选交接及正式存档`, async ({ page }, info) => {
    const { overrides, expected } = expectedGroups(scenario, opening);
    const protocols = expectedShared(scenario, opening, overrides);
    const delivered: { role: string; content: string }[][] = [];
    const outputs = replies(opening, scenario.adventure);
    const requests: { model: string; bytes: number; sha256: string; groups: string[] }[] = [];
    await page.route(endpoint + '/**', async route => {
      if (await replyToModelProbe(route)) return;
      const request = route.request();
      const { model, messages, stream } = request.postDataJSON();
      const body = request.postDataBuffer()!;
      delivered.push(messages);
      const groups = (messages as { content: string }[]).flatMap(message =>
        expected.filter(group => group.content === message.content).map(group => group.id));
      requests.push({ model, bytes: body.length, sha256: digest(body), groups });
      await writeFile(info.outputPath(`variables-${requests.length}.body`), body);
      const content = outputs[model];
      await route.fulfill(stream ? { contentType: 'text/event-stream',
        body: `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` }
        : { json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
    });
    await seed(page, scenario, opening, overrides);
    const before = await saved(page);
    const writes = await page.evaluateHandle(turnId => {
      const rows: number[][] = [];
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value: TurnDraft, ...args) {
        const request = put.call(this, value, ...args);
        if (this.name === 'drafts' && value.turnId === turnId && value.story) {
          const revisions = [value.executionRevision, value.storyRevision, value.entities?.candidateRevision ?? 0,
            value.variables?.candidateRevision ?? 0, value.world?.candidateRevision ?? 0];
          this.transaction.addEventListener('complete', () => rows.push(revisions));
        }
        return request;
      };
      return rows;
    }, before.draft.turnId);
    if (opening) {
      await openGameTools(page);
      await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
    } else {
      await page.locator('#player-input').fill(action);
      await page.getByRole('button', { name: '发送', exact: true }).click();
    }
    const turn = before.state.turnNumber + 1;
    await waitForCommittedTurn(page, turn);
    const candidates = await writes.jsonValue();
    const committed = await saved(page);
    await writeFile(info.outputPath('variables-round.json'), JSON.stringify({
      requests, candidates, stateSha256: digest(JSON.stringify(committed.state)), receipts: committed.receipts.length,
    }, null, 2));
    expect(candidates).toEqual([
      [0, 1, 0, 0, 0], [1, 1, 0, 0, 0], [1, 1, 1, 0, 0], [2, 1, 1, 0, 0],
      [2, 1, 1, 2, 0], [3, 1, 1, 2, 0], [3, 1, 1, 2, 3],
    ]);
    expect(committed.state).toMatchObject({
      revision: before.state.revision + 1, turnNumber: turn, worldClock, protagonist: { emotionText: '放松' },
      economy: { balances: { CNY: { cash: 7500 } } }, items: { shirt: { name: '上衣', quantity: 1 } },
      npc: opening ? { host: { kind: 'ordinary', name: '林晓' }, medic: { kind: 'special', name: '张宁' } }
        : { 'scene-person': { healthText: '气色好转' } },
    });
    if (scenario.adventure && !opening) {
      expect(committed.state.npc.remote).toMatchObject({ name: '钱舟', onScene: false });
      expect(committed.state.npc.remote.appearedInStory).not.toBe(true);
    }
    const kinds = Object.values(committed.state.organizations).map(org => (org as { kind: string }).kind);
    expect(kinds.sort()).toEqual(scenario.adventure ? [...organizationKinds].sort() : []);
    const turnId = before.draft.turnId;
    expect(committed.state.journal).toMatchObject([...before.state.journal, { turnId, story: { narrative, summary } }]);
    expect(committed.receipts).toHaveLength(before.receipts.length + 1);
    expect(committed.receipts).toContainEqual(expect.objectContaining({
      value: expect.objectContaining({ turnId, revision: committed.state.revision, nextTurnId: committed.draft.turnId }),
    }));
    await loadGameReader(page, () => page.reload());
    await waitForCommittedTurn(page, turn);
    expect(await saved(page)).toEqual(committed);
    expect(requests.map(r => r.model)).toEqual(stages);
    expect(await page.evaluate(async () => {
      const { promptOverrides } = await import('/src/prompts/overrides.ts' as string);
      return promptOverrides();
    })).toEqual(overrides);
    for (const [i, messages] of delivered.entries()) {
      const model = requests[i].model;
      const active = protocols.filter(({ id, content }) =>
        content.trim() && (id !== 'shared.entity_output' || model === 'entities'));
      const actual = messages.filter(({ content }) => shared.some(({ header }) => content.includes(header)));
      expect(actual, model).toEqual(active.map(({ content }) => ({ role: 'system', content })));
      expect(messages.filter(({ content }) => !content.trim()), model).toEqual([]);
    }
    for (const { model, groups } of requests) {
      expect([...groups].sort(), model).toEqual(expected.filter(group => group.models.includes(model)).map(group => group.id).sort());
    }
  });
}
