import type { Page } from '@playwright/test';
import { createTurnDraft } from '../src/domain/drafts';
import { changeManualPartner } from '../src/domain/pureLove/apply';
import { emptyPureLove } from '../src/domain/pureLove/schema';
import { inspectedContext, payloadMessages } from '../src/services/ai/inspection';
import { game, npc } from '../src/tests/fixtures/game';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';
import { button, send, stopped } from './helpers/actionRecovery';
import { openWorldArchive, waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { cmd, configure, mockSystemModel, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

const diary = 'PRIVATE_DIARY_6351_只留在本地的手记';
const arrangement = '平时各自居住，周末偶尔在旧书店见面。';
const end = '2026-10-18T08:10:00+08:00';
const changes = {
  activity: { text: '在分馆清点待修古籍', startedAt: '2026-10-18T08:02:00+08:00', expectedEndAt: null },
  innerThought: '今天想先弄清那本书的装订方式。',
  longTermGoals: ['系统学习古籍修复'],
};

async function seed(page: Page, automatic: boolean, adventure = false) {
  await configure(page, 'day');
  const save = game();
  if (adventure) save.playMode = { kind: 'adventure', cityWorldview: '各区图书馆负责修复古籍。' };
  save.relationshipMode = 'pureLove';
  save.pureLove = emptyPureLove();
  save.revision = save.turnNumber = 1;
  save.journal.push({ turnId: 'meeting', revision: 1, relatedActorRefs: [],
    story: { turnKind: 'opening', narrative: '林舟和方宁在书店相识。', summary: '书店相识', variableGuide: [] } });
  save.locations.branch = { id: 'branch', name: '图书馆分馆' };
  save.npc.partner = { ...npc('partner'), name: '方宁', gender: 'female', age: 30,
    appearedInStory: true, onScene: false, locationId: 'branch', phoneContact: { status: 'known' } };
  save.contactNpcIds = ['partner'];
  const ref = { npcId: 'partner', identityKey: save.npc.partner.identityKey };
  if (!automatic) changeManualPartner(save, ref);
  const target = { ...ref, segmentId: automatic ? 'confirmed' : save.pureLove.activeSegmentId! };
  if (!automatic) save.pureLove.diaries.push({ ...target, id: 'entry', turnId: 'meeting', at: save.worldClock, body: diary });
  const draft = createTurnDraft(save.saveId, save.revision, 'visit', 'regular', '');
  await page.evaluate(async entry => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { state: save, draft });
  await page.goto('/#game/' + save.saveId);
  await waitForCommittedTurn(page, 1);
  return { save, target };
}

for (const scenario of ['ordinary', 'retry', 'automatic']) {
  const retry = scenario === 'retry', automatic = scenario === 'automatic', establish = retry || automatic;
  test(automatic ? '无伴侣时人物阶段自动确立，结算即显示档案且不新增请求' : retry ? '场外失败后刷新，仅重试场外并连同确立关系的候选一次结算' : '未相恋的异地联系人可以同回合记录相处安排与独立生活',
    async ({ page }) => {
      const { save, target } = await seed(page, automatic);
      const calls: { model: string; content: string; context: ReturnType<typeof inspectedContext> }[] = [];
      const relationship = '彼此选择的同行者';
      const story = establish ? '电话里两人互相确认了心意。' : '方宁在电话里说起了周末的安排。';
      const entities = [
        ...(establish ? [cmd('npc[partner].relationshipText', relationship)] : []),
        cmd('pureLove.changes', [
          ...(establish ? [{ ...target, op: 'establish', status: 'dating', mutual: true }] : []),
          { ...target, op: 'livingSituation', text: arrangement },
        ]),
      ];
      const replies: Record<string, string> = {
        story: `<正文>${story}两人聊了十分钟，方宁在分馆清点古籍。</正文><短期记忆>与方宁通话。</短期记忆><变量规划>[]</变量规划>`,
        entities: '<接触者>["partner"]</接触者>' + variableTextEnvelope(`<命令>\n${entities.join('\n')}\n</命令>`),
        variables: variableTextEnvelope(`<命令>\n${cmd('worldClock', end)}\n</命令>`),
        world: JSON.stringify({ worldCommands: [{ type: 'ApplyPureLoveBackground', ...target, changes,
          commandId: 'observed', expectedRevision: save.revision, evidence: '电话中提到在分馆清点古籍' }],
          eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [] }),
      };
      await page.route('https://system-flow.mock.invalid/**', async route => {
        if (await replyToModelProbe(route)) return;
        const request = route.request().postDataJSON(), { model, stream } = request;
        const messages = payloadMessages(request, 'openai');
        calls.push({ model, content: messages.map(m => m.content).join('\n'), context: inspectedContext(messages) });
        if (retry && model === 'world' && calls.length === 4) return route.fulfill({ status: 401, body: 'mock' });
        const content = replies[model];
        const part = { content };
        const json = { choices: [{ ...(stream ? { delta: part } : { message: part }), finish_reason: 'stop' }] };
        await route.fulfill(stream ? { contentType: 'text/event-stream', body: `data: ${JSON.stringify(json)}\n\ndata: [DONE]\n\n` } : { json });
      });

      await send(page, '和方宁通电话');
      if (retry) {
        await stopped(page);
        expect(calls.map(c => c.model)).toEqual(stages);
        const pending = await state(page);
        expect(pending.pureLove).toEqual(save.pureLove);
        expect(pending.npc.partner).toEqual(save.npc.partner);
        await page.reload();
        await stopped(page);
        await button(page).click();
      }
      await waitForCommittedTurn(page, 2);
      await openWorldArchive(page);
      await page.locator('[data-archive-panel="伴侣"]').click();
      const album = page.getByRole('dialog', { name: '伴侣档案' });
      await expect(album).toContainText(establish ? '恋爱关系' : '尚未确立');
      await expect(album).toContainText(changes.activity.text);
      await expect(album).toContainText(arrangement);
      await expect(album).toContainText('图书馆分馆');
      await page.reload();
      await waitForCommittedTurn(page, 2);
      const saved = await state(page);
      expect(calls.map(c => c.model)).toEqual(retry ? [...stages, 'world'] : stages);
      for (const { model, content, context } of calls) {
        expect(content).not.toContain(diary);
        expect(content).not.toMatch(/ApplyHarem|harem\.changes/);
        if (model === 'story' || model === 'entities') {
          expect(context?.PURE_LOVE_CONTEXT).toMatchObject({ active: automatic ? null : { ...target, status: 'unconfirmed' } });
        }
        if (model === 'entities') expect(content).toContain('pureLove.changes');
        if (model === 'world') {
          expect(content).toContain('ApplyPureLoveBackground');
          expect(context?.worldClock).toBe(end);
          expect(context?.PURE_LOVE_CONTEXT).toMatchObject({ active: {
            ...target, status: establish ? 'dating' : 'unconfirmed', livingSituation: { text: arrangement, at: end },
          } });
        }
      }
      expect(saved.revision).toBe(2);
      expect(saved.pureLove!.diaries).toEqual(save.pureLove!.diaries);
      expect(saved.pureLove!.activeSegmentId).toBe(target.segmentId);
      const segment = saved.pureLove!.segments[target.segmentId];
      expect(segment.history.map(h => h.status)).toEqual(automatic ? ['dating'] : retry ? ['unconfirmed', 'dating'] : ['unconfirmed']);
      if (automatic) {
        expect(segment.origin).toBe('story');
        expect(Object.keys(saved.pureLove!.segments)).toEqual([target.segmentId]);
      }
      const source = { at: end, turnId: saved.journal.at(-1)!.turnId };
      expect(segment.livingSituation).toMatchObject({ ...source, text: arrangement });
      expect(segment.activity).toMatchObject({ ...source, ...changes.activity, observedLocationId: 'branch' });
      expect(segment.innerThought).toMatchObject({ ...source, text: changes.innerThought });
      expect(segment.longTermGoals).toMatchObject({ ...source, goals: changes.longTermGoals });
      expect(saved.npc.partner).toEqual({ ...save.npc.partner, ...(establish ? { relationshipText: relationship } : {}) });
      expect(saved.protagonist.locationId).toBe('chongqing');
    });
}

test('冒险模式单次关系写入支持多次身份变化，坏建议不阻断四阶段结算', async ({ page }) => {
  const { save, target } = await seed(page, true, true);
  const fact = { ...target, op: 'establish', mutual: true };
  const event = { ...target, op: 'timeline', id: 'visit', text: '两人去了书店。', occurredAt: null };
  const future = '2027-10-18T08:00:00+08:00';
  const world = { ...target, type: 'ApplyPureLoveBackground', commandId: 'observe',
    expectedRevision: save.revision, evidence: '图书馆排班', changes: {
      ...changes, activity: { ...changes.activity, startedAt: future },
    } };
  const { calls } = await mockSystemModel(page, {
    narrative: () => '两人翻完了纪念册，十分钟后，方宁回到分馆。',
    contacts: () => ['partner'],
    entities: () => [
      cmd('npc[partner].relationshipText', '与林舟结为夫妻'),
      cmd('pureLove.changes', [
        { ...fact, status: 'engaged' }, { ...fact, status: 'married' },
        { ...event, segmentId: 'missing' }, { ...event, id: 'later', occurredAt: future },
        { ...target, op: 'keepsake', name: '缺少字段' }, event, event,
        { ...target, op: 'livingSituation', text: arrangement },
      ]),
    ],
    scene: () => [cmd('worldClock', end), cmd('pureLove.changes', [{ ...event, id: 'forbidden' }])],
    world: () => ({ worldCommands: [world], eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [], diaryRequest: true }),
  });
  await send(page, '和方宁一起翻看纪念册');
  await waitForCommittedTurn(page, 2);
  await page.reload();
  await waitForCommittedTurn(page, 2);
  const saved = await state(page);
  expect(calls).toEqual(stages);
  expect(saved.worldClock).toBe(end);
  expect(saved.npc.partner).toEqual({ ...save.npc.partner, relationshipText: '与林舟结为夫妻' });
  expect(saved.pureLove!.diaries).toEqual([]);
  const partner = saved.pureLove!.segments[target.segmentId];
  expect(partner.history.map(row => row.status)).toEqual(['engaged', 'married']);
  expect(partner.timeline.map(row => row.id)).toEqual(['visit']);
  expect(partner.keepsakes).toEqual([]);
  expect(partner.livingSituation?.text).toBe(arrangement);
  expect(partner.activity).toBeUndefined();
  expect(partner.innerThought?.text).toBe(changes.innerThought);
  expect(partner.longTermGoals?.goals).toEqual(changes.longTermGoals);
  await openWorldArchive(page);
  await page.locator('[data-archive-panel="伴侣"]').click();
  await expect(page.getByRole('dialog', { name: '伴侣档案' })).toContainText('已婚');
});
