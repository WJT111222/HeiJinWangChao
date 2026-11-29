import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { commitCommands, type DomainCommand } from '../domain/commands';
import { GameStateSchema } from '../domain/state';
import { commandsForPhase } from '../domain/stageCommands';
import { composePrompt } from '../prompts/composer';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { migrateSave } from '../services/storage/migrations';
import { SaveRepository } from '../services/storage/saveRepository';
import { parsePartialWorld } from '../services/validation/partialOutputs';
import { defaultSettings } from '../ui/settings/model';
import { gameTime } from './fixtures/game';
import { completeDraft, submission } from './fixtures/turn';
import { actionTime, projectedTime, worldDraft, worldResult, worldState } from './fixtures/world';

function fixture() {
  const state = worldState();
  state.npc['npc-a'].phoneContact = { status: 'known' };
  return state;
}

type Publish = Extract<DomainCommand, { type: 'PublishMoment' }>;
function publish(momentId = 'river', overrides: Partial<Publish> = {}): Publish {
  return {
    type: 'PublishMoment', commandId: 'publish-' + momentId, momentId, npcId: 'npc-a',
    evidence: '有公开见闻可分享', text: '江边落了场雨。', imageDescription: '雨里的岸灯', at: actionTime, ...overrides,
  };
}
const like: DomainCommand = {
  type: 'LikeMoment', commandId: 'like', momentId: 'river', npcId: 'scene', at: projectedTime, evidence: '认识发布者',
};
const comment: DomainCommand = { ...like, type: 'CommentMoment', commandId: 'comment', text: '河岸的灯真亮。' };

describe('场外朋友圈', () => {
  it('分别隔离无号码、时间错误、悬空人物及其依赖；保留独立场外话题', async () => {
    const state = fixture(), draft = worldDraft();
    const seed = { type: 'SeedTopic', commandId: 'topic', evidence: '公开消息', title: '周末市集',
      summary: '沿江开放。', related: false, expiresAt: '2026-10-19T08:00:00+08:00' } as const;
    const posts = [
      publish('no-phone', { npcId: 'scene' }),
      publish('too-early', { at: '2026-10-18T07:59:00+08:00' }),
      publish('too-late', { at: '2026-10-18T08:11:00+08:00' }),
      publish('missing-person', { npcId: 'unknown' }),
      { ...like, commandId: 'missing-post', momentId: 'no-phone' },
      { ...comment, commandId: 'missing-commenter', npcId: 'unknown' },
      { ...comment, commandId: 'before-post', at: gameTime },
      comment, like, publish(), seed,
    ];
    const result = await parsePartialWorld(JSON.stringify(worldResult(posts)), state, draft);
    expect(result.worldCommands).toEqual([comment, like, publish(), seed]);
    expect(result.settlement?.skipped.map(row => [row.groupIndex, row.reason])).toEqual([
      [0, 'permission'], [1, 'time'], [2, 'time'], [3, 'reference'],
      [4, 'reference'], [5, 'reference'], [6, 'time'],
    ]);
    expect(state.phone.moments).toBeUndefined();
  });

  it('原子结算同批点赞、评论及发布，重放不重复，V8 备份可导回', async () => {
    const repo = await SaveRepository.open('phone-moments', new IDBFactory());
    try {
      const state = fixture();
      await repo.create(state);
      const draft = await completeDraft(repo, { world: worldResult([comment, like, publish()]) });
      expect((await repo.load(state.saveId)).phone.moments).toBeUndefined();
      const { state: after } = await repo.commitTurn(submission(draft, ''));
      expect(after).toMatchObject({ revision: 1, turnNumber: 1, phone: { moments: [{
        id: 'river', author: { kind: 'npc', id: 'npc-a' }, at: actionTime,
        text: '江边落了场雨。', imageDescription: '雨里的岸灯', npcLikes: ['scene'],
        npcComments: [{ npcId: 'scene', at: projectedTime, text: '河岸的灯真亮。' }],
      }] } });
      expect(after.appliedCommands.map(entry => entry.commandId)).not.toContain('publish-river');
      expect((await repo.commitTurn(submission(draft, '')))).toMatchObject({ replayed: true, state: after });
      const exported = await serializeBackup([{ state: after, summary: backupSummary(after) }], '1.1');
      expect(JSON.parse(exported).version).toBe(8);
      expect((await parseBackup(exported)).entries[0]).toMatchObject({ ok: true, state: { phone: { moments: after.phone.moments } } });
    } finally { repo.close(); }
  });

  it('提交失败时正式状态不变，并拒绝非场外命令入口', async () => {
    const repo = await SaveRepository.open('phone-moments-failed', new IDBFactory());
    const state = fixture();
    try {
      expect(() => commitCommands(state, 'other', state.revision, [publish()])).toThrow('仅可由场外与网络执行');
      await repo.create(state);
      const draft = await completeDraft(repo, { world: worldResult([publish(), { ...like, npcId: 'missing' }]) });
      await expect(repo.commitTurn(submission(draft, ''))).rejects.toThrow();
      expect((await repo.load(state.saveId)).phone.moments).toBeUndefined();
      expect((await repo.load(state.saveId)).revision).toBe(0);
    } finally { repo.close(); }
  });

  it('按绝对游戏时刻保留最新 100 条，新写入更旧的动态也会被清理', () => {
    const state = fixture();
    const posts = Array.from({ length: 101 }, (_, i) => publish('post-' + i, {
      at: new Date(Date.parse(gameTime) + i * 1000).toISOString(),
    })).reverse();
    const saved = commitCommands(state, 'bounded', state.revision, [
      { type: 'SetWorldClock', commandId: 'clock', evidence: '经过十分钟', worldClock: projectedTime },
    ], undefined, undefined, undefined, posts);
    expect(saved.phone.moments).toHaveLength(100);
    expect(saved.phone.moments?.map(row => row.id)).not.toContain('post-0');
    expect(saved.phone.moments?.at(-1)?.id).toBe('post-100');
    saved.npc['npc-a'].phoneContact = { status: 'invalid' };
    expect(GameStateSchema.parse(saved).phone.moments).toHaveLength(100);
  });

  it('旧存档缺省为空；关掉后不下发规则、命令或朋友圈数据，并隔离模型误发命令', async () => {
    const state = migrateSave(JSON.parse(JSON.stringify(fixture()))), draft = worldDraft();
    expect(state.phone.moments ?? []).toEqual([]);
    expect(commandsForPhase('entities', 'regular')).not.toContain('PublishMoment');
    expect(commandsForPhase('scene', 'regular')).not.toContain('PublishMoment');
    const settings = defaultSettings();
    const input = { stage: 'world', mode: 'regular', settings, state, draft, userInput: draft.userInput } as const;
    const enabled = await composePrompt(input);
    expect(enabled.context.PHONE_MOMENTS).toEqual({ publishers: ['npc-a'], recent: [] });
    expect(enabled.messages.map(message => message.content).join()).toContain('PublishMoment');
    const disabled = await composePrompt({ ...input, settings: { ...settings, phone: { loanReminderDays: 3, momentsEnabled: false } } });
    const wire = disabled.messages.map(message => message.content).join();
    for (const term of ['朋友圈', 'PHONE_MOMENTS', 'PublishMoment', 'LikeMoment', 'CommentMoment']) expect(wire).not.toContain(term);
    const rejected = await parsePartialWorld(JSON.stringify(worldResult([publish()])), state, draft, false);
    expect(rejected.worldCommands).toEqual([]);
    expect(rejected.settlement?.skipped).toMatchObject([{ groupIndex: 0, reason: 'permission' }]);
  });
});
