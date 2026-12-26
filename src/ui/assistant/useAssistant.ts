import { assistantName, type CustomAssistant } from '../../assistant/character';
import { FaultContext } from './faultInbox';
import type { Incident } from '../../services/feedback/incidents';
import type { PendingFeedback } from '../../assistant/feedbackDelivery';
import { feedbackChoice } from '../../assistant/feedbackIntent';
import { runLocalFeedback } from '../../assistant/feedback';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Thread, Turn } from '../../assistant/chatTypes';
import { createThreads, type AssistantScope } from '../../assistant/threads';
import { createLibrary } from '../../assistant/library';
import type { ReadHost } from '../../assistant/session';
import { cleanText } from '../../assistant/privacy';
import { fushengPermissionKey, readFushengPermission, saveFushengPermission } from '../../assistant/permissions';
import { runTask } from '../../assistant/task';
import { createAssistantModel } from '../../assistant/transport';
import { aiConfigKey, assistantRouteKey } from '../../services/ai/configuration';
import { assistantApiKey, assistantRoute, assistantSnapshot } from '../../assistant/api';
import { browserCredentials } from '../../services/ai/credentials';
import { safeAiError } from '../../services/ai/errors';
import { storyStreamLimits, type Settings } from '../settings/model';

function selectedModel() {
  try {
    const { mode, model } = assistantRoute(localStorage);
    return (mode === 'dedicated' ? '助手专属 · ' : '') + cleanText(model, browserCredentials());
  } catch {
    return '请在 API 设置中选择渠道';
  }
}

function interrupted(thread: Thread): Thread {
  return { ...thread, turns: thread.turns.map(turn => turn.status === 'running' ? {
    ...turn, status: 'stopped', receipts: turn.receipts.map(row => {
      const op = row.evidence.operation;
      if (op?.status !== 'pending') return row;
      const detail = '任务已停止，保存结果仍待核实。请重新查询，勿重复提交。';
      return { ...row, evidence: { ...row.evidence, excerpt: detail, operation: { ...op, status: 'unknown' as const, detail } } };
    }),
  } : turn) };
}

interface Active {
  controller: AbortController;
  draft: string;
  thread?: Thread;
}

export function useAssistant(scope: AssistantScope, settings: Settings,
  host: Omit<ReadHost, 'scope' | 'settings' | 'isCurrent'> & { isCurrent(): Promise<boolean> }, custom?: CustomAssistant) {
  // The app remounts the dialog whenever its save instance changes.
  const faults = useContext(FaultContext);
  const [store] = useState(() => createThreads(scope, custom?.id));
  const [library] = useState(() => createLibrary());
  const latest = useRef(settings);
  useLayoutEffect(() => { latest.current = settings; }, [settings]);
  // A stopped transaction can settle while a later answer is streaming.
  // Its final receipts must survive every subsequent save of that same thread.
  const completed = useRef(new Map<string, Turn['receipts']>());
  const [resume, setResume] = useState<(() => void) | undefined>();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [selected, setSelected] = useState('');
  const [ready, setReady] = useState(false);
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [clearError, setClearError] = useState(false);
  const [permission, setPermission] = useState(() => readFushengPermission(localStorage));
  const [native, setNative] = useState(false);
  const [stream, setStream] = useState(settings.runtime.streamStory);
  const [model, setModel] = useState(selectedModel);
  const refreshModel = () => setModel(selectedModel());
  const active = useRef<Active | null>(null);
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (!event.key || [assistantApiKey, assistantRouteKey, aiConfigKey].includes(event.key)) refreshModel();
      if ((!event.key || event.key === fushengPermissionKey) && !active.current)
        setPermission(readFushengPermission(localStorage));
    }
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingFeedback, setPendingFeedback] = useState<PendingFeedback>();
  // A tool can reach the reminder after the player has already started composing.
  useLayoutEffect(() => { if (input) pendingFeedback?.typing(true); }, [input, pendingFeedback]);
  const current = threads.find(thread => thread.id === selected);

  function togglePermission() {
    if (custom || active.current) return;
    try {
      const currentMode = readFushengPermission(localStorage);
      setPermission(saveFushengPermission(localStorage, currentMode === 'autonomous' ? 'delegated' : 'autonomous'));
    } catch {
      // A failed local preference write grants no new permission.
    }
  }

  function save(thread: Thread) {
    void store.save(thread).catch(() => setMemoryOnly(true));
  }

  useLayoutEffect(() => {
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
        if (running.thread) void store.save(interrupted(running.thread)).catch(() => undefined);
      }
    };
  }, [store]);

  function display(thread: Thread) {
    setThreads(rows => [thread, ...rows.filter(row => row.id !== thread.id)]);
    setSelected(thread.id);
  }
  function stop() {
    pendingFeedback?.cancel();
    const running = active.current;
    active.current = null;
    if (!running) return;
    running.controller.abort();
    setResume(undefined);
    setPendingFeedback(undefined);
    if (running.thread) {
      const stopped = interrupted(running.thread);
      display(stopped);
      save(stopped);
    } else {
      // Stopped before the first model call. Don't persist a blank or truncated thread.
      setInput(draft => draft || running.draft);
    }
    setBusy(false);
    setPermission(readFushengPermission(localStorage));
  }
  // Another tab may have saved new instructions for this same assistant.
  useLayoutEffect(() => { if (active.current) stop(); }, [custom?.revision]);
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
    if (pendingFeedback) {
      const choice = feedbackChoice(input, assistantName(custom));
      if (choice) {
        setInput('');
        if (choice === 'cancel') pendingFeedback.cancel();
        else {
          pendingFeedback.omit();
          pendingFeedback.typing(false);
        }
      }
      return;
    }
    if (active.current || !ready) return;
    const question = regenerate ? current?.turns.at(-1)?.question : input.trim();
    if (!question) return;
    const secrets = browserCredentials();
    const text = cleanText(question, secrets);
    // A failed or stopped replacement must not erase the last good answer and its sources.
    const turns = current?.turns ?? [];
    const retry = regenerate ? turns.at(-1) : undefined;
    const original = retry?.status === 'done' ? retry : turns.find(turn => turn.id === retry?.replaces);
    const previousRun = [retry, original].find(row => row?.receipts.some(r => r.evidence.operation));
    const previous = turns.slice(0, original ? turns.indexOf(original) : retry ? -1 : undefined);
    const base = {
      id: current?.id ?? crypto.randomUUID(), title: current?.title ?? Array.from(text).slice(0, 36).join(''),
      updatedAt: Date.now(), turns: previous,
    };
    const taskPermission = custom ? 'delegated' : readFushengPermission(localStorage);
    setPermission(taskPermission);
    const running: Active = { controller: new AbortController(), draft: regenerate ? '' : input };
    active.current = running;
    if (!regenerate) setInput('');
    setBusy(true);
    function update(turn: Turn) {
      if (active.current !== running) {
        if (turn.status === 'stopped' && turn.receipts.some(r => r.evidence.operation)) {
          completed.current.set(turn.id, turn.receipts);
          void store.finishStopped(base.id, turn).catch(() => setMemoryOnly(true));
          setThreads(rows => rows.map(thread => thread.id !== base.id ? thread : {
            ...thread, turns: thread.turns.map(row => row.id === turn.id && row.status === 'stopped'
              ? { ...row, receipts: turn.receipts } : row),
          }));
        }
        return;
      }
      const last = running.thread?.turns.at(-1);
      const keep = original && turn.status !== 'done';
      const history = previous.map(old => {
        const receipts = completed.current.get(old.id);
        return receipts ? { ...old, receipts } : old;
      });
      const thread = { ...base, turns: keep
        ? [...history, original, { ...turn, replaces: original.id }]
        : [...history, turn] };
      running.thread = thread;
      display(thread);
      // Persist milestones, never a separate transaction per stream fragment.
      if (turn.status !== 'running' || turn.id !== last?.id || turn.receipts !== last.receipts) save(thread);
    }
    function onFailure(failure: unknown) {
      if (active.current === running) faults?.failure('assistant', failure, custom?.id);
    }
    const incidents = faults?.incidents(custom?.id) ?? [];
    const isCurrent = async (records: readonly Incident[]) => active.current === running && await host.isCurrent()
      && !!faults && await faults.canSubmit(scope, host, records, custom?.id) && active.current === running;
    try {
      function presentFeedback(pending?: PendingFeedback) {
        if (active.current === running) setPendingFeedback(pending);
      }
      if (feedbackChoice(text, assistantName(custom))) {
        update({ id: crypto.randomUUID(), status: 'done', question: text, requests: 0, receipts: [],
          answer: '当前没有待发送的反馈。已经发出的反馈无法撤回。' });
        return;
      }
      if (await runLocalFeedback({ question: text, incidents, signal: running.controller.signal, isCurrent, update,
        name: assistantName(custom), presentFeedback, previousRun: previousRun ?? retry })) return;
      if (active.current !== running) return;
      const snapshot = assistantSnapshot(sessionStorage, localStorage);
      const runtime = settings.runtime;
      // Opening a large save or editing a character does not require the tool graph.
      const { readSession } = await import('../../assistant/session');
      if (active.current !== running) return;
      const session = readSession({
        scope, incidents, isCurrent, presentFeedback, actions: previousRun ? undefined : host.actions, settings: () => latest.current, repository: host.repository,
        get workflow() { return scope ? host.workflow : undefined; },
      }, previous, text, secrets, library, taskPermission);
      await runTask({
        ...session, onFailure, previousRun, custom, permission: taskPermission,
        async refresh() {
          await session.refresh();
          // A different tab may have switched or deleted this character without a broadcast.
          if (!await host.isCurrent() && active.current === running) stop();
        },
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
      onFailure(error);
      update({
        id: crypto.randomUUID(), status: 'failed', question: text,
        answer: '', requests: 0, receipts: previousRun?.receipts ?? [], error: cleanText(safeAiError(error).message, secrets),
      });
    } finally {
      if (active.current === running) {
        active.current = null;
        setBusy(false);
        setPermission(readFushengPermission(localStorage));
        refreshModel();
      }
    }
  }
  return {
    custom, name: assistantName(custom), threads, current, busy, resume, ready, memoryOnly, clearError, model, refreshModel, input, setInput,
    stream, setStream, native, setNative, permission, togglePermission, select, clear, stop, send, pendingFeedback, presentFeedback: setPendingFeedback,
  };
}
