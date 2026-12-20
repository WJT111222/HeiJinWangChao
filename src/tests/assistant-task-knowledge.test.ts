import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { knowledgeAssets } from '../../scripts/assistantKnowledge';
import { knowledgeTools } from '../assistant/knowledgeTools';
import { createLibrary } from '../assistant/library';
import { official } from '../assistant/official';
import { runTask } from '../assistant/task';
import type { AssistantModel, ModelInput, ToolCall, ToolResult } from '../assistant/taskTypes';
import * as loader from '../prompts/loader';

const build = import.meta.env.VITE_ASSISTANT_BUILD;
const assets = knowledgeAssets(official, build);
const index = JSON.parse(assets.get('catalog.json')!);
const question = '官方的正文输出协议怎么写的，在哪查看？';

function query(model: AssistantModel, files = assets) {
  const load = vi.fn(async (name: string) => JSON.parse(files.get(name)!));
  const task = runTask({
    question, previous: [], secrets: [], label: 'mock', native: false, inGame: false,
    model, tools: knowledgeTools(createLibrary(load)), signal: new AbortController().signal, update: vi.fn(),
  });
  return { load, task };
}

const calls = (...calls: ToolCall[]) => ({ text: JSON.stringify({ kind: 'calls', calls }) });
function results(input: ModelInput) {
  const last = JSON.parse(input.messages.at(-1)!.content) as { results: ToolResult[] };
  return last.results.map(row => JSON.parse(row.content));
}

it('文本模型从能力发现到搜索、原文分页和关联项，逐轮只收到所查资料及编号出处', async () => {
  const resource = vi.spyOn(loader, 'readPromptResource');
  const inputs: ModelInput[] = [];
  const answer = '正文格式见两页官方原文 [K3] [K4]。可在设置里的提示词管理查看 [K5]。';
  const { task, load } = query(async input => {
    switch (inputs.push(input)) {
      case 1: return calls({ id: 'list', name: 'tools_list', args: {} });
      case 2: return calls({ id: 'search', name: 'knowledge_search', args: { query: question, domain: 'prompts', limit: 1 } });
      case 3: return calls({ id: 'first', name: 'knowledge_read', args: { id: results(input)[0].data[0].id, includeText: true } });
      case 4: {
        const { id, nextOffset, related } = results(input)[0].data;
        return calls(
          { id: 'next', name: 'knowledge_read', args: { id, includeText: true, offset: nextOffset } },
          { id: 'related', name: 'knowledge_read', args: { id: related[0] } },
        );
      }
      default: return { text: answer };
    }
  });
  try {
    const turn = await task;
    expect(turn).toMatchObject({ status: 'done', requests: 5, answer });
    expect(inputs.every(input => !input.tools.length && !input.results.length)).toBe(true);
    const [discovery] = results(inputs[1]);
    expect(discovery.data.available).toEqual(expect.arrayContaining(['knowledge_search', 'knowledge_read', 'tools_list']));
    expect(discovery.data.available).not.toContain('workflow_resume');
    expect(discovery.data.declaredOnly).toContainEqual(expect.objectContaining({ id: 'workflow_resume' }));
    const [search] = results(inputs[2]);
    expect(search.data).toHaveLength(1);
    expect(search.data[0].id).toBe('prompt:shared.06_story_output');
    expect(search.data[0]).not.toHaveProperty('summary');
    const [first] = results(inputs[3]);
    const [next, related] = results(inputs[4]);
    const file = 'prompts/shared/06_story_output.md';
    const chars = Array.from(readFileSync(file, 'utf8'));
    expect(first.data).toMatchObject({ offset: 0, nextOffset: 2000, total: chars.length });
    expect(first.excerpt.endsWith(chars.slice(0, 2000).join(''))).toBe(true);
    expect(next.data).toMatchObject({ offset: 2000, total: chars.length });
    expect(next.data.nextOffset).toBeUndefined();
    expect(next.excerpt.endsWith(chars.slice(2000).join(''))).toBe(true);
    expect(related).toMatchObject({ ref: 'K5', data: { id: 'page:promptmgr' } });
    expect(related.excerpt).toContain('提示词管理');
    for (const result of [first, next, related]) {
      const receipt = turn.receipts.find(item => item.ref === result.ref);
      expect(receipt?.evidence).toMatchObject({
        kind: 'official', buildId: build, revision: index.revision, references: result.references, excerpt: result.excerpt,
      });
      if (result !== related) expect(result.references).toContain(file);
    }
    expect(turn.receipts.map(item => item.ref).sort()).toEqual(['K1', 'K2', 'K3', 'K4', 'K5']);
    expect(load.mock.calls.map(([file]) => file).sort()).toEqual([
      'catalog.json', index.shards.prompts + '.json', index.shards.setting + '.json',
    ].sort());
    expect(new Set(resource.mock.calls.map(([id]) => id))).toEqual(new Set(['shared.06_story_output']));
    const start = chars.slice(0, 30).join('');
    const end = chars.slice(-30).join('').trimEnd();
    expect(JSON.stringify(inputs.slice(0, 3))).not.toContain(start);
    expect(JSON.stringify(inputs[3])).toContain(start);
    expect(JSON.stringify(inputs[3])).not.toContain(end);
    expect(JSON.stringify(inputs[4])).toContain(end);
    expect(JSON.stringify(inputs)).not.toContain('variable:/economy/balances/*/cash');
  } finally {
    resource.mockRestore();
  }
});

it('未知定义和未开放的操作只产生缺失回执，模型收到缺失证据后正常收尾', async () => {
  const inputs: ModelInput[] = [];
  const { task, load } = query(async input => inputs.push(input) === 1 ? calls(
    { id: 'q', name: 'knowledge_search', args: { query: '/npc/ghost/notThere' } },
    { id: 'r', name: 'knowledge_read', args: { id: 'prompt:absent', includeText: true } },
    { id: 'a', name: 'workflow_resume', args: {} },
  ) : { text: '没有官方依据，也不能替你恢复。' });
  const turn = await task;
  expect(turn).toMatchObject({ status: 'done', requests: 2 });
  expect(load.mock.calls).toEqual([['catalog.json']]);
  expect(turn.receipts).toHaveLength(3);
  expect(results(inputs[1]).map(row => row.kind)).toEqual(['missing', 'missing', 'missing']);
  for (const { evidence } of turn.receipts) expect(evidence).toMatchObject({ kind: 'missing', references: [] });
});

it('同版本异构建的目录不会通过工具暴露旧内容或生成官方引用', async () => {
  const old = knowledgeAssets(official, 'different-build');
  const inputs: ModelInput[] = [];
  const { task, load } = query(async input => inputs.push(input) === 1 ? calls(
    { id: 'q', name: 'knowledge_read', args: { id: 'prompt:shared.06_story_output', includeText: true } },
  ) : { text: '当前资料不可用。' }, old);
  const turn = await task;
  expect(load.mock.calls).toEqual([['catalog.json']]);
  expect(turn.receipts[0].evidence).toMatchObject({ kind: 'missing', references: [] });
  expect(results(inputs[1])[0].kind).toBe('missing');
  expect(JSON.stringify(inputs[1])).not.toContain('prompts/shared/06_story_output.md');
});

it('自然提问能查到浮生专属渠道入口，按需读取当前版本的真实来源', async () => {
  const inputs: ModelInput[] = [];
  const { task } = query(async input => {
    if (inputs.push(input) === 1)
      return calls({ id: 'search', name: 'knowledge_search', args: { query: '浮生专属 API 怎么设置？' } });
    if (inputs.length === 2)
      return calls({ id: 'read', name: 'knowledge_read', args: { id: results(input)[0].data[0].id } });
    return { text: '点聊天窗口右上角的 API 设置 [K2]。' };
  });
  const turn = await task;
  expect(turn.receipts[1].evidence).toMatchObject({ knowledgeId: 'feature:assistantApi',
    excerpt: expect.stringContaining('右上角'),
    references: expect.arrayContaining(['src/ui/assistant/AssistantApiSettings.tsx#AssistantApiSettings']) });
});
