import type { DiaryTask } from '../domain/pureLove/diaryTask';
import { diaryMessages } from '../prompts/diary';
import { AiClient } from '../services/ai/client';
import { readAiConfig } from '../services/ai/configuration';
import { CredentialVault, responseCredentialCheck } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { requestSnapshot } from '../services/ai/snapshot';
import { candidateResponseLimits } from '../services/ai/stageResponses';
import type { DiaryRepository } from '../services/storage/diaryRepository';

const active = new Map<string, AbortController>();
export function canCancelDiary(id: string) { return active.has(id); }
export function cancelDiary(id: string) { active.get(id)?.abort(); }

// Only invalidate the status view. No diary content or task snapshot travels between tabs.
const updates = new EventTarget();
const channel = 'heijin.diary-status';
export function watchDiaries(refresh: () => void) {
  const remote = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channel) : undefined;
  remote?.addEventListener('message', refresh);
  updates.addEventListener('change', refresh);
  return () => {
    remote?.close();
    updates.removeEventListener('change', refresh);
  };
}
export function diaryChanged() {
  updates.dispatchEvent(new Event('change'));
  if (typeof BroadcastChannel === 'function') {
    const remote = new BroadcastChannel(channel);
    remote.postMessage(null);
    remote.close();
  }
}

async function writeDiary(task: DiaryTask, signal: AbortSignal, timeoutSeconds: number) {
  const config = readAiConfig(localStorage);
  const vault = new CredentialVault(sessionStorage, localStorage);
  const snapshot = requestSnapshot(config, 'diary', vault);
  const containsCredential = responseCredentialCheck(config, vault);
  const messages = await diaryMessages(task.context);
  const result = await new AiClient().generate(snapshot, messages, { signal, timeoutSeconds });
  if (result.outputLimited || result.text.length > candidateResponseLimits.text) throw new AiError('output_limit');
  if (!result.text.trim()) throw new AiError('empty');
  if (containsCredential(result.text)) throw new AiError('invalid_output');
  return result.text;
}

// This lock is per diary, never a turn, memory or save lock. Only a queued job can start automatically.
// A running ticket without its owner means delivery is uncertain, even if the page just reloaded.
export async function runDiary(store: DiaryRepository, task: DiaryTask, timeoutSeconds: number, retry = false) {
  if ((task.status === 'failed') !== retry) return;
  await navigator.locks.request('heijin.diary:' + task.id, { ifAvailable: true }, async lock => {
    if (!lock) return;
    if (task.status === 'running') {
      await store.fail(task, '上次请求中断，服务端可能已处理。未自动重发，重试可能再次计费。');
      diaryChanged();
      return;
    }
    const claimed = await store.claim(task);
    if (!claimed) return;
    const controller = new AbortController();
    active.set(task.id, controller);
    diaryChanged();
    try {
      const body = await writeDiary(claimed, controller.signal, timeoutSeconds);
      if (controller.signal.aborted) throw new AiError('cancelled');
      await store.complete(claimed, body);
    } catch (error) {
      const message = error instanceof AiError ? new AiError(error.code).message : '日记生成或归档失败，请检查渠道和本地存储。';
      await store.fail(claimed, message);
    } finally {
      active.delete(task.id);
      diaryChanged();
    }
  });
}

export async function resumeDiaries(store: DiaryRepository, saveId: string, instance: string | null,
  worldEnabled: boolean, timeoutSeconds: number) {
  const tasks = await store.list(saveId, instance);
  await Promise.all(tasks.filter(job => job.status === 'running' ||
    (job.status === 'queued' && (!job.automatic || worldEnabled)))
    .map(job => runDiary(store, job, timeoutSeconds)));
}
