import { insertPlayerWorldbook, worldbookWire, type PlayerWorldbook } from '../../prompts/playerWorldbook';
import { array, record, type AiMessage } from '../../services/ai/protocols';
import type { RequestSnapshot } from '../../services/ai/snapshot';
import type { Sampling } from '../package';
import { originalRequestWire } from './wire';

// 2.1.9-3 folds user messages into JSON text in the context tool. Give the
// one-shot processor opaque slots only for our own optional containers. Refill
// those slots in its result, never search player text for worldbook tags.
export function originalWorldbook(messages: readonly AiMessage[], book: PlayerWorldbook) {
  const id = crypto.randomUUID();
  const source = insertPlayerWorldbook(messages, book, messages, (index) => ({
    role: 'user',
    content: id + '\n' + index + ':' + id,
  }));
  const slot = new RegExp('(\\\\n|\\n)?' + id + '(\\\\n|\\n)(\\d+):' + id, 'g');
  function wire(snapshot: RequestSnapshot, processed: unknown, stream: boolean, sampling?: Sampling) {
    const request = record(processed);
    return worldbookWire(book, (selection) => {
      const contents = new Map<number, string>();
      insertPlayerWorldbook(messages, selection, messages, (index, message) => {
        contents.set(index, message.content);
        return message;
      });
      const filled = array(request.messages).flatMap((raw) => {
        const message = record(raw);
        if (typeof message.content !== 'string' || !message.content.includes(id)) return [message];
        const content = message.content.replace(slot, (_, prefix: string, line: string, index: string) => {
          const text = contents.get(Number(index));
          if (!text) return '';
          return (prefix ?? '') + (line === '\n' ? text : JSON.stringify(text).slice(1, -1));
        });
        return content ? [{ ...message, content }] : [];
      });
      return originalRequestWire(snapshot, { ...request, messages: filled }, stream, sampling);
    });
  }
  return { source, wire, id };
}
