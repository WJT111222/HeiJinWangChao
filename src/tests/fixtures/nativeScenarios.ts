import assert from 'node:assert/strict';
import { emptyPureLove } from '../../domain/pureLove/schema';
import { initializeSystem, createSystemConfig } from '../../domain/systemFlow/templates';
import { adventureTextContracts } from '../../prompts/adventureText';
import { readPromptResource } from '../../prompts/loader';
import { movePromptOrder, savePromptOrder } from '../../prompts/order';
import { parsePromptScheme, promptOverrides, promptOverridesKey, savePromptOverrides } from '../../prompts/overrides';
import { ProtocolSchema } from '../../services/ai/configuration';
import { loadMainWorldview } from '../../services/worldbook/mainWorldview';
import { defaultSettings } from '../../ui/settings/model';
import { nativeExtensions, prepareStage, type NativeScenario } from './nativeExtensions';
import { organizationDomainFixture } from './organizationDomainScenarios';

export const stages = ['story', 'entities', 'variables', 'world'] as const;
export const boundIds = [...new Set(adventureTextContracts.flatMap(rule => rule.modules))];

export function syntheticStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

async function playerSamples(source: NativeScenario[]) {
  const originals = Object.fromEntries(await Promise.all(boundIds.map(async id => [id, await readPromptResource(id)])));
  const equal = source.filter(s => s.name.startsWith('core/adventure/') && s.name.endsWith('/openai')
    && s.name.includes('/v2/')).map(s => ({
      ...s, name: s.name.replace('core/', 'equal/'), setup: () => savePromptOverrides(originals),
    }));

  const id = 'stages.regular.story';
  const original = await readPromptResource(id);
  const output = 'shared.06_story_output';
  const outputText = await readPromptResource(output);
  const modified = { [id]: original + '\n  留白「桥」  \n' };
  const npc = 'variableGroups.npc_ordinary.update';
  const npcText = await readPromptResource(npc);
  const setup = {
    equal: () => savePromptOverrides({ [id]: original }),
    equalOutput: () => savePromptOverrides({ [output]: outputText }),
    changed: () => savePromptOverrides(modified),
    empty: () => savePromptOverrides({ 'identity.fusheng': '' }),
    restore: () => {
      savePromptOverrides(modified);
      assert.equal(promptOverrides()[id], modified[id]);
      savePromptOverrides({});
    },
    reorder: () => savePromptOrder(localStorage, movePromptOrder({}, 'writing.no_control', 'writing.real_world')),
    placeholder: () => savePromptOverrides({ [id]: '  {{playerName}}，保留 {{external}} 和 {{constructor}}。\n' }),
    reload: () => {
      savePromptOverrides(modified);
      const exported = JSON.stringify({ overrides: promptOverrides() }, null, 2) + '\n';
      savePromptOverrides({});
      savePromptOverrides({ ...promptOverrides(), ...parsePromptScheme(JSON.parse(exported)) });
      const stored = localStorage.getItem(promptOverridesKey)!;
      localStorage.removeItem(promptOverridesKey);
      assert.deepEqual(promptOverrides(), {});
      localStorage.setItem(promptOverridesKey, stored);
      assert.deepEqual(promptOverrides(), modified);
    },
    legacy: () => localStorage.setItem(promptOverridesKey, JSON.stringify({
      overrides: { [id]: '旧版方案保留 {{playerName}} 和 {{oldVariable}}。', 'old.removed': '旧版未识别项' },
    })),
    love: () => savePromptOverrides({ [npc]: npcText + '\n保留玩家附注。' }),
    template: () => savePromptOverrides(modified),
  };
  return [...equal, ...Object.entries(setup).map(([label, setup]) => {
    const stage = label === 'love' ? 'entities' : 'story';
    const base = source.find(s => s.name === `core/exploration/regular/v2/${stage}/openai`)!;
    const input = structuredClone(base.input);
    if (label === 'love') {
      input.state.relationshipMode = 'pureLove';
      input.state.pureLove = emptyPureLove();
    }
    if (label === 'template') input.state.system = initializeSystem(createSystemConfig('faction'));
    return { ...base, name: `player/${label}`, input, setup };
  })];
}

export type Sample = NativeScenario & { setup?: () => void };
export async function nativeSamples(): Promise<Sample[]> {
  const source: NativeScenario[] = [];
  const views = { v2: await loadMainWorldview('v2'), v3: await loadMainWorldview('v3') };
  for (const kind of ['exploration', 'adventure'] as const) {
    for (const turns of [0, 3, 4]) {
      if (turns === 4 && kind !== 'exploration') continue;
      const fixture = organizationDomainFixture(kind, turns, [], []);
      const settings = defaultSettings();
      for (const edition of ['v2', 'v3'] as const) {
        if (turns === 4 && edition !== 'v2') continue;
        for (const stage of stages) {
          const draft = prepareStage(stage, fixture, settings);
          const input = { state: fixture.state, stage, settings, draft, worldview: views[edition],
            mode: draft.turnKind, userInput: stage === 'world' ? '' : draft.userInput };
          for (const protocol of ProtocolSchema.options) {
            const group = turns === 4 ? 'adjacent' : 'core';
            const name = [group, kind, draft.turnKind, edition, stage, protocol].join('/');
            source.push({ name, input, stage, protocol });
            if (turns === 3 && kind === 'exploration' && edition === 'v2' && stage === 'story')
              source.push({ name: 'stream/' + protocol, input, stage, protocol, options: { stream: true } });
          }
        }
      }
    }
  }
  const samples = [...source, ...await playerSamples(source), ...await nativeExtensions()];
  assert.equal(new Set(samples.map(s => s.name)).size, samples.length);
  return samples;
}
