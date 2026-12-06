import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { AiError } from '../services/ai/errors';
import { tavernEvents, tavernGeneration } from '../presets/tavern/events';
import source from '../presets/huluhulu/v1.2.0.json?raw';
import manifest from '../presets/huluhulu/manifest.json';
import { adaptHuluPreset } from '../presets/huluhulu/compat';
import { builtInPresets, resolveStoryPreset } from '../presets/library';
import { bindTavernPage, capturePresetRetryLease, enterTavernChat, invalidatePresetRetry, isPresetRetryLeaseCurrent, registerRuntimeSettings, runPresetAction, withTavernRequest, type StoryContext } from '../presets/tavern/hostState';
import { StoryReading } from '../ui/game/StoryReadingView';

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

it('自愈重试只属于原存档和原回合，离开、切档、取消后均不能转到当前页面', async () => {
  registerRuntimeSettings(() => false, () => {}, { function_calling: false, squash_system_messages: false }, () => {});
  const page = (saveId: string, turnId: string) => ({
    stage: 'story', state: { saveId }, draft: { turnId }, saveInstance: 'instance-1',
  }) as unknown as StoryContext;
  let current = page('save-a', 'turn-a');
  const calls: string[] = [];
  const unbind = bindTavernPage(() => current, () => {}, async command => { calls.push(command); });
  try {
    enterTavernChat('save-a', 'instance-1');
    const lease = await withTavernRequest(current, 'openai', 'normal', undefined, async () => capturePresetRetryLease());
    expect(isPresetRetryLeaseCurrent(lease)).toBe(true);
    await runPresetAction('/trigger', lease);
    expect(calls).toEqual(['/trigger']);
    current = page('save-b', 'turn-b');
    enterTavernChat('save-b', 'instance-1');
    expect(isPresetRetryLeaseCurrent(lease)).toBe(false);
    await runPresetAction('/trigger', lease);
    current = page('save-a', 'turn-a');
    enterTavernChat('save-a', 'instance-1');
    await runPresetAction('/trigger', lease);
    expect(calls).toEqual(['/trigger']);
    const fresh = await withTavernRequest(current, 'openai', 'normal', undefined, async () => capturePresetRetryLease());
    current = page('save-a', 'turn-next');
    expect(isPresetRetryLeaseCurrent(fresh)).toBe(false);
    current = page('save-a', 'turn-a');
    invalidatePresetRetry();
    await runPresetAction('/trigger', fresh);
    expect(calls).toEqual(['/trigger']);
  } finally { unbind(); }
});

it('呼噜正文标签仅按该段正文的预设归属显示', () => {
  const narrative = '开场。<thinking>提纲</thinking><scene_status>天气</scene_status><mini_theater>番外</mini_theater>';
  const reading = (presetId?: string) => renderToStaticMarkup(createElement(StoryReading, { narrative, protagonistName: '林舟', presetId }));
  const hulu = reading(manifest.id), other = reading('meowssiah'), native = reading();
  expect(hulu).toContain('hulu-scene-status');
  expect(hulu).toContain('hulu-mini-theater');
  expect(hulu).not.toContain('提纲');
  for (const html of [other, native]) {
    expect(html).not.toContain('hulu-scene-status');
    expect(html).toContain('&lt;thinking&gt;提纲&lt;/thinking&gt;');
    expect(html).toContain('&lt;scene_status&gt;天气&lt;/scene_status&gt;');
    expect(html).toContain('&lt;mini_theater&gt;番外&lt;/mini_theater&gt;');
  }
});
