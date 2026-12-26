import { incidentSummary, type Incident } from '../services/feedback/incidents';
import { storyStreamLimits, type Settings } from '../ui/settings/model';
import { assistantSnapshot } from './api';
import { toolLike } from './toolEnvelope';
import { createAssistantModel } from './transport';

// Opt-in analysis gets the same finite projection as anonymous reporting. No chat,
// tool registry, character instructions, save context or inspection cache is attached.
export async function analyzeFault(incident: Incident, runtime: Settings['runtime'], signal: AbortSignal) {
  signal.throwIfAborted();
  const model = createAssistantModel(assistantSnapshot(sessionStorage, localStorage), {
    stream: false, timeoutSeconds: runtime.timeoutSeconds, streamTimeouts: storyStreamLimits(runtime),
  });
  const answer = await model({
    messages: [
      { role: 'system', content: '你是《黑金王朝》的故障分析助手。只根据技术摘要，简短区分已知事实、可能原因和安全排查步骤。不要索取密钥，不声称执行了修复或上报。' },
      { role: 'user', content: incidentSummary(incident) },
    ],
    tools: [], results: [], signal, onDelta() {},
  });
  if (!answer.text.trim() || answer.outputLimited || answer.toolFinish || answer.calls?.length || toolLike(answer.text)) throw new Error('没有完整分析结果');
  return answer.text.trim();
}
