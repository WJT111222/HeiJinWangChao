import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { definitionKnowledge } from '../assistant/definitions';
import { readOfficialResource } from '../assistant/resources';
import * as loader from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';
import { playerQuestions } from './assistant-player-questions';
import { questions } from './assistant-questions';
import { official } from '../assistant/official';

const prompt = definitionKnowledge.find(item => item.id === 'prompt:writing.no_control')!;

it('按页读取官方提示词原文，逐字拼合，不查看本机玩家覆盖', async () => {
  const getItem = vi.fn(() => '{"overrides":{"writing.no_control":"私人内容"}}');
  vi.stubGlobal('localStorage', { getItem });
  try {
    const first = await readOfficialResource(prompt, 0, 12);
    expect(first?.nextOffset).toBe(12);
    const rest = await readOfficialResource(prompt, first!.nextOffset);
    expect(rest?.offset).toBe(12);
    expect(rest?.nextOffset).toBeUndefined();
    expect(first?.total).toBe(rest?.total);
    expect(prompt.sources).toContain(first?.source);
    expect(first!.text + rest!.text).toBe(readFileSync(first!.source, 'utf8'));
    expect(await readOfficialResource(prompt, rest!.total)).toBeUndefined();
    expect(getItem).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('只按清单中的知识 ID 和对应的官方来源读取，不将预设、假路径或其他条目当作原文', async () => {
  const preset = definitionKnowledge.find(item => item.id.startsWith('preset:'))!;
  expect(await readOfficialResource(preset)).toBeUndefined();
  expect(await readOfficialResource({ ...prompt, id: 'prompt:../../.env' })).toBeUndefined();
  expect(await readOfficialResource({ ...prompt, sources: ['private.txt'] })).toBeUndefined();
  const book = definitionKnowledge.find(item => item.id === 'prompt:worldbooks.heijin.worldview')!;
  const full = await readOfficialResource(book);
  expect(full?.total).toBe(promptManifest.modules.find(item => item.id === 'worldbooks.heijin.worldview')?.characters);
  expect(full?.text).toEqual(readFileSync(full!.source, 'utf8'));
});

it('官方资源缺失时返回不可用，玩家下次主动读取仍能成功', async () => {
  const read = vi.spyOn(loader, 'readPromptResource').mockRejectedValueOnce(new Error('offline'));
  try {
    expect(await readOfficialResource(prompt)).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    expect((await readOfficialResource(prompt))?.text).toBeTruthy();
  } finally {
    read.mockRestore();
  }
});

it('玩家问题独立于第一阶段排序题，预期均有对应官方依据', () => {
  const old = new Set(questions.map(item => item.query));
  for (const { query, id } of playerQuestions) {
    expect(old.has(query)).toBe(false);
    expect(official.knowledge.find(item => item.id === id)?.sources.length, id).toBeGreaterThan(0);
  }
});
