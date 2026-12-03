import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import process from 'node:process';
import { log } from 'node:console';
import { createServer } from 'vite';
import { comparisonFixture, fixedEntityCandidate, fixedSceneCandidate } from './variable-comparison-fixture.mjs';

// Measure the actual native assembly against a checkout: node scripts/measure-prompt-cache.mjs [checkout].
// No provider requests are made. Prefixes include role and message separators; tokens are estimates.
const stages = ['story', 'entities', 'variables', 'world'];
const protocols = ['openai', 'deepseek', 'gemini', 'anthropic'];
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
    const envelope = content.match(/^<(GAME_CONTEXT|STABLE_GAME_CONTEXT)>\n([\s\S]+)\n<\/\1>$/);
    if (envelope) {
      Object.assign(context, JSON.parse(envelope[2]));
    } else remaining.push(JSON.stringify([role, content]));
  }
  return createHash('sha256').update(JSON.stringify([remaining.sort(), Object.keys(context).sort().map(key => [key, context[key]])])).digest('hex');
}

function claudeBreakpoints(body, count) {
  const marks = [];
  let characters = 0;
  function blocks(location, content) {
    if (typeof content === 'string') characters += count(content);
    else for (const block of content) {
      characters += count(block.text);
      if (block.cache_control) marks.push({ location, characters });
    }
  }
  blocks('system', body.system);
  for (const [index, message] of body.messages.entries()) blocks('message-' + index, message.content);
  return marks;
}

const server = await createServer({
  logLevel: 'error', root: resolve(process.argv[2] ?? '.'), server: { middlewareMode: true }, appType: 'custom',
});
try {
  const load = (path) => server.ssrLoadModule('/src/' + path + '.ts');
  const [{ composePrompt }, { defaultSettings }, { characterCount, estimateTokens },
    { selectVariableDomains }, { selectWorldDomains }, { projectTurn }, { historyState },
    { wireRequest }, { payloadMessages }, { channelSnapshot }, { newChannel }, { CredentialVault }] = await Promise.all([
    load('prompts/composer'), load('ui/settings/model'), load('prompts/statistics'),
    load('prompts/variableDomains'), load('prompts/worldDomains'), load('domain/turnProjection'), load('tests/fixtures/history'),
    load('services/ai/protocols'), load('services/ai/inspection'), load('services/ai/snapshot'),
    load('services/ai/configuration'), load('services/ai/credentials'),
  ]);
  const settings = defaultSettings();
  const preceding = new Map(), rows = [];
  const data = new Map();
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  const vault = new CredentialVault(storage, storage);
  const channels = protocols.map(protocol => {
    const channel = newChannel(protocol);
    vault.set(channel.id, 'fixture-cache-key');
    return channel;
  });
  function measure(key, messages, includeRoles = true) {
    const request = messages.map(({ role, content }) => includeRoles ? role + '\n' + content : content).join('\n');
    const previous = preceding.get(key), prefix = previous ? commonPrefix(previous, request) : '';
    preceding.set(key, request);
    const prefixChars = characterCount(prefix), totalChars = characterCount(request);
    const prefixTokens = estimateTokens(prefix).estimatedTokens, totalTokens = estimateTokens(request).estimatedTokens;
    return { prefixChars, totalChars, prefixTokens, totalTokens,
      sharedCharRatio: prefixChars / totalChars, sharedTokenRatio: prefixTokens / totalTokens };
  }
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
        : stage === 'story' ? undefined : selectVariableDomains(state, draft, stage).domains;
      const { messages, modules } = await composePrompt({ stage, mode: draft.turnKind, state, draft, settings,
        userInput: draft.userInput, domains }, null);
      const wire = Object.fromEntries(channels.map(channel => {
        const { protocol } = channel;
        const snapshot = channelSnapshot(channel, vault, 'cache-fixture', stage);
        const body = JSON.parse(wireRequest(snapshot, messages, false).init.body);
        return [protocol, {
          ...measure(stage + '/' + protocol, payloadMessages(body, protocol)),
          ...(protocol === 'anthropic' ? { cacheBreakpoints: claudeBreakpoints(body, characterCount) } : {}),
        }];
      }));
      rows.push({ stage, sample: sample.name, domains, modules: modules.map(module => module.id),
        ...measure(stage, messages), text: measure(stage + '/text', messages, false), wire, digest: contentDigest(messages) });
    }
  }
  log(JSON.stringify(rows, null, 2));
} finally { await server.close(); }
