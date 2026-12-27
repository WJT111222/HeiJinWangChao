import { expect, it } from 'vitest';
import { adventureText, adventureReplacements } from '../prompts/adventureText';
import { adventureTextContracts, planningContracts } from './fixtures/adventureContracts';
import { readPromptResource } from '../prompts/loader';

for (const contract of adventureTextContracts) for (const id of contract.modules) {
  it(`${id}：${contract.from} 登记的原句须唯一命中`, async () => {
    const source = await readPromptResource(id);
    expect(source.split(contract.from)).toHaveLength(2);
    const transformed = adventureText(id, source);
    expect(transformed).toContain(contract.to);
    expect(transformed).not.toContain(contract.from);
  });
}

it('单个替换锚点变化时仍可装配其余模板', () => {
  const [first,second] = adventureTextContracts.filter(contract => contract.modules.includes('shared.entity_output'));
  expect(adventureText('shared.entity_output', '编辑后的原句。' + second.from)).toBe('编辑后的原句。' + second.to);
  expect(adventureText('shared.entity_output', first.from + first.from)).toBe(first.to + first.from);
});

const explicit = [...planningContracts, ...adventureTextContracts.slice(9, 12)];
for (const { modules, from, to } of explicit) for (const id of modules) {
  it(`${id}：冒险整稿与原转换逐字节相同，运行时不再依赖基础句`, async () => {
    const base = await readPromptResource(id);
    const previous = Buffer.from(base.replace(from, to));
    expect(adventureReplacements.some(row => row.modules.includes(id))).toBe(false);
    for (const text of [base, base.replace(from, ''), from + base]) {
      expect(Buffer.from(adventureText(id, text)).equals(previous)).toBe(true);
    }
  });
}

it('仅保留 A05、A06、A13 至 A15 的 5 个运行时绑定，普通场外不做变换', async () => {
  expect(adventureReplacements).toEqual([5, 6, 13, 14, 15].map(n => adventureTextContracts[n - 1]));
  expect(adventureReplacements.flatMap(c => c.modules)).toHaveLength(5);
  expect(adventureReplacements.flatMap(c => c.modules)).toEqual([
    'shared.04_state_authority', 'shared.entity_output', 'shared.01_agency', 'shared.entity_output', 'shared.04_state_authority',
  ]);
  expect(adventureReplacements.flatMap(c => c.modules).some(id => id.startsWith('stages.'))).toBe(false);
  const id = 'stages.regular.world';
  const base = await readPromptResource(id);
  expect(adventureText(id, base)).toBe(base);
  expect(adventureText(id, '独立内容')).toBe('独立内容');
});

it.each(['stages.opening.entities', 'stages.regular.entities', 'stages.opening.world'])(
  '%s 整稿与原先连续替换逐字节一致，不再依赖命中原句', async id => {
    const base = await readPromptResource(id);
    const rules = adventureTextContracts.filter(row => row.modules.includes(id));
    const previous = rules.reduce((text, { from, to }) => text.replace(from, to), base);
    for (const source of [base, '', base + base]) {
      expect(Buffer.from(adventureText(id, source)).equals(Buffer.from(previous))).toBe(true);
    }
    for (const rule of adventureTextContracts.filter(row => row.modules.some(key => key.startsWith('stages.')))) {
      expect(previous.split(rule.to).length - 1).toBe(rule.modules.includes(id) ? 1 : 0);
    }
  });
