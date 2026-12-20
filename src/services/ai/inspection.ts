import { stableContextRange } from '../../prompts/contextMessage';
import type { ModuleRecord } from '../../prompts/composer';
import type { AiMessage, Usage } from './protocols';
import type { PresetSamplingInspection } from './compat';
import { record, array, string } from './protocols';
import type { RequestSnapshot } from './snapshot';
import { isGeminiCompatible, isOpenAiCompatible } from './configuration';
import { freeze, secretFor } from './snapshot';
import { browserCredentials } from './credentials';
import { contextStatistics } from '../../prompts/statistics';
import { cancelBudgetAnalyses } from '../../prompts/budgetAnalysis';
import { redactFeedbackCredentials } from '../feedback/textSafety';
import type { CreationCompletionInput } from './creationCompletion';

// Local attribution only. Neither the save instance nor these settings enter request bodies.
export interface InspectionBasis {
  createdAt: string;
  instance: string | null;
  turnId: string;
  stream: boolean;
  timeoutSeconds: number;
  writing?: import('../../domain/storyWriting').StoryWriting;
}

interface GameInspectionScope {
  basis?: InspectionBasis;
  /** Joins the temporary response by exact request, without storing response values here. */
  responseId?: string;
  kind: 'stage' | 'memory' | 'blackbook' | 'system-shop';
  memoryTask?: string;
  bookOperation?: import('./blackbookDiagnostic').BlackbookOperation;
  mode: 'opening' | 'regular';
  saveId: string;
  revision: number;
  storyRevision?: number;
  modules: ModuleRecord[];
}

export type InspectionScope = (GameInspectionScope & { creationKind?: never }) |
  { kind: 'creation'; creationKind: CreationCompletionInput['kind']; responseId: string; mode: 'opening';
    modules: ModuleRecord[]; saveId?: never; revision?: never; storyRevision?: never; memoryTask?: never; bookOperation?: never };

const creationInspectionKey = 'heijin.creation-inspection.v1';
export function creationInspectionEnabled() {
  try { return typeof localStorage === 'undefined' || localStorage.getItem(creationInspectionKey) !== 'off'; }
  catch { return false; }
}
export function setCreationInspectionEnabled(enabled: boolean) {
  localStorage.setItem(creationInspectionKey, enabled ? 'on' : 'off');
}
// 不保留请求头、URL、供应商响应正文、推理或凭证对象。
export interface RequestInspection {
  id: string;
  createdAt: string;
  stage: Exclude<RequestSnapshot['stage'], 'diary' | 'assistant'>;
  route: {
    channelId: string;
    channelName: string;
    protocol: RequestSnapshot['channel']['protocol'];
    model: string;
  };
  scope?: InspectionScope;
  status: 'pending' | 'received' | 'failed';
  errorCode?: string;
  jsonRepaired?: true;
  body: Record<string, unknown>;
  messages: AiMessage[];
  outputTokenLimit?: number;
  presetSampling?: readonly PresetSamplingInspection[];
  statistics: ReturnType<typeof contextStatistics>;
  contentRedacted: boolean;
}
function credentialForms(secrets: readonly string[]) {
  return [
    ...new Set(
      secrets
        .filter(Boolean)
        .flatMap((key) => [key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key)]),
    ),
  ].sort((a, b) => b.length - a.length);
}
function hideKnownCredentials(text: string, candidates: readonly string[]) {
  for (const key of candidates) text = text.split(key).join('[密钥已隐藏]');
  return text;
}
export function redactKnownCredentials(text: string, secrets: readonly string[]) {
  return hideKnownCredentials(text, credentialForms(secrets));
}
export function redactInspection<T>(value: T, secrets: readonly string[] = [], redactFreeText = false): T {
  const candidates = credentialForms(secrets);
  function visit(item: unknown): unknown {
    if (typeof item === 'string') {
      const safe = hideKnownCredentials(item.replace(/\b(?:Bearer|Basic)\s+[^\s"<>]+/gi, '[凭证已隐藏]'), candidates);
      return redactFreeText ? redactFeedbackCredentials(safe) : safe;
    }
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === 'object')
      return Object.fromEntries(
        Object.entries(item).map(([key, entry]) => [
          key,
          /^(?:authorization|proxy-authorization|x-api-key|x-goog-api-key|api[-_]?key|access[-_]?token)$/i.test(
            key,
          )
            ? '[敏感字段已隐藏]'
            : visit(entry),
        ]),
      );
    return item;
  }
  return visit(value) as T;
}
// 从已序列化原生 payload 派生显示用角色，不再次调用 Composer。
/** Claude 格式的 system / content 可能是字符串，也可能是带缓存标记的文本块数组；按原顺序拼回原文。 */
const anthropicText = (value: unknown) => Array.isArray(value)
  ? array(value).map((part) => string(record(part).text)).join('')
  : string(value);
export function payloadMessages(
  body: Record<string, unknown>,
  protocol: RequestSnapshot['channel']['protocol'],
): AiMessage[] {
  if (isOpenAiCompatible(protocol))
    return array(body.messages).map((m) => ({
      role: string(record(m).role) as AiMessage['role'],
      content: string(record(m).content),
    }));
  const system =
    isGeminiCompatible(protocol)
      ? array(record(body.systemInstruction).parts)
          .map((part) => string(record(part).text))
          .join('')
      : anthropicText(body.system);
  const conversation = isGeminiCompatible(protocol) ? array(body.contents) : array(body.messages);
  return [
    ...(system ? [{ role: 'system' as const, content: system }] : []),
    ...conversation.map((m): AiMessage => ({
      role: ['assistant', 'model'].includes(string(record(m).role)) ? 'assistant' : 'user',
      content:
        isGeminiCompatible(protocol)
          ? array(record(m).parts)
              .map((part) => string(record(part).text))
              .join('')
          : anthropicText(record(m).content),
    })),
  ];
}
export function inspectedContext(messages: readonly AiMessage[]) {
  let stable: Record<string, unknown> = {};
  for (const message of messages) {
    if (message.role !== 'user') continue;
    try {
      const span = stableContextRange(message.content);
      if (span) stable = JSON.parse(message.content.slice(span.jsonStart, span.jsonEnd));
      const match = message.content.match(/^<GAME_CONTEXT>\s*([\s\S]*)\s*<\/GAME_CONTEXT>$/);
      if (match) {
        const dynamic = JSON.parse(match[1]) as Record<string, unknown>;
        return { ...stable, ...dynamic };
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}
export class RequestInspectionStore {
  private records: readonly RequestInspection[] = [];
  private listeners = new Set<() => void>();
  private responseIds = new WeakMap<object, string>();
  getSnapshot = () => this.records;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(records: readonly RequestInspection[]) {
    this.records = records;
    for (const listener of this.listeners) listener();
  }
  clear = () => { cancelBudgetAnalyses(); this.publish([]); };
  clearCreation = () => this.publish(this.records.filter(item => item.scope?.kind !== 'creation'));
  bindResponse(response: object, id: string) { this.responseIds.set(response, id); }

  failCreationResponse(response: object, errorCode: string) {
    const id = this.responseIds.get(response);
    if (id) this.publish(this.records.map(item => item.id === id && item.scope?.kind === 'creation'
      ? freeze({ ...item, status: 'failed' as const, errorCode }) : item));
  }

  recordJsonRepair(response: object) {
    const id = this.responseIds.get(response);
    if (id && this.records.some(record => record.id === id && !record.jsonRepaired))
      this.publish(this.records.map(record => record.id === id ? freeze({ ...record, jsonRepaired: true as const }) : record));
  }

  start(
    snapshot: RequestSnapshot, serializedBody: string, scope?: InspectionScope,
    presetSampling?: readonly PresetSamplingInspection[],
  ) {
    if (snapshot.stage === 'diary' || snapshot.stage === 'assistant' || (scope?.kind === 'creation' && !creationInspectionEnabled())) return;
    const original = JSON.parse(serializedBody) as Record<string, unknown>;
    // A tool continuation can replay native reasoning. Keep it transport-only.
    for (const message of array(original.messages)) {
      const row = record(message);
      if (row.role === 'assistant') delete row.reasoning_content;
    }
    if (snapshot.channel.protocol === 'vertex') {
      for (const message of array(original.contents))
        for (const part of array(record(message).parts)) delete record(part).thoughtSignature;
    }
    const messages = payloadMessages(original, snapshot.channel.protocol);
    // Measure the actual sent messages before redaction; retain no raw credentials.
    const statistics = contextStatistics(messages);
    const value = redactInspection(
      {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        stage: snapshot.stage,
        route: {
          channelId: snapshot.channel.id,
          channelName: snapshot.channel.name,
          protocol: snapshot.channel.protocol,
          model: snapshot.model,
        },
        scope,
        status: 'pending' as const,
        body: original,
        ...(presetSampling?.length ? { presetSampling } : {}),
        messages,
        outputTokenLimit: typeof original.max_tokens === 'number' ? original.max_tokens
          : typeof original.max_completion_tokens === 'number' ? original.max_completion_tokens
            : typeof record(original.generationConfig).maxOutputTokens === 'number'
              ? Number(record(original.generationConfig).maxOutputTokens) : undefined,
        statistics,
      },
      [secretFor(snapshot), ...browserCredentials()], scope?.kind === 'creation',
    );
    const contentRedacted = value.messages.some((message, index) => message.content !== messages[index].content);
    this.publish([freeze({ ...value, contentRedacted }), ...this.records].slice(0, 12));
    return value.id;
  }
  finish(id: string, usage?: Usage, errorCode?: string) {
    this.publish(
      this.records.map((item) =>
        item.id !== id || item.status !== 'pending'
          ? item
          : freeze({
              ...item,
              status: errorCode ? ('failed' as const) : ('received' as const),
              errorCode,
              statistics: {
                ...item.statistics,
                actual: {
                  inputTokens: usage?.inputTokens,
                  outputTokens: usage?.outputTokens,
                  totalTokens: usage?.totalTokens,
                  ...(usage?.reasoningTokens !== undefined ? { reasoningTokens: usage.reasoningTokens } : {}),
                  ...(usage?.cacheReadTokens !== undefined ? { cacheReadTokens: usage.cacheReadTokens } : {}),
                  ...(usage?.cacheWriteTokens !== undefined ? { cacheWriteTokens: usage.cacheWriteTokens } : {}),
                },
              },
            }),
      ),
    );
  }
}
export const requestInspections = new RequestInspectionStore();
