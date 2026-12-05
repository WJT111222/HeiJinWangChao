import type { z } from 'zod';
import { DataError } from '../domain/common';
import type { BlackbookDiagnostic, BlackbookOperation, BlackbookStep } from '../services/ai/blackbookDiagnostic';
import type { AiClient } from '../services/ai/client';
import { AiError } from '../services/ai/errors';
import { embeddedJson } from '../services/validation/embeddedJson';
import type { AiMessage } from '../services/ai/protocols';
import { AuxiliaryModelResponse, type AuxiliaryModelInput } from './auxiliaryModelResponse';

export { auxiliaryFailureResponse as blackbookFailureResponse } from './auxiliaryModelResponse';
export type BlackbookInput = AuxiliaryModelInput;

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
  private capture: AuxiliaryModelResponse;

  constructor(input: BlackbookInput, private stage: BlackbookOperation) {
    this.capture = new AuxiliaryModelResponse(input, stage);
  }

  async run<T>(work: () => Promise<T>) {
    try {
      const value = await work();
      this.capture.complete();
      return value;
    } catch (error) {
      const failure = error instanceof Error ? error : new Error('Blackbook operation failed');
      const step = error instanceof DataError && ['DRAFT_CONFLICT', 'REVISION_CONFLICT', 'PHONE_TARGET', 'NOT_FOUND'].includes(error.code)
        ? 'timeline' : this.step;
      this.capture.fail(failure, { blackbook: { step, ...(this.issues ? { issues: this.issues } : {}) } },
        step === 'json' || step === 'structure');
      throw failure;
    }
  }

  at<T>(step: BlackbookStep, work: () => T): T {
    this.step = step;
    return work();
  }

  async generate(client: AiClient, messages: AiMessage[], signal: AbortSignal) {
    this.step = 'request';
    return this.capture.generate(client, messages, signal);
  }

  readOutput<T>(text: string, accept: (rows: readonly unknown[]) => T[]): T[] {
    this.step = 'json';
    for (const json of embeddedJson(text, this.capture.jsonOptions())) {
      this.step = 'structure';
      const rows = Array.isArray(json) ? json : 'posts' in json && Array.isArray(json.posts) ? json.posts : [json];
      const accepted = accept(rows);
      if (accepted.length) return accepted;
      if (!rows.length) this.addIssue({ path: '$', code: 'post_count', expectedCount: 1, actualCount: 0 });
    }
    const operation = this.stage === 'blackbook-refresh' ? 'refresh' : 'expand';
    throw new AiError('invalid_output', undefined, { fieldPath: `blackbook.${operation}.${this.step === 'json' ? 'json' : 'posts'}` });
  }

  readRow<T>(schema: z.ZodType<T>, input: unknown, index: number) {
    const result = schema.safeParse(input, { reportInput: true });
    if (!result.success) {
      for (const issue of result.error.issues) {
        if ((this.issues?.length ?? 0) >= 8) break;
        const path = [index, ...issue.path].map(key => typeof key === 'number' ? `[${key}]` : String(key))
          .join('.').replaceAll('.[', '[');
        switch (issue.code) {
          case 'invalid_type': {
            const expectedType = ['string', 'number', 'boolean', 'object', 'array', 'integer', 'null', 'undefined']
              .includes(issue.expected) ? issue.expected as Issue['expectedType']
              : issue.expected === 'safeint' ? 'integer' : 'other';
            this.addIssue({ path, code: issue.code, expectedType, actualType: inputType(issue.input) });
            break;
          }
          case 'too_small': case 'too_big': {
            const bound = issue.code === 'too_small' ? issue.minimum : issue.maximum;
            this.addIssue({ path, code: issue.code, ...(typeof bound === 'number' && path === `[${index}].index`
              ? { indexBound: bound } : {}) });
            break;
          }
          case 'invalid_format': case 'unrecognized_keys':
            this.addIssue({ path, code: issue.code });
            break;
          default:
            this.addIssue({ path, code: 'constraint' });
        }
      }
    }
    return result;
  }

  private addIssue(issue: Issue) {
    const issues = this.issues ??= [];
    if (issues.length < 8) issues.push(issue);
  }
}
