import { afterEach, expect, it } from 'vitest';
import { makeDiaryTask } from '../domain/pureLove/diaryTask';
import { assertPartnerSources } from '../domain/pureLove/validation';
import { projectTurn } from '../domain/turnProjection';
import { diaryMessages } from '../prompts/diary';
import { selectVariableDomains } from '../prompts/variableDomains';
import { selectWorldDomains } from '../prompts/worldDomains';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { requestSnapshot } from '../services/ai/snapshot';
import { stageResponses } from '../services/ai/stageResponses';
import { defaultSettings } from '../ui/settings/model';
import { longPartnerArchive } from './fixtures/longPartnerArchive';
import { captureRequest } from './fixtures/promptRequestScenarios';

afterEach(() => { stageResponses.clear(); });

const counts = [1, 100, 1000];
const privateContent = /PL_ARCHIVE_(?:entry|start|end)|手写纪念/;

it.each(['story', 'entities', 'variables', 'world'] as const)(
  '%s 千回合长档保持最后写作时间一致，1、100、1000 篇日记的实际 POST 完全相同',
  async stage => {
    const { state, draft } = longPartnerArchive();
    assertPartnerSources(state);
    const entries = state.pureLove!.diaries;
    const bodies: string[] = [];
    for (const count of counts) {
      state.pureLove!.diaries = entries.slice(-count);
      const domains = stage === 'story' ? undefined : stage === 'world'
        ? selectWorldDomains(projectTurn(state, draft), draft).domains
        : selectVariableDomains(state, draft, stage).domains;
      const { request } = await captureRequest({
        stage, state, draft, settings: defaultSettings(), mode: draft.turnKind, userInput: draft.userInput, domains,
      }, 'openai');
      expect(request.body).not.toMatch(privateContent);
      if (stage === 'world') {
        const message = JSON.parse(request.body).messages.find((m: { content: string }) => m.content.startsWith('<GAME_CONTEXT>'));
        const context = JSON.parse(message.content.split('\n')[1]);
        expect(context.DIARY_TARGETS).toEqual([{
          npcId: entries[0].npcId, identityKey: entries[0].identityKey, segmentId: entries[0].segmentId, lastDiaryAt: entries.at(-1)!.at,
        }]);
      }
      if (stage !== 'variables') {
        expect(request.body).toContain('第300封信');
        expect(request.body).not.toContain('第150封信');
      }
      bodies.push(request.body);
    }
    expect(new Set(bodies).size).toBe(1);
  },
);

it('日记按已结算的姓名与别名选足十回合，长文不截断，改档后按原快照出站', async () => {
  const { state } = longPartnerArchive();
  const love = state.pureLove!, entries = love.diaries;
  const { id: segmentId, npcId, identityKey } = love.segments[love.activeSegmentId!];
  const target = { segmentId, npcId, identityKey, reason: '记录异地生活' };
  state.journal[990].story.narrative += '\n\n' + '远途来信'.repeat(20000) + '\n\n　　【原文结束】';
  const expected = [973, 976, 979, 982, 985, 988, 991, 994, 997, 1000].map(turnNumber => {
    const { story, turnId, scene } = state.journal[turnNumber - 1];
    return { turnId, turnNumber, narrative: story.narrative, worldClock: scene!.worldClock };
  });
  const frozen = counts.map(count => {
    love.diaries = entries.slice(-count);
    return makeDiaryTask(state, null, [], target, true)!.context;
  });
  const withoutHistory = makeDiaryTask(state, null, [], target, false, 0)!.context;
  state.journal[990].story.narrative = '陈宁的后续改稿。';
  state.journal.push({
    turnId: 'future', revision: ++state.revision, relatedActorRefs: [],
    story: { turnKind: 'regular', narrative: '小宁下一回合的经历。', summary: '后来的事', variableGuide: [] },
  });
  state.turnNumber++;

  const channel = { ...newChannel(), defaultModel: 'test-model' };
  const config = defaultAiConfig();
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: channel.defaultModel };
  const store = { getItem: () => 'synthetic-test-key', setItem() {}, removeItem() {} };
  const route = requestSnapshot(config, 'diary', new CredentialVault(store, store));
  const bodies: string[] = [];
  const client = new AiClient(async (_url, init) => {
    bodies.push(String(init?.body));
    return Response.json({ choices: [{ message: { content: '今夜有雨。' }, finish_reason: 'stop' }] });
  });
  for (const context of [...frozen, withoutHistory]) await client.generate(route, await diaryMessages(context));
  expect(bodies).toHaveLength(4);
  expect(new Set(bodies.slice(0, 3)).size).toBe(1);
  for (const [index, body] of bodies.entries()) {
    expect(body).not.toMatch(privateContent);
    expect(body).not.toMatch(/下一回合的经历|后续改稿/);
    const data = JSON.parse(JSON.parse(body).messages[1].content);
    expect(data.lastDiaryAt).toBe(entries.at(-1)!.at);
    expect(data.narrativeTurns).toEqual(index === 3 ? [] : expected);
  }
});
