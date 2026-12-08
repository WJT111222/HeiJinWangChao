import { expect, it } from 'vitest';
import { GameStateSchema } from '../domain/state';
import { composePrompt } from '../prompts/composer';
import { sentContext } from './fixtures/contextAssertions';
import { event, gameTime } from './fixtures/game';
import { historyEntry, chronicle } from './fixtures/historyV2';
import { talentPromptInput } from './fixtures/talentPrompt';

function school() {
  const input = talentPromptInput('story', 'regular', undefined, 4);
  const { state } = input;
  state.locations.school = { id: 'school', name: '学校', parentId: 'chongqing' };
  state.locations.club = { id: 'club', name: '社团教室', parentId: 'school' };
  state.protagonist.locationId = 'school';
  state.npc.scene.onScene = false;
  state.events.rehearsal = { ...event('rehearsal'), title: '社团排练', status: 'active', locationId: 'club',
    developmentPhase: '发展', actorRefs: [{ kind: 'npc', id: 'npc-a' }], revealVia: '路过看到',
    sourceTurnIds: ['talent-history-1'] };
  state.events.closed = { ...state.events.rehearsal, id: 'closed', status: 'cancelled' };
  state.events.future = { ...state.events.rehearsal, id: 'future', status: 'scheduled', startAt: '2030-01-01T00:00:00+08:00',
    estimatedEndAt: '2030-01-02T00:00:00+08:00' };
  state.nearbyAssessment = { locationId: 'school', eventIds: ['rehearsal', 'closed', 'future'] };
  state.journal.forEach((turn, i) => { turn.story.summary = '上课后整理笔记，第' + (i + 1) + '天。'; });
  GameStateSchema.parse(state);
  return input;
}
it('平淡多回合的学校场景只提供本地已开始的活动及最近三幕', async () => {
  const p = await composePrompt(school(), null);
  const c = sentContext(p.messages);
  expect(c.NEARBY_STORY_EVENTS).toEqual([{ id: 'rehearsal', title: '社团排练', phase: '发展', status: 'active',
    locationId: 'club', place: '社团教室', participants: [{ kind: 'npc', id: 'npc-a', name: '周衡' }], revealVia: '路过看到' }]);
  expect(c.RECENT_STORY_INTENSITY).toEqual([2, 3, 4].map(i => ({
    turnId: 'talent-history-' + (i - 1), summary: '上课后整理笔记，第' + i + '天。', contacts: [], signal: 'judge_from_summary',
  })));
  const sent = p.messages.map(message => message.content).join('\n');
  expect(sent).toContain('学校看同学、老师或社团');
  expect(sent).toContain('日常中的小事件、人际往来和附近正在发生的事，自然牵动主角时都不属于硬推');
  expect(sent).toContain('附近事件恰好到了露面时机，可以停在它找上主角的那一刻');
});

it('冒险原生正文从既有事件选择露面，也允许休整和空清单', async () => {
  const input = school();
  input.state.playMode = { kind: 'adventure', cityWorldview: '学校和街区共享活动场地。' };
  const prompt = await composePrompt(input, null);
  const message = prompt.messages.find((_, i) => prompt.messageSources[i].includes('adventure.story'));
  expect(message?.content).toContain('可让一件附近事件按当时的地点、时机和可信渠道进入主角视野');
  expect(message?.content).toContain('刚经历大事时，写休整和余波。附近清单为空时承接当前行动');
});

it.each(['enter', 'mention'] as const)('重大事件 %s 回合保留实际接触方式；深夜回家不沿用学校的清单', async mode => {
  const input = school(), { state } = input;
  const latest = state.journal.at(-1)!;
  latest.story.summary = mode === 'enter' ? '校舍起火，随老师撤离后回家。' : '听老师说隔壁学校发生了火灾。';
  latest.story.variableGuide.push({ group: 'event', eventNarration: { eventId: 'rehearsal', mode, at: state.worldClock },
    observedFact: latest.story.summary, textEvidence: latest.story.summary });
  state.events.rehearsal.title = '校舍火警';
  state.worldClock = '2026-10-18T23:45:00+08:00';
  state.locations.home = { id: 'home', name: '家中' };
  state.protagonist.locationId = 'home';
  const p = await composePrompt(input, null), c = sentContext(p.messages);
  expect(c.CURRENT_TIME).toMatchObject({ worldClock: state.worldClock });
  expect(c.NEARBY_STORY_EVENTS).toEqual([]);
  expect(c.RECENT_STORY_INTENSITY).toEqual(expect.arrayContaining([expect.objectContaining({
    turnId: latest.turnId, summary: latest.story.summary, signal: mode === 'enter' ? 'major_scene_event' : 'judge_from_summary',
    contacts: [{ eventId: 'rehearsal', title: '校舍火警', impact: 'major', contact: mode }],
  })]));
  expect(p.messages.some(m => m.content.includes('深夜在家可以安静'))).toBe(true);
});

it('无附近判定的旧存档按同地点读取，保留未知阶段和渠道；开局可无历史', async () => {
  const input = talentPromptInput('story', 'opening');
  input.state.events.legacy = { ...event('legacy'), locationId: input.state.protagonist.locationId, sourceTurnIds: [] };
  input.state = GameStateSchema.parse(JSON.parse(JSON.stringify(input.state)));
  const c = sentContext((await composePrompt(input, null)).messages);
  expect(c.NEARBY_STORY_EVENTS).toEqual([expect.objectContaining({ id: 'legacy', place: '重庆', phase: null, revealVia: null })]);
  expect(c.RECENT_STORY_INTENSITY).toEqual([]);
});

it('当幕的主角重大纪事计入强度，补记旧事不算刚经历的大事', async () => {
  const input = school(), turn = input.state.journal.at(-1)!;
  turn.scene = { locationId: 'school', worldClock: gameTime };
  for (const [id, at] of [['today', gameTime], ['last-year', '2025-05-01T08:00:00+08:00']]) {
    const entry = historyEntry(id, chronicle(id, { precision: 'instant', at }));
    input.state.timeline.push({ ...entry, sourceTurnId: turn.turnId, title: id });
  }
  const c = sentContext((await composePrompt(input, null)).messages);
  expect(c.RECENT_STORY_INTENSITY).toEqual(expect.arrayContaining([
    expect.objectContaining({ turnId: turn.turnId, signal: 'major_scene_event', milestones: ['today'] }),
  ]));
});
