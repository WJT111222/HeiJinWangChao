import type { z } from 'zod';
import { DataError } from '../domain/common';
import type { BlackbookDiagnostic, BlackbookOperation, BlackbookStep } from '../services/ai/blackbookDiagnostic';
import type { AiClient, AiResponse } from '../services/ai/client';
import { AiError, safeAiError } from '../services/ai/errors';
import { attachFailureDiagnostic, carryFailureDiagnostic, diagnosticSecrets } from '../services/ai/failureDiagnostic';
import { browserCredentials } from '../services/ai/credentials';
import { requestSnapshot } from '../services/ai/snapshot';
import { stageResponses } from '../services/ai/stageResponses';
import type { AiMessage } from '../services/ai/protocols';
import type { sendPrivateChat } from './phoneChat';

export type BlackbookInput = Omit<Parameters<typeof sendPrivateChat>[2], 'npcId' | 'text'>;
const failedResponses = new WeakMap<object, string>();

export function blackbookFailureResponse(error: unknown) {
  return error && typeof error === 'object' ? failedResponses.get(error) : undefined;
}

type Issue = NonNullable<BlackbookDiagnostic['issues']>[number];
function inputType(value: unknown): Issue['actualType'] {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ||
      typeof value === 'object' || typeof value === 'undefined') return typeof value as Issue['actualType'];
  return 'other';
}

export class BlackbookObservation {
  private step: BlackbookStep = 'preparation';
  private issues?: Issue[];
  private id?: string;
  private response?: AiResponse;
  private secrets: readonly string[] = [];
  private generation = stageResponses.generation();
  private contentChars?: number;
  private bytes?: number;

  constructor(private input: BlackbookInput, private stage: BlackbookOperation) {}

  async run<T>(work: () => Promise<T>) {
    try {
      const value = await work();
      if (this.id) stageResponses.update(this.id, { status: 'validated' }, this.secrets);
      return value;
    } catch (error) {
      const failure = error instanceof Error ? error : new Error('Blackbook operation failed');
      const step = error instanceof DataError && ['DRAFT_CONFLICT', 'REVISION_CONFLICT', 'PHONE_TARGET', 'NOT_FOUND'].includes(error.code)
        ? 'timeline' : this.step;
      if (this.response) carryFailureDiagnostic(this.response, failure);
      const parseInput = ['json', 'structure'].includes(step) ? this.response?.text.length : undefined;
      attachFailureDiagnostic(failure, {
        blackbook: { step, ...(this.issues ? { issues: this.issues } : {}) },
        ...(this.contentChars !== undefined ? { contentChars: this.contentChars } :
          failure instanceof AiError && failure.code === 'empty' ? { contentChars: 0 } : {}),
        ...(this.bytes !== undefined ? { bytes: this.bytes } : {}),
        ...(parseInput !== undefined ? { parseInputChars: parseInput } : {}),
      }, this.secrets);
      if (this.id) {
        stageResponses.update(this.id, { status: 'failed', error: safeAiError(failure) }, this.secrets);
        failedResponses.set(failure, this.id);
      }
      throw failure;
    }
  }

  at<T>(step: BlackbookStep, work: () => T): T {
    this.step = step;
    return work();
  }

  async generate(client: AiClient, messages: AiMessage[], signal: AbortSignal) {
    this.step = 'request';
    const { config, vault, state, draft, settings } = this.input;
    const snapshot = requestSnapshot(config, 'phone', vault, { route: 'blackbook' });
    this.secrets = [...diagnosticSecrets(snapshot), ...browserCredentials()];
    const id = stageResponses.begin({
      saveId: state.saveId, turnId: draft?.turnId, stage: this.stage,
      protocol: snapshot.channel.protocol, baseSaveRevision: state.revision,
    }, this.generation);
    this.id = id;
    let text = '';
    const response = await client.generate(snapshot, messages, {
      signal, stream: false, timeoutSeconds: settings.runtime.timeoutSeconds,
      inspection: { kind: 'blackbook', bookOperation: this.stage, responseId: id, saveId: state.saveId,
        mode: draft?.turnKind ?? 'regular', revision: state.revision, modules: [] },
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

  parse<T>(text: string, schema: z.ZodType<T>): T {
    this.step = 'json';
    let value: unknown;
    try { value = JSON.parse(text); }
    catch { throw new AiError('invalid_json'); }
    this.step = 'structure';
    const result = schema.safeParse(value, { reportInput: true });
    if (result.success) return result.data;
    this.issues = result.error.issues.slice(0, 8).map(issue => {
      const path = issue.path.map(key => typeof key === 'number' ? `[${key}]` : String(key))
        .join('.').replaceAll('.[', '[') || '$';
      switch (issue.code) {
        case 'invalid_type': {
          const expectedType = ['string', 'number', 'boolean', 'object', 'array', 'integer', 'null', 'undefined']
            .includes(issue.expected) ? issue.expected as Issue['expectedType']
            : issue.expected === 'safeint' ? 'integer' : 'other';
          return { path, code: issue.code, expectedType, actualType: inputType(issue.input) };
        }
        case 'too_small': case 'too_big': {
          const boundary = issue.code === 'too_small' ? issue.minimum : issue.maximum;
          if (path === '$' && Array.isArray(issue.input) && typeof boundary === 'number')
            return { path, code: 'post_count', expectedCount: boundary, actualCount: issue.input.length };
          return { path, code: issue.code };
        }
        case 'invalid_format': case 'unrecognized_keys':
          return { path, code: issue.code };
        default:
          return { path, code: 'constraint' };
      }
    });
    throw new AiError('invalid_output');
  }

  invalidBatch(expectedCount: number, actualCount: number): never {
    this.issues = [{ path: '$', code: expectedCount !== actualCount ? 'post_count' : 'duplicate_index', expectedCount, actualCount }];
    throw new AiError('invalid_output');
  }
}
