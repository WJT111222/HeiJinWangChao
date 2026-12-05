import { modelJsonOptions } from '../services/ai/modelJsonOptions';
// 临时原文、请求统计及错误回执共用页面内存中的请求 ID。
import type { ModuleRecord } from '../prompts/composer';
import { type AuxiliaryModelOperation } from '../services/ai/blackbookDiagnostic';
import { type AiClient, type AiResponse } from '../services/ai/client';
import { browserCredentials } from '../services/ai/credentials';
import { AiError, safeAiError } from '../services/ai/errors';
import { attachFailureDiagnostic, carryFailureDiagnostic, diagnosticSecrets, publishDiagnosticModel, type FailureDiagnostic } from '../services/ai/failureDiagnostic';
import type { AiMessage } from '../services/ai/protocols';
import { requestSnapshot } from '../services/ai/snapshot';
import { stageResponses } from '../services/ai/stageResponses';
import type { sendPrivateChat } from './phoneChat';

export type AuxiliaryModelInput = Omit<Parameters<typeof sendPrivateChat>[2], 'npcId' | 'text'>;
const failureLinks = new WeakMap<object, string>();
export function auxiliaryFailureResponse(error: unknown) {
  return error && typeof error === 'object' ? failureLinks.get(error) : undefined;
}

export class AuxiliaryModelResponse {
  private id?: string;
  private response?: AiResponse;
  private secrets: readonly string[] = [];
  private generation = stageResponses.generation();
  private contentChars?: number;
  private bytes?: number;

  constructor(private input: AuxiliaryModelInput, private operation: AuxiliaryModelOperation) {}

  async generate(client: AiClient, messages: AiMessage[], signal: AbortSignal, modules: ModuleRecord[] = []) {
    const { config, vault, state, draft, settings } = this.input;
    const snapshot = this.operation === 'system-shop-refresh' ? requestSnapshot(config, 'variables', vault)
      : requestSnapshot(config, 'phone', vault, { route: 'blackbook' });
    this.secrets = [...diagnosticSecrets(snapshot), ...browserCredentials()];
    const id = stageResponses.begin({
      saveId: state.saveId, turnId: draft?.turnId, stage: this.operation,
      protocol: snapshot.channel.protocol, baseSaveRevision: state.revision,
      model: publishDiagnosticModel(snapshot.model, undefined, this.secrets),
    }, this.generation);
    this.id = id;
    let text = '';
    const response = await client.generate(snapshot, messages, {
      signal, stream: false, ...(this.operation === 'system-shop-refresh' ? { singleTransport: true } : {}), timeoutSeconds: settings.runtime.timeoutSeconds,
      inspection: {
        ...(this.operation === 'system-shop-refresh' ? { kind: 'system-shop' as const } : { kind: 'blackbook' as const, bookOperation: this.operation }),
        responseId: id, saveId: state.saveId, mode: draft?.turnKind ?? 'regular', revision: state.revision, modules,
      },
      onRawTextDelta: delta => {
        text += delta;
        this.contentChars = text.length;
        stageResponses.update(id, { text }, this.secrets);
      },
      onResponseBody: observation => {
        if (observation.wireState === 'complete') this.bytes = observation.wireBytes;
        stageResponses.update(id, observation, this.secrets);
      },
    });
    this.response = response;
    this.contentChars ??= response.text.length;
    if (!text) stageResponses.update(id, { text: response.text }, this.secrets);
    stageResponses.update(id, { status: 'received' }, this.secrets);
    return response.text;
  }

  jsonOptions() {
    return this.response && modelJsonOptions(this.response, () => {
      if (this.id) stageResponses.update(this.id, { diagnostics: { jsonRepaired: true } }, this.secrets);
    });
  }

  complete() {
    if (this.id) stageResponses.update(this.id, { status: 'validated' }, this.secrets);
  }

  fail(failure: Error, details: Partial<FailureDiagnostic>, parsing: boolean) {
    if (this.response) carryFailureDiagnostic(this.response, failure);
    attachFailureDiagnostic(failure, {
      ...details,
      ...(this.contentChars !== undefined ? { contentChars: this.contentChars } :
        failure instanceof AiError && failure.code === 'empty' ? { contentChars: 0 } : {}),
      ...(this.bytes !== undefined ? { bytes: this.bytes } : {}),
      ...(parsing && this.response ? { parseInputChars: this.response.text.length } : {}),
    }, this.secrets);
    if (this.id) {
      stageResponses.update(this.id, { status: 'failed', error: safeAiError(failure) }, this.secrets);
      failureLinks.set(failure, this.id);
    }
  }
}
