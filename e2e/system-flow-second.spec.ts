import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './helpers/test';
import { clock, cmd, configure, createBoundGame, mockSystemModel, nextTurn, shot, stages, state } from './helpers/systemFlow';
import { closeNpcRoster, openNpcRoster, selectNpc } from './helpers/npcRoster';

const threeTurns = [...stages, ...stages, ...stages];
const clockLines = (turn: number, end = clock(turn)) =>
  turn === 1 ? [cmd('worldClock', clock(0)), cmd('worldClock', end)] : [cmd('worldClock', end)];
const later = (day: number, hour: number) => `2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:01:00+08:00`;
const narrative = (turn: number) => ['十一月八日上午九点，林舟穿过早市，规划起今天的行程。',
  '林舟在广场停留，完成了今天约定的工作。', '她再次来到广场，翻开了记着昨日行程的笔记本。',
  '把重新整理过的记录核对完，两人恢复了默契。'][turn - 1];
const person = (id: string, name: string, age?: number) => cmd(`npc[${id}]`, {
  identityKey: 'identity-' + id, kind: 'ordinary', name, aliases: [], skills: [], onScene: true,
  gender: 'female', ...(age === undefined ? {} : { age }), identity: '同事', locationId: 'chongqing',
  affinity: 0, relationshipText: '初次见面', memories: [], knownInformation: [],
});
const affinity = (id: string, to: number) => cmd(`npc[${id}].affinityChange`, { to, reason: '一起整理了资料', relationshipText: '愿意继续交流' });
const memory = (id: string, text: string) => `push npc[${id}].memories = ` + JSON.stringify({
  text, knowledgeKind: 'observed', knowledgeSource: '本轮当面交流', visibility: 'npc_private',
});
const task = (id: string, goal: string, extra: object = {}) => cmd('system.proposeTask', {
  task: { id, kind: 'normal', goal, condition: '整理完陈列资料', deadline: clock(9), reward: { points: 7, deliveries: [] }, ...extra },
});
const points = async (page: Page) => (await state(page)).system!.stats.find(stat => stat.id === 'points')!.value;

async function panelShot(page: Page, info: TestInfo, theme: 'day' | 'night', template: string, name: string, tab: '任务' | '记录') {
  await page.getByRole('button', { name: '打开系统面板' }).click();
  const panel = page.getByRole('dialog', { name, exact: true });
  await panel.getByRole('tab', { name: tab, exact: true }).click();
  await expect(panel.getByRole('tabpanel')).toBeVisible();
  await shot(page, info, theme, template);
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
}

test('小丑系统的关注转积分、跨日衰减与第三回合延续', async ({ page }, info) => {
  test.setTimeout(60_000);
  await configure(page, 'night');
  const mock = await mockSystemModel(page, {
    narrative,
    scene: turn => [
      ...clockLines(turn, turn === 3 ? later(9, 10) : clock(turn)),
      ...(turn === 1 ? [cmd('system.adjustStat', { statId: 'attention', delta: 839, reason: '广场上的演出吸引了围观' })] : []),
    ],
  });
  await createBoundGame(page, '小丑系统', async page => {
    await page.getByLabel('初始积分', { exact: true }).fill('0');
  });
  const attention = async () => (await state(page)).system!.stats.find(stat => stat.id === 'attention')!.value;
  expect(await points(page)).toBe(0);
  expect(await attention()).toBe(839);
  await nextTurn(page, 2, '继续在广场准备演出。');
  expect(await attention()).toBe(839);
  const storyBlock = /<SYSTEM_FLOW>\s*([\s\S]*?)\s*<\/SYSTEM_FLOW>/.exec(mock.storyMessages[1]);
  expect(JSON.parse(storyBlock![1]).stats).toContainEqual(expect.objectContaining({ id: 'attention', value: 839 }));
  await nextTurn(page, 3, '次日上午十点再到广场看看。');
  expect(await attention()).toBe(671);
  expect(await points(page)).toBe(0);
  await page.getByRole('button', { name: '打开系统面板' }).click();
  const panel = page.getByRole('dialog', { name: '小丑系统' });
  await panel.getByRole('tab', { name: '商城', exact: true }).click();
  await shot(page, info, 'night', 'clown');
  await panel.getByRole('button', { name: '把关注度换成积分', exact: true }).click();
  await expect.poll(() => points(page)).toBe(67);
  expect(await attention()).toBe(1);
  await page.reload();
  await page.getByRole('button', { name: '打开系统面板' }).waitFor();
  expect(await points(page)).toBe(67);
  expect(await attention()).toBe(1);
  expect(mock.calls).toEqual(threeTurns);
});

test('红颜系统只为明确成年女性发布任务，同一好感档不会发两次积分', async ({ page }, info) => {
  test.setTimeout(60_000);
  await configure(page, 'day');
  const ids = ['curator', 'student', 'visitor'];
  const mock = await mockSystemModel(page, {
    narrative,
    contacts: turn => turn === 1 ? ids : ['curator'],
    entities: turn => turn === 1 ? [person('curator', '任遥', 30), person('student', '黎清', 16), person('visitor', '苏宁')]
      : [affinity('curator', turn === 3 ? 19 : 22)],
    scene: turn => [
      ...clockLines(turn),
      ...(turn === 1 ? [task('student-task', '整理学生的展签', { npcId: 'student' }),
        task('unknown-task', '整理访客的展签', { npcId: 'visitor' }),
        task('joint-task', '额外整理展签', { npcId: 'curator', participantNpcIds: ['student'] }),
        task('curator-task', '帮策展人整理展签', { npcId: 'curator' })] : []),
      ...(turn === 2 ? [cmd('system.resolveTask', { taskId: 'curator-task', outcome: 'completed' })] : []),
    ],
  });
  await createBoundGame(page, '红颜系统', async page => {
    await page.getByLabel('初始积分', { exact: true }).fill('0');
    await page.getByLabel('发任务间隔（游戏小时）', { exact: true }).fill('0');
  });
  const opened = await state(page);
  expect(Object.keys(opened.npc)).toEqual(expect.arrayContaining(ids));
  expect(opened.npc.student.age).toBe(16);
  expect(opened.npc.visitor.age).toBeUndefined();
  expect(opened.system!.tasks.map(row => row.id)).toEqual(['curator-task']);
  await panelShot(page, info, 'day', 'red', '红颜系统', '任务');
  await nextTurn(page, 2, '与任遥一起整理展签。');
  expect((await state(page)).system!.tasks[0].status).toBe('completed');
  expect(await points(page)).toBe(12);
  await nextTurn(page, 3, '与任遥讨论刚刚整理完的展签。');
  expect((await state(page)).npc.curator.affinity).toBe(19);
  await nextTurn(page, 4, '向任遥解释了展签上的误会。');
  expect((await state(page)).npc.curator.affinity).toBe(22);
  expect(await points(page)).toBe(12);
  expect(mock.calls).toEqual([...threeTurns, ...stages]);
});

async function openCustomSystem(page: Page, withCreationDraft = false) {
  await configure(page, 'night', withCreationDraft);
  const mock = await mockSystemModel(page, { narrative, scene: turn => [
    ...clockLines(turn, turn === 1 ? clock(turn) : later(8, 9 + turn - 1)),
    ...(turn === 1 ? [task('library', '整理资料卡', { deadline: later(8, 12) })] : []),
    ...(turn === 2 ? [cmd('system.resolveTask', { taskId: 'library', outcome: 'completed' })] : []),
  ] });
  await createBoundGame(page, '自定义系统', async page => {
    await page.getByLabel('系统名称', { exact: true }).fill('城市档案员');
    await page.getByLabel('系统人格', { exact: true }).fill('一位耐心的档案员，习惯用短句提示。');
    await page.getByLabel('初始积分', { exact: true }).fill('0');
    await page.getByLabel('完成任务', { exact: true }).check();
    await page.getByLabel('定时发放积分', { exact: true }).check();
    await page.getByLabel('发放间隔（游戏小时）', { exact: true }).fill('1');
    await page.getByLabel('每次发放积分', { exact: true }).fill('4');
  }, undefined, withCreationDraft);
  const opened = (await state(page)).system!;
  expect(opened.name).toBe('城市档案员');
  expect(opened.stats.map(stat => stat.id)).toEqual(['points']);
  expect(opened.tasks[0]).toMatchObject({ id: 'library', status: 'active' });
  expect(await points(page)).toBe(0);
  return mock;
}

test('空白自定义系统采用玩家配置完成首回合结算', { tag: '@core' }, async ({ page }) => {
  const mock = await openCustomSystem(page, true);
  expect((await state(page)).system!.pointSources).toContainEqual({ kind: 'periodic', intervalHours: 1, points: 4 });
  expect(mock.calls).toEqual(stages);
});

test('自定义系统定时发积分并延续任务', async ({ page }, info) => {
  test.setTimeout(60_000);
  const mock = await openCustomSystem(page);
  await nextTurn(page, 2, '到十点，已经整理好资料卡。');
  expect((await state(page)).system!.tasks[0].status).toBe('completed');
  expect(await points(page)).toBe(11);
  await nextTurn(page, 3, '到十一点，继续整理下一批。');
  expect(await points(page)).toBe(15);
  expect(mock.storyMessages[2]).toContain('城市档案员');
  expect(mock.calls).toEqual(threeTurns);
  await panelShot(page, info, 'night', 'custom', '城市档案员', '记录');
});

test('已过期的新任务被跳过，混合奖励只记录未发项并继续结算', async ({ page }) => {
  test.setTimeout(60_000);
  await configure(page, 'day', true);
  const goal = '整理本日展品入库单';
  const title = '装订完毕的入库单';
  const mock = await mockSystemModel(page, {
    narrative, scene: turn => [
      ...clockLines(turn),
      ...(turn === 1 ? [
        cmd('opening.initialState', { cash: 1000, onlineBalance: 0 }),
        task('too-late', '递交昨日的展签', { deadline: clock(0) }),
        task('valid', goal, { reward: { points: 7, deliveries: [
          { kind: 'money', amount: 350 },
          { kind: 'asset', assetKind: 'property', name: '未登记地点的库房', locationId: 'missing-depot' },
          { kind: 'item', name: title, quantity: 1 },
        ] } }),
      ] : []),
      ...(turn === 2 ? [cmd('system.resolveTask', { taskId: 'valid', outcome: 'completed' }),
        cmd('protagonist.emotionText', '完成交接后放松下来')] : []),
    ],
  });
  await createBoundGame(page, '黑道养成系统', async page => {
    await page.getByLabel('初始积分', { exact: true }).fill('30');
    await page.getByLabel('发任务间隔（游戏小时）', { exact: true }).fill('0');
  }, undefined, true);
  const opened = await state(page);
  const issued = opened.system!.tasks.find(row => row.goal === goal)!;
  expect(issued).toMatchObject({ status: 'active' });
  expect(opened.economy).toMatchObject({ cash: 1000, onlineBalance: 0 });
  expect.soft(opened.system!.tasks.map(row => row.goal)).toEqual([goal]);
  expect.soft(await points(page)).toBe(30);
  expect.soft(opened.journal[0].settlement?.variables?.skipped).toContainEqual(expect.objectContaining({ reason: 'system_task_deadline' }));
  await nextTurn(page, 2, '整理好入库单，和展馆工作人员交接。');
  const saved = await state(page);
  expect(saved.protagonist.emotionText).toBe('完成交接后放松下来');
  expect.soft(saved.system!.tasks.find(row => row.id === issued.id)?.status).toBe('completed');
  expect.soft(await points(page)).toBe(37);
  expect.soft(Object.values(saved.items).filter(item => item.name === title)).toHaveLength(1);
  expect.soft(saved.economy.onlineBalance).toBe(350);
  expect.soft(Object.values(saved.economy.incomes).filter(income => income.amount === 350 && income.source.includes('系统'))).toHaveLength(1);
  const notice = page.getByRole('region', { name: '系统提示' }).last();
  await expect.soft(notice).toContainText('奖励未发放');
  const failures = saved.system!.records.filter(record => record.kind === 'reward_undelivered');
  expect.soft(failures).toEqual([expect.objectContaining({ taskId: issued.id, deliveryIndex: 1, reason: 'SYSTEM_DELIVERY' })]);
  await page.getByRole('button', { name: '打开系统面板' }).click();
  const panel = page.getByRole('dialog', { name: '黑道养成系统' });
  await panel.getByRole('tab', { name: '记录' }).click();
  await expect(panel).toContainText(goal);
  await expect(panel).toContainText('未登记地点的库房');
  await page.keyboard.press('Escape');
  await nextTurn(page, 3, '收起入库单，继续下一项工作。');
  const after = await state(page);
  expect(after.system!.records).toEqual(saved.system!.records);
  expect(after.items).toEqual(saved.items);
  expect(after.economy.incomes).toEqual(saved.economy.incomes);
  expect(mock.calls).toEqual(threeTurns);
});

test('赛博灵偶是仅主角可见的正式人物，记忆与位置延续且手机不公开', async ({ page }, info) => {
  test.setTimeout(60_000);
  await configure(page, 'day');
  let dollId = '';
  const mock = await mockSystemModel(page, {
    narrative, contacts: turn => turn === 1 ? ['clerk'] : turn === 2 ? [dollId, 'clerk'] : [dollId],
    entities: turn => turn === 1 ? [person('clerk', '向远', 26), cmd('npc[clerk].phoneContact', { status: 'known' }), cmd('locations[plaza]', { name: '钟楼广场' })] :
      turn === 2 ? [memory(dollId, '和林舟一起选了一本行程手册。'), affinity(dollId, 22),
        memory('clerk', '已整理今天的货架。'), memory('clerk', '长安街的书摊今天开门了。'),
        cmd(`npc[${dollId}].phoneContact`, { status: 'known' }), cmd(`npc[${dollId}].locationId`, 'plaza')] : [],
    scene: turn => [...clockLines(turn), ...(turn === 2 ? [cmd('protagonist.locationId', 'plaza')] : [])],
    world: (turn, messages) => {
      const context = JSON.parse(messages.find(m => m.content.startsWith('<GAME_CONTEXT>'))!.content.slice('<GAME_CONTEXT>'.length).split('</GAME_CONTEXT>')[0]);
      const localMemory = (id: string, text: string, references: string[]) => ({
        type: 'RecordNpcMemory', commandId: id, npcId: 'clerk', expectedRevision: context.BASE_SAVE_REVISION,
        evidence: '书商收到供货资料', knowledgeKind: 'observed', addToKnownInformation: false,
        memory: { id, text, knowledgeSource: '书商营业记录', visibility: 'npc_private', createdAtGameTime: clock(3),
          sourceTurnIds: [context.TURN_CONTEXT.turnId], affectedEntityRefs: references.map(npcId => ({ kind: 'npc', id: npcId })) },
      });
      return { worldCommands: turn === 2 ? [
        { type: 'UpdateNpc', commandId: 'move-doll-offscreen', npcId: dollId, expectedRevision: context.BASE_SAVE_REVISION,
          changes: { onScene: false, locationId: 'chongqing' }, evidence: '独自返回街区' },
        { type: 'PublishMoment', commandId: 'post-clerk', npcId: 'clerk', momentId: 'street-news', at: clock(2), text: '长安街的书摊今天开门了。', evidence: '书商发布开门消息' },
        { type: 'PublishMoment', commandId: 'post-doll', npcId: dollId, momentId: 'doll-post', at: clock(2), text: '广场见。', evidence: '公开动态' },
      ] : turn === 3 ? [
        localMemory('public-street-memory', '长安街收到新书。', ['clerk']),
        localMemory('private-identity-memory', '还收到一份私人资料。', ['clerk', dollId]),
      ] : [], eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [] };
    },
  });
  await createBoundGame(page, '赛博灵偶系统', async page => {
    await page.getByLabel('灵偶名字', { exact: true }).fill('长安');
    await page.getByLabel('灵偶外貌', { exact: true }).fill('银灰色短发，蓝色投影。');
    await page.getByLabel('灵偶性格', { exact: true }).fill('安静，偶尔打趣。');
    await page.getByLabel('初始积分', { exact: true }).fill('0');
  });
  const first = await state(page);
  const dolls = Object.values(first.npc).filter(npc => npc.protagonistOnly);
  expect(dolls).toHaveLength(1);
  dollId = dolls[0].id;
  expect(dolls[0]).toMatchObject({ name: '长安', locationId: first.protagonist.locationId });
  expect(dolls[0].appearance).toContain('银灰色短发');
  await nextTurn(page, 2, '和长安一起到钟楼广场，再看看书摊。');
  const saved = await state(page);
  expect(saved.npc[dollId]).toMatchObject({ affinity: 22, onScene: true, locationId: 'plaza' });
  expect(saved.npc[dollId].phoneContact).toBeUndefined();
  expect(saved.journal[1].settlement?.entities).toMatchObject({ accepted: 5,
    skipped: [{ commandIndex: 4, reason: 'permission' }],
  });
  const applied = saved.appliedCommands.filter(command => command.turnId === saved.journal[1].turnId);
  expect(applied.map(command => JSON.parse(command.fingerprint)))
    .toContainEqual(expect.objectContaining({ type: 'UpdateNpc', npcId: dollId, changes: { locationId: 'plaza' } }));
  expect(saved.npc[dollId].memories.map(row => row.text)).toContain('和林舟一起选了一本行程手册。');
  const otherMemories = saved.npc.clerk.memories.map(row => row.text);
  expect(otherMemories).toContain('已整理今天的货架。');
  expect(otherMemories).toContain('长安街的书摊今天开门了。');
  expect(await points(page)).toBe(5);
  await nextTurn(page, 3, '留在广场与长安聊聊。');
  const third = await state(page);
  expect(third.npc[dollId].locationId).toBe('plaza');
  expect(third.npc.clerk.memories.map(row => row.id)).toContain('public-street-memory');
  expect(third.npc.clerk.memories.map(row => row.id)).not.toContain('private-identity-memory');
  expect(await points(page)).toBe(5);
  const roster = await openNpcRoster(page);
  await expect(roster).toContainText('灵偶 · 仅你可见');
  await selectNpc(page, '长安');
  await shot(page, info, 'day', 'doll');
  await closeNpcRoster(page);
  await page.locator('[data-phone-entry]:visible').click();
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  const unlock = phone.getByRole('button', { name: '点按进入' });
  if (await unlock.isVisible()) await unlock.click();
  await phone.getByRole('button', { name: /^信息/ }).click();
  await phone.getByRole('button', { name: '通讯录', exact: true }).click();
  await expect(phone).not.toContainText('长安');
  await phone.getByRole('button', { name: '聊天', exact: true }).click();
  await phone.getByRole('button', { name: /^朋友圈/ }).click();
  await expect(phone.getByRole('article', { name: '向远的动态' })).toContainText('长安街的书摊今天开门了。');
  await expect(phone).not.toContainText('广场见。');
  expect(mock.calls).toEqual(threeTurns);
});
