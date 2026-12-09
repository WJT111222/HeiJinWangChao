import { afterEach, expect, it } from 'vitest';
import { AiError } from '../services/ai/errors';
import { attachFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { observeResponseBody, type ResponseBodyObservation } from '../services/ai/responseBodyObservation';
import { StageResponseStore, stageResponses } from '../services/ai/stageResponses';
import { feedbackSchema } from '../services/feedback/contract';
import { prepareErrorPayload, FeedbackCorrelation } from '../services/feedback/report';
import { currentRuntimeLogs, markRecoveredFailures, runtimeLogEvent } from '../ui/game/runtimeLog';

afterEach(() => stageResponses.clear());

it('counts bytes from an interrupted HTTP body without exposing the unparsed fragment', async () => {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const signal = new AbortController();
  const response = new Response(new ReadableStream<Uint8Array>({ start: controller => { stream = controller; } }));
  const records: ResponseBodyObservation[] = [];
  const observed = observeResponseBody(response, signal.signal, value => records.push(value), 1);
  const encoded = new TextEncoder().encode('  {"text":"雨');
  const reader = response.body!.getReader();
  stream.enqueue(encoded);
  expect((await reader.read()).value).toEqual(encoded);
  // A second pull allows both branches to observe the first chunk before the socket fails.
  const more = new TextEncoder().encode('声');
  stream.enqueue(more);
  expect((await reader.read()).value).toEqual(more);
  signal.abort();
  expect(records[0]).toEqual({ wireState: 'reading' });
  await observed;
  expect(records.at(-1)).toEqual({ wireState: 'partial', wireBytes: encoded.byteLength + more.byteLength, wireBody: undefined });
  stream.close();
});

it('keeps blackbook response text in the existing evicting store and scrubs credentials on both views', () => {
  const store = new StageResponseStore();
  const scope = { saveId: 'same-save', stage: 'blackbook-refresh' as const };
  const id = store.begin(scope);
  const text = '  {"access_token":"echoed-token","body":"original","other":"active-credential"}\n';
  store.update(id, { status: 'failed', text, wireBody: JSON.stringify({ content: text }), wireState: 'complete' }, ['active-credential']);
  const record = store.getSnapshot()[0];
  expect(record.text).toBe('  {"access_token":"[凭证已隐藏]","body":"original","other":"[密钥已隐藏]"}\n');
  expect(record.wireBody).toBe(JSON.stringify({ content: record.text }));
  store.update(id, { wireState: 'partial', wireBody: '  {"access_token":"incomplete-token' }, []);
  expect(store.getSnapshot()[0].wireBody).not.toContain('incomplete-token');
  for (let i = 0; i < 6; i++) store.begin(scope);
  expect(store.getSnapshot().find(item => item.id === id)).toBeUndefined();
});

it('keeps phone failures with the current save across turns and out of bare or opt-in feedback attachments', () => {
  const scope = { saveRef: 'same-save', turnRef: 'earlier-turn' };
  const failure = new AiError('invalid_json', 200);
  attachFailureDiagnostic(failure, { blackbook: { step: 'json' } });
  const row = runtimeLogEvent(1, 'blackbook-refresh', 'failed', failure, scope);
  const result = runtimeLogEvent(2, 'story', 'completed', undefined, scope);
  expect(markRecoveredFailures([row], result)).toEqual([row]);
  expect(currentRuntimeLogs([row, result], { ...scope, turnRef: 'new-turn' })).toEqual([row]);
  expect(currentRuntimeLogs([row, result], { ...scope, saveRef: 'other-save' })).toEqual([]);
  const responseId = stageResponses.begin({ saveId: scope.saveRef, turnId: scope.turnRef, stage: 'blackbook-refresh' });
  stageResponses.update(responseId, { status: 'failed', text: 'private-reply', wireBody: 'private-wire' }, []);
  new FeedbackCorrelation().record(row, scope.saveRef, scope.turnRef);
  const feedback = prepareErrorPayload([row], stageResponses.getSnapshot(), { content: true, reasoning: true })('');
  expect(feedbackSchema.safeParse(feedback).success).toBe(true);
  expect(feedback.errors[0]).toMatchObject({ stage: 'blackbook-refresh', code: 'invalid_json', diagnostic: { blackbook: { step: 'json' } } });
  expect(feedback.attachments).toBeUndefined();
  expect(JSON.stringify(feedback)).not.toMatch(/private-reply|private-wire/);
});
