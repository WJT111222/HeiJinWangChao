import { createContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ReadHost } from '../../assistant/session';
import { queueAutomaticReport, readDiagnosticSettings, startAutomaticReports, subscribeDiagnosticSettings } from '../../services/feedback/automatic';
import { incidentFromError, incidentFromLog, incidentKey, type Incident } from '../../services/feedback/incidents';
import type { RuntimeLogEntry } from '../game/runtimeLog';
import type { Settings } from '../settings/model';

export interface Fault {
  incident: Incident;
  // Page-only references for local inspection. Attachment data is never serialized as part of a fault.
  entry?: RuntimeLogEntry;
  turnId?: string;
  assistantId?: string;
}

type Snapshot = { latest?: Fault; visible?: Fault; analysis?: string };
export function createInbox() {
  const listeners = new Set<() => void>();
  const history: Fault[] = [];
  const recentlySeen = new Map<string, number>();
  let state: Snapshot = {};
  let analysis: AbortController | undefined;
  let runtime: (() => Settings['runtime']) | undefined;
  let nextReminder = 0;
  function publish(changes: Partial<Snapshot>) {
    state = { ...state, ...changes };
    listeners.forEach(listener => listener());
  }
  function incidents(assistantId?: string) {
    return history.filter(row => (row.incident.stage !== 'assistant' || row.assistantId === assistantId)
      && !row.entry?.diagnostic?.retry?.recovered).map(row => row.incident);
  }
  function capture(fault: Fault) {
    if (!runtime) return;
    history.push(fault);
    if (history.length > 50) history.shift();
    const { incident, entry } = fault;
    const preferences = readDiagnosticSettings();
    // A retained attempt may still be recovered by the game's own retry.
    if (entry?.diagnostic?.retry?.scheduled) return;
    if (preferences.automatic) {
      // Keep the original incident for explicit delegation. Its object identity
      // can link to model output, which may contain private tool arguments.
      const { stage, time, code, classification } = incident;
      queueAutomaticReport(stage === 'assistant' && code === 'tool_protocol'
        ? { stage, time, code, classification } : incident);
    }
    const now = Date.now();
    for (const [key, until] of recentlySeen) if (now >= until) recentlySeen.delete(key);
    const key = incidentKey(incident) + '|' + (fault.assistantId ?? '');
    if (now < nextReminder || recentlySeen.has(key)) return;
    recentlySeen.set(key, now + 120_000);
    nextReminder = now + 15_000;
    analysis?.abort();
    const analyze = preferences.deepAnalysis && incident.stage !== 'assistant';
    publish({ latest: fault, visible: preferences.reminders && !state.visible ? fault : state.visible,
      analysis: analyze ? '正在请助手分析…' : undefined });
    if (!analyze) return;
    const { signal } = analysis = new AbortController();
    void import('../../assistant/faultAnalysis').then(async module => {
      if (!runtime || signal.aborted || !readDiagnosticSettings().deepAnalysis) return;
      const result = await module.analyzeFault(incident, runtime(), signal);
      if (!signal.aborted) publish({ analysis: result });
    }).catch(() => {
      // No recursive assistant failure events, retries or automatic repairs.
      if (!signal.aborted) publish({ analysis: '深度分析暂不可用，仍可使用本地检查和匿名反馈。' });
    });
  }
  return {
    attach(getRuntime: () => Settings['runtime']) {
      runtime = getRuntime;
      const unsubscribe = subscribeDiagnosticSettings(() => {
        const { reminders, deepAnalysis } = readDiagnosticSettings();
        if (!deepAnalysis) analysis?.abort();
        publish({ ...(!reminders && { visible: undefined }), ...(!deepAnalysis && { analysis: undefined }) });
      });
      return () => { runtime = undefined; analysis?.abort(); unsubscribe(); };
    },
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    incidents,
    async canSubmit(scope: ReadHost['scope'], host: Pick<ReadHost, 'repository' | 'workflow'>,
      records: readonly Incident[], assistantId?: string) {
      if (!runtime || !records.length) return false;
      // Storage failures themselves must remain reportable when IndexedDB is unavailable.
      if (scope && records.some(row => row.stage !== 'storage')) {
        if (!host.repository) return false;
        try {
          // Existing readonly key + control check. No save decoding or lazy control creation.
          await host.repository.readOfficialEdition(scope.saveId, scope.instance ?? null);
        } catch { return false; }
        const game = host.workflow?.actions;
        if (!game || game.state.saveId !== scope.saveId || game.instance !== scope.instance
          || game.state.createdAt !== scope.createdAt) return false;
      }
      // Check the selected objects after the asynchronous read, never substitute newer matches.
      const available = incidents(assistantId);
      return !!runtime && records.every(item => available.includes(item));
    },
    log(entry: RuntimeLogEntry, turnId?: string) {
      const incident = incidentFromLog(entry);
      if (incident) capture({ incident, entry, turnId });
    },
    failure(stage: 'assistant' | 'storage', failure: unknown, assistantId?: string) {
      const incident = incidentFromError(stage, failure);
      if (incident) capture({ incident, assistantId });
    },
    activateAssistant(id?: string) {
      const { visible } = state;
      if (visible?.incident.stage === 'assistant' && visible.assistantId !== id) publish({ visible: undefined });
    },
    dismiss() { publish({ visible: undefined }); },
    clear() {
      analysis?.abort();
      history.length = 0;
      publish({ latest: undefined, visible: undefined, analysis: undefined });
    },
  };
}

export const FaultContext = createContext<ReturnType<typeof createInbox> | undefined>(undefined);

export function useFaultInbox(owner: string, settings: Settings) {
  const latest = useRef(settings);
  useLayoutEffect(() => { latest.current = settings; }, [settings]);
  const inbox = useMemo(() => createInbox(), [owner]);
  useLayoutEffect(() => inbox.attach(() => latest.current.runtime), [inbox]);
  useEffect(() => startAutomaticReports(), []);
  return inbox;
}
