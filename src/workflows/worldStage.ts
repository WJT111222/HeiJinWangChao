import { OpeningCityError, validateOpeningCity } from '../domain/adventureCity';
import { openingStageSettings } from '../ui/settings/model';
import { DataError } from '../domain/common';
import { fingerprint } from '../domain/commands';
import { startStageAttempt, TurnDraftSchema, WorldResultSchema } from '../domain/drafts';
import type { TurnDraft } from '../domain/drafts';
import type { SaveRepository } from '../services/storage/saveRepository';
import { AiClient } from '../services/ai/client';
import { AiConfigSchema } from '../services/ai/configuration';
import type { AiConfig } from '../services/ai/configuration';
import type { CredentialVault } from '../services/ai/credentials';
import { AiError, safeAiError } from '../services/ai/errors';
import { runStageRequest } from '../services/ai/runtime';
import { requestSnapshot } from '../services/ai/snapshot';
import { parseVariables } from '../services/validation/aiOutputs';
import { projectTurn } from '../domain/turnProjection';
import { SettingsSchema } from '../ui/settings/model';
import type { Settings } from '../ui/settings/model';
import { assertWorldCoverage, selectWorldDomains } from '../prompts/worldDomains';
import { StageGuard } from './stageGuard';
import type { OrderPreferences } from '../prompts/order';
import { stageResponses } from '../services/ai/stageResponses';
import { worldValidationError } from '../services/validation/worldDiagnostics';

export class WorldStage {
  constructor(
    private repository: Pick<SaveRepository, 'load' | 'loadDraft' | 'saveDraft' | 'prepareWorldview'>,
    private client = new AiClient(),
    private guard = new StageGuard(),
  ) {}
  cancel() {
    return this.guard.cancel();
  }
  dispose() {
    this.guard.dispose();
  }
  async generate(input: {
    candidateFailure?: unknown;
    expectedInstance?: string | null;
    draft: TurnDraft;
    settings: Settings;
    config: AiConfig;
    vault: CredentialVault;
    orderPreferences?: OrderPreferences;
    onDraft?: (draft: TurnDraft) => void;
    onProgress?: (phase: 'generating' | 'saving') => void;
  }): Promise<TurnDraft> {
    const expected = TurnDraftSchema.parse(input.draft);
    return this.guard.run(expected.saveId, async (attempt) => {
      const savedSettings = SettingsSchema.parse(input.settings),
        config = AiConfigSchema.parse(input.config);
      const secrets = config.channels.map((channel) => input.vault.get(channel.id)).filter(Boolean);
      const [state, current] = await Promise.all([
        this.repository.load(expected.saveId),
        this.repository.loadDraft(expected.saveId),
      ]);
      const settings = openingStageSettings(savedSettings, state);
      if (!settings.runtime.useWorldStage) throw new AiError('configuration');
      attempt.check();
      if (
        !current ||
        fingerprint(current) !== fingerprint(expected) ||
        state.revision !== current.baseSaveRevision ||
        state.journal.some((entry) => entry.turnId === current.turnId) ||
        (current.turnKind === 'opening' && state.turnNumber !== 0)
      )
        throw new DataError('DRAFT_CONFLICT', '草稿或正式状态已改变');
      if (!current.story || current.stageStatus.story !== 'ready')
        throw new AiError('configuration');
      requestSnapshot(config, 'world', input.vault);
      const lease = await this.repository.prepareWorldview(current, true, input.expectedInstance);
      attempt.check();
      const started = startStageAttempt(current, ['world'], {
        useEntityStage: settings.runtime.useEntityStage,
        useVariableStage: settings.runtime.useVariableStage,
        useWorldStage: true,
      });
      if (started.useEntityStage && !started.entities) throw new AiError('candidate_conflict');
      if (started.variables?.validation === 'validated')
        parseVariables(JSON.stringify(started.variables.result), state, started);
      const draft = await this.repository.saveDraft(started, current.draftRevision, attempt.signal, current, lease);
      attempt.check();
      input.onDraft?.(draft);
      let responseInspectionId: string | undefined;
      try {
        input.onProgress?.('generating');
        const selection = selectWorldDomains(projectTurn(state, draft), draft);
        const response = await runStageRequest(
          {
            stage: 'world',
            worldview:lease.worldview, mode: draft.turnKind,
            state,
            draft,
            userInput: '',
            settings,
            domains: selection.domains,
            orderPreferences: input.orderPreferences,
          },
          config,
          input.vault,
          { candidateFailure: input.candidateFailure, signal: attempt.signal, stream: settings.runtime.streamWorld },
          this.client,
        );
        responseInspectionId = response.responseInspectionId;
        attempt.check();
        const basis = response.requestBasis;
        const preview = draft.useVariableStage && draft.variables?.validation !== 'validated';
        if (
          basis.saveId !== draft.saveId ||
          basis.turnId !== draft.turnId ||
          basis.baseSaveRevision !== draft.baseSaveRevision ||
          basis.draftRevision !== draft.draftRevision ||
          basis.storyRevision !== draft.storyRevision ||
          basis.executionRevision !== draft.executionRevision ||
          basis.stageRequestRevision !== draft.stageRequestRevisions.world ||
          basis.basedOnEntityRevision !== draft.entities?.candidateRevision ||
          basis.basedOnVariableRevision !== draft.variables?.candidateRevision ||
          response.variablePending !== preview
        )
          throw new AiError('candidate_conflict', undefined, { worldRule: 'request_basis' });
        const result = WorldResultSchema.parse(response.result);
        try { assertWorldCoverage(selection.domains, projectTurn(state, draft), result.worldCommands); }
        catch (error) { throw worldValidationError(error, { worldRule: 'domain_modules' }); }
        const serialized = JSON.stringify(result);
        if (
          secrets.some((secret) =>
            [secret, encodeURIComponent(secret)].some((value) =>
              serialized.includes(JSON.stringify(value).slice(1, -1)),
            ),
          )
        )
          throw new AiError('invalid_output', undefined, { worldRule: 'secret_in_output' });
        const next = TurnDraftSchema.parse({
          ...draft,
          draftRevision: draft.draftRevision + 1,
          world: {
            storyRevision: draft.storyRevision,
            candidateRevision: Math.max(
              (current.world?.candidateRevision ?? 0) + 1,
              draft.executionRevision,
            ),
            requestRevision: draft.stageRequestRevisions.world,
            basedOnEntityRevision: draft.entities?.candidateRevision,
            basedOnVariableRevision: draft.variables?.candidateRevision,
            validation: preview ? 'preview' : 'validated',
            result,
          },
          stageStatus: { ...draft.stageStatus, world: preview ? 'preview' : 'ready' },
        });
        if (!preview && state.playMode?.kind === 'adventure' && draft.turnKind === 'opening') {
          const effective = projectTurn(state, next, [...result.worldCommands, ...result.taskCommands, ...result.eventCommands]);
          try { validateOpeningCity(effective, next.entities?.cityPlan, result.unresolved); }
          catch (error) {
            if (error instanceof OpeningCityError)
              throw new AiError(error.reason, undefined, error.cityScale ? { cityScale: error.cityScale } : undefined);
            throw error;
          }
        }
        attempt.saving();
        input.onProgress?.('saving');
        const saved = await this.repository.saveDraft(next, draft.draftRevision, attempt.signal, draft, lease);
        attempt.check();
        return saved;
      } catch (error) {
        if (responseInspectionId) stageResponses.update(responseInspectionId, { status: 'failed', error: safeAiError(error) }, secrets);
        try {
          attempt.check();
          const safe = safeAiError(error);
          const failed = TurnDraftSchema.parse({
            ...draft,
            draftRevision: draft.draftRevision + 1,
            stageStatus: { ...draft.stageStatus, world: 'failed' },
            failures: [
              ...draft.failures,
              {
                stage: 'world',
                attempt: draft.executionRevision,
                storyRevision: draft.storyRevision,
                errorCode: safe.code,
                ...(error instanceof AiError && error.details?.cityScale ? { cityScale: error.details.cityScale } : {}),
                retryable: ![
                  'configuration',
                  'credentials',
                  'authorization',
                  'unsupported',
                ].includes(safe.code),
              },
            ],
          });
          const stored = await this.repository.saveDraft(
            failed,
            draft.draftRevision,
            attempt.signal,
            draft,
            lease,
          );
          attempt.check();
          input.onDraft?.(stored);
        } catch {
          /* 取消、冲突或存储故障不覆盖当前仓库状态。 */
        }
        throw error;
      }
    });
  }
}
