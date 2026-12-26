import { queueAutomaticReport } from '../../services/feedback/automatic';
import { incidentFromLog, previewIncidents } from '../../services/feedback/incidents';
import { linkModelFeedback } from '../../services/feedback/report';
import type { RuntimeLogEntry } from '../../ui/game/runtimeLog';

// Import the pipeline together so response and incident references share the same Vite module graph.
export function captureModelFailure(stage: 'variables' | 'world', text: string) {
  const entry: RuntimeLogEntry = { id: 1, stage, kind: 'failed', message: '', timestamp: new Date().toISOString(),
    code: stage === 'variables' ? 'invalid_output' : 'invalid_json' };
  linkModelFeedback(entry, { text });
  const incident = incidentFromLog(entry)!;
  queueAutomaticReport(incident);
  return previewIncidents([incident]).errors[0].attachmentStatus;
}
