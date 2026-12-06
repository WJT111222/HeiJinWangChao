import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { AiError } from '../services/ai/errors';
import { tavernEvents, tavernGeneration } from '../presets/tavern/events';
import source from '../presets/huluhulu/v1.2.0.json?raw';
import manifest from '../presets/huluhulu/manifest.json';
import { adaptHuluPreset } from '../presets/huluhulu/compat';
import { builtInPresets, resolveStoryPreset } from '../presets/library';

it('内置资源完整保留原预设的条目、顺序、正则和脚本', async () => {
  expect(createHash('sha256').update(source).digest('hex')).toBe(manifest.sourceSha256);
  expect(builtInPresets.find(item => item.id === manifest.id)).toBeDefined();
  const original = JSON.parse(source);
  expect(original.prompts).toHaveLength(71);
  expect(original.prompt_order[0].order).toHaveLength(71);
  expect(original.extensions.regex_scripts).toHaveLength(5);
  expect(original.extensions.tavern_helper.scripts).toHaveLength(1);
  const preset = await resolveStoryPreset({ definition: manifest });
  expect(preset.entries).toHaveLength(71);
  expect(preset.scripts.filter(script => script.enabled)).toHaveLength(1);
  expect(preset.entries.filter(entry => entry.identifier.startsWith('slot-'))).toHaveLength(9);
  expect(preset.data.prompt_order[0].order.map((row: { identifier: string }) => row.identifier))
    .toEqual(original.prompt_order[0].order.map((row: { identifier: string }) => row.identifier));
  expect(preset.entries.map(entry => entry.identifier))
    .toEqual(original.prompt_order[0].order.map((row: { identifier: string }) => row.identifier));
});

it('兼容脚本只替换宿主接口，缺失指定版本片段时拒绝静默迁移', () => {
  const original = JSON.parse(source);
  const adapted = JSON.parse(adaptHuluPreset(source));
  const before = original.extensions.tavern_helper.scripts[0].content as string;
  const after = adapted.extensions.tavern_helper.scripts[0].content as string;
  expect(after).toContain('globalThis.huluhuluFetch');
  expect(after).toContain('globalThis.huluhuluPostprocess');
  expect(after).toContain('eventData.dryRun) { stripRoutingTags');
  expect(after).not.toBe(before);
  adapted.extensions.tavern_helper.scripts[0].content = before;
  expect(adaptHuluPreset(JSON.stringify(adapted))).toBeTruthy();
  original.extensions.tavern_helper.scripts[0].content = 'unrecognized script';
  expect(() => adaptHuluPreset(JSON.stringify(original))).toThrow('版本不匹配');
});

it('生成结束事件区分已接受正文和供应商限流，供自愈脚本判断是否重试', async () => {
  const ended: Array<{ accepted: boolean | undefined; status?: number }> = [];
  const listener = tavernEvents.on('generation_ended', (_count, accepted, diagnostic) => {
    ended.push({ accepted, status: diagnostic?.status });
  });
  try {
    await expect(tavernGeneration('normal', undefined, false, 0, async () => '正文')).resolves.toBe('正文');
    await expect(tavernGeneration('normal', undefined, false, 0, async () => {
      throw new AiError('rate_limit', 429);
    })).rejects.toMatchObject({ status: 429 });
    expect(ended).toEqual([{ accepted: true, status: undefined }, { accepted: false, status: 429 }]);
  } finally { listener.stop(); }
});
