import { safeConfigDiagnostic } from '../ai/configDiagnostic';
import { isEntityDependencyReason } from '../../domain/entityDependencyError';
import { PRODUCT_VERSION } from '../../app/product';
import type { RuntimeLogEntry } from '../../ui/game/runtimeLog';
import { splitLeadingThink } from '../ai/compat';
import { isOpenAiCompatible } from '../ai/configuration';
import { browserCredentials } from '../ai/credentials';
import { requestInspections } from '../ai/inspection';
import { safeStreamResponseText, stageResponses } from '../ai/stageResponses';
import type { StageResponse } from '../ai/stageResponses';
import { feedbackAttachmentLimit, feedbackAttachmentTotal, feedbackTextLimit, timeClassification } from './contract';
import type { FeedbackCategory, FeedbackReport } from './contract';
import { diagnosticSampleBudget, presentFailureDiagnostic } from '../ai/failureDiagnostic';
import { publicDiagnosticText } from '../ai/diagnosticSource';
import { cleanFeedbackText, containsPrivateDump } from './textSafety';

type LinkedResponse = Pick<StageResponse, 'id' | 'protocol'> & { model?: string };
const links = new WeakMap<RuntimeLogEntry, LinkedResponse>();
export const linkedResponseId = (entry: RuntimeLogEntry) => links.get(entry)?.id;

/** Attach only a response produced after the matching stage started. Keep IDs in memory. */
export class FeedbackCorrelation {
  private starts = new Map<string, Set<string>>();
  /** 同一次开始后的多次失败各自对应自己的原文，不能都绑到第一次。 */
  private linked = new Map<string, Set<string>>();

  record(entry: RuntimeLogEntry, saveId: string, turnId?: string) {
    if (!turnId || !entry.scope || !['story', 'entities', 'variables', 'world'].includes(entry.stage)) return;
    const key = `${entry.scope.turnRef}:${entry.stage}`;
    const records = stageResponses.getSnapshot().filter(record =>
      record.saveId === saveId && record.turnId === turnId && record.stage === entry.stage);
    if (entry.kind === 'started') {
      if (this.starts.size >= 12 && !this.starts.has(key)) {
        const oldest = this.starts.keys().next().value!;
        this.starts.delete(oldest);
        this.linked.delete(oldest);
      }
      this.starts.set(key, new Set(records.map(record => record.id)));
      this.linked.set(key, new Set());
      return;
    }
    if (entry.kind !== 'failed') {
      this.starts.delete(key);
      this.linked.delete(key);
      return;
    }
    const before = this.starts.get(key);
    if (!before) return;
    const used = this.linked.get(key) ?? new Set<string>();
    const candidate = records.find(record => !before.has(record.id) && !used.has(record.id)
      && record.status === 'failed' && record.error?.code === entry.code);
    if (!candidate) return;
    used.add(candidate.id);
    this.linked.set(key, used);
    const request = requestInspections.getSnapshot().find(item => item.scope?.responseId === candidate.id);
    links.set(entry, { id: candidate.id, protocol: candidate.protocol ?? request?.route.protocol, model: request?.route.model });
  }
}

// No turn lookup: a summary may run before, after or independently of any draft.
export function linkMemoryFeedback(entry: RuntimeLogEntry, responseId?: string) {
  if (entry.stage !== 'memory' || !responseId) return;
  const record = stageResponses.getSnapshot().find(item => item.id === responseId && item.stage === 'memory' && item.status === 'failed');
  if (record) links.set(entry, { id: record.id });
}

export function runtimeInfo(userAgent = globalThis.navigator?.userAgent ?? '') {
  const browser = /Edg(?:e|A|iOS)?\//i.test(userAgent) ? 'edge' : /(?:Firefox|FxiOS)\//i.test(userAgent) ? 'firefox'
    : /(?:Chrome|CriOS)\//i.test(userAgent) ? 'chrome' : /Safari\//i.test(userAgent) ? 'safari' : 'other';
  const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(userAgent) ? 'tablet'
    : /iPhone|Mobile/i.test(userAgent) ? 'phone' : /Windows|Macintosh|Linux|CrOS/i.test(userAgent) ? 'desktop' : 'other';
  return { version: PRODUCT_VERSION, build: import.meta.env.VITE_FEEDBACK_BUILD, browser, device } as const;
}

function textSanitizer(extraIds: readonly string[] = []) {
  const requests = requestInspections.getSnapshot();
  const secrets = browserCredentials();
  const ids = [...new Set([...extraIds, ...requests.flatMap(record => [record.scope?.saveId, record.id, record.scope?.responseId])]
    .filter((id): id is string => Boolean(id)))].filter(id => id.length >= 6);
  const promptParts = requests.flatMap(record => record.messages)
    .filter(message => message.content.trim().length >= 64)
    .map(message => message.content.trim());
  return (text: string) => {
    if (containsPrivateDump(text) || promptParts.some(part => text.includes(part))) return undefined;
    let safe = cleanFeedbackText(safeStreamResponseText(text, secrets));
    for (const id of ids) safe = safe.replaceAll(id, '[本地标识已隐藏]');
    return safe;
  };
}

export function suggestionPayload(category: FeedbackCategory, text: string) {
  const safe = textSanitizer()(text) ?? '[请求或存档内容已隐藏]';
  return { ...runtimeInfo(), kind: 'suggestion', category, text: safe.trim().slice(0, feedbackTextLimit) } as const;
}

function logData(entry: RuntimeLogEntry, ref: number, sanitize: ReturnType<typeof textSanitizer>,
  samples: ReturnType<typeof diagnosticSampleBudget> | undefined, reasoning: boolean): FeedbackReport['errors'][number] {
  const link = links.get(entry);
  const safe = (value?: string) => value && sanitize(value) === value ? value : undefined;
  const diagnostic = presentFailureDiagnostic(entry.diagnostic, sanitize, samples, reasoning);
  const opening = diagnostic?.openingTime ? diagnostic : undefined;
  if (entry.stage === 'memory' && entry.memory) {
    const { model, protocol, httpStatus, ...fields } = entry.memory;
    const safeModel = safe(model);
    return { ref, time: entry.timestamp, stage: 'memory', code: fields.code, model: safeModel, protocol, httpStatus,
      memory: { ...fields, model: safeModel, protocol, httpStatus }, ...(diagnostic ? { diagnostic } : {}) };
  }
  return {
    ref, time: entry.timestamp, stage: entry.stage, code: safe(entry.code) ?? 'unknown',
    classification: timeClassification(entry.code, diagnostic?.openingTime?.reason, entry.domainRule, entry.storyRule),
    model: safe(link?.model),
    protocol: link?.protocol ?? opening?.protocol, httpStatus: entry.httpStatus ?? opening?.httpStatus,
    ...(entry.configRule ? safeConfigDiagnostic(entry) : { fieldPath: safe(entry.fieldPath)?.slice(0, 160) }),
    commandIndex: entry.commandIndex,
    commandType: safe(entry.commandType),
    relatedCommandIndices: entry.relatedCommandIndices,
    valuePath: safe(entry.valuePath)?.slice(0, 160),
    expectedType: safe(entry.expectedType), actualType: safe(entry.actualType),
    validationRule: safe(entry.validationRule), storyRule: safe(entry.storyRule),
    storyTag: entry.storyTag, storyIssue: safe(entry.storyIssue), guideIndex: entry.guideIndex,
    actualCount: entry.actualCount, minimumCount: entry.minimumCount, maximumCount: entry.maximumCount,
    worldRule: safe(entry.worldRule), domainRule: safe(entry.domainRule), variableStep: safe(entry.variableStep),
    ...(entry.domainRule === 'entity_dependency' && isEntityDependencyReason(entry.dependencyReason)
      ? { dependencyReason: entry.dependencyReason } : {}),
    ...(diagnostic ? { diagnostic } : {}),
  };
}

export function prepareErrorPayload(
  entries: readonly RuntimeLogEntry[], responses: readonly StageResponse[],
  include: { content: boolean; reasoning: boolean; samples?: boolean },
) {
  const errors = entries.filter(entry => entry.kind === 'failed');
  const ids = [
    ...errors.flatMap(entry => [entry.scope?.saveRef, entry.scope?.turnRef, entry.relatedNpcId, entry.memorySaveRef]),
    ...responses.flatMap(record => [record.saveId, record.turnId, record.id]),
  ].filter((id): id is string => Boolean(id));
  const sanitize = textSanitizer(ids);
  const responseRefs = new Map<string, number>();
  errors.forEach((entry, i) => {
    const link = links.get(entry);
    if (link) responseRefs.set(link.id, i + 1);
  });
  const retained = responses.filter(response => response.status === 'failed' && responseRefs.has(response.id)).slice(0, 6);
  const values = retained.flatMap(response => {
    if (!include.content && !include.reasoning) return [];
    const inline = response.protocol && isOpenAiCompatible(response.protocol) && /^\s*<think>/.test(response.text ?? '')
      ? splitLeadingThink(response.text!) : undefined;
    const text = inline?.content ?? response.text;
    const thoughts = response.nativeReasoning || (response.stage === 'story' ? inline?.reasoning : undefined);
    const publicText = include.content && text ? publicDiagnosticText(text) : undefined;
    const publicThoughts = include.reasoning && thoughts ? publicDiagnosticText(thoughts) : undefined;
    const content = publicText ? sanitize(publicText) : undefined;
    const reasoning = publicThoughts ? sanitize(publicThoughts) : undefined;
    return content || reasoning ? [{ ref: responseRefs.get(response.id)!, content, reasoning, truncated: response.truncated }] : [];
  });
  const fieldCount = values.reduce((sum, value) => sum + Number(Boolean(value.content)) + Number(Boolean(value.reasoning)), 0);
  const limit = Math.min(feedbackAttachmentLimit, Math.floor(feedbackAttachmentTotal / Math.max(fieldCount, 1)));
  const attachments = values.map(value => {
    const bound = (text?: string) => text?.slice(0, limit);
    return {
      errorRef: value.ref, content: bound(value.content), reasoning: bound(value.reasoning),
      truncated: value.truncated || (value.content?.length ?? 0) > limit || (value.reasoning?.length ?? 0) > limit ? true as const : undefined,
    };
  });
  const samples = include.samples ? diagnosticSampleBudget(sanitize) : undefined;
  const payload: Omit<FeedbackReport, 'text'> = {
    ...runtimeInfo(), kind: 'error',
    errors: errors.map((entry, i) => logData(entry, i + 1, sanitize, samples, include.reasoning)),
    ...(attachments.length ? { attachments } : {}),
  };
  return (note: string): FeedbackReport => {
    const text = (sanitize(note) ?? '[请求或存档内容已隐藏]').trim().slice(0, feedbackTextLimit);
    return text ? { ...payload, text } : payload;
  };
}
