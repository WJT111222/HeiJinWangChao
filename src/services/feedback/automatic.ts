import { submissionIdSchema } from './contract';
import type { Incident } from './incidents';
import { advanceOutbox, clearOutbox, type Result } from './outbox';
import { FeedbackRequestError, postFeedback } from './transport';

export interface DiagnosticSettings {
  reminders: boolean;
  automatic: boolean;
  deepAnalysis: boolean;
  legacyGrant?: string;
}
const settingPrefix = 'heijin.feedback.assistance.v1.';
const automaticKey = settingPrefix + 'automatic';
const consentKey = settingPrefix + 'automaticModelOutput';
const defaults: DiagnosticSettings = { reminders: true, automatic: false, deepAnalysis: false };
let snapshot = defaults;
const listeners = new Set<() => void>();

// Write the switches separately. A stale tab changing reminders must never restore reporting.
// A fresh local-only grant separates opt-ins. Off → on cannot revive earlier work.
function preferences() {
  try {
    const grant = submissionIdSchema.safeParse(localStorage.getItem(automaticKey)).data;
    return { reminders: localStorage.getItem(settingPrefix + 'reminders') !== 'false',
      deepAnalysis: localStorage.getItem(settingPrefix + 'deepAnalysis') === 'true', grant,
      includeContent: !!grant && localStorage.getItem(consentKey) === grant };
  } catch { return { reminders: true, deepAnalysis: false, grant: undefined, includeContent: false }; }
}

export function readDiagnosticSettings(): DiagnosticSettings {
  const { reminders, deepAnalysis, grant, includeContent } = preferences();
  const legacyGrant = includeContent ? undefined : grant;
  if (snapshot.reminders !== reminders || snapshot.deepAnalysis !== deepAnalysis ||
    snapshot.automatic !== Boolean(grant) || snapshot.legacyGrant !== legacyGrant)
    snapshot = { reminders, deepAnalysis, automatic: Boolean(grant), legacyGrant };
  return snapshot;
}

export function subscribeDiagnosticSettings(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Consent is bound to one opt-in. A stale upgrade button can never turn reporting on.
export function acceptAutomaticScope(grant: string): boolean {
  try {
    if (preferences().grant !== grant) return false;
    localStorage.setItem(consentKey, grant);
    return true;
  } catch { return false; }
  finally { changed(); }
}

export function updateDiagnosticSettings(changes: Partial<Omit<DiagnosticSettings, 'legacyGrant'>>): boolean {
  try {
    if (changes.automatic !== undefined) {
      const { grant } = preferences();
      if (changes.automatic && !grant) {
        // Keep the old grant key authoritative, including for revocation by an older tab.
        // Write consent first so a failed second write never enables reporting.
        const next = crypto.randomUUID();
        localStorage.setItem(consentKey, next);
        localStorage.setItem(automaticKey, next);
      } else if (!changes.automatic) {
        localStorage.setItem(automaticKey, '');
        if (grant && grant !== activeGrant) void clearOutbox(grant).catch(() => {});
      }
    }
    for (const key of ['reminders', 'deepAnalysis'] as const)
      if (changes[key] !== undefined) localStorage.setItem(settingPrefix + key, String(changes[key]));
    return true;
  } catch { return false; }
  finally { changed(); }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let activeGrant: string | undefined;
const sending = new Map<AbortController, string>();

async function processQueue(grant: string, event?: Incident | Result) {
  const scope = preferences();
  if (scope.grant !== grant) return;
  const { submission, wake } = await advanceOutbox(grant, navigator.onLine !== false, event, scope.includeContent);
  const current = preferences();
  if (current.grant !== grant || (!current.includeContent && submission?.feedback.kind === 'error' && submission.feedback.attachments)) {
    await clearOutbox(grant);
    return;
  }
  clearTimeout(timer);
  if (wake !== undefined) timer = setTimeout(() => run(grant), Math.max(0, wake - Date.now()));
  if (!submission) return;
  const controller = new AbortController();
  sending.set(controller, grant);
  let retry = false;
  try {
    await postFeedback(submission, controller.signal);
  } catch (error) {
    retry = error instanceof FeedbackRequestError && error.retryable;
  } finally { sending.delete(controller); }
  run(grant, { submissionId: submission.submissionId, retry });
}

function run(grant?: string, event?: Incident | Result) {
  // Storage/transport failures belong only to this optional feature. Never feed them back to game logs.
  if (grant) void processQueue(grant, event).catch(() => {});
}

export function queueAutomaticReport(incident: Incident) {
  run(preferences().grant, incident);
}

function wake() {
  const current = preferences().grant;
  // A different tab may clear all settings, bypassing this page's settings handler.
  if (activeGrant && activeGrant !== current) void clearOutbox(activeGrant).catch(() => {});
  activeGrant = current;
  clearTimeout(timer);
  for (const [controller, grant] of sending) if (grant !== current) controller.abort();
  run(current);
}

function changed() {
  wake();
  for (const listener of listeners) listener();
}

export function startAutomaticReports() {
  const storage = (event: StorageEvent) => { if (!event.key || event.key.startsWith(settingPrefix)) changed(); };
  window.addEventListener('storage', storage);
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', wake);
  wake();
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener('online', wake);
    window.removeEventListener('pageshow', wake);
    activeGrant = undefined;
    clearTimeout(timer);
  };
}
