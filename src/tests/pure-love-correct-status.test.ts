import { expect, it } from 'vitest';
import { changeManualPartner } from '../domain/pureLove/apply';
import { correctPartnerStatus } from '../domain/pureLove/correctStatus';
import { assertPartnerSources } from '../domain/pureLove/validation';
import { GameStateSchema, type GameState } from '../domain/state';
import { buildCreationState } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { game } from './fixtures/game';
import { initialCompanionCreation } from './fixtures/initialCompanions';
import { partnerAlbum } from './fixtures/partnerAlbum';

function verify(state: GameState) {
  const loaded = GameStateSchema.parse(JSON.parse(JSON.stringify(state)));
  assertPartnerSources(loaded);
  expect(loaded).toEqual(state);
}

it('开局未结算时直接更正开局指定状态，不伪造来源回合', () => {
  const form = initialCompanionCreation(1);
  const state = buildCreationState({ ...form, relationshipMode: 'pureLove',
    companions: [{ ...form.companions[0], gender: 'female', openingPartner: {} }] }, defaultSettings());
  const segment = state.pureLove!.segments[state.pureLove!.activeSegmentId!];
  const original = segment.history[0];
  correctPartnerStatus(state, segment.id, 'engaged');
  expect(segment.history).toEqual([{ ...original, status: 'engaged', reason: '玩家修正关系' }]);
  expect(segment.origin).toBe('opening');
  expect(state.journal).toEqual([]);
  verify(state);
});

it('更正错误婚姻时保留原有的有效关系、时间与回合，不补写剧情', () => {
  const state = partnerAlbum();
  const segment = state.pureLove!.segments.reunion;
  const before = structuredClone(segment.history);
  correctPartnerStatus(state, segment.id, 'engaged');
  expect(segment.history).toEqual(before.slice(0, 2));
  correctPartnerStatus(state, segment.id, 'married');
  expect(segment.history).toEqual([before[0], { ...before[1], status: 'married', reason: '玩家修正关系' }]);
  correctPartnerStatus(state, segment.id, 'dating');
  expect(segment.history).toEqual([before[0]]);
  verify(state);
});

it('撤销错误的自动确立仍保留全部同段档案，并能经普通流程解除绑定', () => {
  const state = partnerAlbum();
  const love = state.pureLove!;
  const before = structuredClone(state);
  const original = before.pureLove!.segments.reunion;
  expect(() => changeManualPartner(state, null)).toThrow();
  correctPartnerStatus(state, original.id, 'unconfirmed');
  expect(state).toEqual({ ...before, pureLove: { ...before.pureLove, segments: {
    ...before.pureLove!.segments, reunion: { ...original, status: 'unconfirmed', origin: 'manual',
      history: [{ ...original.history[0], status: 'unconfirmed', reason: '玩家修正为尚未确立' }] },
  } } });
  verify(state);
  changeManualPartner(state, null);
  expect(love.activeSegmentId).toBeUndefined();
  expect(love.segments.reunion.history.at(-1)?.endedBy).toBe('unbound');
  expect(love.children).toEqual(before.pureLove!.children);
  expect(love.diaries).toEqual(before.pureLove!.diaries);
  verify(state);
});

it.each(['dating', 'engaged', 'married'] as const)('手动指定可直接纠正为 %s，来源取已结算回合，原 NPC 不变', status => {
  const state = partnerAlbum({ empty: true });
  const person = state.npc.zhou;
  const people = structuredClone(state.npc);
  changeManualPartner(state, { npcId: person.id, identityKey: person.identityKey });
  const segment = state.pureLove!.segments[state.pureLove!.activeSegmentId!];
  const original = structuredClone(segment);
  correctPartnerStatus(state, segment.id, status);
  correctPartnerStatus(state, segment.id, status);
  expect(segment.history).toEqual([...original.history, {
    status, at: state.worldClock, turnId: state.journal.at(-1)!.turnId, reason: '玩家修正关系',
  }]);
  expect(() => changeManualPartner(state, null)).toThrow();
  verify(state);
  correctPartnerStatus(state, segment.id, 'unconfirmed');
  expect(segment).toEqual(original);
  expect(state.npc).toEqual(people);
  verify(state);
});

it('主动修正关系结束、历史结束类型及误结束恢复均沿用同一段落和来源', () => {
  const state = partnerAlbum();
  const love = state.pureLove!;
  const before = structuredClone(state);
  const segment = love.segments.reunion;
  correctPartnerStatus(state, segment.id, 'ended', 'divorce');
  expect(love.activeSegmentId).toBeUndefined();
  const ended = segment.history.at(-1)!;
  expect(ended).toMatchObject({ status: 'ended', endedBy: 'divorce', at: state.worldClock,
    turnId: state.journal.at(-1)!.turnId });
  verify(state);
  correctPartnerStatus(state, segment.id, 'ended', 'bereavement');
  expect(segment.history.at(-1)).toEqual({ ...ended, endedBy: 'bereavement', reason: '玩家修正结束类型' });
  verify(state);
  correctPartnerStatus(state, segment.id, 'married');
  expect(state).toEqual(before);
  verify(state);
});

it('历史纠错不能换人、重叠、对调身份或把正式关系直接写成解绑', () => {
  const state = partnerAlbum();
  const original = structuredClone(state);
  expect(() => correctPartnerStatus(state, 'first', 'dating')).toThrow(/现役/);
  expect(() => correctPartnerStatus(state, 'second', 'unconfirmed')).toThrow(/现役/);
  expect(() => correctPartnerStatus(state, 'first', 'ended', 'divorce')).toThrow(/结束类型/);
  expect(() => correctPartnerStatus(state, 'reunion', 'ended', 'unbound')).toThrow(/结束类型/);
  expect(() => correctPartnerStatus(state, 'reunion', 'ended')).toThrow(/结束类型/);
  expect(() => correctPartnerStatus(state, 'missing', 'dating')).toThrow(/身份/);
  expect(() => correctPartnerStatus(game(), 'reunion', 'dating')).toThrow(/纯爱/);
  expect(state).toEqual(original);
  correctPartnerStatus(state, 'reunion', 'ended', 'divorce');
  const closed = structuredClone(state);
  expect(() => correctPartnerStatus(state, 'first', 'dating')).toThrow(/同时/);
  expect(state).toEqual(closed);
  state.npc.partner.identityKey = 'replacement';
  expect(() => correctPartnerStatus(state, 'reunion', 'married')).toThrow(/身份/);
});
