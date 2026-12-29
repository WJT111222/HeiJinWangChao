import type { LegacyContinuationConsent } from './legacyContinuation';
import { DataError } from '../domain/common';
import { TurnDraftSchema } from '../domain/drafts';
import type { TurnDraft } from '../domain/drafts';
import { browserPromptOrder } from '../prompts/order';
import type { OrderPreferences } from '../prompts/order';
import { AiClient } from '../services/ai/client';
import { parseAiConfig } from '../services/ai/configuration';
import type { AiConfig, AiStage } from '../services/ai/configuration';
import { CredentialVault, credentialId, readChannelCredential } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { freeze } from '../services/ai/snapshot';
import type { CompanionProfile } from '../services/local/companionProfile';
import type { SaveRepository } from '../services/storage/saveRepository';
import { SettingsSchema } from '../ui/settings/model';
import type { Settings } from '../ui/settings/model';
import { reserveStageSession, withBrowserLock } from './stageGuard';
import type { RetryNotice } from './stageRetry';
import { runTurnStages, type ActiveTurn } from './turnStageRunner';

export { transientStageError } from './stageRetry';

type Repository = Pick<SaveRepository, 'load' | 'loadDraft' | 'saveDraft' | 'prepareWorldview' | 'loadGame'>;
export interface TurnProgress {
  stage: AiStage;
  phase: 'generating' | 'saving' | 'retrying';
  /** 含首次请求。1 是第一次，之后为自动重试。 */
  attempt: number;
  retry?: RetryNotice;
  narrative?: string;
  readingPhase?: 'thinking' | 'body' | 'waiting';
  planning?: string;
  nativeReasoning?: string;
  compatibilityReasoning?: string;
}
export interface TurnOutcome {
  draft: TurnDraft;
  status: 'complete' | 'skipped' | 'preview';
  skipped: AiStage[];
}
export interface TurnInput {
  consent?: LegacyContinuationConsent;
  expectedInstance?: string | null;
  draft: TurnDraft;
  settings: Settings;
  config: AiConfig;
  vault: CredentialVault;
  companionProfile?: CompanionProfile;
  orderPreferences?: OrderPreferences;
  onDraft?: (draft: TurnDraft) => void;
  onProgress?: (progress: TurnProgress) => void;
  /** 每一次实际失败的请求都会通知，包括随后自动重试成功的那一次。 */
  onAttemptFailure?: (stage: AiStage, error: unknown) => void;
}

export class TurnCoordinator {
  private attempt?: ActiveTurn;
  constructor(
    private repository: Repository,
    private client = new AiClient(),
  ) {}

  cancel() {
    const attempt = this.attempt;
    if (!attempt) return true;
    if (attempt.stage && !attempt.stage.cancel()) return false;
    attempt.cancelled = true;
    attempt.controller.abort();
    return true;
  }
  dispose() {
    const attempt = this.attempt;
    if (!attempt) return;
    attempt.cancelled = true;
    attempt.controller.abort();
    attempt.stage?.dispose();
    attempt.release();
  }

  async generate(input: TurnInput): Promise<TurnOutcome> {
    if (this.attempt) throw new DataError('STORY_BUSY', '此存档已有工作流');
    input.consent?.check(input.draft);
    const session = reserveStageSession(input.draft.saveId);
    const attempt: ActiveTurn = {
      cancelled: false,
      controller: new AbortController(),
      release: session.release,
    };
    this.attempt = attempt;
    const check = () => {
      session.check();
      if (attempt.cancelled || this.attempt !== attempt) throw new AiError('cancelled');
    };
    try {
      // 凭证也复制到独立内存库；后续设置修改、密钥删除不会改变正在执行的尝试。
      const settings = freeze(SettingsSchema.parse(input.settings));
      const config = freeze(parseAiConfig(input.config));
      const orderPreferences = freeze(
        structuredClone(input.orderPreferences ?? browserPromptOrder()),
      );
      const companionProfile =
        input.companionProfile && freeze(structuredClone(input.companionProfile));
      const keys = new Map<string, string>();
      const store = {
        getItem: (key: string) => keys.get(key) ?? null,
        setItem: (key: string, value: string) => {
          keys.set(key, value);
        },
        removeItem: (key: string) => {
          keys.delete(key);
        },
      };
      const vault = new CredentialVault(store, store);
      for (const channel of config.channels) vault.set(credentialId(channel), readChannelCredential(config, channel, input.vault));
      const draft = TurnDraftSchema.parse(input.draft);
      return await withBrowserLock(input.draft.saveId, (scope) => runTurnStages({
        input, draft, settings, config, vault, orderPreferences, companionProfile,
        repository: this.repository, client: this.client, attempt, check,
        guard: () => session.guard(scope),
      }), { required: true });
    } finally {
      attempt.release();
      if (this.attempt === attempt) this.attempt = undefined;
    }
  }
}
