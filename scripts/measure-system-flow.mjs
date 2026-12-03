import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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
// Compare through the former wire layout so the original hashes still cover all payload bytes.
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

function beforeCacheOrder({ messages, messageSources, modules }) {
  const stable = messages.findIndex(message => message.content.startsWith('<STABLE_GAME_CONTEXT>\n'));
  if (stable < 0) return messages;
  const dynamic = messages.findIndex(message => message.content.startsWith('<GAME_CONTEXT>\n'));
  assert.ok(dynamic > stable);
  const fixedFields = messages[stable].content.split('\n')[1].slice(1, -1);
  const turnFields = messages[dynamic].content.split('\n')[1].slice(1, -1);
  const records = new Map(modules.map(module => [module.id, module]));
  const prefix = messages.slice(0, dynamic).flatMap((message, index) => {
    if (index === stable) return [];
    const source = records.get(messageSources[index][0]);
    assert.ok(source, '前缀中的规则须有原始模块记录');
    return [{ message, source }];
  });
  prefix.sort((left, right) => left.source.order - right.source.order || left.source.id.localeCompare(right.source.id));
  return [
    ...prefix.map(item => item.message),
    { role: messages[dynamic].role, content: '<GAME_CONTEXT>\n{' + fixedFields + ',' + turnFields + '}\n</GAME_CONTEXT>' },
    ...messages.slice(dynamic + 1),
  ];
}

const originalSystems = ['faction', 'checkin'];
const allSystems = [...originalSystems, 'clown', 'red', 'doll', 'custom'];
async function measure(root, systems = []) {
  const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const results = new Map(), rows = [];
  try {
    const load = path => server.ssrLoadModule('/src/' + path + '.ts');
    const [{ composePrompt }, { talentPromptInput }, { estimateTokens }] = await Promise.all([
      load('prompts/composer'), load('tests/fixtures/talentPrompt'), load('prompts/statistics'),
    ]);
    const templates = systems.length ? await load('domain/systemFlow/templates') : undefined;
    const doll = systems.includes('doll') ? await load('domain/systemFlow/doll') : undefined;
    for (const mode of modes) for (const stage of stages) {
      const input = talentPromptInput(stage, mode);
      const prompt = await composePrompt(input, null);
      const { messages } = prompt;
      results.set(key(mode, stage), beforeCacheOrder(prompt));
      if (!templates) continue;
      for (const id of systems) {
        const system = templates.initializeSystem(templates.createSystemConfig(id));
        const state = globalThis.structuredClone(input.state);
        state.system = system;
        if (id === 'doll') doll.initializeSystemDoll(state);
        // Keep the red sample's structured age and gender present in both halves.
        let comparison = messages;
        if (id === 'red') {
          Object.assign(state.npc['npc-a'], { gender: 'female', age: 36 });
          comparison = (await composePrompt({ ...input, state: { ...state, system: undefined } }, null)).messages;
        }
        const plain = content(comparison);
        if (mode === 'regular') {
          const now = input.state.worldClock;
          const task = { id: 'trial-task', kind: 'normal', goal: '交接业务材料', condition: '已当面交接', status: 'active',
            issuedAt: now, deadline: '2026-10-21T08:00:00+08:00', reward: { points: 10, deliveries: [] } };
          if (id === 'checkin') Object.assign(task, { kind: 'checkin', goal: '拜访办公室', condition: '在规定时段抵达',
            startsAt: '2026-10-20T08:00:00+08:00', locationId: input.state.protagonist.locationId });
          if (id === 'red') task.npcId = 'npc-a';
          system.tasks.push(task);
          system.lastIssuedAt = now;
          system.shop.lastStockAt = now;
          system.records.push({ id: 'trial-log', kind: 'issued', at: now, text: '发布任务：' + task.goal,
            turnId: input.state.journal.at(-1).turnId, revision: 0, afterTurnNumber: 0 });
        }
        const bound = await composePrompt({ ...input, state }, null);
        results.set(key(mode, stage) + '/' + id, beforeCacheOrder(bound));
        const systemIndexes = bound.messageSources.flatMap((sources, index) =>
          sources.some(source => source.startsWith('system_flow.')) ? [index] : []);
        const systemMessages = systemIndexes.map(index => bound.messages[index]);
        const expected = (stage === 'story' || stage === 'variables' ? 1 : 0) +
          (id === 'doll' || (['clown','red'].includes(id) && ['story','variables'].includes(stage)) ? 1 : 0);
        assert.equal(systemMessages.length, expected);
        const full = content(bound.messages), delta = characters(full) - characters(plain);
        if (id !== 'red' && id !== 'doll') {
          const existing = bound.messages.filter((_m, index) => !systemIndexes.includes(index));
          assert.ok(JSON.stringify(existing) === JSON.stringify(messages), key(mode, stage) + ' 稳定消息有差异');
          assert.equal(delta, systemMessages.reduce((sum, message) => sum + characters(message.content) + 1, 0));
        }
        const moduleChars = systemMessages.reduce((sum, message) => sum + characters(message.content) + 1, 0);
        rows.push({ mode, stage, template: id, unbound: characters(plain), bound: characters(full), delta, moduleChars,
          estimatedTokenDelta: estimateTokens(full).estimatedTokens - estimateTokens(plain).estimatedTokens });
      }
    }
    return { results, rows };
  } finally { await server.close(); }
}

const current = await measure(resolve('.'), allSystems);
for (const scenario of Object.keys(baselineHashes)) {
  const messages = current.results.get(scenario);
  const digest = createHash('sha256').update(JSON.stringify(messages)).digest('hex');
  assert.equal(digest, baselineHashes[scenario], scenario + ' 未绑定存档出站消息漂移');
}
if (process.argv[2]) {
  // Accept either pre-feature main or the first batch, whose original template requests are also comparable.
  const root = resolve(process.argv[2]);
  const firstBatch = existsSync(resolve(root, 'src/domain/systemFlow/templates.ts'));
  const baseline = await measure(root, firstBatch ? originalSystems : []);
  for (const [scenario, messages] of baseline.results)
    assert.ok(JSON.stringify(messages) === JSON.stringify(current.results.get(scenario)), scenario + ' 与基线消息有差异');
  log('与给定基线逐字比对通过，共 ' + baseline.results.size + ' 组完整出站消息。');
}
log(JSON.stringify(current.rows, null, 2));
