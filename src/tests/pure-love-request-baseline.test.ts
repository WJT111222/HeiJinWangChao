import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyPureLove } from '../domain/pureLove/schema';
import { GameStateSchema } from '../domain/state';
import { projectTurn } from '../domain/turnProjection';
import { selectVariableDomains } from '../prompts/variableDomains';
import { selectWorldDomains } from '../prompts/worldDomains';
import { stageResponses } from '../services/ai/stageResponses';
import { defaultSettings } from '../ui/settings/model';
import { organizationDomainFixture } from './fixtures/organizationDomainScenarios';
import { captureRequest, promptRequestClock, promptRequestUUID } from './fixtures/promptRequestScenarios';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(promptRequestClock));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(promptRequestUUID);
});
afterEach(() => { stageResponses.clear(); vi.restoreAllMocks(); vi.useRealTimers(); });

// Fixed synthetic data on both sides. Hash the serialized transport body, never the save or prompt source.
it.each(['opening', 'regular'] as const)('%s 四阶段实际请求体与情感模式基线一致', kind => {
  return compareBodies(kind);
});

async function compareBodies(kind: 'opening' | 'regular') {
  const { state: saved, draft } = organizationDomainFixture('exploration', kind === 'opening' ? 0 : 3, [], []);
  const npcId = 'npc-a', identityKey = saved.npc[npcId].identityKey;
  Object.assign(saved.npc[npcId], { age: 29, gender: 'female' });
  const pureLove = emptyPureLove();
  if (kind === 'regular') {
    const source = { turnId: 'history-3', at: saved.worldClock, reason: '相约复诊' };
    pureLove.activeSegmentId = 'pair';
    pureLove.segments.pair = {
      id: 'pair', npcId, identityKey, status: 'unconfirmed', origin: 'manual',
      history: [{ ...source, status: 'unconfirmed' }], promises: [], jointPlans: [],
      activity: { ...source, text: '核对值班安排', startedAt: null, expectedEndAt: null, observedLocationId: 'chongqing' },
      timeline: [{ ...source, id: 'visit', occurredAt: null, text: '相约下周三复诊' }],
      keepsakes: [{ ...source, id: 'key', name: '蓝钥匙', obtainedAt: null, description: '一枚蓝色钥匙',
        meaning: '在社区诊所替对方保管', status: '保存中' }],
    };
  }
  const pure = GameStateSchema.parse({ ...saved, relationshipMode: 'pureLove', pureLove });
  const settings = defaultSettings();
  const results: string[] = [];
  for (const stage of ['story', 'entities', 'variables', 'world'] as const) {
    for (const state of [saved, pure]) {
      const domains = stage === 'story' ? undefined : stage === 'world'
        ? selectWorldDomains(projectTurn(state, draft), draft).domains
        : selectVariableDomains(state, draft, stage).domains;
      const { request, modules } = await captureRequest({
        stage, state, draft, settings, mode: kind, userInput: draft.userInput, domains,
      }, 'openai');
      const mode = state.relationshipMode ?? 'harem';
      expect(modules.filter(row => row.id.startsWith('pureLove.')).map(row => row.id))
        .toEqual(mode === 'pureLove' && stage !== 'variables' ? ['pureLove.' + stage] : []);
      results.push([stage, mode, Buffer.byteLength(request.body), createHash('sha256').update(request.body).digest('hex')].join(' '));
    }
  }
  expect(results).toMatchSnapshot();
}
