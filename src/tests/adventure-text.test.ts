import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { adventureText } from '../prompts/adventureText';
import { readPromptResource } from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';
import { adventureTextContracts } from './fixtures/adventureContracts';

const bindings = adventureTextContracts.flatMap(rule => rule.modules);
const ids = [...new Set(bindings)];

// Only the historical oracle accepts arbitrary input. Official selection now takes a whole version.
function historical(id: string, source: string) {
  return adventureTextContracts.filter(rule => rule.modules.includes(id))
    .reduce((text, { from, to }) => text.replace(from, to), source);
}

for (const contract of adventureTextContracts) for (const id of contract.modules) {
  it(`${id}：${contract.from} 登记的原句须唯一命中`, async () => {
    const source = await readPromptResource(id);
    expect(source.split(contract.from)).toHaveLength(2);
    const transformed = adventureText(id, source);
    expect(transformed).toContain(contract.to);
    expect(transformed).not.toContain(contract.from);
  });
}

it('同行单锚点变化或重复时保留历史算法证据，内部选择不再处理人工输入', async () => {
  const id = 'shared.entity_output';
  const [first, second] = adventureTextContracts.filter(rule => rule.modules.includes(id));
  const partial = '编辑后的原句。' + second.from;
  const repeated = first.from + first.from;
  expect(historical(id, partial)).toBe('编辑后的原句。' + second.to);
  expect(historical(id, repeated)).toBe(first.to + first.from);
  const official = historical(id, await readPromptResource(id));
  expect(adventureText(id, partial)).toBe(official);
  expect(adventureText(id, repeated)).toBe(official);
});

it.each(ids)('%s 整稿与原先连续替换逐字节一致，不再依赖命中原句', async id => {
  const base = await readPromptResource(id);
  const expected = historical(id, base);
  const inputs = [base, '', base + base];
  for (const rule of adventureTextContracts) {
    const active = rule.modules.includes(id);
    expect(expected.split(rule.to).length - 1, rule.to).toBe(active ? 1 : 0);
    if (active) inputs.push(base.replace(rule.from, ''), rule.from + base);
  }
  for (const source of inputs) {
    expect(Buffer.from(adventureText(id, source)).equals(Buffer.from(expected))).toBe(true);
  }
});

it('15 条规则、25 个绑定全部归入 20 份显式稿，普通场外和其他模块原样返回', async () => {
  expect(adventureTextContracts).toHaveLength(15);
  expect(bindings).toHaveLength(25);
  expect(ids).toHaveLength(20);
  expect(bindings.filter(id => id.startsWith('shared.'))).toEqual([
    'shared.04_state_authority', 'shared.entity_output', 'shared.01_agency', 'shared.entity_output', 'shared.04_state_authority',
  ]);
  const source = readFileSync('src/prompts/adventureText.ts', 'utf8');
  expect(source).not.toMatch(/TextContract|adventureReplacements|\.replace(?:All)?\s*\(/);
  expect(Object.keys(await import('../prompts/adventureText'))).toEqual(['adventureText']);
  const world = 'stages.regular.world';
  const base = await readPromptResource(world);
  expect(adventureText(world, base)).toBe(base);
  for (const id of [...promptManifest.modules.map(m => m.id), 'unknown']) {
    if (!ids.includes(id)) expect(adventureText(id, '独立内容')).toBe('独立内容');
  }
});
