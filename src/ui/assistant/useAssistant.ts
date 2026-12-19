import { useEffect, useRef, useState } from 'react';
import type { Thread, Turn } from '../../assistant/chatTypes';
import { createThreads, type AssistantScope } from '../../assistant/threads';
import { createLibrary } from '../../assistant/library';
import { readSession, type ReadHost } from '../../assistant/session';
import { cleanText } from '../../assistant/privacy';
import { runTask } from '../../assistant/task';
import { createAssistantModel } from '../../assistant/transport';
import { readAiConfig } from '../../services/ai/configuration';
import { browserCredentials, CredentialVault } from '../../services/ai/credentials';
import { safeAiError } from '../../services/ai/errors';
import { requestSnapshot, resolveModelRoute } from '../../services/ai/snapshot';
import { storyStreamLimits, type Settings } from '../settings/model';

function selectedModel() {
  try {
    return cleanText(resolveModelRoute(readAiConfig(localStorage), 'assistant').model, browserCredentials());
  } catch {
    return '请在设置中分配模型';
  }
}

function interrupted(thread: Thread): Thread {
  return { ...thread, turns: thread.turns.map(turn => turn.status === 'running' ? { ...turn, status: 'stopped' } : turn) };
}

interface Active {
  controller: AbortController;
  thread: Thread;
}

export function useAssistant(scope: AssistantScope, settings: Settings, host: Omit<ReadHost, 'scope' | 'settings'>) {
  // The app remounts the dialog whenever its save instance changes.
  const [store] = useState(() => createThreads(scope));
  const [library] = useState(() => createLibrary());
  const latest = useRef(settings);
  useEffect(() => { latest.current = settings; }, [settings]);
  const [resume, setResume] = useState<(() => void) | undefined>();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [selected, setSelected] = useState('');
  const [ready, setReady] = useState(false);
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [clearError, setClearError] = useState(false);
  const [native, setNative] = useState(false);
  const [stream, setStream] = useState(settings.runtime.streamStory);
  const [model, setModel] = useState(selectedModel);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<Active | null>(null);
  const current = threads.find(thread => thread.id === selected);

  function save(thread: Thread) {
    void store.save(thread).catch(() => setMemoryOnly(true));
  }

  useEffect(() => {
    let mounted = true;
    void store.list().then(rows => {
      if (!mounted) return;
      setThreads(rows.map(interrupted));
      setSelected(rows[0]?.id ?? '');
    }).catch(() => { if (mounted) setMemoryOnly(true); })
      .finally(() => { if (mounted) setReady(true); });
    return () => {
      mounted = false;
      const running = active.current;
      active.current = null;
      if (running) {
        running.controller.abort();
        void store.save(interrupted(running.thread)).catch(() => undefined);
      }
    };
  }, [store]);

  function display(thread: Thread) {
    setThreads(rows => [thread, ...rows.filter(row => row.id !== thread.id)]);
    setSelected(thread.id);
  }
  function stop() {
    const running = active.current;
    active.current = null;
    if (!running) return;
    running.controller.abort();
    setResume(undefined);
    const stopped = interrupted(running.thread);
    display(stopped);
    save(stopped);
    setBusy(false);
  }
  function select(id: string) {
    stop();
    setSelected(id);
    setInput('');
  }
  function clear() {
    if (!current) return;
    stop();
    setClearError(false);
    setThreads(rows => rows.filter(row => row.id !== current.id));
    setSelected('');
    setInput('');
    void store.remove(current.id).catch(() => {
      setClearError(true);
      setThreads(rows => [...rows, interrupted(current)]);
    });
  }

  async function send(regenerate = false) {
    if (active.current || !ready) return;
    const question = regenerate ? current?.turns.at(-1)?.question : input.trim();
    if (!question) return;
    const secrets = browserCredentials();
    const text = cleanText(question, secrets);
    // A failed or stopped replacement must not erase the last good answer and its sources.
    const turns = current?.turns ?? [];
    const retry = regenerate ? turns.at(-1) : undefined;
    const original = retry?.status === 'done' ? retry : turns.find(turn => turn.id === retry?.replaces);
    const previous = turns.slice(0, original ? turns.indexOf(original) : retry ? -1 : undefined);
    const base = {
      id: current?.id ?? crypto.randomUUID(), title: current?.title ?? Array.from(text).slice(0, 36).join(''),
      updatedAt: Date.now(), turns: previous,
    };
    const running: Active = { controller: new AbortController(), thread: base };
    active.current = running;
    if (!regenerate) setInput('');
    setBusy(true);
    function update(turn: Turn) {
      if (active.current !== running) return;
      const last = running.thread.turns.at(-1);
      const keep = original && turn.status !== 'done';
      const thread = { ...base, turns: keep
        ? [...previous, original, { ...turn, replaces: original.id }]
        : [...previous, turn] };
      running.thread = thread;
      display(thread);
      // Persist milestones, never a separate transaction per stream fragment.
      if (turn.status !== 'running' || turn.id !== last?.id || turn.receipts.length !== last.receipts.length) save(thread);
    }
    try {
      const snapshot = requestSnapshot(readAiConfig(localStorage), 'assistant', new CredentialVault(sessionStorage, localStorage));
      setModel(cleanText(snapshot.model, secrets));
      const runtime = settings.runtime;
      const session = readSession({
        scope, settings: () => latest.current, repository: host.repository,
        get workflow() { return scope ? host.workflow : undefined; },
      }, previous, text, secrets, library);
      await runTask({
        ...session,
        onRepeat: () => new Promise<void>(resolve => {
          setResume(() => () => {
            setResume(undefined);
            resolve();
          });
        }),
        model: createAssistantModel(snapshot, {
          stream, timeoutSeconds: runtime.timeoutSeconds, streamTimeouts: storyStreamLimits(runtime),
        }),
        native, inGame: !!scope, previous, question: text, label: snapshot.model,
        secrets, signal: running.controller.signal, update,
      });
    } catch (error) {
      update({
        id: crypto.randomUUID(), status: 'failed', question: text,
        answer: '', requests: 0, receipts: [], error: cleanText(safeAiError(error).message, secrets),
      });
    } finally {
      if (active.current === running) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  return {
    threads, current, busy, resume, ready, memoryOnly, clearError, model, input, setInput,
    stream, setStream, native, setNative, select, clear, stop, send,
  };
}
