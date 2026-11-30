import { expect, it } from 'vitest';
import { adventureText, adventureTextContracts } from '../prompts/adventureText';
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
