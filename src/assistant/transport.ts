import { linkModelFeedback } from '../services/feedback/report';
import { candidateResponseLimits, safeResponseText } from '../services/ai/stageResponses';
import { AiClient, type RequestOptions } from '../services/ai/client';
import { browserCredentials } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { redactInspection } from '../services/ai/inspection';
import { secretFor, type RequestSnapshot } from '../services/ai/snapshot';
import { nativeRound, resultMessages } from './nativeTools';
import type { AssistantModel, ModelInput } from './taskTypes';

/** One factory per task. The caller supplies text-mode history or native results, never both. */
export function createAssistantModel(
  snapshot: RequestSnapshot,
  options: Pick<RequestOptions, 'timeoutSeconds' | 'streamTimeouts' | 'stream'>,
  client = new AiClient(),
): AssistantModel {
  if (snapshot.stage !== 'assistant') throw new AiError('configuration');
  const { protocol } = snapshot.channel;
  const history: Record<string, unknown>[] = [];
  const round = async ({ messages, signal, tools, results, onDelta }: ModelInput, onRawTextDelta: (delta: string) => void) => {
    const secrets = [secretFor(snapshot), ...browserCredentials()];
    const clean = (value: string) => safeResponseText(value, secrets);
    // After a rejected native batch the next round has no paired results.
    // The task supplies the earlier valid exchanges as canonical text pairs.
    if (!results.length) history.length = 0;
    const previous = history.at(-1);
    if (tools.length && results.length && previous) {
      const safeResults = results.map(({ id, name, content }) => ({ id: clean(id), name: clean(name), content: clean(content) }));
      history.push(...resultMessages(protocol, safeResults, previous));
    }
    const assistantTools = nativeRound(protocol, redactInspection(tools, secrets), history);
    const prompt = messages.map(({ role, content }) => ({ role, content: clean(content) }));
    const reply = await client.generate(snapshot, prompt, {
      onRawTextDelta,
      stream: options.stream ?? true, streamTimeouts: options.streamTimeouts, timeoutSeconds: options.timeoutSeconds,
      automaticRelay: true, signal, onDelta, assistantTools, recordInspection: false,
    });
    const text = clean(reply.text);
    if (!assistantTools.hasCalls || assistantTools.needsEnvelope) {
      history.length = 0;
      return { text, usage: reply.usage, ...(assistantTools.needsEnvelope && { toolFinish: true }) };
    }
    const { message, calls } = assistantTools.exchange(text);
    if (tools.length) history.push(redactInspection(message, secrets));
    return { text, calls: redactInspection(calls, secrets), usage: reply.usage };
  };

  return async input => {
    // A fresh buffer per request, including when a provider rejects a tool reply or the stream breaks.
    let partial = '', truncated = false;
    try {
      return await round(input, delta => {
        const room = candidateResponseLimits.text - partial.length;
        partial += delta.slice(0, room);
        truncated ||= delta.length > room;
      });
    } catch (error) {
      if (!input.signal.aborted && error instanceof Error && partial)
        linkModelFeedback(error, { text: partial, truncated, protocol }, {
          messages: input.messages, secrets: [secretFor(snapshot), ...browserCredentials()],
        });
      throw error;
    }
  };
}
