import { expect, it } from 'vitest';
import { composePrompt, composeTextVariablesPrompt } from '../prompts/composer';
import { builtInPresets } from '../presets/library';
import { nativeDeliveryId } from '../presets/settings';
import { wireRequest } from '../services/ai/protocols';
import { channelSnapshot } from '../services/ai/snapshot';
import { CredentialVault } from '../services/ai/credentials';
import { newChannel } from '../services/ai/configuration';
import { SettingsSchema, defaultSettings, mergeSettingsChanges } from '../ui/settings/model';
import { talentMemoryInput, talentPromptInput } from './fixtures/talentPrompt';
import type { ComposeInput } from '../prompts/context';

const playerText = '  留白。\n\n把 {{var}} 当作字面文字。\n';
const packageFor = (id: string) => ({ definition: builtInPresets.find(definition => definition.id === id)! });
const store = { getItem: () => 'fixture-key', setItem: () => {}, removeItem: () => {} };
const vault = new CredentialVault(store, store);

function serialized(input: ComposeInput, messages: Awaited<ReturnType<typeof composePrompt>>['messages']) {
  const channel = newChannel('openai');
  return wireRequest(channelSnapshot(channel, vault, 'fixture-model', input.stage), messages, false).init.body;
}

it('旧设置以空值读取，字段合并保留未编辑的指令和原文', () => {
  const { playerInstructions: empty, ...legacy } = defaultSettings().prompts;
  expect(empty).toBe('');
  const parsed = SettingsSchema.parse({ ...defaultSettings(), prompts: legacy });
  expect(parsed.prompts.playerInstructions).toBe('');
  const latest = { ...parsed, prompts: { ...parsed.prompts, playerInstructions: playerText } };
  const edited = { ...parsed, prompts: { ...parsed.prompts, naturalProse: false } };
  expect(mergeSettingsChanges(parsed, edited, latest).prompts).toMatchObject({
    playerInstructions: playerText,
    naturalProse: false,
  });
  expect(SettingsSchema.parse(latest).prompts.playerInstructions).toBe(playerText);
});

for (const mode of ['opening', 'regular'] as const) {
  it.each(['exploration', 'adventure'] as const)('%s ' + mode + ' 原生只追加一条消息，删除后恢复旧出站', async kind => {
    const input = talentPromptInput('story', mode);
    input.state.playMode = kind === 'exploration' ? { kind } : { kind, cityWorldview: '一座虚构港城。' };
    const before = await composePrompt(input, null);
    input.settings.prompts.playerInstructions = playerText;
    const after = await composePrompt(input, null);
    expect(after.messages.slice(0, -1)).toEqual(before.messages);
    const outgoing = JSON.parse(serialized(input, after.messages) as string).messages;
    expect(outgoing.at(-1)).toEqual({ role: 'user', content:
      '【玩家长期指令】\n\n以下是玩家自行设定的长期正文创作要求，请优先遵循。' +
      '本回合明确提出的临时写作要求优先。\n\n' + playerText + '\n\n【玩家长期指令结束】' });
    input.settings.prompts.playerInstructions = '';
    expect(serialized(input, (await composePrompt(input, null)).messages)).toBe(serialized(input, before.messages));
  });
}

it.each(['entities', 'variables', 'world', 'memory'] as const)('%s 出站请求逐字相同', async stage => {
  const input = stage === 'memory' ? talentMemoryInput() : talentPromptInput(stage, 'regular');
  const compose = () => input.stage === 'variables' ? composeTextVariablesPrompt({ ...input, stage: 'variables' }) : composePrompt(input, null);
  const before = serialized(input, (await compose()).messages);
  input.settings.prompts.playerInstructions = playerText;
  expect(serialized(input, (await compose()).messages)).toBe(before);
});

it.each(['peinture-1118', 'peinture-1124', 'meowssiah', nativeDeliveryId] as const)('%s 组装出站前消息逐字相同', async id => {
  const input = talentPromptInput('story', 'regular');
  const selection = id === nativeDeliveryId ? nativeDeliveryId : packageFor(id);
  const before = await composePrompt(input, selection);
  input.settings.prompts.playerInstructions = playerText;
  const after = await composePrompt(input, selection);
  expect(JSON.stringify(after.messages)).toBe(JSON.stringify(before.messages));
  expect(after.preset).toEqual(before.preset);
});
