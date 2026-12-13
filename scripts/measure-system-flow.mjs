import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { log } from 'node:console';
import { resolve } from 'node:path';
import process from 'node:process';
import { createServer } from 'vite';
import { priorPromptLayout } from '../src/tests/fixtures/priorPromptLayout.ts';

const stages = ['story', 'entities', 'variables', 'world'];
const modes = ['opening', 'regular'];
const key = (mode, stage) => mode + '/' + stage;
const characters = text => Array.from(text).length;
const content = messages => messages.map(m => m.content).join('\n');

// Message order, roles and body bytes remain pinned in the former wire layout.
// The saved-state version is part of the prompt fixture; all eight hashes pin that payload.
const baselineHashes = {
  "opening/story": "15c295ccdf766a88c7ed72cc6c0d6bf88748536f1ae215a9611b7c918c2d62f8",
  "opening/entities": "49da4599d110a69e892bbe415ff4787b18f495bc0e86e707dfb4a549fe3d3f37",
  "opening/variables": "60e7ee1bf5d50e20a4f371272ab6a736cbc758571dc2335975b631a1421b950a",
  "opening/world": "bd60ed7c7d76e4851b2a249e95d66d7d50f05c3dc86bcfac9bb33530b8a84846",
  "regular/story": "f92d0fc672e02273db3c953bb2afd841b82a8e16f51049c511a2b0c9505c6172",
  "regular/entities": "24dab46740969a8cfb12558d554c9f9d78a5263b9ff38b1296b53f72f63cf3ea",
  "regular/variables": "1210694735d2c432f8fa57f232c80d512fc82b6a81f2eff170c21dc33bc48923",
  "regular/world": "6af651bad49eb1874d6beade582f3029e14fc863f1aae1181f942ec79b3b4402"
};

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
      results.set(key(mode, stage), priorPromptLayout(prompt).messages);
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
        results.set(key(mode, stage) + '/' + id, priorPromptLayout(bound).messages);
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
