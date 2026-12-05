import type { AiResponse } from './client';
import { requestInspections } from './inspection';
import { attachFailureDiagnostic, readFailureDiagnostic } from './failureDiagnostic';
import type { JsonRepairOptions } from '../validation/jsonSyntax';

export function modelJsonOptions(response: AiResponse, onRepaired?: () => void): JsonRepairOptions {
  return {
    outputLimited: response.outputLimited,
    finishReason: readFailureDiagnostic(response)?.finishReason,
    onRepaired: () => {
      attachFailureDiagnostic(response, { jsonRepaired: true });
      try { requestInspections.recordJsonRepair(response); } catch { /* Observation cannot affect parsing. */ }
      onRepaired?.();
    },
  };
}
