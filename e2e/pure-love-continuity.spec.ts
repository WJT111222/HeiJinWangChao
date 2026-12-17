import type { Locator, Page } from '@playwright/test';
import { openSettings, waitForCommittedTurn } from './helpers/gameLayout';
import { seedPartnerAlbum } from './helpers/partnerAlbum';
import { cmd, mockSystemModel, nextTurn, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

async function variables(page: Page) {
  await openSettings(page);
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '变量管理', exact: true }).click();
  return settings;
}

async function section(settings: Locator, name: string) {
  await settings.getByRole('navigation', { name: '变量分区' }).getByRole('button', { name, exact: true }).click();
  await settings.getByRole('button', { name: '分区 JSON', exact: true }).click();
  const raw = settings.getByLabel('原始分区 JSON');
  return { raw, data: JSON.parse(await raw.inputValue()) };
}

async function save(settings: Locator) {
  await settings.getByRole('button', { name: '保存变量修改' }).click();
  await expect(settings.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
}

test('在原人物分区纠正伴侣、时间和关系，刷新后按新资料连续结算且不改历史段落', async ({ page, isMobile }) => {
  const before = await seedPartnerAlbum(page, { theme: isMobile ? 'night' : 'day' });
  const settings = await variables(page);
  const add = settings.getByRole('button', { name: '加入待保存修改' });
  const people = await section(settings, '人物');
  const person = people.data.npc.partner;
  Object.assign(person, {
    name: '沈知远', age: 34, gender: 'male', identity: '地方史研究员',
    addressing: { playerToNpc: '知远', npcToPlayer: '小林' }, relationshipText: '共同生活的恋人',
    affinity: 53, locationId: 'school', onScene: true, activeGoals: ['核对水文志原件'],
    relationshipNetwork: [{ npcId: 'xu', name: '许晴', relationship: '合著者', description: '共同编撰地方史' }],
    memories: [{ id: 'library', text: '一起去图书馆还书', affectedEntityRefs: [], visibility: 'npc_private',
      createdAtGameTime: before.worldClock, knowledgeSource: '亲历' }],
  });
  await people.raw.fill(JSON.stringify(people.data));
  await add.click();
  const world = await section(settings, '世界');
  world.data.worldClock = '2027-02-05T15:00:00+08:00';
  await world.raw.fill(JSON.stringify(world.data));
  await add.click();
  const partner = await section(settings, '伴侣');
  partner.data.pureLove.segments.reunion.status = 'dating';
  delete partner.data.pureLove.segments.reunion.timeline[4];
  partner.data.pureLove.segments.reunion.keepsakes[0].meaning = '校史展的第一件藏品';
  await partner.raw.fill(JSON.stringify(partner.data));
  await add.click();
  await save(settings);
  await page.reload();
  await waitForCommittedTurn(page, before.turnNumber);
  const after = await state(page);
  expect(after.npc.partner).toEqual({ ...person, memories: [{ ...person.memories[0], sourceTurnIds: [] }] });
  expect(after.npc.zhou).toEqual(before.npc.zhou);
  expect(after.worldClock).toBe(world.data.worldClock);
  expect(after.pureLove!.segments.reunion.status).toBe('dating');
  const { calls, storyMessages } = await mockSystemModel(page, {
    narrative: i => '沈知远和林舟在学校继续核对资料，过了一分钟，翻到第' + i + '页。',
    contacts: () => ['partner'],
    scene: i => [cmd('worldClock', '2027-02-05T15:0' + i + ':00+08:00')],
  });
  await nextTurn(page, before.turnNumber + 1, '和知远核对地方志。');
  await nextTurn(page, before.turnNumber + 2, '继续核对下一页资料。');
  expect(calls).toEqual([...stages, ...stages]);
  for (const message of storyMessages) {
    expect(message).toContain('沈知远');
    expect(message).toContain('校史展的第一件藏品');
    expect(message).not.toContain(before.pureLove!.diaries.at(-1)!.body);
  }
  const result = await state(page);
  expect(result.pureLove).toEqual(after.pureLove);
  expect(result.pureLove!.segments.first).toEqual(before.pureLove!.segments.first);
  expect(result.pureLove!.segments.reunion.timeline).toEqual(before.pureLove!.segments.reunion.timeline.slice(0, -1));
  expect(result.npc.partner.affinity).toBe(53);
  expect(result.npc.partner.memories).toContainEqual(after.npc.partner.memories[0]);
});
