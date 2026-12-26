import type { AiMessage, Usage } from '../services/ai/protocols';

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  args: unknown;
}

export interface ToolResult {
  id: string;
  name: string;
  content: string;
}

export interface ModelInput {
  messages: readonly AiMessage[];
  tools: readonly ToolSpec[];
  results: readonly ToolResult[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
}

export interface ModelReply {
  text: string;
  calls?: ToolCall[];
  /** An explicit tool stop without structured calls is not an ordinary answer. */
  toolFinish?: boolean;
  usage?: Usage;
  outputLimited?: boolean;
}

export type AssistantModel = (input: ModelInput) => Promise<ModelReply>;
