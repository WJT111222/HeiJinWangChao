import { expect, it, vi } from 'vitest';
import { AiClient } from '../../../services/ai/client';
import { newChannel } from '../../../services/ai/configuration';
import { CredentialVault } from '../../../services/ai/credentials';
import { readRuntimeDiagnostics } from '../../../services/ai/runtime/diagnostics';
import { channelSnapshot } from '../../../services/ai/snapshot';

const storage = { getItem: () => 'private-fixture', setItem() {}, removeItem() {} };
const snapshot = channelSnapshot(newChannel('openai'), new CredentialVault(storage, storage), 'test-model');

it('诊断只累计字符串正文长度，保留原始生成结果', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ choices: [{ message: { content: '完成' } }] }));
  const result = new AiClient(transport).generate(snapshot, [
    { role: 'system', content: '甲乙' }, { role: 'user', content: '丙丁' },
  ], { recordInspection: false });
  expect(readRuntimeDiagnostics().active[0].contextChars).toBe(4);
  await expect(result).resolves.toMatchObject({ text: '完成' });
  expect(transport).toHaveBeenCalledOnce();
  expect(readRuntimeDiagnostics().latest).toMatchObject({ status: 'completed', contextChars: 4 });
});

it.each([
  { content: { length: 'review-only-494' } },
  { content: { length: -1 } },
  { content: { length: Number.MAX_SAFE_INTEGER + 1 } },
  { content: 12 },
  { content: ['不是正文'], prefix: '前文' },
])('异常消息 $content 在运行和失败快照中均不留下长度，不改变原有错误分类', async ({ content, prefix }) => {
  const transport = vi.fn<typeof fetch>();
  const result = new AiClient(transport).generate(snapshot, [
    ...(prefix ? [{ role: 'system' as const, content: prefix }] : []),
    { role: 'user', content: content as unknown as string },
  ], { recordInspection: false });
  const [running] = readRuntimeDiagnostics().active;
  await expect(result).rejects.toMatchObject({ code: 'network' });
  expect(transport).not.toHaveBeenCalled();
  const { active, latest, lastFailure } = readRuntimeDiagnostics();
  expect(active).toEqual([]);
  expect(lastFailure).toMatchObject({ id: running.id, status: 'failed', errorCode: 'network' });
  expect(latest).toEqual(lastFailure);
  for (const record of [running, latest, lastFailure]) expect.soft(record).not.toHaveProperty('contextChars');
});
