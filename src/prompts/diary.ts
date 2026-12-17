import type { AiMessage } from '../services/ai/protocols';
import { readEffectivePrompt } from './loader';

export async function diaryMessages(context: string): Promise<AiMessage[]> {
  return [
    { role: 'system', content: await readEffectivePrompt('pureLove.diary') },
    { role: 'user', content: context },
  ];
}
