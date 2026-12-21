import { expect, it } from 'vitest';
import { z } from 'zod';
import { registerKnowledge } from '../assistant/registry';
import { schemaEntries, schemaKnowledge } from '../assistant/schema';
import { createSearch } from '../assistant/search';
import { SaveShape } from '../domain/state';
import { settingsGroups } from '../ui/settings/settingsPages';

const byId = new Map(schemaKnowledge.map(entry => [entry.id, entry]));

it('保留全部存档根、联合分支和可选账户键，不把旧余额路径当作现行变量', () => {
  expect(byId.size).toBe(schemaKnowledge.length);
  for (const root of Object.keys(SaveShape)) expect(byId.has('variable:/' + root)).toBe(true);
  expect(byId.has('variable:/economy/cash')).toBe(false);
  expect(byId.get('variable:/economy/balances/*/cash')).toMatchObject({
    domain: 'variable-economy', title: '现金（最小单位）',
    summary: expect.stringMatching(/经济.*integer.*null.*可省略/),
    sources: expect.arrayContaining(['src/domain/state.ts#GameStateFieldsSchema', 'src/ui/settings/variableSections.ts#labels']),
  });
  expect(byId.has('variable:/economy/balances/*/onlineBalance')).toBe(true);
  expect(byId.get('variable:/npc/*/kind')?.summary).toMatch(/ordinary.*special/);
  expect(byId.has('variable:/npc/*/relationshipNetwork/*/npcId')).toBe(true);
  expect(byId.get('currency:JPY')?.summary).toContain('小数位数为 0');
  expect(byId.get('currency:KWD')?.summary).toContain('1000 个最小单位');
  expect(byId.get('currency:TWD')?.conditions).toEqual([expect.stringContaining('台湾开局')]);
});

it('设置组、变换前字段、菜单和注册来源可追溯', () => {
  for (const [group, pages] of settingsGroups) {
    for (const [id, , title] of pages)
      expect(byId.get('page:' + id)).toMatchObject({ title, summary: expect.stringContaining(group) });
  }
  expect(byId.get('setting:runtime.timeoutSeconds')?.summary).toMatch(/≥ 1.*≤ 3600.*初始值 120/);
  expect(byId.get('setting:ai.channels.*.parameters.maxOutputTokens')?.sources)
    .toContain('src/services/ai/configuration.ts#AiConfigSchema');
  expect(byId.get('setting:ai.routes.diary.mode')?.summary).toMatch(/follow-story.*independent/);
});

it('只新增测试定义即可注册变量、可选设置和来源，提取不执行变换或复制自由文本默认值', () => {
  const schema = z.strictObject({
    harbor: z.record(z.string(), z.strictObject({
      'berth/slot': z.number().meta({ title: '港口泊位', description: '停船位' }),
    })),
  });
  const settings = z.strictObject({
    tides: z.strictObject({ forecast: z.enum(['short', 'long']).optional(), note: z.string() })
      .transform(() => { throw new Error('不得执行设置变换'); }),
  });
  const { knowledge } = registerKnowledge([
    { knowledge: schemaEntries({ kind: 'variable', schema, source: 'fixture.ts#harbor' }) },
    { knowledge: schemaEntries({
      kind: 'setting', schema: settings, source: 'fixture.ts#tides',
      defaults: { source: 'fixture.ts#defaults', values: { tides: { note: 'private-test-value' } } },
    }) },
  ]);
  expect(knowledge).toContainEqual(expect.objectContaining({
    id: 'variable:/harbor/*/berth~1slot', title: '港口泊位', aliases: ['停船位'], sources: ['fixture.ts#harbor'],
  }));
  expect(knowledge).toContainEqual(expect.objectContaining({
    id: 'setting:tides.forecast', summary: expect.stringMatching(/short.*long.*可省略/), sources: ['fixture.ts#tides'],
  }));
  expect(JSON.stringify(knowledge)).not.toContain('private-test-value');
  const search = createSearch(knowledge);
  expect(search('停船位')[0]?.id).toBe('variable:/harbor/*/berth~1slot');
  expect(search('/harbor/pier_1/berth~1slot')[0]?.title).toBe('港口泊位');
  expect(search('tides.forecast')[0]?.id).toBe('setting:tides.forecast');
  expect(byId.has('setting:tides.forecast')).toBe(false);
});
