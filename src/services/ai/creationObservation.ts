import type { AiResponse, RequestOptions } from './client';
import type { CreationCompletionInput } from './creationCompletion';
import { safeAiError } from './errors';
import { readFailureDiagnostic } from './failureDiagnostic';
import { creationInspectionEnabled, requestInspections } from './inspection';
import { mergeResponseDiagnostics, type ResponseDiagnostics } from './responseContent';
import type { RequestSnapshot } from './snapshot';
import { stageResponses } from './stageResponses';

type Kind = CreationCompletionInput['kind'];
export const creationCompletionNames = {
  talent: '天赋', appearance: '外貌', personality: '性格', profession: '职业', background: '人物背景',
  city: '城市', system: '系统', companion: '同伴', worldview: '世界观',
} satisfies Record<Kind, string>;

export function observeCreation(kind: Kind, snapshot: RequestSnapshot, secrets: readonly string[]) {
  if (!creationInspectionEnabled()) return;
  let id: string;
  try { id = stageResponses.begin({ stage: 'creation', protocol: snapshot.channel.protocol }); }
  catch { return; }
  let diagnostic: ResponseDiagnostics = {};
  let content: string | undefined, reasoning: string | undefined;
  const update = (patch: Parameters<typeof stageResponses.update>[1]) => {
    try { stageResponses.update(id, patch, secrets); }
    catch { /* Diagnostics cannot affect completion or delivery. */ }
  };
  const options: RequestOptions = {
    inspection: { kind: 'creation', creationKind: kind, responseId: id, mode: 'opening', modules: [] },
    onRawTextDelta: text => { content = text; },
    onNativeReasoningDelta: text => { reasoning = text; },
    onCompatibilityReasoningDelta: text => { reasoning ??= text; },
    onResponseDiagnostics: next => { diagnostic = mergeResponseDiagnostics(diagnostic, next); },
    onResponseBody: update,
  };
  return {
    options,
    validated(response: AiResponse, repaired?: true) {
      update({ status: 'validated', text: content ?? response.text, nativeReasoning: reasoning ?? response.nativeReasoning,
        diagnostics: { ...diagnostic, ...(repaired ? { jsonRepaired: true } : {}) } });
    },
    failed(error: unknown, response?: AiResponse) {
      const safe = safeAiError(error), failure = readFailureDiagnostic(error);
      if (response) {
        try { requestInspections.failCreationResponse(response, safe.code); } catch { /* Response inspection remains optional. */ }
      }
      update({ status: 'failed', text: content ?? response?.text, nativeReasoning: reasoning ?? response?.nativeReasoning,
        error: safe, diagnostics: { ...diagnostic, phase: failure?.phase, upstreamClass: failure?.upstreamClass,
          httpStatus: diagnostic.httpStatus ?? failure?.httpStatus } });
    },
  };
}
