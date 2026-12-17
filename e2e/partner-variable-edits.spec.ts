import type { Locator, Page } from '@playwright/test';
import { openSettings, openWorldArchive, waitForCommittedTurn } from './helpers/gameLayout';
import { seedPartnerAlbum } from './helpers/partnerAlbum';
import { state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

async function partnerVariables(page: Page) {
  await openSettings(page);
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '变量管理', exact: true }).click();
  const sections = settings.getByRole('navigation', { name: '变量分区' });
  await sections.getByRole('button', { name: '伴侣', exact: true }).click();
  await expect(sections.getByRole('button', { name: '后宫', exact: true })).toHaveCount(0);
  return settings;
}

async function saveAndReload(page: Page, settings: Locator, turn: number) {
  await settings.getByRole('button', { name: '保存变量修改' }).click();
  await expect(settings.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
  await page.reload();
  await waitForCommittedTurn(page, turn);
  return state(page);
}

async function openPartner(page: Page) {
  await openWorldArchive(page);
  await page.getByRole('button', { name: '伴侣', exact: true }).click();
  return page.getByRole('dialog', { name: '伴侣档案', exact: true });
}

test('伴侣分区修正误判的婚姻后，仍通过联系人换绑，既有 NPC、历史与日记不变', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  const before = await seedPartnerAlbum(page);
  const love = before.pureLove!;
  const settings = await partnerVariables(page);
  await settings.getByRole('button', { name: '编辑 正式关系', exact: true }).click();
  const relation = settings.getByRole('combobox', { name: '变量值', exact: true });
  await expect(relation).toHaveValue('married');
  await relation.selectOption('unconfirmed');
  await settings.getByRole('button', { name: '加入待保存修改' }).click();
  await expect(settings.getByLabel('修改差异')).toContainText('/pureLove/segments/reunion/status');
  expect((await state(page)).pureLove).toEqual(love);
  const corrected = await saveAndReload(page, settings, before.turnNumber);
  expect(corrected.npc).toEqual(before.npc);
  expect(corrected.pureLove!.activeSegmentId).toBe('reunion');
  const episode = corrected.pureLove!.segments.reunion;
  expect(episode).toMatchObject({ id: 'reunion', npcId: 'partner', status: 'unconfirmed' });
  expect(episode.history.at(-1)?.status).toBe('unconfirmed');

  const panel = await openPartner(page);
  await expect(panel.getByText('尚未确立', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: '更换伴侣' }).click();
  await panel.getByRole('button', { name: '选择联系人：周闻' }).click();
  await panel.getByRole('button', { name: '确认更换' }).click();
  await expect(panel.getByRole('button', { name: '查看周闻的人物档案' })).toBeVisible();
  const changed = await state(page);
  expect(changed.npc).toEqual(before.npc);
  const result = changed.pureLove!;
  const active = result.segments[result.activeSegmentId!];
  expect(active).toMatchObject({ npcId: 'zhou', status: 'unconfirmed', origin: 'manual' });
  expect(Object.values(result.segments).filter(row => row.status !== 'ended')).toEqual([active]);
  expect(result.segments.reunion.history.at(-1)).toMatchObject({ status: 'ended', endedBy: 'replaced' });
  expect(result.segments.reunion.timeline).toEqual(love.segments.reunion.timeline);
  expect(result.segments.first).toEqual(love.segments.first);
  expect(result.segments.second).toEqual(love.segments.second);
  expect(result.children).toEqual(love.children);
  expect(result.diaries).toEqual(love.diaries);
  expect(posts).toEqual([]);
});

test('伴侣分区 JSON 修正动态、共同记录和已知子女，刷新后保留来源、独立档案与知情边界', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  const before = await seedPartnerAlbum(page);
  const love = before.pureLove!;
  const original = love.segments.reunion;
  const settings = await partnerVariables(page);
  await settings.getByRole('button', { name: '分区 JSON', exact: true }).click();
  const raw = settings.getByLabel('原始分区 JSON');
  const text = await raw.inputValue();
  const section = JSON.parse(text);
  const { segments, children } = section.pureLove;
  expect(segments.first.status).toBe('breakup');
  expect(segments.second.status).toBe('unbound');
  expect(Object.keys(children)).toEqual(['0']);
  expect(children[0]).toMatchObject({ kinship: 'adoptive', visibility: 'player_known' });
  expect(text).not.toContain('未公开的亲属记录');
  expect(text).not.toContain(before.npc.xing.name);
  expect(text).not.toContain(love.diaries[0].body);
  for (const field of ['diaries', 'autoDiary', 'id', 'npcId', 'identityKey', 'turnId', 'observedLocationId',
    'childNpcId', 'childIdentityKey', 'parentNpcId', 'appliedCommands'])
    expect(text).not.toContain('"' + field + '":');

  const edit = segments.reunion;
  edit.status = 'engaged';
  edit.activity = {
    text: '核对江岸老街的口述史录音。', startedAt: '2026-11-08T08:10:00+08:00', expectedEndAt: '2026-11-08T10:30:00+08:00',
  };
  edit.innerThought.text = '那位船工的声音太轻了。\n得重新调一下展厅的音量。';
  edit.longTermGoals.goals = ['整理沿江航运的声音档案。'];
  edit.livingSituation.text = '各自住在工作地点附近，周末一起回江边。';
  edit.timeline[0] = { text: '第一次见面是在旧书店。', occurredAt: '2017-04-21T11:00:00+08:00' };
  edit.keepsakes[0] = {
    name: '过江车票', obtainedAt: '2021-09-29T14:00:00+08:00', description: '已经褪色的蓝纸票。',
    meaning: '雨天一起赶上了末班车。', status: '遗失',
  };
  edit.promises[0].history[1] = { content: '傍晚已一起散步。', status: 'fulfilled' };
  edit.jointPlans[0].history[1] = { content: '访谈暂停，等待联系。', status: 'blocked' };
  children[0] = { kinship: 'step', visibility: 'internal', bornAt: '2019-04-12T12:15:00+08:00' };
  await raw.fill(JSON.stringify(section));
  await settings.getByRole('button', { name: '加入待保存修改' }).click();
  await expect(settings.getByLabel('修改差异')).toContainText(edit.keepsakes[0].meaning);
  expect((await state(page)).pureLove).toEqual(love);

  const saved = await saveAndReload(page, settings, before.turnNumber);
  const result = saved.pureLove!;
  expect(result.activeSegmentId).toBe('reunion');
  const next = result.segments.reunion;
  expect(next).toMatchObject({
    status: 'engaged', activity: edit.activity, innerThought: edit.innerThought,
    longTermGoals: edit.longTermGoals, livingSituation: edit.livingSituation,
  });
  expect(next.history).toEqual(original.history.slice(0, 2));
  expect(next.activity!.observedLocationId).toBe(before.npc.partner.locationId);
  expect(next.timeline[0]).toMatchObject({ ...edit.timeline[0], id: original.timeline[0].id });
  expect(next.keepsakes[0]).toMatchObject({ ...edit.keepsakes[0], id: original.keepsakes[0].id });
  expect(next.timeline.slice(1)).toEqual(original.timeline.slice(1));
  expect(next.keepsakes.slice(1)).toEqual(original.keepsakes.slice(1));
  for (const field of ['promises', 'jointPlans'] as const) {
    expect(next[field][0].id).toBe(original[field][0].id);
    expect(next[field][0].history[0]).toEqual(original[field][0].history[0]);
    expect(next[field][0].history[1]).toMatchObject(edit[field][0].history[1]);
  }
  expect(result.children[0]).toMatchObject({ ...children[0], childNpcId: 'he', childIdentityKey: before.npc.he.identityKey });
  expect(result.children[1]).toEqual(love.children[1]);
  expect(result.diaries).toEqual(love.diaries);
  expect(result.segments.first).toEqual(love.segments.first);
  expect(result.segments.second).toEqual(love.segments.second);
  expect(saved.npc).toEqual(before.npc);
  expect(saved.items).toEqual(before.items);
  expect(saved.appliedCommands).toEqual(before.appliedCommands);
  const panel = await openPartner(page);
  await expect(panel).toContainText(edit.activity.text);
  await panel.getByRole('button', { name: '共同记录' }).click();
  await expect(panel).toContainText(edit.keepsakes[0].meaning);
  await expect(panel.getByRole('region', { name: '子女与家庭' })).toContainText('暂无记录');
  expect(posts).toEqual([]);
});

test('伴侣登记表和路径修订可单独补正历史段落，不能绕过日记、身份与未公开子女保护', async ({ page }) => {
  const before = await seedPartnerAlbum(page);
  const love = before.pureLove!;
  const settings = await partnerVariables(page);
  await settings.getByRole('button', { name: '变量登记表' }).click();
  const search = settings.getByLabel('检索全档路径');
  const restricted = ['/pureLove/diaries', '/pureLove/segments/reunion/identityKey', '/pureLove/children/1'];
  for (const path of restricted) {
    await search.fill(path);
    await expect(settings.getByText('没有匹配的变量路径。')).toBeVisible();
  }
  const firstPath = '/pureLove/segments/first/innerThought/text';
  await search.fill(firstPath);
  await settings.getByRole('button', { name: '修订 ' + firstPath, exact: true }).click();
  const path = settings.getByLabel('变量路径');
  const value = settings.getByLabel('变量值（JSON）');
  await expect(path).toHaveValue(firstPath);
  await expect(value).toHaveValue(JSON.stringify(love.segments.first.innerThought!.text));
  const text = '留在后街的底片，别忘了取。';
  await value.fill(JSON.stringify(text));
  await settings.getByRole('button', { name: '加入待保存修改' }).click();
  await settings.getByRole('button', { name: '路径修订', exact: true }).click();
  const read = settings.getByRole('button', { name: '读取路径当前值' });
  for (const hidden of restricted) {
    await path.fill(hidden);
    await read.click();
    await expect(value).toHaveValue('');
    await expect(settings.getByRole('status').filter({ hasText: '请在伴侣分区选择可修正的业务字段' })).toBeVisible();
  }
  await path.fill('/pureLove/segments/second/livingSituation/text');
  await read.click();
  await expect(value).toHaveValue('""');
  const living = '各自生活，偶尔在学校见面。';
  await value.fill(JSON.stringify(living));
  await settings.getByRole('button', { name: '加入待保存修改' }).click();
  const saved = await saveAndReload(page, settings, before.turnNumber);
  const result = saved.pureLove!;
  expect(result.segments.first.innerThought).toEqual({ ...love.segments.first.innerThought, text });
  expect(result.segments.second.livingSituation).toMatchObject({ text: living, at: love.segments.second.history.at(-1)!.at });
  expect(result.segments.second.history).toEqual(love.segments.second.history);
  expect(result.segments.reunion).toEqual(love.segments.reunion);
  expect(result.activeSegmentId).toBe('reunion');
  expect(result.children).toEqual(love.children);
  expect(result.diaries).toEqual(love.diaries);
});

test('知情范围可以双向纠错，按人物确认前不展示未公开关系，刷新后才重新列入档案', async ({ page }) => {
  const before = await seedPartnerAlbum(page);
  const first = await partnerVariables(page);
  await first.getByRole('button', { name: /^子女关系/ }).click();
  await first.getByRole('button', { name: /^林禾 · / }).click();
  await first.getByRole('button', { name: '编辑 知情范围' }).click();
  await first.getByRole('combobox', { name: '变量值' }).selectOption('internal');
  await first.getByRole('button', { name: '加入待保存修改' }).click();
  const hidden = await saveAndReload(page, first, before.turnNumber);
  expect(hidden.pureLove!.children[0].visibility).toBe('internal');
  const settings = await partnerVariables(page);
  await expect(settings.locator('.variable-tree')).not.toContainText('林禾');
  await settings.getByText('修正为已知子女', { exact: true }).click();
  await settings.getByRole('combobox', { name: '关系段落', exact: true }).selectOption('reunion');
  await settings.getByRole('combobox', { name: '子女人物', exact: true }).selectOption({ label: '林禾' });
  const stage = settings.getByRole('button', { name: '加入待保存修改' });
  await stage.click();
  await expect(settings.getByLabel('修改差异')).toContainText('林禾');
  await settings.getByRole('button', { name: '取消确认' }).click();
  await expect(settings.getByRole('button', { name: '保存变量修改' })).toBeDisabled();
  await stage.click();
  const saved = await saveAndReload(page, settings, before.turnNumber);
  const love = saved.pureLove!;
  expect(love.children[0]).toMatchObject({ childNpcId: 'he', visibility: 'player_known' });
  expect(love.children[1]).toEqual(before.pureLove!.children[1]);
  const visible = await partnerVariables(page);
  await visible.getByRole('button', { name: /^子女关系/ }).click();
  await expect(visible.locator('.variable-tree')).toContainText('林禾');
  await expect(visible.locator('.variable-tree')).not.toContainText(before.npc.xing.name);
});
