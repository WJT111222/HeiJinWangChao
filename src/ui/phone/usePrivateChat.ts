import type { NpcManagementResult } from '../game/npcManagement';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DataError } from '../../domain/common';
import type { TurnDraft } from '../../domain/drafts';
import type { GameState } from '../../domain/state';
import { readAiConfig } from '../../services/ai/configuration';
import { CredentialVault } from '../../services/ai/credentials';
import type { BlackbookOperation } from '../../services/ai/blackbookDiagnostic';
import { attachFailureDiagnostic } from '../../services/ai/failureDiagnostic';
import { AiError } from '../../services/ai/errors';
import type { SaveRepository } from '../../services/storage/saveRepository';
import { sendGroupChat } from '../../workflows/groupChat';
import { expandBook, refreshBook } from '../../workflows/blackbook';
import type { BookSource } from '../../domain/blackbook';
import type { GroupAction } from '../../domain/phoneGroup';
import { sendPrivateChat } from '../../workflows/phoneChat';
import { StageGuard, withHeldStageLock } from '../../workflows/stageGuard';
import type { Settings } from '../settings/model';
import type { RuntimeLogReporter } from '../game/runtimeLog';
import type { PhoneOperationKind } from './PhoneGenerationStatus';

export function usePrivateChat(
  repository: SaveRepository,
  state: GameState,
  draft: TurnDraft | undefined,
  instance: string | null,
  settings: Settings,
  onSaved: (draft: TurnDraft) => void,
  onManaged: (result: NpcManagementResult) => void,
  reportRuntime: RuntimeLogReporter,
) {
  const [operation, setOperation] = useState<{ target: string; kind: PhoneOperationKind }>();
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [error, setError] = useState<{ target: string; kind?: PhoneOperationKind; message: string }>();
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const cancelled = useRef<StageGuard | null>(null);
  const active = useRef<StageGuard | null>(null);
  const bookFlight = useRef<{
    keys: Set<string>;
    result: Promise<Awaited<ReturnType<typeof expandBook>> | undefined>;
  } | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const live = useRef({ state, draft, instance, onSaved, onManaged });
  useLayoutEffect(() => {
    live.current = { state, draft, instance, onSaved, onManaged };
  });
  const marker = 'heijin.phone:' + state.saveId;
  const reportBookCacheRead = useCallback((stage: BlackbookOperation, error: unknown) => {
    attachFailureDiagnostic(error, { blackbook: { step: 'cache_read' } });
    reportRuntime(stage, 'failed', error);
  }, [reportRuntime]);
  useEffect(() => {
    let alive = true;
    setOperation(undefined);
    setError(undefined);
    setInputs({});
    setRemoteBusy(false);
    const events = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(marker);
    channel.current = events;
    async function sync() {
      if (!navigator.locks?.query) return;
      try {
        const locks = await navigator.locks.query();
        if (alive) setRemoteBusy(Boolean(locks.held?.some((lock) => lock.name === marker)));
      } catch {
        /* The request itself still requires a Web Lock. */
      }
    }
    async function refresh() {
      const fresh = await repository.loadGame(state.saveId);
      const current = live.current;
      if (!alive || current.instance !== (fresh.instance ?? null) || current.state.revision !== fresh.state.revision) return;
      const management = fresh.state.npcManagementRevision ?? 0;
      const currentManagement = current.state.npcManagementRevision ?? 0;
      if (management > currentManagement) current.onManaged(fresh);
      else if (management === currentManagement && fresh.draft && fresh.draft.draftRevision > (current.draft?.draftRevision ?? -1))
        current.onSaved(fresh.draft);
    }
    const update = () => {
      void sync();
      void refresh().catch(() => {});
    };
    if (events) events.onmessage = update;
    window.addEventListener('focus', update);
    void sync();
    return () => {
      alive = false;
      active.current?.dispose();
      active.current = null;
      bookFlight.current = null;
      window.removeEventListener('focus', update);
      events?.close();
      channel.current = null;
    };
  }, [repository, state.saveId, instance, marker]);
  useEffect(() => {
    if (!remoteBusy) return;
    const timer = setInterval(() => {
      void navigator.locks
        ?.query()
        .then((locks) => setRemoteBusy(Boolean(locks.held?.some((lock) => lock.name === marker))))
        .catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [remoteBusy, marker]);
  async function run<T>(npcId: string, kind: PhoneOperationKind, work: (guard: StageGuard) => Promise<T>): Promise<T | undefined> {
    if (active.current) return undefined;
    const guard = new StageGuard();
    active.current = guard;
    setOperation({ target: npcId, kind });
    setError(undefined);
    try {
      if (!navigator.locks) throw new AiError('concurrency_unavailable');
      const saved = await navigator.locks.request(marker, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new DataError('STORY_BUSY', '其他标签正在使用手机，请等操作完成后重试。');
        if (active.current !== guard || cancelled.current === guard) throw new AiError('cancelled');
        channel.current?.postMessage('busy');
        return work(guard);
      });
      if (active.current !== guard) return undefined;
      return saved;
    } catch (failure) {
      if (active.current === guard) {
        if (kind === 'book' && !(failure instanceof AiError && failure.code === 'cancelled'))
          reportRuntime(npcId === 'blackbook-refresh' ? 'blackbook-refresh' : 'blackbook-posts', 'failed', failure);
        setError({
          target: npcId,
          kind,
          message:
            failure instanceof AiError || failure instanceof DataError
              ? failure.message
              : '手机操作未保存，请重试。',
        });
      }
      return undefined;
    } finally {
      if (active.current === guard) {
        active.current = null;
        setOperation(undefined);
        setRemoteBusy(false);
        channel.current?.postMessage('idle');
      }
    }
  }
  useEffect(() => {
    setInputs(old => {
      const entries = Object.entries(old);
      const kept = entries.filter(([id]) => state.npc[id]?.phoneContact?.status === 'known');
      return kept.length === entries.length ? old : Object.fromEntries(kept);
    });
  }, [state.npc]);
  function contactRemoved(id: string) {
    setInputs(old => {
      if (!Object.hasOwn(old, id)) return old;
      const next = { ...old };
      delete next[id];
      return next;
    });
    setError(old => old?.target === id ? undefined : old);
    channel.current?.postMessage('idle');
  }
  function input() {
    return {
      state,
      draft,
      instance,
      settings,
      config: readAiConfig(localStorage),
      vault: new CredentialVault(sessionStorage, localStorage),
    };
  }
  async function send(npcId: string, text: string) {
    const saved = await run(npcId, 'private', (guard) =>
      sendPrivateChat(repository, guard, { ...input(), npcId, text }),
    );
    if (saved) onSaved(saved);
    return Boolean(saved);
  }
  async function group(groupId: string, action: GroupAction, hasAudience = true) {
    const kind = action.type === 'create' || action.type === 'invite' ? 'invite'
      : action.type === 'message' && hasAudience ? 'group' : 'local';
    const saved = await run(groupId, kind, (guard) =>
      sendGroupChat(repository, guard, { ...input(), groupId, action }),
    );
    if (saved) onSaved(saved);
    return Boolean(saved);
  }
  async function book(sources: BookSource[], isViewing: () => boolean) {
    const keys = sources.map((source) => source.key);
    while (bookFlight.current) {
      const flight = bookFlight.current;
      if (keys.every((key) => flight.keys.has(key))) return flight.result;
      const result = await flight.result;
      if (!isViewing() || (!result && keys.some((key) => flight.keys.has(key)))) return undefined;
    }
    if (!isViewing()) return undefined;
    // expandBook rechecks the current timeline and reads the cache before requesting missing posts.
    const flight = {
      keys: new Set(keys),
      result: run('blackbook', 'book', (guard) => expandBook(repository, guard, input(), sources)),
    };
    bookFlight.current = flight;
    try {
      return await flight.result;
    } finally {
      if (bookFlight.current === flight) bookFlight.current = null;
    }
  }
  async function abandon(npcId: string) {
    if (!draft || !window.confirm('放弃本回合的正文和候选？待结算聊天将原样保留。')) return;
    try {
      const restored = await withHeldStageLock(state.saveId, async () => {
        await repository.deleteDraft(state.saveId, draft.draftRevision, draft, instance);
        return repository.loadDraft(state.saveId);
      });
      if (restored && live.current.instance === instance) onSaved(restored);
      channel.current?.postMessage('idle');
    } catch {
      setError({ target: npcId, message: '草稿版本已变化，请重新读取后再试。' });
    }
  }
  return {
    send,
    group,
    contactRemoved,
    book,
    refreshBook: () => run('blackbook-refresh', 'book', (guard) => refreshBook(repository, guard, input())),
    books: repository.books,
    reportBookCacheRead,
    abandon,
    operation,
    error,
    inputs,
    edit: (id: string, value: string) => setInputs((old) => ({ ...old, [id]: value })),
    busy: Boolean(operation) || remoteBusy,
    cancel: () => {
      if (active.current?.cancel()) cancelled.current = active.current;
    },
  };
}
