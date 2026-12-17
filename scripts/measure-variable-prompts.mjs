import { createServer } from 'vite';
import { resolve } from 'node:path';
import process from 'node:process';
import { log, warn } from 'node:console';
import { comparisonFixture, fixedEntityCandidate, fixedSceneCandidate } from './variable-comparison-fixture.mjs';

const server = await createServer({logLevel:'error', root: resolve(process.argv[2] || '.'), server: { middlewareMode: true }, appType: 'custom' });
let exceeded = false;
try {
  const load = path => server.ssrLoadModule('/src/' + path + '.ts');
  const [{ composePrompt }, { defaultSettings }, { estimateTokens }, { promptManifest }, { selectVariableDomains },
    { selectWorldDomains }, { projectTurn }] = await Promise.all([load('prompts/composer'), load('ui/settings/model'),
    load('prompts/statistics'), load('prompts/manifest'), load('prompts/variableDomains'), load('prompts/worldDomains'), load('domain/turnProjection')]);
  const { contextMessage } = await load('prompts/contextMessage');
  const settings = defaultSettings(), rows = [];
  const scenarios = ['ordinary', 'scene-closure', 'historical', 'opening', 'organizations', 'opening-organizations', 'phone-inbox', 'private-chat', 'group-chat', 'organizations-moments'];
  const adventureScenarios = new Map([
    ['adventure-ordinary', 'ordinary'],
    ['adventure-organizations-moments', 'organizations-moments'],
    ['adventure-opening-organizations', 'opening-organizations'],
  ]);
  const { emptyPureLove } = await load('domain/pureLove/schema');
  for (const relationship of ['harem', 'pureLove']) for (const scenario of [...scenarios, ...adventureScenarios.keys()]) {
    const fixture = adventureScenarios.get(scenario) ?? scenario;
    const { state, draft, scene } = await comparisonFixture(load, fixture);
    // Keep legacy fixtures byte-for-byte unchanged, then run the same gate for pure love.
    if (relationship === 'pureLove') Object.assign(state, { relationshipMode: relationship, pureLove: emptyPureLove() });
    if (adventureScenarios.has(scenario)) {
      state.playMode = { kind: 'adventure', cityWorldview: '旧港的港务局负责码头修缮。',
        ...(draft.turnKind === 'opening' ? { initialScale: { government: 1, business: 1 } } : {}) };
    }
    if (fixture === 'organizations-moments')
      draft.momentPending = [{ kind: 'publish', id: 'compare-moment', text: '今日雨后见到了江边的晚霞。' }];
    const stages = 'useEntityStage' in draft ? ['entities', 'variables', 'world'] : ['variables', 'world'];
    for (const stage of stages) {
      if (stage === 'variables') fixedEntityCandidate(draft);
      if (stage === 'world') fixedSceneCandidate(draft, scene);
      const { domains } = stage === 'world' ? selectWorldDomains(projectTurn(state, draft), draft) : selectVariableDomains(state, draft, stage);
      const { messages, context, modules, messageSources } = await composePrompt({ stage, mode: draft.turnKind, state, draft, settings, userInput: draft.userInput, domains });
      const special = modules.flatMap(record => {
        const category = promptManifest.modules.find(module => module.id === record.id).category;
        const index = messageSources.findIndex(ids => ids.includes(record.id));
        return (['stage', 'output', 'variable_group'].includes(category) || record.id.startsWith('adventure.') || record.id === 'shared.moment_actions') ? [messages[index].content] : [];
      });
      const catalog = contextMessage(context.TEXT_COMMAND_CATALOG ?? context.COMMAND_CATALOG);
      const wireCatalog = catalog.slice(catalog.indexOf('\n') + 1, catalog.lastIndexOf('\n'));
      const chatRules = [context.PHONE_CHAT?.rule, context.PHONE_CHAT?.groupRule, context.PHONE_CHAT_TIME?.rule, context.PHONE_CHAT_FOLLOWUP?.rule].filter(Boolean);
      const adventureRules = [context.CITY_INITIAL_SCALE?.counting, context.CITY_INITIAL_SCALE?.policy, context.CITY_TIME_BASIS?.policy].filter(Boolean);
      const dedicated = [...special, wireCatalog, ...chatRules, ...adventureRules, ...(context.PHONE_INBOX?.rule ? [context.PHONE_INBOX.rule] : []), ...(context.PHONE_STORY?.rule ? [context.PHONE_STORY.rule] : []), messages.at(-1).content].join('\n');
      const all = messages.map(message => message.content).join('\n');
      rows.push({ scenario, stage, relationship, dedicatedChars: Array.from(dedicated).length, dedicatedTokenEstimate: estimateTokens(dedicated).estimatedTokens,
        totalChars: Array.from(all).length, totalTokenEstimate: estimateTokens(all).estimatedTokens });
    }
    if (stages.length === 3) {
      const sizes = rows.filter(row => row.scenario === scenario && row.relationship === relationship).map(row => row.dedicatedChars);
      exceeded ||= Math.max(...sizes) > 60_000;
      if (Math.max(...sizes) > Math.min(...sizes) * 1.2) warn(relationship + '/' + scenario + ' 三段专属字数差异超过 20%');
    }
  }
  log(JSON.stringify(rows, null, 2));
} finally { await server.close(); }
if (exceeded) process.exitCode = 1;
