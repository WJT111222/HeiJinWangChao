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

for (const { modules: [id], from, to } of planningContracts) {
  it(`${id}：冒险整稿与原转换逐字节相同，运行时不再依赖基础句`, async () => {
    const base = await readPromptResource(id);
    const previous = Buffer.from(base.replace(from, to));
    expect(adventureReplacements.some(row => row.modules.includes(id))).toBe(false);
    for (const text of [base, base.replace(from, ''), from + base]) {
      expect(Buffer.from(adventureText(id, text)).equals(previous)).toBe(true);
    }
  });
}
