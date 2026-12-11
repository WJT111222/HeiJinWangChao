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
  "opening/story": "88d97b369d704429d669b2dffca5865548df18ad30f978e88abe4f45545c9869",
  "opening/entities": "0a4fe7e386d9c3fb5ca1b375864895180d003e331be386c4ae79d5455468387c",
  "opening/variables": "3d13af4b997812906a94015c44bbecd9e3c979c60d75af3d5dadb2ead12679db",
  "opening/world": "90f97a82048886a504528db6a5fb3170e12560953a272eb23bf6ac9e8b9e078f",
  "regular/story": "89b3ba655b20dc0e835d51357afee7290c7742c1f08d88d595704345deb908e7",
  "regular/entities": "f6486680b79e110738b91547f967f20ec11e57237fc5ab0fe21f77f51c794666",
  "regular/variables": "7f7f1682dd57f6a0d808ee081946240f3eb460d9f28376db746d8c7c87394054",
  "regular/world": "e86ca8d1bc1d2afb21bec8cf52abf77a113fb70ba717de3a02346dbbdb41841d"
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
