import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { log } from 'node:console';
import { resolve } from 'node:path';
import process from 'node:process';
import { createServer } from 'vite';

const stages = ['story', 'entities', 'variables', 'world'];
const modes = ['opening', 'regular'];
const key = (mode, stage) => mode + '/' + stage;
const characters = text => Array.from(text).length;
const content = messages => messages.map(m => m.content).join('\n');

// Message order, role and every content byte from main 400f3a76, before system flow.
const baselineHashes = {
  "opening/story": "00532bb6df45d7df13e90ac71cdfaa783f3d3d185789c0ec8702d1d65e9ced16",
  "opening/entities": "f81cec36dc705661b16108efc52c64aee882784bd8a47a3a30233c815772ccd6",
  "opening/variables": "6058191334f259be1d85ba25dd382dfef2aef94ecae88b453b953be69391d149",
  "opening/world": "02ae06626dccde8b9d779aa05030330dea9e5f52b529e878cf0c23ecf1422fb9",
  "regular/story": "340c207f87ecf27ffc05b91f6daf19834dedd67544dab1df1a6aa4f08b2c10be",
  "regular/entities": "d4c222712ed448342e610df47cb2ddb7f44ba1f89fc3d0dd1311a547ad1155d7",
  "regular/variables": "3192ca4564f09eb84752eac2fe2e127c094217261283b85972b068fb1207fce5",
  "regular/world": "bc98746572c6a4a176d73d82d90084929d3ae29ce87d42afbe6a4b2bed1fc26c"
};

async function measure(root, withSystems) {
  const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const results = new Map(), rows = [];
  try {
    const load = path => server.ssrLoadModule('/src/' + path + '.ts');
    const [{ composePrompt }, { talentPromptInput }, { estimateTokens }] = await Promise.all([
      load('prompts/composer'), load('tests/fixtures/talentPrompt'), load('prompts/statistics'),
    ]);
    const templates = withSystems ? await load('domain/systemFlow/templates') : undefined;
    for (const mode of modes) for (const stage of stages) {
      const input = talentPromptInput(stage, mode);
      const { messages } = await composePrompt(input, null);
      results.set(key(mode, stage), messages);
      if (!templates) continue;
      const plain = content(messages);
      for (const id of ['faction', 'checkin']) {
        const system = templates.initializeSystem(templates.createSystemConfig(id));
        if (mode === 'regular') {
          const now = input.state.worldClock;
          const task = { id: 'trial-task', kind: 'normal', goal: '交接业务材料', condition: '已当面交接', status: 'active',
            issuedAt: now, deadline: '2026-10-21T08:00:00+08:00', reward: { points: 10, deliveries: [] } };
          if (id === 'checkin') Object.assign(task, { kind: 'checkin', goal: '拜访办公室', condition: '在规定时段抵达',
            startsAt: '2026-10-20T08:00:00+08:00', locationId: input.state.protagonist.locationId });
          system.tasks.push(task);
          system.lastIssuedAt = now;
          system.shop.lastStockAt = now;
          system.records.push({ id: 'trial-log', kind: 'issued', at: now, text: '发布任务：' + task.goal,
            turnId: input.state.journal.at(-1).turnId, revision: 0, afterTurnNumber: 0 });
        }
        const bound = await composePrompt({ ...input, state: { ...input.state, system } }, null);
        const systemMessages = bound.messages.filter(m => m.content.startsWith('<SYSTEM_FLOW>\n'));
        assert.equal(systemMessages.length, stage === 'story' || stage === 'variables' ? 1 : 0);
        assert.ok(JSON.stringify(bound.messages.filter(m => !systemMessages.includes(m))) === JSON.stringify(messages), key(mode, stage) + ' 稳定消息有差异');
        const full = content(bound.messages), delta = characters(full) - characters(plain);
        assert.equal(delta, systemMessages.length ? characters(systemMessages[0].content) + 1 : 0);
        rows.push({ mode, stage, template: id, unbound: characters(plain), bound: characters(full), delta,
          estimatedTokenDelta: estimateTokens(full).estimatedTokens - estimateTokens(plain).estimatedTokens });
      }
    }
    return { results, rows };
  } finally { await server.close(); }
}

const current = await measure(resolve('.'), true);
for (const [scenario, messages] of current.results) {
  const digest = createHash('sha256').update(JSON.stringify(messages)).digest('hex');
  assert.equal(digest, baselineHashes[scenario], scenario + ' 未绑定存档出站消息漂移');
}
if (process.argv[2]) {
  const baseline = await measure(resolve(process.argv[2]), false);
  for (const [scenario, messages] of current.results)
    assert.ok(JSON.stringify(messages) === JSON.stringify(baseline.results.get(scenario)), scenario + ' 与基线消息有差异');
  log('未绑定存档的八组完整出站消息与给定基线逐字相同。');
}
log(JSON.stringify(current.rows, null, 2));
