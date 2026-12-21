import { z } from 'zod';
import type { Evidence } from './chatTypes';
import { registerKnowledge } from './registry';
import type { ToolSpec } from './taskTypes';
import type { Capability } from './types';

export interface ToolOutput {
  evidence: Evidence;
  data?: unknown;
}

export interface AssistantTool {
  capability: Capability;
  spec: ToolSpec;
  run(args: unknown, signal: AbortSignal): Promise<ToolOutput>;
}

export function unavailable(reason: string): ToolOutput {
  return { evidence: { kind: 'missing', title: '资料不足', excerpt: reason, references: [] } };
}

/** Bind host operations explicitly. A catalog declaration by itself can never dispatch a call. */
export function defineTool<T extends z.ZodObject>(
  capability: Capability,
  input: T,
  handler: (args: z.output<T>, signal: AbortSignal) => Promise<ToolOutput>,
): AssistantTool {
  const { properties, required } = z.toJSONSchema(input, { io: 'input' });
  return {
    capability,
    spec: {
      name: capability.id,
      description: capability.description,
      parameters: { type: 'object', properties, ...(required?.length && { required }) },
    },
    async run(args, signal) {
      const parsed = input.safeParse(args);
      if (!parsed.success) return unavailable('参数与工具说明不符，未执行查询。');
      return handler(parsed.data, signal);
    },
  };
}

export function registerTools(tools: readonly AssistantTool[]) {
  const { capabilities } = registerKnowledge([{ capabilities: tools.map(tool => tool.capability) }]);
  const byName = new Map(tools.map(tool => [tool.spec.name, tool]));
  return {
    capabilities,
    specs: tools.map(tool => tool.spec),
    find: (name: string) => byName.get(name),
  };
}
export type ToolRegistry = ReturnType<typeof registerTools>;
