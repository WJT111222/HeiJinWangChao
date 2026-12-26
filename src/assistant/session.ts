import type { Turn } from './chatTypes';
import type { Incident } from '../services/feedback/incidents';
import { conversationTool } from './conversation';
import { diagnosticTools } from './diagnosticTools';
import { feedbackTool } from './feedback';
import { knowledgeTools } from './knowledgeTools';
import { createLibrary } from './library';
import { saveTools } from './saveTools';
import { settingsTools } from './settingsTools';
import { storyTools } from './storyTools';
import { worldbookTools } from './worldbookTools';
import { StaleRead, type ReadContext, type ReadGame } from './readContext';
import type { AssistantTool, ToolOutput } from './tools';

import type { ActionContext, ActionHost } from './actions';
import { bindActions, keyOf, knownAction } from './execution';
import type { FushengPermission } from './permissions';
import { requestedSources } from './requestedSources';

export { requestedSources };
export type ReadHost = Pick<ReadContext, 'scope' | 'repository' | 'settings' | 'workflow'> & {
  actions?: ActionHost;
  readonly incidents?: readonly Incident[];
  presentFeedback?: import('./feedbackDelivery').PresentFeedback;
  isCurrent?(records: readonly Incident[]): Promise<boolean>;
};

/** One task owns all caches. Parallel tools share a readonly transaction, never a live transaction across model calls. */
export function readSession(host: ReadHost, previous: readonly Turn[], question: string, secrets: readonly string[],
  library = createLibrary(), permission: FushengPermission = 'delegated') {
  const { scope, repository } = host;
  let pending: Promise<ReadGame> | undefined;
  let current: ReadGame | undefined;
  let contents: string | undefined;
  const gameCache = new Map<string, Promise<ToolOutput>>();
  const volatile = new Map<string, Promise<ToolOutput>>();
  const fixed = new Map<string, Promise<ToolOutput>>();

  // The comparison basis is distinct from the latest decoded snapshot. A refresh after
  // inference cannot silently turn a stale plan into permission to edit a newer state.
  let basis: string | undefined;
  let readBasis: string | undefined;
  function game(undo = false) {
    if (!repository || !scope) return Promise.reject(new Error('no save'));
    return pending ??= repository.loadGame(scope.saveId).then(snapshot => {
      const { state, instance } = snapshot;
      if (state.saveId !== scope.saveId || instance !== scope.instance || state.createdAt !== scope.createdAt)
        throw new StaleRead();
      const last = current?.state.journal.at(-1);
      if (!undo && last && current && state.journal[current.state.turnNumber - 1]?.turnId !== last.turnId) throw new StaleRead();
      // Memory compression and some edits can keep the same revision. This local comparison never leaves the task.
      const next = JSON.stringify(snapshot);
      if (contents !== undefined && next !== contents) gameCache.clear();
      contents = next;
      current = snapshot;
      return snapshot;
    });
  }

  const ctx: ReadContext = {
    scope, repository, settings: host.settings, game, question, secrets,
    get workflow() { return host.workflow; },
    ...requestedSources(question, previous),
  };

  function cached(tool: AssistantTool, cache: Map<string, Promise<ToolOutput>>): AssistantTool {
    return { ...tool, async run(args, signal) {
      signal.throwIfAborted();
      const key = tool.spec.name + '/' + keyOf(args);
      const hit = cache.get(key);
      if (hit) return hit;
      const call = tool.run(args, signal).then(result => {
        if (result.evidence.kind === 'missing') cache.delete(key);
        const evidence = { ...result.evidence, readAt: new Date().toISOString() };
        const fromGame = cache === gameCache || tool.capability.domain === 'workflow'
          || (result.data && typeof result.data === 'object'
            && 'saveRevision' in result.data && result.data.saveRevision !== undefined);
        if (fromGame && evidence.kind === 'live') readBasis = contents;
        if (scope && current && fromGame && evidence.kind === 'live') evidence.owner = {
          ...scope, turn: current.state.turnNumber, revision: current.state.revision,
          draftRevision: current.draft?.draftRevision,
        };
        return { ...result, evidence };
      }, error => { cache.delete(key); throw error; });
      cache.set(key, call);
      return call;
    } };
  }

  async function refresh(undo = false) {
    volatile.clear();
    if (!pending) return;
    pending = undefined;
    try { return await game(undo); }
    catch (error) {
      if (error instanceof StaleRead || current) throw new StaleRead();
      gameCache.clear();
      pending = undefined;
    }
  }

  let saved: ReadGame | undefined;
  function actions(hostActions: ActionHost) {
    const actionContext: ActionContext = {
      ...ctx, get workflow() { return host.workflow; },
      saveSettings: hostActions.saveSettings,
      observedWorkflow(snapshot) { saved = snapshot; },
      onVariablesSaved(snapshot) {
        saved = snapshot;
        hostActions.onVariablesSaved(snapshot);
      },
    };
    return bindActions(actionContext, {
      async before() {
        if (!scope) return;
        if (!pending) await game();
        const latest = await refresh();
        if (basis !== undefined && basis !== contents) return;
        saved = undefined;
        return latest;
      },
      async after(undo) {
        const latest = await refresh(undo);
        if (saved && (JSON.stringify(latest?.state) !== JSON.stringify(saved.state)
          || JSON.stringify(latest?.draft) !== JSON.stringify(saved.draft))) throw new StaleRead();
        // A settings write may have waited for another tab. Only the save receipt
        // from our own transaction is allowed to advance the next write's basis.
        if (saved) {
          basis = contents;
          readBasis = undefined;
        }
        return latest;
      },
    }, permission);
  }
  const writes = host.actions ? actions(host.actions) : [];
  const report = feedbackTool(question, host);
  const extensions = [
    cached(conversationTool(previous, secrets), fixed),
    ...(scope ? [...saveTools(ctx), ...storyTools(ctx)].map(tool => cached(tool, gameCache)) : []),
    // These sources can change independently of the save. Coalesce concurrent reads only.
    ...[...settingsTools(ctx), ...worldbookTools(ctx), ...(scope ? diagnosticTools(ctx) : [])]
      .map(tool => cached(tool, volatile)),
    ...writes,
    ...(report ? [report] : []),
  ];
  return {
    tools: knowledgeTools(library, extensions, tool => cached(tool, fixed)),
    knownAction,
    async beforeModel() {
      if (!writes.length || !scope) return;
      if (!pending) await game();
      if (basis === undefined || readBasis !== undefined) basis = readBasis ?? contents;
      readBasis = undefined;
    },
    async refresh() { await refresh(); },
  };
}
