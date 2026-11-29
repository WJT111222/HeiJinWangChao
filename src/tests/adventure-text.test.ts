import { expect, it } from 'vitest';
import { adventureText, adventureTextContracts } from '../prompts/adventureText';
import { readPromptResource } from '../prompts/loader';

for (const contract of adventureTextContracts) for (const id of contract.modules) {
  it(`${id}：${contract.from} 须唯一命中；编辑或重复后可检测`, async () => {
    const source = await readPromptResource(id);
    expect(source.split(contract.from)).toHaveLength(2);
    const transformed = adventureText(id, source);
    expect(transformed).toContain(contract.to);
    expect(transformed).not.toContain(contract.from);
    expect(() => adventureText(id, source.replace(contract.from, '条款已编辑'))).toThrow(id);
    expect(() => adventureText(id, source + contract.from)).toThrow(id);
  });
}
