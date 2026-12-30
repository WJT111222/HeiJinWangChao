import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { historyForSending } from '../presets/history';
import { resolveStoryPreset, writingWitness } from '../presets/library';
import { assemblePreset, literaryEntry } from '../presets/messages';
import { applyPresetOverrides } from '../presets/package';
import { emptyOverride } from '../presets/peintureSettings';
import previous from '../presets/resources/peinture-1203-manifest.json';
import definition from '../presets/resources/peinture-1228-manifest.json';
import raw from '../presets/resources/peinture-1228.json?raw';
import { presetStreamTags } from '../presets/streaming';
import { presetHostAdapter } from '../presets/tavern/hostAdapters';
import { presetResponseText } from '../presets/tavern/responsePostprocess';
import { presetReadingPosition, presetReadingSections } from '../ui/game/presetPresentation';
import { defaultSettings } from '../ui/settings/model';

const materials = {
  user: '林舟', char: '店主', markers: {}, history: [{ role: 'user' as const, content: '测试行动' }],
};

it('1228 原件与版本记录一致，按 100001 顺序表还原全部开关，并保留扩展与挂接字段', async () => {
  expect(createHash('sha256').update(raw).digest('hex')).toBe(definition.sourceSha256);
  const source = JSON.parse(raw);
  const pack = await resolveStoryPreset({ definition });
  expect(pack.entries).toHaveLength(170);
  expect(pack.entries.map(({ identifier, enabled }) => ({ identifier, enabled }))).toEqual(source.prompt_order[0].order);
  expect(pack.entries.filter(row => row.enabled)).toHaveLength(93);
  expect(pack.sampling.temperature).toBe(0.98);
  expect(pack.data.extensions?.regex_scripts).toHaveLength(16);
  expect(pack.data.extensions?.SPreset).toEqual(source.extensions.SPreset);
  // attach_* defaults are still present on relative entries. Only position 2 would request attachment.
  const relative = pack.entries.filter(row => 'attach_role' in row);
  expect(relative).toHaveLength(3);
  for (const row of relative) {
    expect(row).toMatchObject({ attach_role: 'user', attach_index: 1, attach_side: 'end' });
    expect(literaryEntry(row)).toMatchObject({ kind: 'text', position: 0, role: 'system' });
  }
  expect(assemblePreset(pack, materials).unknownMacros).toEqual([]);
});

it('Agent 占位符缺省时不重复提交玩家行动，有值时保留角色、顺序和自定义前缀', async () => {
  const base = await resolveStoryPreset({ definition });
  const order = ['agentSystemPrompt', 'agentTask', 'chatHistory', 'agentResults'];
  const subset = applyPresetOverrides(base, { ...emptyOverride(base), entryOrder: order });
  expect(assemblePreset(subset, materials).messages).toEqual(materials.history);
  const prefixed = applyPresetOverrides(base, {
    ...emptyOverride(base), entryOrder: order, entries: { agentTask: { prefix: '来自{{user}}' } },
  });
  const markers = { agentSystemPrompt: '系统', agentTask: '任务', agentResults: '结果' };
  expect(assemblePreset(prefixed, { ...materials, markers }).messages).toEqual([
    { role: 'system', content: '系统' }, { role: 'user', content: '来自林舟' },
    { role: 'user', content: '任务' }, ...materials.history, { role: 'system', content: '结果' },
  ]);
});

it('1228 草稿、历史副本和回包按版本隔离，卸载 1203 不影响新版本', async () => {
  const prompts = defaultSettings().prompts;
  const witness = await writingWitness({ definition }, prompts);
  expect(witness.matches({ definition }, prompts)).toBe(true);
  expect(witness.matches({ definition: previous }, prompts)).toBe(false);
  const old = await resolveStoryPreset({ definition: previous });
  const current = await resolveStoryPreset({ definition });
  const host = presetHostAdapter(definition.id)!;
  const other = presetHostAdapter(previous.id)!;
  const realm = (tag: string) => ({ wave1203History: () => [{ role: 'user', content: tag }] }) as unknown as Window;
  const narrative = '甲<wave_mind>乙</wave_mind>丙';
  const reply = '<content>' + narrative + '</content><wave_summary>摘要</wave_summary>';
  try {
    other.ready(realm('旧'));
    host.ready(realm('新'));
    expect(historyForSending(materials.history, old)[0].content).toBe('旧');
    other.dispose();
    expect(historyForSending(materials.history, current)[0].content).toBe('新');
    expect(presetResponseText(definition.id, reply)).toBe('<正文>' + narrative + '</正文>\n<短期记忆>摘要</短期记忆>');
    expect(presetStreamTags(definition.id)?.body).toContain('content');
    expect(presetReadingSections(definition.id, narrative).map(p => p.kind)).toEqual(['text', 'special', 'text']);
    expect(presetReadingPosition(definition.id, narrative, 2)).toEqual({ paragraph: 1, index: 0 });
  } finally {
    other.dispose();
    host.dispose();
  }
  expect(historyForSending(materials.history, current)).toEqual(materials.history);
  expect(presetResponseText(definition.id, reply)).toBe(reply);
});
