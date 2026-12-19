import { z } from 'zod';
import { search, detail, discover } from './assistantKnowledge';
import { createLibrary } from './library';
import { readOfficialResource } from './resources';
import { defineTool, registerTools, unavailable, type AssistantTool } from './tools';

const offset = z.int().nonnegative().optional();
const domain = z.string().optional();

export function knowledgeTools(library = createLibrary(), extensions: readonly AssistantTool[] = [],
  wrap: (tool: AssistantTool) => AssistantTool = tool => tool) {
  const tools = [
    defineTool(search, z.object({
      query: z.string(), domain, offset, limit: z.int().positive().optional(), includeHistorical: z.boolean().optional(),
    }), async ({ query, ...options }) => {
      const result = await library.search(query, options);
      if (!result) return unavailable('本次构建的知识目录不可用，无法确认。');
      const { hits, ...version } = result;
      if (!hits.length) return unavailable('没有找到匹配的官方资料。');
      return {
        data: hits,
        evidence: {
          kind: 'official', title: '官方目录 · ' + query, ...version,
          excerpt: hits.map(row => (row.historical ? '历史或参考资料 · ' : '') + row.title).join('、'),
          references: hits.map(row => row.id),
        },
      };
    }),
    defineTool(detail, z.object({
      id: z.string(), includeText: z.boolean().optional(), offset,
    }), async ({ id, includeText, offset }) => {
      const row = await library.read(id);
      if (!row) return unavailable('该条目或对应版本的详情不可用。');
      const { detail: item, ...version } = row;
      const resource = includeText ? await readOfficialResource(item, offset, 2000) : undefined;
      if (includeText && !resource) return unavailable('该条目的官方原文不可用，或没有更多内容。');
      const { summary, conditions, related } = item;
      return {
        data: { id, conditions, related, nextOffset: resource?.nextOffset, offset: resource?.offset, total: resource?.total },
        evidence: {
          kind: 'official', title: item.title, knowledgeId: id, ...version, historical: item.historical,
          excerpt: [summary, conditions?.join(' · '), resource?.text].filter(Boolean).join('\n'),
          references: item.sources,
        },
      };
    }),
  ];
  const list = defineTool(discover, z.object({ domain }), async ({ domain }) => {
    const declarations = await library.discover(domain);
    if (!declarations) return unavailable('能力目录暂不可用。');
    const bound = [...tools, ...extensions].map(tool => tool.capability).concat(discover);
    const available = bound.filter(item => !domain || item.domain === domain).map(item => item.id);
    const declaredOnly = declarations.filter(item => !available.includes(item.id));
    return {
      data: { available, declaredOnly },
      evidence: {
        kind: 'official', title: '助手能力目录', references: declarations.flatMap(item => item.sources),
        excerpt: '本次可调用 ' + (available.join('、') || '无') + '。其他声明尚未开放。',
      },
    };
  });
  return registerTools([...tools.map(wrap), wrap(list), ...extensions]);
}
