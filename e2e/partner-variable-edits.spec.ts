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
  await expect(panel.getByRole('region', { name: '妊娠', exact: true })).toHaveCount(0);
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

test('伴侣变量可以用登记表删除、按路径追加和清除，草稿及刷新均不泄漏未公开子女 @ui-webkit', async ({ page }) => {
  const before = await seedPartnerAlbum(page);
  const settings = await partnerVariables(page);
  const current = before.pureLove!.segments.reunion;
  const prefix = '/pureLove/segments/reunion/';
  const stage = settings.getByRole('button', { name: '加入待保存修改', exact: true });
  const action = settings.getByLabel('修订操作');
  const entry = { name: '油纸伞', description: '竹骨', meaning: '一起听雨', status: '收藏中', obtainedAt: null };
  await settings.getByRole('button', { name: '变量登记表' }).click();
  await settings.getByLabel('检索全档路径').fill(prefix + 'keepsakes/0');
  await settings.getByRole('button', { name: '修订 ' + prefix + 'keepsakes/0', exact: true }).click();
  await action.selectOption('delete');
  await stage.click();
  for (const path of [prefix + 'keepsakes', prefix + 'activity', '/pureLove/children/0']) {
    await settings.getByRole('button', { name: '路径修订', exact: true }).click();
    await settings.getByLabel('变量路径').fill(path);
    const add = path.endsWith('keepsakes');
    await action.selectOption(add ? 'push' : 'delete');
    if (add) await settings.getByLabel('变量值（JSON）').fill(JSON.stringify(entry));
    await stage.click();
  }
  const diff = settings.getByLabel('修改差异');
  await expect(diff).toContainText(entry.meaning);
  for (const secret of ['未公开的亲属记录', 'childIdentityKey', 'turnId', before.npc.xing.name])
    await expect(diff).not.toContainText(secret);
  const saved = await saveAndReload(page, settings, before.turnNumber);
  const result = saved.pureLove!.segments.reunion;
  expect(result.keepsakes[0]).toEqual(current.keepsakes[1]);
  expect(result.keepsakes[1]).toMatchObject(entry);
  expect(result.activity).toBeUndefined();
  expect(saved.pureLove!.children).toEqual([before.pureLove!.children[1]]);
  expect(saved.npc).toEqual(before.npc);
  expect(saved.pureLove!.diaries).toEqual(before.pureLove!.diaries);
});

test('结构树用业务表单补录五类记录，清除错误想法，保存前可纠正缺项 @ui-webkit', async ({ page, isMobile }, info) => {
  const before = await seedPartnerAlbum(page, { theme: isMobile ? 'day' : 'night' });
  const settings = await partnerVariables(page);
  const tree = settings.locator('.variable-tree');
  const form = tree.locator('.variable-editor');
  const stage = form.getByRole('button', { name: '加入待保存修改', exact: true });
  async function add(title: string) {
    await tree.getByRole('button', { name: new RegExp('^' + title + ' ') }).click();
    await tree.getByRole('button', { name: '新增' + title, exact: true }).click();
  }
  await add('共同纪念物');
  await stage.click();
  await expect(form.getByRole('status')).toContainText('名称');
  for (const [label, value] of [['名称', '船票'], ['描述', '两张旧纸票'], ['纪念意义', '头一次一起听雨'], ['状态', '已装裱']])
    await form.getByLabel(label, { exact: true }).fill(value);
  await form.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('keepsake.png'), scale: 'css', animations: 'disabled' });
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ ...viewport, width: isMobile ? 360 : 940 });
  await expect(form).toBeVisible();
  await form.scrollIntoViewIfNeeded();
  expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('narrow.png'), scale: 'css', animations: 'disabled' });
  await stage.click();
  await page.setViewportSize(viewport);
  await add('共同时间线');
  await form.getByLabel('经历正文').fill('乘渡船到对岸买书。');
  await stage.click();
  for (const [title, content, status] of [['彼此约定', '保持通信', 'fulfilled'], ['共同计划', '整理船票', 'active']]) {
    await add(title);
    await form.getByLabel('内容', { exact: true }).fill(content);
    await form.getByRole('combobox', { name: '状态', exact: true }).selectOption(status);
    await stage.click();
  }
  await add('子女关系');
  await form.getByLabel('子女人物').selectOption({ label: '许晴' });
  await form.getByLabel('亲属类型').selectOption('step');
  await form.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('child.png'), scale: 'css', animations: 'disabled' });
  await stage.click();
  await tree.getByRole('button', { name: /^内心想法 / }).click();
  await tree.getByRole('button', { name: '清除内心想法' }).click();
  const saved = await saveAndReload(page, settings, before.turnNumber);
  const result = saved.pureLove!.segments.reunion;
  expect(result.keepsakes.at(-1)).toMatchObject({ name: '船票', meaning: '头一次一起听雨', status: '已装裱', obtainedAt: null });
  expect(result.timeline.at(-1)).toMatchObject({ text: '乘渡船到对岸买书。', occurredAt: null });
  expect(result.promises.at(-1)!.history[0]).toMatchObject({ content: '保持通信', status: 'fulfilled' });
  expect(result.jointPlans.at(-1)!.history[0]).toMatchObject({ content: '整理船票', status: 'active' });
  expect(result.innerThought).toBeUndefined();
  expect(saved.pureLove!.children.at(-1)).toMatchObject({ childNpcId: 'xu', kinship: 'step', visibility: 'player_known' });
  expect(saved.pureLove!.children.slice(0, 2)).toEqual(before.pureLove!.children);
  expect(saved.npc).toEqual(before.npc);
  expect(saved.pureLove!.diaries).toEqual(before.pureLove!.diaries);
});

test('分区 JSON 删除五类整条并清空观察，重读保留相邻记录及不可见关系', async ({ page }) => {
  const before = await seedPartnerAlbum(page);
  const original = before.pureLove!.segments.reunion;
  const settings = await partnerVariables(page);
  await settings.getByRole('button', { name: '分区 JSON' }).click();
  const raw = settings.getByLabel('原始分区 JSON');
  const section = JSON.parse(await raw.inputValue());
  const { children, segments: { reunion } } = section.pureLove;
  const lists = ['timeline', 'keepsakes', 'promises', 'jointPlans'] as const;
  const observations = ['activity', 'innerThought', 'livingSituation', 'longTermGoals'] as const;
  for (const list of lists) delete reunion[list][0];
  for (const field of observations) delete reunion[field];
  delete children[0];
  reunion.timeline.new = { text: '雨过天晴，渡轮靠岸。' };
  await raw.fill(JSON.stringify(section));
  await settings.getByRole('button', { name: '加入待保存修改' }).click();
  await expect(settings.getByLabel('修改差异')).not.toContainText('未公开的亲属记录');
  const saved = await saveAndReload(page, settings, before.turnNumber);
  const result = saved.pureLove!.segments.reunion;
  for (const list of lists)
    expect(list === 'timeline' ? result[list].slice(0, -1) : result[list]).toEqual(original[list].slice(1));
  expect(result.timeline.at(-1)).toMatchObject({ text: '雨过天晴，渡轮靠岸。', occurredAt: null });
  for (const field of observations) expect(result[field]).toBeUndefined();
  expect(saved.pureLove!.children).toEqual(before.pureLove!.children.slice(1));
  expect(saved.npc).toEqual(before.npc);
  expect(saved.pureLove!.diaries).toEqual(before.pureLove!.diaries);
});

test('只读情感模式被误改时，仍能打开伴侣路径修订、放弃草稿并保存合法修改', async ({ page }) => {
  const before = await seedPartnerAlbum(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const settings = await partnerVariables(page);
  const sections = settings.getByRole('navigation', { name: '变量分区' });
  const stage = settings.getByRole('button', { name: '加入待保存修改' });
  const save = settings.getByRole('button', { name: '保存变量修改' });
  await sections.getByRole('button', { name: '存档', exact: true }).click();
  await settings.getByRole('button', { name: '分区 JSON' }).click();
  const raw = settings.getByLabel('原始分区 JSON');
  const draft = JSON.parse(await raw.inputValue());
  expect(draft.relationshipMode).toBe('pureLove');
  draft.relationshipMode = 'harem';
  await raw.fill(JSON.stringify(draft));
  await stage.click();
  await expect(settings.getByLabel('保存冲突预览')).toContainText('/relationshipMode');
  await expect(save).toBeDisabled();
  await sections.getByRole('button', { name: '伴侣', exact: true }).click();
  await settings.getByRole('button', { name: '路径修订', exact: true }).click();
  expect(errors).toEqual([]);
  await expect(settings.getByLabel('变量路径')).toHaveValue('/pureLove');
  const value = settings.getByLabel('变量值（JSON）');
  const view = JSON.parse(await value.inputValue());
  expect(view.segments.reunion.status).toBe('married');
  expect(Object.keys(view.children)).toEqual(['0']);
  expect(view).not.toHaveProperty('diaries');
  await expect(save).toBeDisabled();
  await settings.getByRole('button', { name: '放弃修改', exact: true }).click();
  await settings.getByRole('button', { name: '路径修订', exact: true }).click();
  await settings.getByLabel('变量路径').fill('/pureLove/segments/reunion/innerThought/text');
  const thought = '明天整理图纸。';
  await value.fill(JSON.stringify(thought));
  await stage.click();
  const saved = await saveAndReload(page, settings, before.turnNumber);
  expect(saved.relationshipMode).toBe('pureLove');
  expect(saved.pureLove!.segments.reunion.innerThought!.text).toBe(thought);
  expect(saved.pureLove!.children).toEqual(before.pureLove!.children);
  expect(saved.pureLove!.diaries).toEqual(before.pureLove!.diaries);
  expect(errors).toEqual([]);
});

test('伴侣分区补录、修正和清除妊娠，刷新后同步档案', async ({ page }) => {
  const before = await seedPartnerAlbum(page);
  const id = before.pureLove!.activeSegmentId!;
  const edit = async (value: object | null) => {
    const settings = await partnerVariables(page);
    await settings.getByRole('button', { name: '分区 JSON', exact: true }).click();
    const raw = settings.getByLabel('原始分区 JSON');
    const section = JSON.parse(await raw.inputValue());
    section.pureLove.segments[id].pregnancy = value;
    await raw.fill(JSON.stringify(section));
    await settings.getByRole('button', { name: '加入待保存修改' }).click();
    return saveAndReload(page, settings, before.turnNumber);
  };
  const created = await edit({ status: 'suspected', visibility: 'player_known' });
  expect(created.pureLove!.segments[id].pregnancy).toMatchObject({ status: 'suspected', at: before.worldClock });
  const corrected = await edit({ status: 'confirmed', visibility: 'player_known', confirmedAt: before.worldClock });
  expect(corrected.pureLove!.segments[id].pregnancy).toMatchObject({ status: 'confirmed', confirmedAt: before.worldClock });
  const panel = await openPartner(page);
  await expect(panel.getByRole('region', { name: '妊娠', exact: true })).toContainText('已确认妊娠');
  await panel.getByRole('button', { name: '关闭资料界面' }).click();
  const cleared = await edit(null);
  expect(cleared.pureLove).toEqual(before.pureLove);
});
