import { describe, expect, it, vi } from 'vitest';
import { definitionKnowledge, presetKnowledge } from '../assistant/definitions';
import { registerKnowledge } from '../assistant/registry';
import { createSearch } from '../assistant/search';
import { stageCommands } from '../domain/stageCommands';
import { registrations } from '../presets/registrations';
import { promptManifest } from '../prompts/manifest';
import { ProtocolSchema, routeDefaults } from '../services/ai/configuration';
import { aiErrorCodes } from '../services/ai/errors';

const byId = new Map(definitionKnowledge.map(item => [item.id, item]));

describe('助手的官方注册项', () => {
  it('从正式注册表发现新文学预设，不加载预设包和脚本', () => {
    const read = vi.fn(async () => 'PRIVATE-PACKAGE-TEXT');
    const scriptInputs = vi.fn();
    const items = [...registrations, {
      definition: { id: 'test-snow', title: '雪夜来信', author: '测试作者', version: 'v1', lockedOff: [] },
      read, scriptInputs,
    }];
    const { knowledge } = registerKnowledge([{ knowledge: presetKnowledge(items) }]);
    expect(knowledge.find(item => item.id === 'preset:test-snow')).toMatchObject({
      title: '雪夜来信', summary: expect.stringContaining('测试作者'),
      sources: ['src/presets/registrations.ts#registrations.test-snow'],
    });
    const search = createSearch(knowledge);
    expect(search('雪夜来信')[0]?.id).toBe('preset:test-snow');
    expect(search('test-snow')[0]?.title).toBe('雪夜来信');
    expect(read).not.toHaveBeenCalled();
    expect(scriptInputs).not.toHaveBeenCalled();
    expect(byId.has('preset:test-snow')).toBe(false);
  });

  it('各类注册项均可按 ID 定位，清单保持原有条件和内容标识', () => {
    expect(byId.size).toBe(definitionKnowledge.length);
    for (const item of definitionKnowledge) expect(item.summary.trim(), item.id).not.toBe('');
    for (const { definition } of registrations) expect(byId.get(`preset:${definition.id}`)?.title).toBe(definition.title);
    for (const item of promptManifest.modules) {
      const entry = byId.get(`prompt:${item.id}`);
      expect(entry?.summary).toContain(item.contentSha256);
      expect(entry?.sources).toContain(`prompts/${item.path}`);
      expect(entry?.conditions).toContain(item.activation);
      expect(!!entry?.historical).toBe(item.activation === 'never');
    }
  });

  it('跟随路由、渠道协议和错误码来自现有配置，不展开连接地址', () => {
    for (const code of aiErrorCodes) expect(byId.has(`error:${code}`)).toBe(true);
    for (const protocol of ProtocolSchema.options) {
      const entry = byId.get(`protocol:${protocol}`);
      expect(entry).toBeDefined();
      expect(JSON.stringify(entry)).not.toMatch(/https?:\/\//);
    }
    for (const route of ['story', ...Object.keys(routeDefaults)]) expect(byId.has(`route:${route}`)).toBe(true);
    expect(byId.get('route:diary')?.related).toContain('route:story');
    expect(byId.get('route:phoneGroup')?.related).toContain('route:phone');
    expect(byId.get('error:output_limit')?.summary).toContain('输出上限');
  });

  it('区分文本路径、世界命令、关系模式和绑定系统条件', () => {
    for (const type of new Set(Object.values(stageCommands).flat())) expect(byId.has(`command:${type}`)).toBe(true);
    expect(byId.get('command:ExchangeFunds')?.summary).toContain('push economy.exchanges');
    expect(byId.get('command:ApplyPureLoveChanges')?.conditions).not.toContain('harem / opening');
    expect(byId.get('command:ApplyPureLoveChanges')?.conditions).toContain('pureLove / regular');
    expect(byId.get('command:ApplyHaremBackground')?.conditions).not.toContain('world / pureLove');
    expect(byId.get('command:ApplyHaremBackground')?.conditions).toContain('world / harem');
    expect(byId.get('command:RecordHistory')?.conditions).toContain('历史记录目录启用，包括场外可在本批结案的情形');
    expect(byId.get('command:SeedTopic')?.conditions).toContain('普通回合且非历史视角');
    expect(byId.get('command:PublishMoment')?.conditions).toContain('朋友圈启用且非历史视角');
    expect(byId.get('command:AdjustSystemStat')?.summary).toContain('set system.adjustStat');
  });
});
