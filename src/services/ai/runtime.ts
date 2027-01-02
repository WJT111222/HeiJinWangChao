import { plainUpdate } from '../../domain/updateInspection';
import { modelJsonOptions } from './modelJsonOptions';
import { invalidCandidateEnvelope, recoverCandidateEnvelope } from '../validation/candidateEnvelopeRecovery';
import { isOracleId } from '../../presets/meowssiah/versions';
import { oracle219Id } from '../../presets/meowssiah219/definition';
import { usesSpreset } from '../../presets/spreset/definition';
import { parsePartialEntities } from '../validation/partialOutputs';
import { canonicalJson } from '../../domain/worldbook/canonical';
import { StoryClock } from '../../presets/tavern/timing';
import { preparationSeconds, withStoryPreparation } from './storyPreparation';
import { prepareWorldbookRequest } from '../worldbook/injection';
import { storyTriggerInput } from '../worldbook/storyWorldbook';
import { loadMainWorldview, missingWorldview } from '../worldbook/mainWorldview';
import { isPeinture } from '../../presets/peintureSettings';
import { nativeOutputTool, nativeReferenceRecords } from '../../presets/nativeDelivery';
import { captureAssistantPreferences, ensureNativeDeliveryHost, withTavernRequest, type StoryContext } from '../../presets/tavern/hostState';
import { presetResponseText } from '../../presets/tavern/responsePostprocess';
import { isCorridor } from '../../presets/corridor/versions';
import { corridorTool } from '../../presets/corridor/config';
import { xiajinId } from '../../presets/xiajinLiangyuan/config';
import { xiajinContinuation, xiajinPartial } from '../../presets/xiajinLiangyuan/response';
import { corridorPartial } from '../../presets/corridor/response';
import { promptReady, tavernGeneration, type GenerationType } from '../../presets/tavern/events';
import { nativeDeliveryId } from '../../presets/settings';
import { captureStoryWriting, canResumeWriting, type AssistantSelection } from '../../presets/library';
import { parseSceneWithClockRepair } from './clockRepair';
import { parsePartialWorld } from '../validation/partialOutputs';
import { decisionEntryDiagnostics, nearbyDiagnostics } from '../validation/worldOutput';
import { worldNormalizationNotes } from '../validation/worldSceneWrites';
import type { LegacyContinuationConsent } from '../../workflows/legacyContinuation';
import type { StoryWriting } from '../../domain/storyWriting';
import { storyStreamLimits } from '../../ui/settings/model';
import { DataError } from '../../domain/common';
import { annotateOpeningFailure } from '../validation/openingDiagnostic';
import { StoryValidationError } from '../../domain/storyDiagnostics';
import { openingTimeZone } from '../../domain/openingTime';
import { historicalPerspective } from '../../domain/timePreflight';
import { withoutCurrentDecisionGuides } from '../../domain/events/decisionEntries';
import { presentPendingDecisions, validateStoryEventInteractions } from '../../domain/events/interactions';
import { AiError, manualRetryOnly } from './errors';
import { browserPromptOrder } from '../../prompts/order';
import { composePrompt, composeTextVariablesPrompt } from '../../prompts/composer';
import { checkedInput } from '../../prompts/context';
import type { ComposeInput } from '../../prompts/context';
import { parseStoryEnvelope, parseVariables } from '../validation/aiOutputs';
import type { AiConfig, AiStage } from './configuration';
import { channelCredentials, type CredentialVault } from './credentials';
import { requestSnapshot, type RequestSnapshot } from './snapshot';
import { markVariableContextFailure, withVariableContext } from './variableContextDiagnostic';
import { AiClient, interruptedStoryResponse, interruptedTavernText } from './client';
import { persistAutomaticRelay } from './automaticRelayPreference';
import type { RequestOptions } from './client';
import { variableFailure } from '../validation/variableDiagnostics';
import { storyFailure } from '../validation/storyDiagnostics';
import { attachFailureDiagnostic, attachObservedRequest, carryFailureDiagnostic, diagnosticSecrets, failurePhase, publishDiagnosticModel, reasoningTagPresence, readFailureDiagnostic, scanStoryTags } from './failureDiagnostic';
import type { FailureDiagnostic } from './failureDiagnostic';
import { stageResponses, safeStreamResponseText, responseLimitsFor } from './stageResponses';
import { safeAiError } from './errors';
import { mergeResponseDiagnostics } from './responseContent';
import type { RawResponseObservation, ResponseDiagnostics } from './responseContent';
import { continuationInstruction, mergeContinuation, trimIncompleteTag } from '../../domain/storyContinuation';
import type { StoryFailureText } from '../../domain/storyContinuation';
import { normalTextFinish, splitLeadingThink } from './compat';

/** 正文续写：已写出的截断原文（已隐藏凭证）。只用于正文阶段。 */
export interface StageRequestOptions extends Omit<RequestOptions, 'tavernType' | 'playerWorldbook'> { saveInstance?: string | null; candidateFailure?: unknown; allowClockRepair?: boolean; frozenStoryChannel?: RequestSnapshot; presetSelection?: AssistantSelection; continuation?: { partial: string; consent?: LegacyContinuationConsent } }
/**
 * 正文请求失败时收到的内容（去掉前导 <think> 推理；续写时为与已写部分拼接后的全文），供上层保存为可续写的截断正文。
 * 以失败对象为键，不进入错误消息或诊断展示。
 */
export const storyFailureText = new WeakMap<object, StoryFailureText>();

// Only append fixed feedback on an already authorized retry of an unreadable candidate.
function candidateRetryInstruction(stage: AiStage, failure: unknown) {
  if (!(failure instanceof AiError) || stage === 'story') return;
  if (stage === 'world' && (failure.details?.worldRule === 'json' || failure.details?.fieldPath === 'worldEnvelope.commandBlock'))
    return '上次场外命令区未能解析。请重新交付完整场外候选，保留 worldCommands、taskCommands、eventCommands 分组，只填写本阶段有权写入的事实。';
  if (stage !== 'world' && failure.code === 'variable_text_syntax')
    return '上次文本命令区无法完整解析。请依据同一正文重新交付本阶段命令，使用一个完整的 <命令> 区块，每条操作单列，右侧值使用合法 JSON。';
  if (stage === 'entities' && failure.details?.domainRule === 'missing_contact_declaration_target')
    return '上次接触名单含没有档案的人物。接触者只能使用正式 NPC 的稳定 ID，或本批有合法建档的同一 ID；保持已发生的正文与接触权限。';
}

// 阶段请求只返回候选。一次受预算约束的时钟补算复用同一渠道，写库仍由工作流负责。
export async function runStageRequest(
  input: ComposeInput & { stage: AiStage },
  config: AiConfig,
  vault: CredentialVault,
  options: StageRequestOptions = {},
  client = new AiClient(),
) {
  try {
    if (input.stage !== 'story') return await runStageRequestUnchecked(input, config, vault, options, client);
    const selection = options.presetSelection === undefined
      ? captureAssistantPreferences(!options.continuation && !input.legacyNotificationRecovery) : options.presetSelection;
    const storyOptions = { ...options, presetSelection: selection };
    if (options.stream === false && !selection) return await runStageRequestUnchecked(input, config, vault, storyOptions, client);
    const clock = options.storyClock ?? new StoryClock();
    const timeout = options.timeoutSeconds ?? input.settings.runtime.timeoutSeconds;
    const preparation = preparationSeconds(timeout);
    const limits = options.stream === false ? { idle: timeout, total: preparation } : storyStreamLimits(input.settings.runtime);
    return await withStoryPreparation(options.signal, clock, limits, preparation, (signal, prepared) =>
      runStageRequestUnchecked(input, config, vault, { ...storyOptions, storyClock: clock, signal }, client, prepared));
  }
  catch (error) {
    // Geography can fail while composing any stage, before a response exists.
    if (input.draft && error instanceof StoryValidationError && error.code === 'OPENING_TIME') {
      const failure = variableFailure(error, 'context');
      manualRetryOnly.add(failure);
      throw annotateOpeningFailure(failure, input.state, input.draft, { count: 0 });
    }
    if (input.stage !== 'variables') throw error;
    const failure = error instanceof AiError && error.details?.variableStep ? error
      : markVariableContextFailure(error, 'runtime.prepare');
    throw variableFailure(failure, 'context');
  }
}
async function runStageRequestUnchecked(input: ComposeInput & { stage: AiStage }, config: AiConfig,
  vault: CredentialVault, stageOptions: StageRequestOptions, client: AiClient, prepared?: () => void) {
  const { continuation: requestedContinuation, frozenStoryChannel, presetSelection: suppliedSelection, ...options } = stageOptions;
  if (requestedContinuation && input.stage !== 'story') throw new AiError('configuration');
  if (input.orderOverrides && input.orderPreferences) throw new AiError('configuration');
  const orderPreferences = withVariableContext(input.stage, 'runtime.preferences', () =>
    input.orderOverrides ? undefined : (input.orderPreferences ?? browserPromptOrder()));
  const captured = checkedInput({ ...input, orderPreferences }) as ComposeInput & { stage: AiStage };
  if (captured.stage === 'world' && captured.draft?.variables?.validation === 'validated')
    parseVariables(JSON.stringify(captured.draft.variables.result), captured.state, captured.draft);
  if (frozenStoryChannel && (captured.stage !== 'story' || frozenStoryChannel.stage !== 'story')) throw new AiError('configuration');
  const snapshot = frozenStoryChannel ?? withVariableContext(captured.stage, 'runtime.snapshot',
    () => requestSnapshot(config, captured.stage, vault));
  const nativeAllowed = captured.stage === 'story' && !requestedContinuation && !captured.legacyNotificationRecovery;
  const selected = captured.stage === 'story' && suppliedSelection === undefined
    ? captureAssistantPreferences(nativeAllowed) : suppliedSelection;
  const presetSelection = selected === nativeDeliveryId && !nativeAllowed ? null : structuredClone(selected);
  let writing = captured.stage === 'story' ? await captureStoryWriting(presetSelection, captured.settings.prompts) : undefined;
  if (requestedContinuation && captured.draft?.storyPartial && writing) {
    const previous = captured.draft.storyPartial.writing;
    if (!previous) {
      if (!requestedContinuation.consent?.writing)
        throw new AiError('configuration', undefined, { fieldPath: 'tavern.writing_unknown' });
      if (canonicalJson(requestedContinuation.consent?.writing) !== canonicalJson(writing))
        throw new AiError('configuration', undefined, { fieldPath: 'tavern.writing_changed' });
      writing = { ...writing, prefixSource: 'unknown' };
    } else {
      if (!await canResumeWriting(previous, writing, presetSelection))
        throw new AiError('configuration', undefined, { fieldPath: 'tavern.writing_changed' });
      if (previous.prefixSource) writing = { ...writing, prefixSource: previous.prefixSource };
    }
  }
  const type = requestedContinuation ? 'continue' : captured.draft?.story || captured.draft?.storyPartial
    || captured.draft?.failures.some(f => f.stage === 'story') ? 'regenerate' : 'normal';
  const generation = stageResponses.generation();
  // Formal stages supply the snapshot checked by the live repository before any draft mutation.
  if (!captured.worldview && (requestedContinuation || captured.stage !== 'story')) throw missingWorldview();
  captured.worldview ??= await loadMainWorldview();
  if (options.signal?.aborted) throw new AiError('cancelled');
  const run = () => executePrepared(captured, snapshot, presetSelection, type, config, vault, options, requestedContinuation, client, generation, writing, prepared);
  if (!presetSelection || captured.stage !== 'story' || usesSpreset(presetSelection)) return run();
  if (presetSelection === nativeDeliveryId) await ensureNativeDeliveryHost(options.signal);
  const recent = captured.state.journal.slice(-captured.settings.memory.immediateWindowSize);
  const chatLength = 1 + recent.reduce((sum, entry) => sum + 1 + Number(Boolean(captured.historyActions?.[entry.turnId])), 0);
  return withTavernRequest({ ...captured, stage: 'story' }, snapshot.channel.protocol, type, presetSelection === nativeDeliveryId ? undefined : presetSelection.overrides,
    () => tavernGeneration(type, options.signal, false, chatLength, () => {
      options.storyClock?.first('generationEventsDoneMs');
      return run();
    }));
}

async function executePrepared(captured: ComposeInput & { stage: AiStage }, snapshot: RequestSnapshot,
  presetSelection: AssistantSelection | undefined, type: GenerationType, config: AiConfig, vault: CredentialVault,
  stageOptions: StageRequestOptions, requestedContinuation: StageRequestOptions['continuation'], client: AiClient, generation: number, writing?: StoryWriting, prepared?: () => void) {
  const { allowClockRepair = true, candidateFailure, saveInstance, ...options } = stageOptions;
  const prompt = captured.stage === 'variables'
    ? await composeTextVariablesPrompt({ ...captured, stage: 'variables', cotAllowed: snapshot.useCot })
    : await composePrompt({ ...captured, cotAllowed: snapshot.useCot }, presetSelection);
  // 续写：上下文与原请求完全相同（缓存前缀不变），末尾追加已写部分（assistant）与续写指令（user）。
  const continuation = requestedContinuation ? { partial: trimIncompleteTag(requestedContinuation.partial) } : undefined;
  const isolatedLiterature = captured.stage === 'story' && usesSpreset(presetSelection);
  const scripted = captured.stage === 'story' && !!presetSelection && !isolatedLiterature;
  const writingId = typeof presetSelection === 'object' ? presetSelection?.definition.id : undefined;
  const composed = prompt.foundation || prompt.talent
    ? prompt.messages.filter(message => message !== prompt.foundation && message !== prompt.talent) : prompt.messages;
  const hint = candidateRetryInstruction(captured.stage, candidateFailure);
  const messages = continuation
    ? [...composed, { role: 'assistant' as const, content: continuation.partial },
      { role: 'user' as const, content: continuationInstruction({ actionOptions: captured.settings.prompts.actionOptions,
        minNarrativeChars: writing?.source === 'native' ? writing.min : undefined, maxNarrativeChars: writing?.source === 'native' ? writing.max : undefined,
        partial: continuation.partial }) }]
    : hint ? [...composed, {role:'user' as const, content:hint}] : composed;
  const merged = (text: string) => continuation ? mergeContinuation(continuation.partial, text) : text;
  if (options.signal?.aborted) throw new AiError('cancelled');
  const secrets = [...new Set([...diagnosticSecrets(snapshot), ...channelCredentials(config, vault)])];
  const stream = options.stream ?? captured.stage === 'story';
  const timeoutSeconds = options.timeoutSeconds ?? captured.settings.runtime.timeoutSeconds;
  const basis = captured.draft && saveInstance !== undefined ? {
    instance: saveInstance, createdAt: captured.state.createdAt, turnId: captured.draft.turnId, stream, timeoutSeconds, writing,
  } : undefined;
  const responseId = stageResponses.begin({ basis, saveId: captured.state.saveId, turnId: captured.draft?.turnId, stage: captured.stage, storyRevision: captured.draft?.storyRevision, protocol: snapshot.channel.protocol, baseSaveRevision: captured.state.revision,
    draftRevision: captured.draft?.draftRevision, executionRevision: captured.draft?.executionRevision,
    stageRequestRevision: captured.stage === 'story' ? undefined : captured.draft?.stageRequestRevisions[captured.stage],
    ...(captured.stage === 'world' ? { model: publishDiagnosticModel(snapshot.model, undefined, secrets) } : {}),
    basedOnEntityRevision: ['variables','world'].includes(captured.stage) ? captured.draft?.entities?.candidateRevision : undefined,
    basedOnVariableRevision: captured.stage === 'world' ? captured.draft?.variables?.candidateRevision : undefined }, generation);
  const responseLimits = responseLimitsFor(captured.stage);
  let received = '', sealed = false, truncated = false;
  let diagnostics: ResponseDiagnostics = {};
  const append = (text: string, delta: string, limit: number) => {
    if (text.length + delta.length > limit) truncated = true;
    return text + delta.slice(0, Math.max(0, limit - text.length));
  };
  let rawObserved = false, publicReasoning = '';
  let displayText = '', displayObserved = false, displayOrder: RawResponseObservation['order'] = 'events';
  const preview = (value: string) => captured.stage === 'story' ? safeStreamResponseText(value, secrets) : value;
  let unverifiedTool: (() => string) | undefined;
  const display = () => {
    const partial = unverifiedTool?.();
    if (!partial && !displayObserved) return {};
    const shown = partial ? displayText + '\n【未完成的工具正文片段，仅供查看】\n' + partial : displayText;
    return { displayText: safeStreamResponseText(shown, secrets), displayOrder };
  };
  let observationTimer: ReturnType<typeof setTimeout> | undefined;
  const observe = () => {
    if (!observationTimer) observationTimer = setTimeout(() => {
      observationTimer = undefined;
      stageResponses.update(responseId, { text: preview(received),
        nativeReasoning: preview(publicReasoning), diagnostics, truncated, ...display() }, secrets);
    }, 50);
  };
  let step: 'request' | 'response' = 'request';
  // 本次模型增量（续写不含已写部分）。addition 在拼接前定格，诊断用它区分提取前原文。
  let addition: string | undefined;
  let modelText: string | undefined;
  let formalText: string | undefined;
  let responseReasoning: string | undefined;
  let response: Awaited<ReturnType<AiClient['generate']>> | undefined;
  try {
  if (presetSelection === nativeDeliveryId && !captured.draft)
    throw new AiError('configuration', undefined, { fieldPath: 'tavern.native_delivery.action' });
  const nativeDeliveryReference = presetSelection === nativeDeliveryId ? nativeReferenceRecords(messages) : undefined;
  const outbound = scripted ? await promptReady(messages, false) : messages;
  if (options.signal?.aborted) throw new AiError('cancelled');
  const { playerWorldbook, report } = await prepareWorldbookRequest({
    channel: captured.stage, view: captured.worldview!, scan: storyTriggerInput(captured, type),
    messages: outbound, foundation: prompt.foundation, talent: prompt.talent, history: prompt.presetHistory,
    output: snapshot.channel.parameters.maxOutputTokens, signal: options.signal,
  });
  const storyNotes = report.notes;
  if (storyNotes.length) stageResponses.update(responseId, { notes: storyNotes }, secrets);
  if (options.signal?.aborted) throw new AiError('cancelled');
  prepared?.();
  let recoveredStory: ReturnType<typeof parseStoryEnvelope> | undefined;
  const responseResult = await client.generate(snapshot, outbound, {
    ...options,
    automaticRelay: !requestedContinuation,
    oracleComment: prompt.preset?.oracleComment,
    spresetPrototype: isolatedLiterature && !isOracleId(prompt.preset?.id),
    oracleStory: isolatedLiterature && isOracleId(prompt.preset?.id),
    oracleEdition: isolatedLiterature && prompt.preset?.id === oracle219Id ? '2.1.9-3' : undefined,
    oracleRequestScope: isolatedLiterature && prompt.preset?.id === oracle219Id ? {
      saveId: captured.state.saveId, revision: captured.state.revision,
      historyIds: captured.state.journal.map(entry => entry.turnId),
    } : undefined,
    confirmedTransmission: requestedContinuation?.consent,
    tavernType: scripted ? type : undefined,
    retryableTavernHost: presetSelection === nativeDeliveryId || presetSelection?.definition.id === 'peinture-1118',
    streamTimeouts: captured.stage === 'story' ? storyStreamLimits(captured.settings.runtime) : undefined,
    playerWorldbook,
    presetSampling: prompt.preset?.sampling,
    nativeDeliveryReference,
    storyDeliveryTool: isCorridor(writingId) ? corridorTool : writingId && isPeinture(writingId) ? nativeOutputTool : undefined,
    // Only Story may evaluate a complete limit response; other stages remain strict.
    validateStoryOutputLimit: captured.stage === 'story',
    recoverInterruptedStory: captured.stage === 'story' && writing?.source === 'native' && !continuation,
    onResponseDiagnostics: (value) => {
      if (sealed || (options.signal?.aborted && !value.tavern)) return;
      diagnostics = mergeResponseDiagnostics(diagnostics, value); observe();
      options.onResponseDiagnostics?.(value);
    },
    onUnverifiedTool: read => {
      if (sealed) return;
      unverifiedTool = read;
      observe();
    },
    onRawResponse: (event: RawResponseObservation) => {
      if (sealed || options.signal?.aborted) return;
      if (event.text && captured.stage === 'story') {
        displayObserved = true; displayText = append(displayText, event.text, responseLimits.displayText);
        if (event.order === 'unknown' || displayOrder === 'events') displayOrder = event.order;
        observe();
      }
      options.onRawResponse?.(event);
    },
    onDelta: (delta) => { if (sealed || options.signal?.aborted) return; if (!rawObserved) received = append(received, delta, responseLimits.text); options.onDelta?.(delta); },
    onRawTextDelta: (delta) => {
      if (sealed || options.signal?.aborted) return;
      rawObserved = true; received = append(received, delta, responseLimits.text);
      observe();
      options.onRawTextDelta?.(delta);
    },
    onNativeReasoningDelta: (delta) => {
      if (sealed || options.signal?.aborted) return;
      publicReasoning = append(publicReasoning, delta, responseLimits.nativeReasoning);
      observe();
      options.onNativeReasoningDelta?.(delta);
    },
    inspection: {
      kind: 'stage',
      basis, responseId,
      mode: captured.mode,
      saveId: captured.state.saveId,
      revision: captured.state.revision,
      storyRevision: captured.draft?.storyRevision,
      modules: prompt.modules,
    },
    timeoutSeconds, stream,
  }).catch(error => {
    const interrupted = error instanceof AiError && interruptedStoryResponse.get(error);
    if (!interrupted || writing?.source !== 'native') throw error;
    if (options.signal?.aborted) throw new AiError('cancelled');
    try {
      recoveredStory = parseStoryEnvelope(interrupted.response.text, captured.mode, captured.settings, writing.min,
        false, captured.state.openingTimePending, false, secrets, true, openingTimeZone(captured.state));
    } catch {
      // Keep the original failure and its continuation path when any received
      // block is incomplete or the normal Story parser cannot use it.
      throw error;
    }
    if (interrupted.rawText !== undefined) {
      rawObserved = true;
      received = append('', interrupted.rawText, responseLimits.text);
    }
    const { phase, httpStatus, readError, readerEof, terminalEvidence, finishReason, complete } = readFailureDiagnostic(error) ?? {};
    diagnostics = { ...diagnostics, storyStreamRecovery: {
      code: 'stream_interrupted', fieldPath: error.details?.fieldPath, succeeded: true,
      phase, httpStatus, readError, readerEof, terminalEvidence, finishReason, complete,
    } };
    return interrupted.response;
  });
  response = responseResult;
  modelText = response.text;
  responseReasoning = response.nativeReasoning;
  if (captured.stage === 'story') {
    const partial = writingId === xiajinId ? xiajinContinuation : isCorridor(writingId) ? corridorPartial : undefined;
    const prose = merged(continuation && partial ? partial(response.text) : response.text);
    formalText = writingId ? presetResponseText(writingId, prose, captured.settings.prompts.actionOptions) : prose;
  }
  sealed = true;
  clearTimeout(observationTimer);
  step = 'response';
  if (!rawObserved) received = append('', response.text, responseLimits.text);
  addition = received;
  // 临时原文视图在续写时改成拼接全文。诊断仍分开记提取前原文、提取后正文和解析输入。
  if (continuation) received = append('', merged(received), responseLimits.text);
  stageResponses.update(responseId, { text: received, nativeReasoning: publicReasoning, diagnostics, truncated, ...display(), status: 'received' }, secrets);
  if (continuation) stageResponses.markContinuation(responseId, preview(addition));
  if (responseResult.automaticRelay && !options.signal?.aborted) {
    void persistAutomaticRelay(snapshot).then(saved => {
      if (saved) stageResponses.update(responseId, { automaticRelaySaved: true }, secrets);
    });
  }
  const responseText = formalText ?? merged(response.text);
  const jsonRepair = { ...modelJsonOptions(response, () => { diagnostics = { ...diagnostics, jsonRepaired: true }; }), secrets };
  const { finishReason, terminalEvidence, readerEof, readError } = readFailureDiagnostic(response) ?? {};
  const eofWithoutFinish = !finishReason && (terminalEvidence === 'eof' || (!terminalEvidence && readerEof));
  const incomplete = response.outputLimited || ['length', 'output_limit', 'max_tokens', 'content_filter'].includes(finishReason ?? '') || readError || eofWithoutFinish;
  const normalFinish = normalTextFinish(finishReason);
  const candidateEnvelope = captured.stage !== 'story' && normalFinish && !incomplete
    ? recoverCandidateEnvelope(responseText, captured.stage, jsonRepair) : undefined;
  const candidateText = candidateEnvelope?.text ?? responseText;
  if (candidateEnvelope) diagnostics = { ...diagnostics, envelope: candidateEnvelope.envelope };
  const envelope = (() => {
    if (captured.stage !== 'story') return undefined;
    if (recoveredStory) return recoveredStory;
    // false：明确截断，关闭封套恢复。true：stop 加完整 [DONE] 帧，可补末段。
    // 非 [DONE] 的正常结束也可按完整的顶层块边界恢复。既有恢复仍区分尾帧证据。
    const completeTransport = incomplete ? false : finishReason === 'stop' && terminalEvidence === 'done' ? true : undefined;
    try {
      return parseStoryEnvelope(responseText, captured.mode, captured.settings, writing?.source === 'native' ? writing.min : null,
        completeTransport, captured.state.openingTimePending, normalFinish, secrets, false, openingTimeZone(captured.state));
    }
    catch (error) {
      // Genuine missing tail/body retains the established partial/continuation path.
      // Complete but invalid content keeps its precise strict validation error.
      if (response.outputLimited && error instanceof AiError && ['tag_missing', 'tag_unclosed'].includes(String(error.details?.storyRule))) {
        const limited = new AiError('output_limit');
        carryFailureDiagnostic(error, limited);
        throw limited;
      }
      throw error;
    }
  })();
  if (envelope?.formatting?.storyEnvelope)
    diagnostics = { ...diagnostics, envelope: envelope.formatting.storyEnvelope };
  let story = envelope?.story;
  if (story && envelope) {
    const basis = { turnKind: captured.mode, userInput: captured.userInput, story };
    let historical = false;
    try { historical = Boolean(historicalPerspective(captured.state, basis)); }
    catch (error) {
      if (!(error instanceof DataError)) throw error;
      story.variableGuide = story.variableGuide.filter(g => g.subjectHint !== 'time:retrospective' && !g.eventInteraction && !g.eventNarration);
      envelope.notes.push('未确认的历史视角声明已保留在参考笔记中。');
    }
    if (historical) story = withoutCurrentDecisionGuides(captured.state, story);
    try { validateStoryEventInteractions(captured.state, story, captured.legacyNotificationRecovery); }
    catch (error) {
      if (!(error instanceof DataError) || captured.legacyNotificationRecovery) throw storyFailure(error);
      // A bad batch of receipts authorizes no event write. Keep its original
      // evidence for Variables and leave existing entries untouched.
      story.variableGuide = story.variableGuide.filter(g => !g.eventInteraction && !g.eventNarration);
      envelope.notes.push('本幕事件回执未通过核验，未授予事件操作。');
    }
    if (!historical) story = presentPendingDecisions(captured.state, story);
  }
  const scene = captured.stage === 'variables' ? await parseSceneWithClockRepair(candidateText, {
    state: captured.state, draft: captured.draft!, settings: captured.settings, snapshot, client, secrets,
    signal: options.signal, budgetAvailable: allowClockRepair, generation, originalResponseId: responseId, basis, jsonRepair }) : undefined;
  const result = story ?? scene?.result ?? (captured.stage === 'entities'
    ? await parsePartialEntities(candidateText, captured.state, captured.draft!, jsonRepair)
    : await parsePartialWorld(candidateText, captured.state, captured.draft!, captured.settings.phone?.momentsEnabled !== false, {
      ...jsonRepair, secrets, onWorldRecovered: recovered => { diagnostics = { ...diagnostics, worldCommandBlock: { recovered } }; },
    }));
  if (captured.stage === 'world' && candidateEnvelope?.envelope.some(treatment =>
    treatment === 'unclosed_blocks' || treatment === 'missing_open_tag'))
    diagnostics = { ...diagnostics, worldCommandBlock: { recovered: 'unclosed_tag' } };
  // An inferred boundary cannot turn a wholly rejected model batch into an
  // intentional no-op. Fully delimited batches and accepted partial writes still
  // use the established settlement rules.
  if (captured.stage !== 'story' && candidateEnvelope?.commandBoundaryInferred && 'settlement' in result
    && result.settlement?.accepted === 0 && result.settlement.skipped.some(row => !row.detail?.normalization))
    throw invalidCandidateEnvelope(captured.stage, responseText);
  const decisions = decisionEntryDiagnostics.get(result);
  if (decisions) diagnostics = { ...diagnostics, decisionEntries: decisions };
  const nearby = nearbyDiagnostics.get(result);
  if (nearby) diagnostics = { ...diagnostics, nearbyEvents: nearby };
  const notes = envelope ? [...storyNotes, ...envelope.notes] : scene?.notes ?? worldNormalizationNotes.get(result);
  stageResponses.update(responseId, {
    status: 'validated', normalized: JSON.stringify('settlement' in result && result.settlement
      ? { ...result, settlement: { ...result.settlement, skipped: result.settlement.skipped.map(plainUpdate) } }
      : result, null, 2),
    ...(notes ? { notes } : {}),
    diagnostics: envelope?.formatting ? { ...diagnostics, storyFormatting: envelope.formatting } : diagnostics,
  }, secrets);
  return {
    result,
    storyWriting: writing,
    responseInspectionId: responseId,
    // 临时诊断单独返回；StorySchema和后续阶段永远不接收这些字段。
    storyInspection: envelope ? { planning: envelope.planning, nativeReasoning: response.nativeReasoning } : undefined,
    usage: response.usage,
    diagnostics: { ...response.diagnostics, ...(diagnostics.worldCommandBlock && { worldCommandBlock: diagnostics.worldCommandBlock }), ...(nearby && { nearbyEvents: nearby }), ...(decisions && { decisionEntries: decisions }) },
    modules: prompt.modules,
    ...(prompt.preset ? { preset: prompt.preset } : {}),
    baseSaveRevision: prompt.baseSaveRevision,
    storyRevision: prompt.storyRevision,
    requestBasis: {
      saveId: captured.state.saveId,
      turnId: captured.draft?.turnId,
      baseSaveRevision: captured.state.revision,
      draftRevision: captured.draft?.draftRevision,
      storyRevision: captured.draft?.storyRevision,
      executionRevision: captured.draft?.executionRevision,
      stageRequestRevision:
        captured.stage === 'story'
          ? undefined
          : captured.draft?.stageRequestRevisions[captured.stage],
      basedOnEntityRevision: ['variables','world'].includes(captured.stage) ? captured.draft?.entities?.candidateRevision : undefined,
      basedOnVariableRevision:
        captured.stage === 'world' ? captured.draft?.variables?.candidateRevision : undefined,
    },
    variablePending: captured.stage === 'world' ? prompt.context.variablePending : undefined,
    commitAllowed: false as const,
    audience: 'internal' as const,
  };
  } catch (error) {
    // 兼容包装和协议错误已有具体位置；仅将实际正文错误归入 Story 格式诊断。
    const compatibilityError = prompt.preset && error instanceof AiError && error.details?.fieldPath?.startsWith('tavern.');
    const failure = error instanceof DataError && error.code === 'ENTITY_DEPENDENCY' ? variableFailure(error, 'simulation')
      : (captured.stage === 'variables' || captured.stage === 'entities') ? variableFailure(error, step)
      : captured.stage === 'story' && !compatibilityError ? storyFailure(error, true) : error;
    if (captured.stage === 'story' && usesSpreset(presetSelection) && failure instanceof AiError) manualRetryOnly.add(failure);
    sealed = true;
    if (captured.stage === 'story' && failure && typeof failure === 'object') {
      const buffered = error instanceof AiError ? interruptedTavernText.get(error) : undefined;
      // A wrapper may already have emitted public thinking while the real prose is buffered.
      if (buffered !== undefined) {
        received = append('', buffered, responseLimits.text);
        rawObserved = true;
      }
      // 兼容渠道会把推理写成开头的 <think>…</think>：与正式解析一致先去掉，推理不进入可续写的正文。
      const raw = buffered ?? (unverifiedTool ? '' : addition ?? received);
      const prose = splitLeadingThink(raw).content;
      const content = writingId === xiajinId ? xiajinPartial(prose).trimStart()
        : isCorridor(writingId) ? corridorPartial(prose).trimStart() : prose;
      storyFailureText.set(failure, { writing, produced: raw.trim() !== '',
        text: !continuation ? content : content.trim() ? merged(content) : continuation.partial });
    }
    clearTimeout(observationTimer);
    const path = error instanceof AiError ? error.details?.fieldPath : undefined;
    let storyLayer: 'request' | 'story_validation' | 'upstream' | 'wrapper' = 'request';
    const deadline = diagnostics.tavern?.timeline?.deadlinePhase;
    if (step === 'response') storyLayer = 'story_validation';
    else if (deadline === 'wrapper_restore' || readFailureDiagnostic(failure)?.phase === 'wrapper_restore') storyLayer = 'wrapper';
    else if (deadline === 'upstream_read' || deadline === 'awaiting_headers' || deadline === 'awaiting_bytes') storyLayer = 'upstream';
    else if (deadline) storyLayer = 'request';
    else if (diagnostics.tavern?.upstreamError || path?.startsWith('tavern.upstream.')) storyLayer = 'upstream';
    else if (diagnostics.tavern && diagnostics.tavern.wrapper !== 'pending') storyLayer = 'wrapper';
    const preset = captured.stage !== 'story' || !presetSelection ? 'off' as const
      : presetSelection === nativeDeliveryId ? 'native' as const : 'script' as const;
    const field = failure instanceof AiError ? failure.details?.fieldPath : path;
    if (response && failure !== response) carryFailureDiagnostic(response, failure);
    if (diagnostics.envelope) attachFailureDiagnostic(failure, { envelope: diagnostics.envelope });
    const worldCommandBlock = readFailureDiagnostic(failure)?.worldCommandBlock;
    if (worldCommandBlock) diagnostics = { ...diagnostics, worldCommandBlock };
    // 提取前原文只来自 onRawTextDelta。response.text 已去掉前导思考，不能当成原文。
    const observedRaw = rawObserved && !truncated ? (addition ?? received) : undefined;
    const extracted = modelText;
    const parsedInput = formalText;
    const reasoningText = responseReasoning ?? (truncated ? undefined : publicReasoning);
    const phaseField = captured.stage !== 'story' && readFailureDiagnostic(failure)?.openingTime ? undefined : field;
    attachObservedRequest(failure, {
      preset,
      phase: failurePhase(phaseField, deadline) ?? (step === 'response' && captured.stage === 'story' && !String(field ?? '').startsWith('tavern.') ? 'story_validation' : undefined),
      ...(typeof diagnostics.errorPresent === 'boolean' ? { errorInBody: diagnostics.errorPresent } : {}),
      ...(observedRaw !== undefined ? { contentChars: observedRaw.length } : {}),
      ...(reasoningText !== undefined ? { reasoningChars: reasoningText.length } : {}),
    }, secrets);
    if (captured.stage === 'story') {
      const patch: Partial<FailureDiagnostic> = {};
      if (observedRaw !== undefined) patch.storyTags = scanStoryTags(observedRaw, secrets);
      if (extracted !== undefined && extracted !== observedRaw) {
        patch.extractedChars = extracted.length;
        patch.extractedTags = scanStoryTags(extracted, secrets);
      }
      if (parsedInput !== undefined && parsedInput !== observedRaw && parsedInput !== extracted) {
        patch.parseInputChars = parsedInput.length;
        patch.parseTags = scanStoryTags(parsedInput, secrets);
      }
      if (Object.keys(patch).length) attachFailureDiagnostic(failure, patch, secrets);
      if (reasoningText) attachFailureDiagnostic(failure, { reasoningTags: reasoningTagPresence(reasoningText) }, secrets);
      const formatting = readFailureDiagnostic(failure);
      // The copyable Story report never includes argument excerpts, even for other tool failures.
      if (formatting) {
        const { phase, upstreamClass, toolParse } = formatting;
        diagnostics = { ...diagnostics, phase, upstreamClass,
          toolParse: toolParse && { reason: toolParse.reason, issue: toolParse.issue, frame: toolParse.frame } };
      }
      if (formatting?.envelope) diagnostics = { ...diagnostics, envelope: formatting.envelope };
      if (formatting?.recovery || formatting?.storyEnvelope || formatting?.removedActionLines !== undefined)
        diagnostics = { ...diagnostics, storyFormatting: { recovery: formatting.recovery,
          storyEnvelope: formatting.storyEnvelope, removedActionLines: formatting.removedActionLines } };
    }
    stageResponses.update(responseId, { status: 'failed',
      ...(captured.stage === 'story' ? { failureLayer: storyLayer } : {}),
      ...(storyLayer === 'story_validation' && options.storyClock ? { validationEndMs: options.storyClock.elapsed() } : {}),
      text: preview(received),
      nativeReasoning: preview(publicReasoning), diagnostics, truncated, ...display(), error: safeAiError(failure) }, secrets, failure);
    throw failure;
  }
}

/** Run the same preset composer and preview events without a channel, transport or repository write. */
export async function previewTavernStory({ readEdition, ...input }: StoryContext, type: GenerationType = 'normal') {
  const selected = captureAssistantPreferences();
  if (!selected) throw new AiError('configuration');
  const captured = checkedInput(input);
  captured.worldview ??= await loadMainWorldview(await readEdition?.());
  const { previewStoryMessages } = await import('../../prompts/preview');
  return previewStoryMessages(captured, await composePrompt(captured, selected), type, !usesSpreset(selected));
}
