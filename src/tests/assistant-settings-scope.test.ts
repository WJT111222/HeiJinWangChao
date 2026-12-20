import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { permitsSetting } from '../assistant/settingsScope';
import { aiConfigKey, defaultAiConfig, newChannel } from '../services/ai/configuration';
import { defaultSettings } from '../ui/settings/model';

const settings = defaultSettings();
beforeEach(() => {
  const config = defaultAiConfig();
  config.channels = [{ ...newChannel(), id: 'narrator', name: '主线渠道', defaultModel: 'story-v2' },
    { ...newChannel(), id: 'helper', name: '顾问专线', defaultModel: 'next-assistant' }];
  config.routes.story = { channelId: 'narrator', modelId: '' };
  config.routes.assistant = { mode: 'independent', channelId: 'helper', modelId: '' };
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === aiConfigKey ? JSON.stringify(config) : null });
});
afterEach(() => { vi.unstubAllGlobals(); });

const preferences = (text: string, patch: object) => permitsSetting('settings_update', { ...patch }, text, settings);
const routes = (text: string, patch: object) => permitsSetting('model_route_set', { ...patch }, text, settings);
const channel = (text: string, patch: object) => permitsSetting('channel_parameters_set', { ...patch }, text, settings);

it('将委托限制在指定叶字段，不能借超时改重试、借人称改长期要求', () => {
  const text = '把生成超时改到300秒，写作设置改为第一人称';
  const patch = { runtime: { timeoutSeconds: 300 }, prompts: { perspective: 'first' } };
  expect(preferences(text, patch)).toBe(true);
  expect(preferences(text, { ...patch, runtime: { ...patch.runtime, failureAutoRetry: true } })).toBe(false);
  expect(preferences(text, { ...patch, prompts: { ...patch.prompts, playerInstructions: '擅自新增' } })).toBe(false);
  expect(preferences(text, { runtime: { streamIdleSeconds: 300 } })).toBe(false);
  expect(preferences('调大流式总时限', { runtime: { streamTotalSeconds: 600 } })).toBe(true);
  expect(preferences('调大流式总时限', { runtime: { timeoutSeconds: 600 } })).toBe(false);
  expect(preferences('调大正文流式总时限', { runtime: { streamStory: false } })).toBe(false);
  expect(preferences('调大超时上限', { prompts: { maxNarrativeChars: 3000 } })).toBe(false);
  expect(preferences('关掉正文流式', { runtime: { streamStory: false } })).toBe(true);
  expect(preferences('关掉正文流式', { runtime: { streamEntities: true } })).toBe(false);
});

it('可直接委托写作偏好及指定路径，独立分组或记忆层级不可借机改动', () => {
  expect(preferences('优化写作设置', { prompts: { naturalProse: false, style: 'noir', minNarrativeChars: 2100 } })).toBe(true);
  expect(preferences('把正文篇幅设为2000到3000字', { prompts: { minNarrativeChars: 2000, maxNarrativeChars: 3000 } })).toBe(true);
  expect(preferences('最低字数改成1200', { prompts: { maxNarrativeChars: 3000 } })).toBe(false);
  expect(preferences('关闭日间模式', { display: { appearance: 'system' } })).toBe(true);
  expect(preferences('把小剧场改成第一人称', { theater: { perspective: 'first' } })).toBe(true);
  expect(preferences('把小剧场改成第一人称', { prompts: { perspective: 'first' } })).toBe(false);
  expect(preferences('设置 memory.summaries.short.batchSize', { memory: { summaries: { short: { batchSize: 15 } } } })).toBe(true);
  const text = '修改NPC短期记忆每批整理数量';
  expect(preferences(text, { memory: { summaries: { npc: { batchSize: 12 } } } })).toBe(true);
  expect(preferences(text, { memory: { summaries: { short: { batchSize: 12 } } } })).toBe(false);
  expect(preferences(text, { memory: { summaries: { npc: { threshold: 33 } } } })).toBe(false);
});

it('跟随来源不是可改目标，助手模型与正文分配不可互相替代', () => {
  const text = '请让助手模型改为跟随正文模型';
  expect(routes(text, { stage: 'assistant', follow: true })).toBe(true);
  expect(routes(text, { stage: 'story', modelId: 'wrong' })).toBe(false);
  expect(routes(text, { stage: 'assistant', channelId: 'narrator', modelId: 'wrong' })).toBe(false);
  expect(routes('取消助手模型跟随正文', { stage: 'assistant', follow: false })).toBe(true);
  expect(routes('调整群聊模型', { stage: 'phoneGroup', modelId: 'other' })).toBe(true);
  expect(routes('调整群聊模型', { stage: 'phone', modelId: 'other' })).toBe(false);
});

it('调整当前渠道模型、换指定渠道、整体优化的权限分别匹配', () => {
  const text = '并把助手模型改为当前渠道的 next-assistant';
  expect(routes(text, { stage: 'assistant', channelId: 'helper', modelId: 'next-assistant' })).toBe(true);
  expect(routes(text, { stage: 'assistant', channelId: 'narrator', modelId: 'next-assistant' })).toBe(false);
  expect(routes('把正文模型切换到顾问专线', { stage: 'story', channelId: 'helper' })).toBe(true);
  expect(routes('把正文模型切换到顾问专线', { stage: 'story', channelId: 'narrator' })).toBe(false);
  expect(routes('优化全部任务的模型分配', { stage: 'variables', modelId: 'balanced' })).toBe(true);
});

it('多渠道分别授权每个参数，不能把第二个子句的参数借到第一个渠道', () => {
  const text = '把正文渠道温度调低，把顾问专线输出上限调到8192';
  expect(channel(text, { channelId: 'narrator', temperature: 0.5 })).toBe(true);
  expect(channel(text, { channelId: 'helper', maxOutputTokens: 8192 })).toBe(true);
  expect(channel(text, { channelId: 'narrator', temperature: 0.5, maxOutputTokens: 8192 })).toBe(false);
  expect(channel(text, { channelId: 'helper', temperature: 0.5 })).toBe(false);
  expect(channel('优化所有渠道的采样参数', { channelId: 'helper', temperature: 0.4, maxOutputTokens: null })).toBe(true);
});

it('明确路径和长期要求的目标不扩展到别的字段或层级', () => {
  const path = '设置 memory.summaries.short.batchSize';
  expect(preferences(path, { memory: { summaries: { medium: { batchSize: 15 } } } })).toBe(false);
  expect(preferences(path, { memory: { immediateWindowSize: 20 } })).toBe(false);
  const instruction = '将长期要求设为第一人称并使用自然行文';
  expect(preferences(instruction, { prompts: { playerInstructions: '第一人称并使用自然行文' } })).toBe(true);
  expect(preferences(instruction, { prompts: { perspective: 'first', naturalProse: false } })).toBe(false);
});

it('明确模型 ID 不能被替换成其他 ID 或改为跟随，模型命名不等于授权另一个阶段', () => {
  const text = '把助手模型改为当前渠道的 next-assistant';
  expect(routes(text, { stage: 'assistant', modelId: 'other' })).toBe(false);
  expect(routes(text, { stage: 'assistant', follow: true })).toBe(false);
  expect(routes('把正文模型改为 assistant', { stage: 'assistant', modelId: 'assistant' })).toBe(false);
  expect(routes('把正文模型改为 assistant', { stage: 'story', modelId: 'assistant' })).toBe(true);
});
