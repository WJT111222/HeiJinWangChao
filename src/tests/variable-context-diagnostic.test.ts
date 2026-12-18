import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { contextNpcId, contextStory, variableContextMemoryState } from './fixtures/variableContextMemory';
import { GameStateSchema } from '../domain/state';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { saveFixtureStory, submission } from './fixtures/turn';
import { variableReply } from './fixtures/variableReply';
import { defaultSettings } from '../ui/settings/model';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiClient } from '../services/ai/client';
import { SaveRepository } from '../services/storage/saveRepository';
import { migrateSave } from '../services/storage/migrations';
import { VariableStage } from '../workflows/variableStage';
import { executeWithAutoRetry } from '../workflows/stageRetry';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import * as npcProjection from '../prompts/npcContext';
import { failureDiagnosticSchema, failureDiagnosticSummary } from '../services/ai/failureDiagnostic';
import { prepareErrorPayload } from '../services/feedback/report';

describe('Variables from a V15 archive with an off-scene NPC and no owned summary entry', () => {
  it.each([false, true])('keeps all memories and settles once after reload (Entities enabled: %s)', async useEntities => {
    const state = migrateSave(legacyMoneyFixture({ ...variableContextMemoryState(), schemaVersion: 15 }));
    expect(GameStateSchema.safeParse(state).success).toBe(true);
    expect(Object.hasOwn(state.memories.npcSummaries, contextNpcId)).toBe(false);
    const factory = new IDBFactory();
    let repository = await SaveRepository.open('variable-context-diagnostic', factory);
    const transport = vi.fn<typeof fetch>(async () => Response.json({
      choices: [{ message: { content: variableReply({ commands: [], rejectedSuggestions: [], unresolved: [] }) }, finish_reason: 'stop' }],
    }));
    const client = new AiClient(transport);
    const config = defaultAiConfig();
    const channel = { ...newChannel(), baseUrl: 'https://context.mock.invalid/v1', defaultModel: 'context-mock' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: '' };
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
    const vault = new CredentialVault(storage, storage);
    vault.set(channel.id, 'synthetic-context-key');
    const settings = defaultSettings();
    settings.runtime.useEntityStage = useEntities;
    settings.runtime.useWorldStage = false;
    settings.runtime.failureAutoRetry = true;
    try {
      const entry = { state };
      await repository.importBackup(entry, (await repository.compareBackup(entry)).confirmation);
      const initial = createTurnDraft(state.saveId, state.revision, 'next-turn', 'regular', '继续散步。', true, false, useEntities);
      await repository.saveDraft(initial, null);
      let draft = await saveFixtureStory(repository, rerollStory(initial, { ...contextStory, variableGuide: [] }), initial.draftRevision);
      if (useEntities) draft = await repository.saveDraft({
        ...draft, draftRevision: draft.draftRevision + 1,
        stageStatus: { ...draft.stageStatus, entities: 'ready' },
        entities: {
          storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: draft.stageRequestRevisions.entities,
          contactedNpcIds: [contextNpcId], validation: 'structural', result: {
            commands: [{ type: 'UpdateNpc', commandId: 'observe-person', npcId: contextNpcId,
              expectedRevision: state.revision, changes: { appearedInStory: true }, evidence: '注意到熟悉的身影' }],
            rejectedSuggestions: [], unresolved: [],
          },
        },
      }, draft.draftRevision);
      // A real execution through the public entry point, with a synthetic exception at the same projection boundary.
      if (useEntities) {
        const stackMarker = 'SYNTHETIC_TRACE_NEVER_REPORT';
        const injected = new TypeError('SYNTHETIC_BODY_AND_KEY synthetic-context-key');
        injected.stack = stackMarker;
        const projection = vi.spyOn(npcProjection, 'npcContext').mockImplementationOnce(() => { throw injected; });
        const stage = new VariableStage(repository, client);
        const failures: unknown[] = [], onRetry = vi.fn();
        try {
          await expect(executeWithAutoRetry({
            settings, signal: new AbortController().signal, run: () => stage.generate({ draft, config, vault, settings }),
            onRetry, onFailure: error => failures.push(error),
          })).rejects.toMatchObject({ code: 'variable_runtime', details: { variableStep: 'context' } });
        } finally { projection.mockRestore(); stage.dispose(); }
        expect(transport).not.toHaveBeenCalled();
        expect(onRetry).not.toHaveBeenCalled();
        expect(failures).toHaveLength(1);
        const log = runtimeLogEvent(1, 'variables', 'failed', failures[0]);
        const location = { phase: 'shared_context', location: 'shared.npc', exception: 'TypeError' };
        expect(log).toMatchObject({ stage: 'variables', code: 'variable_runtime', variableStep: 'context',
          diagnostic: { variableContext: location, retry: { attempt: 1, eligible: false, scheduled: false, stop: 'program' } },
        });
        expect(failureDiagnosticSummary(log.diagnostic!)).toContain('shared.npc · TypeError');
        for (const enabled of [false, true]) {
          const payload = prepareErrorPayload([log], [], { content: enabled, reasoning: enabled, samples: enabled })('');
          expect(payload.errors[0].diagnostic?.variableContext).toEqual(location);
          expect(payload.attachments).toBeUndefined();
          const serialized = JSON.stringify(payload);
          for (const value of [contextStory.narrative, 'A的私人经历', 'synthetic-context-key', 'SYNTHETIC_BODY_AND_KEY', stackMarker])
            expect(serialized).not.toContain(value);
        }
        for (const patch of [{ location: stackMarker }, { exception: 'SYNTHETIC_BODY_AND_KEY' }, { phase: 'serialization' }])
          expect(failureDiagnosticSchema.safeParse({ ...log.diagnostic, variableContext: { ...location, ...patch } }).success).toBe(false);
        expect(await repository.load(state.saveId)).toEqual(state);
        const failed = (await repository.loadDraft(state.saveId))!;
        expect(failed).toMatchObject({ story: draft.story, entities: draft.entities, stageStatus: { variables: 'failed' } });
        expect(failed.variables).toBeUndefined();
      }
      repository.close();
      repository = await SaveRepository.open('variable-context-diagnostic', factory);
      const resumed = (await repository.loadDraft(state.saveId))!;
      expect(resumed.story).toEqual(draft.story);
      const saved = await new VariableStage(repository, client).generate({ draft: resumed, config, vault, settings });
      expect(saved.stageStatus.variables).toBe('ready');
      expect(await repository.load(state.saveId)).toEqual(state);
      expect(transport).toHaveBeenCalledTimes(1);
      const request = JSON.parse(String(transport.mock.calls[0][1]?.body));
      const context = request.messages.find((message: { content: string }) => message.content.startsWith('<GAME_CONTEXT>')).content;
      const snapshot = JSON.parse(context.slice('<GAME_CONTEXT>\n'.length, -'\n</GAME_CONTEXT>'.length));
      expect(snapshot.SAVE_STATE.npc[contextNpcId].memories).toEqual(state.npc[contextNpcId].memories);
      expect(Object.hasOwn(snapshot.SAVE_STATE.memories.npcSummaries, contextNpcId)).toBe(false);
      expect(snapshot.ENTITY_CANDIDATE?.length ?? 0).toBe(useEntities ? 1 : 0);
      const committed = await repository.commitTurn({ ...submission(saved), useWorldStage: false });
      expect(committed.state.revision).toBe(state.revision + 1);
      expect(committed.state.journal.at(-1)?.story).toEqual(draft.story);
      expect(transport).toHaveBeenCalledTimes(1);
    } finally { repository.close(); }
  });
});
