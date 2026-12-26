import type { JsonRepairOptions } from '../validation/jsonSyntax';
import { storyOpeningStartId } from '../../domain/openingTime';
import { historicalPerspective, timeOutcome } from '../../domain/timePreflight';
import { GameTimeSchema } from '../../domain/common';
import type { TurnDraft } from '../../domain/drafts';
import type { GameState } from '../../domain/state';
import type { Settings } from '../../ui/settings/model';
import { unwrapCodeFence } from '../validation/codeFence';
import { parsePartialVariables } from '../validation/partialOutputs';
import { InvalidClockCandidate } from '../validation/clockCandidate';
import { AiError, manualRetryOnly, safeAiError } from './errors';
import type { AiClient } from './client';
import { cappedSnapshot, type RequestSnapshot } from './snapshot';
import { stageResponses } from './stageResponses';

const instruction = '仅补算本幕实际结束的 worldClock。原命令的值不是带时区的 ISO 日期时间。根据正式起点、已发生的正文和时间规划，按 timeZone 在故事日期的偏移返回当地 ISO 日期时间 JSON 字符串；旧档沿用原偏移。不得更改所在地或猜测抵达。不能把预计事件当成事实；依据不足返回 null。';
const maxRepairBytes = 8192, maxRepairTokens = 128;

interface ClockRepairContext {
  state: GameState;
  draft: TurnDraft;
  settings: Settings;
  snapshot: RequestSnapshot;
  client: AiClient;
  secrets: readonly string[];
  signal?: AbortSignal;
  budgetAvailable: boolean;
  generation: number;
  originalResponseId: string;
  basis?: import('./inspection').InspectionBasis;
  jsonRepair?: JsonRepairOptions;
}

async function validateReplacement(error: InvalidClockCandidate, time: string, state: GameState, draft: TurnDraft, repair?: JsonRepairOptions) {
  const result = await parsePartialVariables(error.replace(time), state, draft, repair);
  // A different clock can invalidate another action. Never credit a repair that loses a companion write.
  if (result.settlement?.skipped.length || !result.commands.some(command =>
    command.type === 'SetWorldClock' && command.worldClock === time)) throw error;
  return result;
}

export async function parseSceneWithClockRepair(text: string, context: ClockRepairContext) {
  const { state, draft, settings, snapshot, client, secrets, signal, budgetAvailable, generation } = context;
  const repair = { ...context.jsonRepair, secrets };
  try {
    const result = await parsePartialVariables(text, state, draft, repair);
    const reused = result.commands.some(c => c.type === 'SetWorldClock' && c.commandId === storyOpeningStartId(draft.storyRevision));
    return { result, ...(reused ? { notes: ['复用正文开局时间'] } : {}) };
  }
  catch (error) {
    if (!(error instanceof InvalidClockCandidate) || !error.unique || draft.turnKind !== 'regular' || !draft.story ||
        draft.story.variableGuideRawTruncated || typeof error.statement.value !== 'string') throw error;
    if (signal?.aborted) throw new AiError('cancelled');
    // These two domain contracts already prescribe an exact value. An interrupt deadline is only an upper bound.
    const fixed = historicalPerspective(state, draft) ? state.worldClock :
      draft.story.variableGuide.some(guide => guide.group === 'time' && guide.subjectHint === 'time:pause')
        ? timeOutcome(state, draft)?.at : undefined;
    if (fixed) return { result: await validateReplacement(error, fixed, state, draft, repair), notes:['已使用本幕已核验的固定时钟重新校验原候选。'] };
    if (!settings.runtime.failureAutoRetry || !budgetAvailable || !snapshot.channel.compatibility.maxOutputTokens) throw error;
    const material = JSON.stringify({ start: state.worldClock, timeZone: state.timeZone, attempted: error.statement.value,
      narrative: draft.story.narrative, guide: draft.story.variableGuideRaw ?? draft.story.variableGuide,
      action: draft.userInput });
    if (new TextEncoder().encode(instruction + material).length > maxRepairBytes ||
        secrets.some(secret => [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1,-1)].some(key => material.includes(key)))) throw error;
    if (signal?.aborted) throw new AiError('cancelled');
    const channel = snapshot.channel;
    const capped = cappedSnapshot(snapshot, maxRepairTokens);
    const note = '仅补算第 ' + ((error.details?.commandIndex ?? 0) + 1) + ' 条命令的 worldClock，其他命令沿用原始候选。';
    const timeoutSeconds = Math.min(settings.runtime.timeoutSeconds, 30);
    const basis = context.basis && { ...context.basis, stream: false, timeoutSeconds };
    const responseId = stageResponses.begin({ basis, saveId: state.saveId, turnId: draft.turnId, stage: 'variables', repairOf: context.originalResponseId,
      protocol: channel.protocol, storyRevision: draft.storyRevision, baseSaveRevision: state.revision,
      draftRevision: draft.draftRevision, executionRevision: draft.executionRevision,
      stageRequestRevision: draft.stageRequestRevisions.variables, basedOnEntityRevision: draft.entities?.candidateRevision }, generation);
    try {
      const reply = await client.generate(capped, [{ role:'system', content:instruction }, { role:'user', content:material }], {
        signal, stream: false, timeoutSeconds,
        inspection:{ kind:'stage', basis, responseId, mode:draft.turnKind, saveId:state.saveId, revision:state.revision, storyRevision:draft.storyRevision, modules:[] },
      });
      stageResponses.update(responseId, { text:reply.text, status:'received', notes:[note] }, secrets);
      if (signal?.aborted) throw new AiError('cancelled');
      let time: unknown;
      const body = unwrapCodeFence(reply.text);
      if (body !== reply.text && secrets.some(secret => [secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)]
        .some(key => reply.text.includes(key)))) throw error;
      try { time = JSON.parse(body); } catch { throw error; }
      const valid = GameTimeSchema.safeParse(time);
      if (!valid.success || reply.outputLimited || Date.parse(valid.data) < Date.parse(state.worldClock)) throw error;
      const result = await validateReplacement(error, valid.data, state, draft, repair);
      stageResponses.update(responseId, { status:'validated', notes:[note] }, secrets);
      return { result, notes:[note] };
    } catch (failure) {
      // Never escalate a failed single-field repair to a new paid full-stage attempt.
      const stopped = failure instanceof AiError ? failure : new AiError('variable_runtime');
      manualRetryOnly.add(stopped);
      stageResponses.update(responseId, { status:'failed', error:safeAiError(stopped), notes:[note] }, secrets, stopped);
      throw stopped;
    }
  }
}
