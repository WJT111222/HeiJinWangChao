import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './helpers/test';
import { variableReply } from '../src/tests/fixtures/variableReply';
import { closeWorkflowSheet, openWorkflowDiagnostics, openSettings } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { settingsCategory } from './helpers/aiSettings';

async function seedChat(page: Page, mode: 'day' | 'night', withTopics=false, withSettlement=false, timeoutSeconds=120) {
  await page.goto('/');
  await page.evaluate(async ({mode,withTopics,withSettlement,timeoutSeconds}) => {
    const [
      { SaveRepository },
      { phoneGame },
      { settingsKey, defaultSettings },
      { createTurnDraft },
      { defaultAiConfig, newChannel, saveAiConfig },
      { CredentialVault },
    ] = await Promise.all(
      [
        '/src/services/storage/saveRepository.ts',
        '/src/tests/fixtures/phone.ts',
        '/src/ui/settings/model.ts',
        '/src/domain/drafts.ts',
        '/src/services/ai/configuration.ts',
        '/src/services/ai/credentials.ts',
      ].map((path) => import(path)),
    );
    const state = phoneGame(),
      settings = defaultSettings();
    if (withTopics) {
      const { event } = await import('/src/tests/fixtures/game.ts' as string);
      const main = { ...event('waterfront'), eventKind:'main', title:'内部会议标题', backgroundText:'会议闭门资料', sourceTurnIds:['evening'] };
      state.events[main.id] = main;
      state.events['known-only'] = { ...main, id:'known-only', title:'主角获知的秘密', visibility:'known' };
      state.phone.topics = [{id:'market',turnId:'evening',at:state.worldClock,expiresAt:'2027-01-01T00:00:00Z',title:'江畔市集',summary:'沿岸集市开张',related:true,eventId:main.id,eventVersion:'evening'}];
    }
    settings.display.appearance = mode;
    settings.runtime.streamStory = false;
    settings.runtime.timeoutSeconds = timeoutSeconds;
    if (withSettlement) {
      settings.runtime.useEntityStage = false;
      settings.runtime.useWorldStage = false;
      settings.prompts.minNarrativeChars = 5;
      settings.prompts.actionOptions = false;
    }
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[])
      summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig(),
      channel = {
        ...newChannel(),
        baseUrl: 'https://phone-fixture.invalid/v1',
        defaultModel: 'story-fixture',
      };
    config.channels.push(channel);
    config.routes.story = { channelId: channel.id, modelId: 'story-fixture' };
    if (withSettlement) config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables-fixture' };
    config.routes.phone = { mode: 'independent', channelId: channel.id, modelId: withSettlement ? 'book-model-fixture' : 'phone-fixture' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'private-chat-fixture');
    const repo = await SaveRepository.open();
    try {
      const entry = {
        state,
        draft: withSettlement ? createTurnDraft(state.saveId, state.revision, 'following', 'regular', '', true, false, false)
          : createTurnDraft(state.saveId, state.revision, 'following', 'regular', ''),
      };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    } finally {
      repo.close();
    }
  }, {mode,withTopics,withSettlement,timeoutSeconds});
}

function readChat(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      return await repo.loadGame('phone-fixture');
    } finally {
      repo.close();
    }
  });
}

async function openConversation(page: Page) {
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  await page.locator('[data-phone-entry]:visible').click();
  const unlock = phone.getByRole('button', { name: '点按进入' });
  if (await unlock.count()) await unlock.click();
  await phone.getByRole('button', { name: /^信息/ }).click();
  await phone.locator('.ph-chat-row').filter({ has: page.getByText('方宁', { exact: true }) }).click();
  return phone;
}

for (const mode of ['day', 'night'] as const) {
  test('私聊经过跨标签锁、冻结和解冻 · ' + mode, mode === 'day' ? { tag: '@core' } : {}, async ({ page, context }, info) => {
    test.setTimeout(90000);
    await seedChat(page, mode);
    const requests: { model: string; messages: { content: string }[] }[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let releaseCancelled!: () => void;
    const cancelled = new Promise<void>((resolve) => {
      releaseCancelled = resolve;
    });
    await context.route('https://phone-fixture.invalid/**', async (route) => {
      if (await replyToModelProbe(route)) return;
      const data = route.request().postDataJSON();
      requests.push(data);
      if (data.model === 'phone-fixture') {
        if (requests.length === 1) await held;
        if (data.messages.at(-1).content.includes('这条先不发')) await cancelled;
        return route.fulfill({
          json: {
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify(
                    requests.length === 1
                      ? { npcId: 'partner', status: 'replied', text: '  原件明天给你。  ' }
                      : { npcId: 'partner', status: 'later' },
                  ),
                },
              },
            ],
          },
        });
      }
      return route.fulfill({ status: 401, json: { error: { message: 'fixture end of turn' } } });
    });
    const read = () => readChat(page);
    await page.goto('/#game/phone-fixture');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-appearance', mode);
    const second = await context.newPage();
    await second.goto('/#game/phone-fixture');
    const mainAction = second.locator('#player-input');
    await mainAction.fill('在窗边坐下');
    const actionButton = second.locator('.composer-footer button');
    await expect(actionButton).toBeEnabled();
    const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
    const open = () => openConversation(page);
    const screenshot = async (label: string) => {
      if (process.env.PHONE_SCREENSHOTS)
        await page.screenshot({
          path: join(process.env.PHONE_SCREENSHOTS, info.project.name + '-' + mode + '-' + label + '.jpg'),
          quality: 84,
          animations: 'disabled',
        });
    };
    await page.bringToFront();
    if (mode === 'day') await page.locator('#player-input').fill('下一次再办的事');
    await open();
    const before = await read(),
      field = phone.getByRole('textbox', { name: '私聊消息' });
    const raw = '  你看过 {{ticket}} 吗？  ';
    expect(requests).toHaveLength(0);
    await field.fill(raw);
    await field.dispatchEvent('compositionstart');
    await field.press('Enter');
    expect(requests).toHaveLength(0);
    await field.dispatchEvent('compositionend');
    await field.press('Enter');
    await expect(phone.getByRole('status').filter({ hasText: '对方正在输入…' })).toBeInViewport();
    await expect(actionButton).toBeDisabled();
    await expect(actionButton).toHaveAttribute('title', '手机消息还在等回复');
    await screenshot('typing');
    release();
    await expect(phone.locator('.ph-pending')).toHaveCount(2);
    expect((await read()).state).toEqual(before.state);
    const first = JSON.parse(requests[0].messages.at(-1)!.content);
    expect(first.npc.id).toBe('partner');
    expect(first.message).toBe(raw);
    await expect(actionButton).toBeEnabled();
    await field.fill('那我等你。');
    await phone.getByRole('button', { name: '发送', exact: true }).click();
    await expect(phone.getByText('对方已读，暂未回复')).toBeVisible();
    await screenshot('pending');
    await phone.getByRole('button', { name: '返回上一页' }).click();
    await expect(phone.getByText('2 条聊天待结算，会随下一回合提交。')).toBeVisible();
    await expect(phone.locator('.ph-pending-banner + .ph-chats')).toBeVisible();
    await expect(phone.locator('.ph-chat-row').filter({ hasText: '方宁' })).toContainText('[待结算]');
    await screenshot('list');
    const attached = await read();
    expect(attached.state).toEqual(before.state);
    expect(attached.draft.phonePending).toHaveLength(2);
    if (mode === 'day') {
      await phone.getByRole('button', { name: '结束聊天，发起回合' }).click();
    } else {
      await phone.getByRole('button', { name: '回到行动框' }).click();
      await expect(page.locator('#player-input')).toBeFocused();
      await page.locator('#player-input').fill('拿着文件出门');
      await page.locator('.composer-footer button').click();
    }
    await expect.poll(async () => (await read()).draft.stageStatus.story).toBe('failed');
    const frozen = await read();
    if (mode === 'day') await expect(page.locator('#player-input')).toHaveValue('下一次再办的事');
    expect(frozen.draft.userInput).toBe(mode === 'day' ? '用手机和方宁聊了一会儿' : '拿着文件出门');
    expect(frozen.draft.phonePending).toEqual(attached.draft.phonePending);
    expect(frozen.draft.phoneFreeze.ids).toHaveLength(3);
    expect(frozen.state).toEqual(before.state);
    expect(requests.filter((r) => r.model === 'phone-fixture')).toHaveLength(2);
    expect(requests.filter((r) => r.model === 'story-fixture')).toHaveLength(1);
    expect(JSON.stringify(requests.at(-1)!.messages)).toContain('原件明天给你');
    await page.reload();
    await open();
    await expect(field).toBeDisabled();
    await expect(phone.getByRole('button', { name: '结束聊天', exact: true })).toBeDisabled();
    await screenshot('frozen');
    page.once('dialog', (d) => d.accept());
    await phone.getByRole('button', { name: '放弃本回合，继续聊天' }).click();
    await expect(field).toBeEnabled();
    expect((await read()).draft.phonePending).toEqual(attached.draft.phonePending);
    await field.fill('这条先不发');
    await phone.getByRole('button', { name: '发送', exact: true }).click();
    await expect(phone.getByRole('button', { name: '取消发送' })).toBeVisible();
    await phone.getByRole('button', { name: '取消发送' }).click();
    releaseCancelled();
    await expect(field).toBeEnabled();
    await expect(field).toHaveValue('这条先不发');
    await expect(phone.getByRole('alert')).toContainText('已取消');
    await expect(phone.getByRole('alert')).toContainText('消息已保留，可再次发送');
    await expect(phone.getByRole('status').filter({ hasText: '对方正在输入…' })).toHaveCount(0);
    expect((await read()).draft.phonePending).toEqual(attached.draft.phonePending);
    expect((await read()).state).toEqual(before.state);
    await second.close();
  });
  test('变量管理保存后刷新保留' + (mode === 'day' ? '待输入' : '已冻结') + '的私聊', async ({ page, context }) => {
    await seedChat(page, mode);
    await context.route('https://phone-fixture.invalid/**', async route => {
      if (await replyToModelProbe(route)) return;
      if (route.request().postDataJSON().model !== 'phone-fixture')
        return route.fulfill({ status: 401, json: { error: { message: 'fixture stops Story' } } });
      return route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: {
        content: JSON.stringify({ npcId: 'partner', status: 'replied', text: '好，明天会面。' }),
      } }] } });
    });
    await page.goto('/#game/phone-fixture');
    await page.reload();
    const phone = await openConversation(page);
    await phone.getByRole('textbox', { name: '私聊消息' }).fill('明天请在南门见面。');
    await phone.getByRole('button', { name: '发送', exact: true }).click();
    await expect(phone.locator('.ph-pending')).toHaveCount(2);
    if (mode === 'night') {
      await phone.getByRole('button', { name: '结束聊天', exact: true }).click();
      await expect.poll(async () => (await readChat(page)).draft.stageStatus.story).toBe('failed');
    }
    const before = await readChat(page);
    expect(before.draft.phonePending).toHaveLength(1);
    if (mode === 'night') expect(before.draft.phoneFreeze.ids).toHaveLength(2);
    else expect(before.draft.phoneFreeze).toBeUndefined();
    await page.reload();
    await openSettings(page);
    const settings = page.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '变量管理', exact: true }).click();
    await settings.getByRole('button', { name: '路径修订', exact: true }).click();
    await settings.getByLabel('变量路径').fill('/worldClock');
    const nextClock = new Date(Date.parse(before.state.worldClock) + 60_000).toISOString();
    await settings.getByLabel('变量值（JSON）').fill(JSON.stringify(nextClock));
    await settings.getByRole('button', { name: '加入待保存修改' }).click();
    await expect(settings.getByRole('region', { name: '保存冲突预览' })).toContainText('原游戏时间');
    await expect(settings.getByRole('button', { name: '保存变量修改' })).toBeDisabled();
    expect((await readChat(page)).draft.phonePending).toEqual(before.draft.phonePending);
    await settings.getByRole('button', { name: '放弃修改', exact: true }).click();
    await settings.getByRole('button', { name: '编辑 年龄', exact: true }).click();
    await settings.getByLabel('变量值', { exact: true }).fill(String(before.state.protagonist.age + 1));
    await settings.getByRole('button', { name: '加入待保存修改' }).click();
    await settings.getByRole('button', { name: '保存变量修改' }).click();
    await expect.poll(async () => (await readChat(page)).state.protagonist.age).toBe(before.state.protagonist.age + 1);
    await page.reload();
    const after = await readChat(page);
    expect(after.draft.phonePending).toEqual(before.draft.phonePending);
    expect(after.draft.phoneFreeze).toEqual(before.draft.phoneFreeze);
    expect(after.state.phone).toEqual(before.state.phone);
    await openConversation(page);
    await expect(phone.locator('.ph-pending')).toHaveCount(2);
    await expect(phone.getByText('好，明天会面。', { exact: true })).toBeVisible();
    const field = phone.getByRole('textbox', { name: '私聊消息' });
    if (mode === 'night') await expect(field).toBeDisabled();
    else await expect(field).toBeEnabled();
  });
}

for (const mode of ['day', 'night'] as const) {
  test('群聊与小黑书按需浏览 · ' + mode, async ({ page, context }, info) => {
    await seedChat(page, mode, true);
    const calls: string[] = [];
    let finishInvitations!: () => void;
    const invitations = new Promise<void>((resolve) => { finishInvitations = resolve; });
    let finishAddingMember!: () => void;
    const addingMember = new Promise<void>((resolve) => { finishAddingMember = resolve; });
    let finishReply!: () => void;
    const reply = new Promise<void>((resolve) => { finishReply = resolve; });
    const capture = async (label: string) => {
      if (process.env.PHONE_SCREENSHOTS)
        await page.screenshot({
          path: join(
            process.env.PHONE_SCREENSHOTS,
            info.project.name + '-' + mode + '-' + label + '.jpg',
          ),
          quality: 84,
          animations: 'disabled',
        });
    };
    await context.route('https://phone-fixture.invalid/**', async (route) => {
      const wire = route.request().postDataJSON(),
        payload = JSON.parse(wire.messages.at(-1).content);
      expect(wire.model).toBe('phone-fixture');
      let result;
      if (payload.topics) {
        calls.push('book');
        expect(payload.topics).toEqual([
          { index: 0, title: '江畔市集', summary: '沿岸集市开张', at: payload.worldClock },
        ]);
        expect(JSON.stringify(wire.messages)).not.toMatch(/内部会议标题|会议闭门资料|主角获知的秘密/);
        if (mode === 'night' && calls.filter((k) => k === 'book').length === 1)
          return route.fulfill({
            json: { choices: [{ finish_reason: 'stop', message: { content: 'broken fixture' } }] },
          });
        const comment = {
          author: '沿岸人',
          text: '真正的评论',
          at: payload.worldClock,
          region: '重庆',
          likes: 1,
          byAuthor: false,
        };
        result = payload.topics.map((t: { index: number }) => ({
          index: t.index,
          post: {
            title: '江畔集市开张',
            subtitle: '新摊位',
            author: '小舟',
            at: payload.worldClock,
            location: '江畔',
            body: '市民在沿岸散步。',
            tags: ['城市'],
            likes: 3,
            saves: 2,
            comments: [
              { ...comment, replies: [comment, { ...comment, text: '第二条楼中楼', byAuthor: true }] },
            ],
          },
        }));
      } else if (payload.npc) {
        calls.push(payload.npc.id);
        if (payload.group.action.type === 'create') await invitations;
        if (payload.group.action.type === 'invite') await addingMember;
        result =
          payload.group.action.type === 'message'
            ? { npcId: payload.npc.id, status: 'replied', text: '明天江边见。' }
            : { npcId: payload.npc.id, status: 'joined' };
      } else {
        calls.push('schedule');
        if (calls.indexOf('schedule') === calls.length - 1) {
          await reply;
          if (mode === 'night') return route.fulfill({ status: 401, json: { error: { message: 'fixture failure' } } });
        }
        result = [
          { npcId: 'partner', status: 'reply' },
          { npcId: 'colleague', status: mode === 'day' ? 'unread' : 'later' },
        ];
      }
      await route.fulfill({
        json: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] },
      });
    });
    await page.goto('/#game/phone-fixture');
    await page.reload();
    const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
    await page.locator('[data-phone-entry]:visible').click();
    await phone.getByRole('button', { name: '点按进入' }).click();
    await phone.getByRole('button', { name: /^信息/ }).click();
    await phone.getByRole('button', { name: '新建群聊' }).click();
    await phone.getByLabel('群名称').fill('江边工作群');
    await phone.getByRole('checkbox', { name: '方宁' }).check();
    await phone.getByRole('checkbox', { name: '许舟' }).check();
    await expect(phone.getByRole('checkbox', { name: /顾远/ })).toBeDisabled();
    await capture('邀请成员');
    const create = phone.getByRole('button', { name: '建群（待结算）' });
    await create.click();
    try {
      const inviteStatus = phone.getByRole('dialog', { name: '新建群聊' }).getByRole('status');
      await expect(inviteStatus).toHaveText('AI 正在生成入群回应…');
      await expect(inviteStatus).toBeInViewport();
      await expect(create).toBeDisabled();
      await expect.poll(() => calls.length).toBe(1);
    } finally {
      finishInvitations();
    }
    const edit = phone.getByRole('textbox', { name: '群聊消息' });
    const groupPreview = phone.getByRole('button', { name: /江边工作群/ });
    const inProgress = phone.getByRole('status').filter({ hasText: 'AI 正在生成群聊回复…' });
    await edit.fill('明天几点？');
    await edit.press('Enter');
    try {
      await expect(inProgress).toBeInViewport();
      await expect(edit).toBeDisabled();
      await expect.poll(() => calls.length).toBe(3);
      await phone.locator('.ph-appbar button').first().click();
      await expect(inProgress).toBeInViewport();
      if (mode === 'day') {
        await groupPreview.click();
        await expect(inProgress).toBeInViewport();
      }
    } finally {
      finishReply();
    }
    if (mode === 'night') {
      await expect(phone.getByRole('alert')).toContainText('可返回对应页面重试');
      await expect(inProgress).toHaveCount(0);
      await groupPreview.click();
      await expect(phone.getByRole('alert')).toContainText('消息已保留，可再次发送');
      await expect(edit).toHaveValue('明天几点？');
      await phone.getByRole('button', { name: '发送', exact: true }).click();
    }
    await expect(phone.getByText('明天江边见。', { exact: true })).toBeVisible();
    await expect(inProgress).toHaveCount(0);
    await expect(phone.getByRole('alert')).toHaveCount(0);
    await capture('群会话');
    expect(calls).toEqual(['partner', 'colleague', 'schedule', ...(mode === 'night' ? ['schedule'] : []), 'partner']);
    await phone.getByRole('button', { name: '返回上一页' }).click();
    await expect(groupPreview).toContainText('待结算');
    await expect(groupPreview.locator('.ph-preview')).toContainText('方宁：明天江边见。');
    await phone.getByRole('button', { name: '返回手机主屏' }).click();
    await phone.getByRole('button', { name: '小黑书', exact: true }).click();
    if (mode === 'night') {
      await expect(phone.getByRole('alert')).toContainText('展开失败，请重试');
      expect(calls.filter((k) => k === 'book')).toHaveLength(1);
      await phone.getByRole('button', { name: '重试', exact: true }).click();
    }
    const card = phone.getByRole('button', { name: /江畔集市开张/ });
    await card.click();
    await expect(phone.getByText('真正的评论', { exact: true }).first()).toBeVisible();
    await phone.getByRole('button', { name: /展开 1 条回复/ }).click();
    await expect(phone.getByText('第二条楼中楼', { exact: true })).toBeVisible();
    await phone.getByRole('button', { name: '赞 3', exact: true }).click();
    await expect(phone.getByRole('button', { name: '赞 4', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await phone.locator('.ph-appbar button').first().click();
    const cards = phone.locator('.ph-cards button');
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText('江畔集市开张');
    await expect(cards).not.toContainText('主角获知的秘密');
    await capture('公开话题列表');
    await cards.click();
    await expect(phone.getByRole('button', { name: '赞 4', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await capture('缓存帖子');
    expect(calls.filter((k) => k === 'book')).toHaveLength(mode === 'night' ? 2 : 1);
    const live = await readChat(page);
    expect(live.state.phone.groups).toBeUndefined();
    expect(live.draft.phonePending).toHaveLength(2);
    expect(live.state.worldClock).toBe('2026-10-18T21:40:00+08:00');

    await phone.getByRole('button', { name: '返回上一页' }).click();
    await phone.getByRole('button', { name: '返回手机主屏' }).click();
    await phone.getByRole('button', { name: /^信息/ }).click();
    await groupPreview.click();
    await phone.getByRole('button', { name: '邀请成员', exact: true }).click();
    const invitation = phone.getByRole('dialog', { name: '邀请成员' });
    await invitation.getByRole('checkbox', { name: '林安' }).check();
    const previousCalls = calls.length;
    const invite = invitation.getByRole('button', { name: '邀请（待结算）' });
    await invite.click();
    try {
      const status = invitation.getByRole('status');
      await expect(status).toHaveText('AI 正在生成入群回应…');
      await expect(status).toBeInViewport();
      await expect(invite).toBeDisabled();
      await expect.poll(() => calls.slice(previousCalls)).toEqual(['daughter']);
    } finally {
      finishAddingMember();
    }
    await expect(phone.getByText('林安 · 加入了群聊')).toBeVisible();
    await expect(invitation).toHaveCount(0);
    page.once('dialog', (dialog) => dialog.accept());
    await phone.getByRole('button', { name: '退出群聊' }).click();
    await expect(phone.getByRole('textbox', { name: '群聊消息' })).toHaveCount(0);
    expect(calls.slice(previousCalls)).toEqual(['daughter']);
    const afterLeave = await readChat(page);
    expect(afterLeave.draft.phonePending.map((row: { action?: { type: string }}) => row.action?.type))
      .toEqual(['create', 'message', 'invite', 'leave']);
    expect(afterLeave.state).toEqual(live.state);
  });
}

test('小黑书锁屏提醒和通知打开同一话题，返回统一列表接续在途请求', { tag: '@core' }, async ({ page, context }) => {
  await seedChat(page, 'day', true);
  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const { state, instance } = await repo.loadGame('phone-fixture');
      await repo.books.appendRefresh({ saveId: state.saveId, instance }, [{
        author: '城中人', title: '先前刷新见闻', subtitle: '走访街区', body: '街区有新摊位。',
        at: state.worldClock, location: '江边', tags: [], likes: 0, saves: 0, comments: [],
      }], new AbortController().signal);
    } finally {
      repo.close();
    }
  });
  let calls = 0;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await context.route('https://phone-fixture.invalid/**', async (route) => {
    const payload = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
    calls++;
    await gate;
    const post = {
      author: '沿江人',
      title: '已生成的集市帖子',
      subtitle: '市集',
      body: '沿江见闻',
      at: payload.worldClock,
      location: '江边',
      tags: [],
      likes: 0,
      saves: 0,
      comments: [],
    };
    await route.fulfill({
      json: {
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify([{ index: 0, post }]),
            },
          },
        ],
      },
    });
  });
  await page.goto('/#game/phone-fixture');
  await page.reload();
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  const button = (name: string) => phone.getByRole('button', { name, exact: true });
  const back = phone.locator('.ph-appbar button').first();
  const bookTile = phone.locator('.ph-grid').getByRole('button', { name: '小黑书', exact: true });
  const topicNote = phone.getByRole('button', { name: /小黑书 · 与你有关/ }).filter({ hasText: '江畔市集' });
  const titles = phone.locator('.ph-cards button .ph-cover');
  await page.locator('[data-phone-entry]:visible').click();
  await expect(topicNote).toBeVisible();
  expect(calls).toBe(0);
  try {
    await topicNote.click();
    await expect.poll(() => calls).toBe(1);
    await expect(phone.getByRole('status')).toBeInViewport();
    await expect(phone.getByRole('status')).toContainText('AI 正在生成新帖子…');
    await back.click();
    await expect(titles).toHaveText(['先前刷新见闻', '江畔市集']);
    await expect(phone.getByText('沿岸集市开张', { exact: true })).toBeVisible();
    await expect(button('推荐')).toHaveCount(0);
    await expect(button('热榜')).toHaveCount(0);
    await expect(phone.getByText('手动刷新的帖子', { exact: true })).toHaveCount(0);
    await expect(button('刷新小黑书')).toBeVisible();
    await expect(phone.getByText('会调用一次模型')).toBeVisible();
    await back.click();
    await expect(phone.getByRole('status')).toHaveText('AI 正在生成新帖子…');
    await expect(bookTile).toContainText('有新帖');
    await phone.getByRole('button', { name: /^通知/ }).click();
    await topicNote.click();
    await expect(phone.getByRole('status')).toContainText('AI 正在生成新帖子…');
  } finally {
    finish();
  }
  await expect(phone.getByText('已生成的集市帖子', { exact: true })).toBeVisible();
  await expect(phone.getByText('沿江见闻', { exact: true })).toBeVisible();
  await expect(button('重试')).toHaveCount(0);
  await back.click();
  await expect(titles).toHaveText(['先前刷新见闻', '已生成的集市帖子']);
  await phone.getByRole('button', { name: /已生成的集市帖子/ }).click();
  await expect(phone.getByText('沿江见闻', { exact: true })).toBeVisible();
  await back.click();
  await back.click();
  await expect(bookTile).not.toContainText('有新帖');
  await button('信息').click();
  await expect(button('小黑书')).toHaveCount(0);
  await button('返回手机主屏').click();
  await expect(bookTile).not.toContainText('有新帖');
  await bookTile.click();
  await expect(titles).toHaveText(['先前刷新见闻', '已生成的集市帖子']);
  expect(calls).toBe(1);
});

for (const autoGenerate of [true, false]) for (const reminders of [true, false]) {
  test(`小黑书自动生成 ${autoGenerate}、新帖提醒 ${reminders} 独立生效`,
    !autoGenerate && !reminders ? { tag: '@core' } : {}, async ({ page, context }) => {
      await seedChat(page, 'day', true);
      await page.evaluate(async () => {
        const paths = ['/src/services/storage/saveRepository.ts', '/src/ui/settings/model.ts'];
        const [{ SaveRepository }, { defaultSettings, settingsKey }] = await Promise.all(paths.map(path => import(path)));
        const settings = JSON.parse(localStorage.getItem(settingsKey) ?? JSON.stringify(defaultSettings()));
        settings.phone = { loanReminderDays: 3 };
        localStorage.setItem(settingsKey, JSON.stringify(settings));
        const repo = await SaveRepository.open();
        try {
          const { state, instance } = await repo.loadGame('phone-fixture');
          await repo.books.appendRefresh({ saveId: state.saveId, instance }, [{
            author: '城中人', title: '已有缓存的见闻', subtitle: '先前刷新', body: '见闻仍可阅读。',
            at: state.worldClock, location: '河边', tags: [], likes: 0, saves: 0, comments: [],
          }], new AbortController().signal);
        } finally { repo.close(); }
      });
      const requests: string[] = [];
      const manualRetry = !autoGenerate && reminders;
      await context.route('https://phone-fixture.invalid/**', async route => {
        if (await replyToModelProbe(route)) return;
        const { topics, worldClock } = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
        const expanding = topics[0]?.index !== undefined;
        requests.push(expanding ? '展开' : '刷新');
        const post = {
          title: expanding ? '江畔市集帖子' : '手动刷新的新帖', subtitle: '沿河见闻', author: '沿岸人',
          body: '江边仍有摊位。', at: worldClock, location: '河边', tags: [], likes: 0, saves: 0, comments: [],
        };
        if (expanding) expect(topics.map((topic: { title: string }) => topic.title)).toEqual(['江畔市集']);
        if (expanding && manualRetry && requests.length === 1)
          return route.fulfill({ json: bookReply('[]') });
        await route.fulfill({ json: bookReply(JSON.stringify(expanding ? [{ index: 0, post }] : [post])) });
      });
      const gameUrl = '/#game/phone-fixture';
      await page.goto(gameUrl);
      await page.reload();
      const before = await readChat(page);
      const observer = !autoGenerate && !reminders ? await context.newPage() : undefined;
      const entry = (tab: Page) => tab.locator('[data-phone-entry]:visible');
      if (observer) {
        await observer.goto(gameUrl);
        await expect(entry(observer).locator('.ph-badge')).toHaveText('2');
        await page.bringToFront();
      }
      const phoneSettings = async (tab: Page) => {
        await openSettings(tab);
        await settingsCategory(tab, '手机');
        return tab.getByRole('dialog', { name: '设置', exact: true });
      };
      const autoOption = (tab: Page) => tab.getByRole('checkbox', { name: '小黑书自动生成', exact: true });
      const reminderOption = (tab: Page) => tab.getByRole('checkbox', { name: '小黑书新帖提醒', exact: true });
      const settings = await phoneSettings(page);
      await expect(autoOption(page)).toBeChecked();
      await expect(reminderOption(page)).toBeChecked();
      if (!autoGenerate) await autoOption(page).uncheck();
      if (!reminders) await reminderOption(page).uncheck();
      if (!autoGenerate || !reminders) {
        await settings.getByRole('button', { name: '保存本地设置' }).click();
        await expect(settings.getByText(/本地偏好已保存/)).toBeVisible();
      }
      await settings.getByRole('button', { name: '关闭资料界面', exact: true }).click();
      if (observer) {
        await expect(entry(observer).locator('.ph-badge')).toHaveText('1');
        const otherSettings = await phoneSettings(observer);
        await expect(autoOption(observer)).not.toBeChecked();
        await expect(reminderOption(observer)).not.toBeChecked();
        await otherSettings.getByRole('button', { name: '关闭资料界面', exact: true }).click();
        await observer.close();
        await page.bringToFront();
      }

      const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
      const button = (name: string) => phone.getByRole('button', { name, exact: true });
      const tile = button('小黑书');
      const note = phone.getByRole('button', { name: /小黑书 · 与你有关/ });
      const generated = phone.getByRole('button', { name: /江畔市集帖子/ });
      const cards = phone.locator('.ph-cards button .ph-cover');
      await expect(entry(page).locator('.ph-badge')).toHaveText(reminders ? '2' : '1');
      await entry(page).click();
      await expect(phone.getByRole('button', { name: /住房贷款/ })).toBeVisible();
      await expect(note).toHaveCount(reminders ? 1 : 0);
      await button('点按进入').click();
      await expect(phone.locator('.ph-book-new')).toHaveCount(reminders ? 1 : 0);
      expect(requests).toEqual([]);
      await tile.click();
      await expect(phone.getByRole('button', { name: /已有缓存的见闻/ })).toBeVisible();
      if (!autoGenerate) {
        await expect(cards).toHaveText(['已有缓存的见闻', '江畔市集']);
        await phone.getByRole('button', { name: /江畔市集/ }).click();
        await expect(button('展开话题')).toBeEnabled();
        await button('返回上一页').click();
        await button('返回手机主屏').click();
        await phone.getByRole('button', { name: /^通知/ }).click();
        await note.click();
        await expect(button('展开话题')).toBeEnabled();
        expect(requests).toEqual([]);
        await button('展开话题').click();
        if (manualRetry) {
          await expect(phone.getByRole('alert')).toContainText('展开失败');
          expect(requests).toEqual(['展开']);
          await button('重试').click();
        }
      } else {
        await generated.click();
      }
      await expect(phone.getByRole('heading', { name: '江畔市集帖子', exact: true })).toBeVisible();
      const expansions = manualRetry ? ['展开', '展开'] : ['展开'];
      expect(requests).toEqual(expansions);
      await button('赞 0').click();
      await expect(button('赞 1')).toHaveAttribute('aria-pressed', 'true');
      await button('返回上一页').click();
      await button('刷新小黑书').click();
      await expect(cards).toHaveText(['手动刷新的新帖', '已有缓存的见闻', '江畔市集帖子']);
      await page.reload();
      await entry(page).click();
      await button('点按进入').click();
      await expect(phone.locator('.ph-book-new')).toHaveCount(0);
      await tile.click();
      await expect(cards).toHaveText(['手动刷新的新帖', '已有缓存的见闻', '江畔市集帖子']);
      await generated.click();
      await expect(button('赞 1')).toHaveAttribute('aria-pressed', 'true');
      expect(requests).toEqual([...expansions, '刷新']);
      expect(await readChat(page)).toEqual(before);
      await button('返回游戏').click();
      await phoneSettings(page);
      if (autoGenerate) await expect(autoOption(page)).toBeChecked();
      else await expect(autoOption(page)).not.toBeChecked();
      if (reminders) await expect(reminderOption(page)).toBeChecked();
      else await expect(reminderOption(page)).not.toBeChecked();
    });
}

test('小黑书手动刷新只发送一条请求，失败保留帖子，重试后更新本机缓存', { tag: '@core' }, async ({ page, context }) => {
  await seedChat(page, 'day');
  const calls: { model: string; messages: { content: string }[] }[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let releaseRetry!: () => void;
  const retryGate = new Promise<void>((resolve) => { releaseRetry = resolve; });
  await context.route('https://phone-fixture.invalid/**', async route => {
    const wire = route.request().postDataJSON();
    const call = calls.push(wire);
    const { worldClock } = JSON.parse(wire.messages.at(-1).content);
    if (call === 1) await gate;
    if (call === 3) await retryGate;
    const posts = Array.from({ length: call === 1 ? 4 : 3 }, (_, i) => ({
      title: `第${call}批城市见闻 ${i + 1}`, subtitle: '沿江散步见闻', author: '小舟', at: worldClock,
      body: '新开的摊位摆着热汤。', location: '江畔', tags: [], likes: 1, saves: 0, comments: [],
    }));
    const content = call === 2
      ? JSON.stringify([{ title: '字段缺失' }])
      : '今天的动态。\n```json\n' + (call === 3 ? JSON.stringify(posts).replace(/\]$/u, ',]') : JSON.stringify(posts)) + '\n```\n以上。';
    await route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { content } }] } });
  });
  await page.goto('/#game/phone-fixture');
  await page.reload();
  const before = await readChat(page);
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  const button = (name: string) => phone.getByRole('button', { name, exact: true });
  async function openBook() {
    await page.locator('[data-phone-entry]:visible').click();
    if (await button('点按进入').count()) await button('点按进入').click();
    await button('小黑书').click();
  }
  await openBook();
  await expect(phone.getByText('暂无话题')).toBeVisible();
  await expect(phone.getByText('会调用一次模型')).toBeVisible();
  expect(calls).toHaveLength(0);
  const refresh = button('刷新小黑书');
  await refresh.click();
  try {
    await expect.poll(() => calls.length).toBe(1);
    await expect(refresh).toBeDisabled();
    await expect(phone.getByRole('status')).toHaveText('AI 正在生成新帖子…');
    expect(calls[0].model).toBe('phone-fixture');
    expect(JSON.parse(calls[0].messages.at(-1)!.content)).toEqual({
      city: '重庆', worldClock: before.state.worldClock, topics: [],
    });
  } finally {
    release();
  }
  await expect(phone.getByRole('button', { name: /第1批城市见闻/ })).toHaveCount(3);
  await expect(phone.getByRole('button', { name: /第1批城市见闻 4/ })).toHaveCount(0);
  await expect(phone.getByRole('status')).toHaveCount(0);
  await phone.getByRole('button', { name: /第1批城市见闻 1/ }).click();
  await expect(phone.getByText('新开的摊位摆着热汤。')).toBeVisible();
  await button('赞 1').click();
  await expect(button('赞 2')).toHaveAttribute('aria-pressed', 'true');
  await phone.locator('.ph-appbar button').first().click();
  await refresh.click();
  await expect(phone.getByRole('alert')).toContainText('刷新回包中没有结构合格的帖子');
  await expect(phone.getByRole('button', { name: /第1批城市见闻/ })).toHaveCount(3);
  expect(calls).toHaveLength(2);
  await button('重试刷新').click();
  const titles = phone.locator('.ph-cards button .ph-cover');
  try {
    await expect.poll(() => calls.length).toBe(3);
    await button('返回手机主屏').click();
    await expect(phone.locator('.ph-feed')).toHaveCount(0);
    await button('小黑书').click();
    await expect(phone.getByRole('status')).toHaveText('AI 正在生成新帖子…');
    await expect(titles).toHaveText([1, 2, 3].map(index => `第1批城市见闻 ${index}`));
  } finally {
    releaseRetry();
  }
  const expected = [3, 1].flatMap(batch => [1, 2, 3].map(index => `第${batch}批城市见闻 ${index}`));
  await expect(titles).toHaveText(expected);
  await expect(phone.getByRole('alert')).toHaveCount(0);
  await expect(phone.getByRole('button', { name: /第1批城市见闻 1/ })).toContainText('赞 2');
  await page.reload();
  await openBook();
  await expect(titles).toHaveText(expected);
  await phone.getByRole('button', { name: /第1批城市见闻 1/ }).click();
  await expect(button('赞 2')).toHaveAttribute('aria-pressed', 'true');
  expect(calls).toHaveLength(3);
  expect(await readChat(page)).toEqual(before);
});

async function openBlackbook(page: Page) {
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  const button = (name: string) => phone.getByRole('button', { name, exact: true });
  await page.locator('[data-phone-entry]:visible').click();
  await expect(phone).toBeVisible();
  if (await button('点按进入').count()) await button('点按进入').click();
  await button('小黑书').click();
  return { phone, button };
}

async function bookDiagnostics(page: Page, phone: Awaited<ReturnType<typeof openBlackbook>>['phone']) {
  await phone.getByRole('button', { name: '回到行动框', exact: true }).click();
  await expect(phone).toBeHidden();
  await openWorkflowDiagnostics(page);
  const launcher = page.getByRole('button', { name: '重试与变更详情', exact: true });
  if ((page.viewportSize()?.width ?? 0) <= 900) {
    await launcher.click();
    await page.getByRole('tab', { name: '运行日志' }).click();
  }
  const log = (page.viewportSize()!.width <= 900 ? page.getByRole('tabpanel', { name: '运行日志' }) : page.getByRole('region', { name: '运行诊断' })).getByTestId('runtime-log');
  await expect(log).toBeVisible();
  return log;
}

function bookReply(content: string, finish = 'stop') {
  return { choices: [{ finish_reason: finish, message: { content } }] };
}

test('小黑书帖子跨回合保留，撤回暂时隐藏未来帖子，时间推进后恢复点赞', async ({ page, context }) => {
  await seedChat(page, 'day', false, true);
  const calls: string[] = [];
  const later = '2026-10-18T21:41:00+08:00';
  await context.route('https://phone-fixture.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const payload = route.request().postDataJSON();
    calls.push(payload.model);
    let content: string;
    if (payload.model === 'book-model-fixture') {
      const { worldClock } = JSON.parse(payload.messages.at(-1).content);
      const label = worldClock === later ? '后来' : '起初';
      content = JSON.stringify([1, 2, 3].map(index => ({ title: `${label}的见闻 ${index}`, subtitle: '江畔',
        author: '小舟', body: '摊位摆着热汤。', at: worldClock, location: '江畔', likes: 1, saves: 0 })));
    } else if (payload.model === 'variables-fixture') {
      content = variableReply({ commands: [{ type: 'SetWorldClock', commandId: 'clock', worldClock: later,
        evidence: '过去了一分钟' }], rejectedSuggestions: [], unresolved: [] });
    } else {
      content = '<正文>林舟望向江边，安静地等了一分钟。</正文><短期记忆>在江边等候。</短期记忆><变量规划>[]</变量规划>';
    }
    return route.fulfill({ json: bookReply(content) });
  });
  await page.goto('/#game/phone-fixture');
  await page.reload();
  const before = await readChat(page);
  const { phone, button } = await openBlackbook(page);
  const titles = phone.locator('.ph-cards button .ph-cover');
  const firstBatch = [1, 2, 3].map(index => `起初的见闻 ${index}`);
  const bothBatches = [...[1, 2, 3].map(index => `后来的见闻 ${index}`), ...firstBatch];
  async function advance() {
    await button('回到行动框').click();
    await expect(phone).toBeHidden();
    await page.locator('#player-input').fill('在江边等一分钟');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(async () => (await readChat(page)).state.turnNumber).toBe(before.state.turnNumber + 1);
    await openBlackbook(page);
  }

  await button('刷新小黑书').click();
  await expect(titles).toHaveText(firstBatch);
  await advance();
  await expect(titles).toHaveText(firstBatch);
  await button('刷新小黑书').click();
  await expect(titles).toHaveText(bothBatches);
  await phone.getByRole('button', { name: /后来的见闻 1/ }).click();
  await button('赞 1').click();
  await expect(button('赞 2')).toHaveAttribute('aria-pressed', 'true');
  await button('回到行动框').click();
  await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
  const undo = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
  await undo.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(undo).toBeHidden();
  expect((await readChat(page)).state.worldClock).toBe(before.state.worldClock);
  await openBlackbook(page);
  await expect(titles).toHaveText(firstBatch);
  await advance();
  await expect(titles).toHaveText(bothBatches);
  await phone.getByRole('button', { name: /后来的见闻 1/ }).click();
  await expect(button('赞 2')).toHaveAttribute('aria-pressed', 'true');
  expect(calls).toEqual(['book-model-fixture', 'story-fixture', 'variables-fixture', 'book-model-fixture', 'story-fixture', 'variables-fixture']);
});

test('小黑书错误日志保留连续失败原文，重试成功后主回合仍可结算', async ({ page, context }, info) => {
  await seedChat(page, info.project.name === 'mobile' ? 'day' : 'night', false, true);
  const text = '  这是错误回复\n  ```text\n    <img src=x onerror=alert(1)>\n    access_token=echoed-token example=private-chat-fixture\n  ```  ';
  const redacted = text.replace('echoed-token', '[凭证已隐藏]').replace('private-chat-fixture', '[密钥已隐藏]');
  const calls: string[] = [];
  let books = 0;
  await context.route('https://phone-fixture.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const payload = route.request().postDataJSON();
    calls.push(payload.model);
    if (payload.model !== 'book-model-fixture') {
      const story = '<正文>林舟望向江边，安静地等了一分钟。</正文><短期记忆>在江边等候。</短期记忆><变量规划>[]</变量规划>';
      const content = payload.model === 'story-fixture' ? story : variableReply({
        commands: [{ type: 'SetWorldClock', commandId: 'clock', worldClock: '2026-10-18T21:41:00+08:00', evidence: '过去了一分钟' }],
        rejectedSuggestions: [], unresolved: [],
      });
      return route.fulfill({ json: bookReply(content) });
    }
    const { worldClock } = JSON.parse(payload.messages.at(-1).content);
    const posts = Array.from({ length: 3 }, (_, i) => ({ title: `民间见闻 ${i + 1}`, subtitle: '市集',
      author: '小舟', at: worldClock, body: '摊位摆着热汤。', location: '江畔', tags: [], likes: 1, saves: 0, comments: [] }));
    const content = ++books === 1 ? text : books === 2 ? JSON.stringify([{ ...posts[0], likes: 'not-number' }]) : JSON.stringify(posts);
    return route.fulfill({ body: JSON.stringify(bookReply(content), null, 2), contentType: 'application/json' });
  });
  await page.goto('/#game/phone-fixture');
  await page.reload();
  const before = await readChat(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (value: string) => { Reflect.set(window, 'bookClipboard', value); },
    } });
  });
  const clipboard = () => page.evaluate(() => Reflect.get(window, 'bookClipboard') as string);
  const { phone, button } = await openBlackbook(page);
  await button('刷新小黑书').click();
  await expect(phone.getByRole('alert')).toContainText('刷新失败');
  await button('重试刷新').click();
  await expect(phone.getByRole('alert')).toContainText('刷新失败');
  await expect.poll(() => books).toBe(2);
  await button('重试刷新').click();
  await expect(phone.getByRole('button', { name: /民间见闻/ })).toHaveCount(3);
  expect(books).toBe(3);
  expect(await readChat(page)).toEqual(before);
  const log = await bookDiagnostics(page, phone);
  const rows = log.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  const second = rows.first(), first = rows.last();
  await expect(first.getByLabel('模型输出原文')).toHaveCount(0);
  await first.getByText('查看报错原文', { exact: true }).click();
  await expect.poll(() => first.getByLabel('模型输出原文').textContent()).toBe(redacted);
  await expect(first.locator('img')).toHaveCount(0);
  await expect(first.getByLabel('供应商响应诊断')).toBeVisible();
  for (const credential of ['echoed-token', 'private-chat-fixture'])
    await expect(first).not.toContainText(credential);
  await first.getByRole('button', { name: '复制报错原文', exact: true }).click();
  expect(await clipboard()).toBe(redacted);
  await info.attach('matched-model-output', { body: redacted, contentType: 'text/plain' });
  await first.getByRole('button', { name: '复制此条' }).click();
  const firstLog = await clipboard();
  expect(firstLog).not.toContain('这是错误回复');
  expect(JSON.parse(firstLog)).toMatchObject({ stage: 'blackbook-refresh', code: 'invalid_output', diagnostic: {
    model: 'book-model-fixture', protocol: 'openai', stream: false, relayUsed: false, httpStatus: 200, finishReason: 'stop',
    contentChars: text.length, parseInputChars: text.length, bytes: Buffer.byteLength(JSON.stringify(bookReply(text), null, 2)), blackbook: { step: 'json' },
  } });
  await info.attach('structured-error-log', { body: firstLog, contentType: 'application/json' });
  await first.getByText('查看报错原文', { exact: true }).click();
  await second.getByText('查看报错原文', { exact: true }).click();
  await expect(second.getByLabel('模型输出原文')).toContainText('not-number');
  await expect(second.getByLabel('模型输出原文')).not.toContainText('这是错误回复');
  await second.getByRole('button', { name: '复制此条' }).click();
  expect(JSON.parse(await clipboard())).toMatchObject({ stage: 'blackbook-refresh', code: 'invalid_output',
    diagnostic: { blackbook: { step: 'structure', issues: [{ path: '[0].likes', code: 'invalid_type', expectedType: 'number', actualType: 'string' }] } },
  });
  await second.getByText('查看报错原文', { exact: true }).click();
  await first.getByText('查看报错原文', { exact: true }).click();
  await first.getByRole('button', { name: '复制报错原文', exact: true }).scrollIntoViewIfNeeded();
  if (process.env.BLACKBOOK_EVIDENCE) {
    const folder = process.env.BLACKBOOK_EVIDENCE, label = info.project.name;
    await page.screenshot({ path: join(folder, label + '.jpg'), quality: 85 });
    if (label === 'desktop') {
      await writeFile(join(folder, 'mock-error.json'), firstLog);
      await writeFile(join(folder, 'mock-response.json'), JSON.stringify({ content: redacted }, null, 2) + '\n');
    }
  }

  if (info.project.name === 'mobile') {
    await page.getByRole('dialog', { name: '重试与变更详情' }).getByRole('button', { name: '关闭资料界面' }).click();
    await closeWorkflowSheet(page);
  }
  await page.locator('#player-input').fill('在江边等一分钟');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(async () => (await readChat(page)).state.turnNumber).toBe(before.state.turnNumber + 1);
  expect(calls).toEqual(['book-model-fixture', 'book-model-fixture', 'book-model-fixture', 'story-fixture', 'variables-fixture']);
  if (info.project.name === 'mobile') {
    await openWorkflowDiagnostics(page);
    await page.getByRole('button', { name: '重试与变更详情', exact: true }).click();
    await page.getByRole('tab', { name: '运行日志' }).click();
  }
  await expect(log.getByRole('listitem').filter({ hasText: '小黑书刷新' })).toHaveCount(2);
});

test('小黑书错误日志区分网络、HTTP、空响应、超时与话题帖子生成', async ({ page, context }) => {
  await seedChat(page, 'day', true, false, 1);
  let releaseTimeout!: () => void;
  const timeout = new Promise<void>(resolve => { releaseTimeout = resolve; });
  const calls: string[] = [];
  await context.route('https://phone-fixture.invalid/**', async route => {
    const { topics } = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
    const expansion = topics.some((item: { index?: number }) => item.index !== undefined);
    calls.push(expansion ? 'post' : 'refresh');
    if (expansion) return route.fulfill({ json: calls.length === 1 ? bookReply('[]') : bookReply('[{"index":0', 'length') });
    switch (calls.filter(call => call === 'refresh').length) {
      case 1: return route.abort('failed');
      case 2: return route.fulfill({ status: 503, body: '  upstream temporarily offline\n', contentType: 'text/plain' });
      case 3: return route.fulfill({ json: bookReply('') });
      default:
        await timeout;
        await route.abort().catch(() => {});
    }
  });
  await page.goto('/#game/phone-fixture');
  await page.reload();
  const { phone, button } = await openBlackbook(page);
  await expect(phone.getByRole('alert')).toContainText('展开失败');
  await button('重试').click();
  await expect(phone.getByRole('alert')).toContainText('模型达到输出上限');
  await button('刷新小黑书').click();
  for (const expected of ['网络请求失败', '服务', '服务没有返回可用文本', '超时']) {
    await expect(phone.getByRole('alert').filter({ hasText: '刷新失败' })).toContainText(expected);
    if (expected !== '超时') await button('重试刷新').click();
  }
  releaseTimeout();
  const log = await bookDiagnostics(page, phone);
  expect(calls).toEqual(['post', 'post', 'refresh', 'refresh', 'refresh', 'refresh']);
  const get = (code: string) => log.getByRole('listitem').filter({ hasText: `错误码：${code}` }).first();
  for (const code of ['timeout', 'network']) {
    const row = get(code);
    await row.getByText('查看报错原文', { exact: true }).click();
    await expect(row).toContainText('未收到可查看的响应正文');
  }
  const server = get('server');
  await expect(server).toContainText('HTTP 503');
  await server.getByText('查看报错原文', { exact: true }).click();
  await expect(server).toContainText('已收到供应商响应，没有可安全显示的诊断片段。');
  await expect(server.getByLabel('供应商响应诊断')).toHaveCount(0);
  await expect(server).not.toContainText('upstream temporarily offline');
  await get('empty').getByText('诊断详情').click();
  await expect(get('empty')).toContainText('"contentChars": 0');
  const postLogs = log.getByRole('listitem').filter({ hasText: '小黑书帖子生成' });
  await expect(postLogs).toHaveCount(2);
  await postLogs.first().getByText('诊断详情').click();
  await expect(postLogs.first()).toContainText('"finishReason": "length"');
  await postLogs.first().getByText('查看报错原文').click();
  await expect(postLogs.first().getByLabel('模型输出原文')).toHaveText('[{"index":0');
  await postLogs.last().getByText('诊断详情').click();
  await expect(postLogs.last()).toContainText('"code": "post_count"');
});

test('小黑书展开失败时，浮生提醒消失前仍可返回列表和游戏', async ({ page, context }) => {
  await seedChat(page, 'day', true);
  await context.route('https://phone-fixture.invalid/**', route => route.fulfill({ json: bookReply('[]') }));
  await page.goto('/#game/phone-fixture');
  await page.reload();
  await page.locator('[data-phone-entry]:visible').click();
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  await phone.getByRole('button', { name: /小黑书 · 与你有关/ }).click();
  await expect(phone.getByRole('alert')).toContainText('展开失败');
  const notice = page.locator('.fault-notice');
  await expect(notice).toBeVisible();
  const back = phone.getByRole('button', { name: '返回上一页' });
  const exit = phone.getByRole('button', { name: '返回游戏' });
  for (const button of [back, exit]) {
    await expect(button).toBeEnabled();
    expect(await button.evaluate(element => {
      const box = element.getBoundingClientRect();
      return [0.25, 0.5, 0.75].every(x =>
        element.contains(document.elementFromPoint(box.left + box.width * x, box.top + box.height / 2)));
    })).toBe(true);
  }
  await back.click();
  await expect(phone.getByRole('button', { name: '返回手机主屏' })).toBeVisible();
  await expect(notice).toBeVisible();
  await exit.click();
  await expect(phone).toBeHidden();
  await expect(notice.getByRole('button', { name: '查看原因' })).toBeVisible();
});
