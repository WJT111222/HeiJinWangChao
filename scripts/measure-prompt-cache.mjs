import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import process from 'node:process';
import { log } from 'node:console';
import { createServer } from 'vite';
import { comparisonFixture, fixedEntityCandidate, fixedSceneCandidate } from './variable-comparison-fixture.mjs';

// Measure the actual native assembly against a checkout: node scripts/measure-prompt-cache.mjs [checkout].
// No provider requests are made. Prefixes include role and message separators; tokens are estimates.
const stages = ['story', 'variables', 'world'];
const samples = [
  { name: 'ordinary-1' }, { name: 'ordinary-2' },
  { name: 'moment', moment: true }, { name: 'after-moment' },
  { name: 'organizations', organizations: true },
  { name: 'scene-closure', closure: true },
];

function commonPrefix(left, right) {
  const length = Math.min(left.length, right.length);
  let end = 0;
  while (end < length && left.charCodeAt(end) === right.charCodeAt(end)) end++;
  // Avoid counting a lone high surrogate when two non-BMP characters share it.
  if (end > 0 && /[\uD800-\uDBFF]/u.test(left[end - 1])) end--;
  return right.slice(0, end);
}

function contentDigest(messages) {
  const context = {}, remaining = [];
  for (const { role, content } of messages) {
    if (content.startsWith('<GAME_CONTEXT>\n') && content.endsWith('\n</GAME_CONTEXT>')) {
      Object.assign(context, JSON.parse(content.slice('<GAME_CONTEXT>\n'.length, -'\n</GAME_CONTEXT>'.length)));
    } else remaining.push(JSON.stringify([role, content]));
  }
  return createHash('sha256').update(JSON.stringify([remaining.sort(), Object.keys(context).sort().map(key => [key, context[key]])])).digest('hex');
}

const server = await createServer({
  logLevel: 'error', root: resolve(process.argv[2] ?? '.'), server: { middlewareMode: true }, appType: 'custom',
});
try {
  const load = (path) => server.ssrLoadModule('/src/' + path + '.ts');
  const [{ composePrompt }, { defaultSettings }, { characterCount, estimateTokens },
    { selectVariableDomains }, { selectWorldDomains }, { projectTurn }, { historyState }] = await Promise.all([
    load('prompts/composer'), load('ui/settings/model'), load('prompts/statistics'),
    load('prompts/variableDomains'), load('prompts/worldDomains'), load('domain/turnProjection'), load('tests/fixtures/history'),
  ]);
  const settings = defaultSettings();
  const preceding = new Map(), rows = [];
  function offset(time, index) { return new Date(Date.parse(time) + index * 600_000).toISOString(); }
  for (const [index, sample] of samples.entries()) {
    const fixture = sample.organizations ? 'organizations' : sample.closure ? 'scene-closure' : 'ordinary';
    const { state, draft, scene } = await comparisonFixture(load, fixture);
    Object.assign(state, { worldClock: offset(state.worldClock, index), journal: historyState(index + 1).journal,
      revision: index + 1, turnNumber: index + 1 });
    draft.baseSaveRevision = state.revision;
    draft.turnId = 'cache-turn-' + (index + 1);
    for (const command of scene) if (command.type === 'SetWorldClock') command.worldClock = offset(command.worldClock, index);
    if (sample.closure) {
      const event = scene.find(command => command.type === 'SaveEvent').event;
      event.resolvedAt = offset(event.resolvedAt, index);
      event.sourceTurnIds = [state.journal[0].turnId, draft.turnId];
    }
    if (sample.moment) draft.momentPending = [{ kind: 'publish', id: 'cache-moment', text: '今日雨后见到了江边的晚霞。' }];
    for (const stage of stages) {
      if (stage === 'variables') fixedEntityCandidate(draft);
      if (stage === 'world') fixedSceneCandidate(draft, scene);
      const domains = stage === 'world' ? selectWorldDomains(projectTurn(state, draft), draft).domains
        : stage === 'variables' ? selectVariableDomains(state, draft, stage).domains : undefined;
      const { messages, modules } = await composePrompt({ stage, mode: draft.turnKind, state, draft, settings,
        userInput: draft.userInput, domains }, null);
      const request = messages.map(({ role, content }) => role + '\n' + content).join('\n');
      const previous = preceding.get(stage), prefix = previous ? commonPrefix(previous, request) : '';
      rows.push({ stage, sample: sample.name, domains, modules: modules.map(module => module.id),
        prefixChars: characterCount(prefix), totalChars: characterCount(request),
        prefixTokens: estimateTokens(prefix).estimatedTokens, totalTokens: estimateTokens(request).estimatedTokens,
        sharedCharRatio: characterCount(prefix) / characterCount(request),
        sharedTokenRatio: estimateTokens(prefix).estimatedTokens / estimateTokens(request).estimatedTokens,
        digest: contentDigest(messages) });
      preceding.set(stage, request);
    }
  }
  log(JSON.stringify(rows, null, 2));
} finally { await server.close(); }
