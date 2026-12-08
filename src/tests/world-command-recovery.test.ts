import { expect, it, vi } from 'vitest';
import { presentFailureDiagnostic, safeFailureDiagnostic, diagnosticSampleBudget } from '../services/ai/failureDiagnostic';
import { parsePartialWorld } from '../services/validation/partialOutputs';
import { readWorldResponse } from '../services/validation/worldResponse';
import { issue194 } from './fixtures/issue194';
import { emptyWorldResponse, geminiWorldResponse } from './fixtures/worldCommandRecovery';

const payload = JSON.stringify(emptyWorldResponse);
const beforeCommands = '<thinking>场外结算</thinking><说明>本轮没有场外更新。';
const parse = (text: string, options?: Parameters<typeof parsePartialWorld>[4]) => {
  const { state, draft } = issue194();
  return parsePartialWorld(text, state, draft, true, options);
};

it.each([
  ['缺命令闭合标签', `${beforeCommands}</说明><命令>\n${payload}`, 'unclosed_tag'],
  ['缺说明闭合标签且命令同一行开始', `${beforeCommands}<命令>\n${payload}\n</命令>`, 'unclosed_tag'],
  ['命令后的说明延续到正文结尾', `<命令>${payload}</命令><说明>本轮没有场外更新。`, 'unclosed_tag'],
  ['两个闭合标签都缺', geminiWorldResponse, 'unclosed_tag'],
  ['未闭合命令内的代码围栏', `${beforeCommands}\n<命令>\n\`\`\`json\n${payload}\n\`\`\``, 'unclosed_tag'],
  ['裸 JSON', payload, 'bare_json'],
  ['代码围栏内的裸 JSON', `\`\`\`json\n${payload}\n\`\`\``, 'bare_json'],
  ['说明延续到结尾且无命令标签', `<说明>本轮没有场外更新。\n${payload}`, 'bare_json'],
] as const)('%s', async (_, text, recovered) => {
  const onWorldRecovered = vi.fn();
  expect(await parse(text, { onWorldRecovered })).toMatchObject(emptyWorldResponse);
  expect(onWorldRecovered).toHaveBeenCalledExactlyOnceWith(recovered);
});

it('完整标签和代码围栏按常规路径处理', () => {
  const result = readWorldResponse(`${beforeCommands}</说明><命令>\n\`\`\`json\n${payload}\n\`\`\`\n</命令>`);
  expect(result).toMatchObject({ raw: emptyWorldResponse });
  expect(result?.recovered).toBeUndefined();
});

it('未闭合命令选第一个括号配平的对象，字符串内的括号、引号和标签保留原值', async () => {
  const unresolved = ['一个 }，转义引号 "，反斜杠 \\，另一个 [ 和 </命令>'];
  const first = JSON.stringify({ ...emptyWorldResponse, unresolved });
  expect(await parse(`<命令>\n${first}\n${payload}`)).toMatchObject({ unresolved });
});

it('无命令标签时选最后一个带自有 worldCommands 键的对象，仍校验字段结构', async () => {
  const unresolved = ['最后一个场外结果，字符串提到 <命令>'];
  const last = JSON.stringify({ ...emptyWorldResponse, unresolved });
  const other = '{"note":"后记"}';
  expect(await parse(`说明\n${payload}\n${last}\n${other}`)).toMatchObject({ unresolved });
  const invalid = JSON.stringify({ ...emptyWorldResponse, worldCommands: false });
  const onWorldRecovered = vi.fn();
  await expect(parse(`说明\n${payload}\n${invalid}`, { onWorldRecovered })).rejects.toMatchObject({ code: 'schema_fields' });
  expect(onWorldRecovered).not.toHaveBeenCalled();
});

it.each(['<说明>说明到正文结尾', '<说明>说明未闭合\n<命令>没有 JSON', '<命令>\n{"worldCommands":['])('没有可提取的 JSON 时记录 tag_missing：%s', async text => {
  const error = await parse(text).catch(error => error);
  expect(error).toMatchObject({ code: 'invalid_output', details: { fieldPath: 'worldEnvelope.commandBlock' } });
  expect(safeFailureDiagnostic(error)?.worldCommandBlock).toMatchObject({ reason: 'tag_missing', contentTail: text });
});

it('尾部片段在截取前隐藏跨边界的凭证，并沿用反馈片段选项', async () => {
  const secret = 'private-credential-123456789';
  const tail = '说明'.repeat(89) + '末尾标记';
  const text = `<命令>\n${'前缀'.repeat(120)}${secret}${tail}`;
  const error = await parse(text, { secrets: [secret] }).catch(error => error);
  const diagnostic = safeFailureDiagnostic(error);
  expect(diagnostic?.worldCommandBlock?.contentTail).toHaveLength(200);
  expect(diagnostic?.worldCommandBlock?.contentTail).toContain('[密钥已隐藏]' + tail);
  expect(JSON.stringify(diagnostic)).not.toContain('credential-123456789');
  expect(presentFailureDiagnostic(diagnostic)?.worldCommandBlock?.contentTail).toBeUndefined();
  expect(presentFailureDiagnostic(diagnostic, undefined, diagnosticSampleBudget(value => value))?.worldCommandBlock?.contentTail)
    .toBe(diagnostic?.worldCommandBlock?.contentTail);
});

it('尾部片段含思考内容时沿用公开思考选项', async () => {
  const text = '<thinking>独立的公开思考。</thinking><命令>缺少 JSON';
  const diagnostic = safeFailureDiagnostic(await parse(text).catch(error => error));
  expect(diagnostic?.worldCommandBlock?.contentTail).toBe(text);
  expect(presentFailureDiagnostic(diagnostic, undefined, diagnosticSampleBudget(value => value))?.worldCommandBlock?.contentTail)
    .toBeUndefined();
});
