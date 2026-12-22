import type { Locator, Page } from '@playwright/test';
import { npc } from '../src/tests/fixtures/game';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';
import { openSettings, openTurnTools, waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const saveId = 'phone-fixture';
const endpoint = 'https://contact-registration.mock.invalid';
const action = '把唐悦、沈老师、好久没有联络的陈遥、顾医生和小周添加为联系人，并重新添加楚岚。';
const narrative = '你在书桌旁整理旧资料。窗外的江面静下来，远处还能听见晚归的船声。';
const stages = ['story', 'entities', 'variables', 'world'];
const { id: newId, ...newPerson } = { ...npc('new-contact'), name: '唐悦', onScene: false };
const { id: specialId, ...specialPerson } = { ...npc('new-special'), kind: 'special', name: '沈老师', onScene: false,
  detailedBackground: '美术教师', activeGoals: [], habits: [], longTermMemories: [], offscreenTaskIds: [], phoneContact: { status: 'known' } };
const updates = (...lines: string[]) => variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');
const addContact = (id: string) => `set npc[${id}].phoneContact = {"status":"known"}`;

async function seed(page: Page, appearance: 'day' | 'night') {
  await page.goto('/');
  await page.evaluate(async ({ appearance, endpoint }) => {
    const storage = '/src/services/storage/saveRepository.ts', settingsPath = '/src/ui/settings/model.ts',
      configuration = '/src/services/ai/configuration.ts', credentials = '/src/services/ai/credentials.ts',
      fixture = '/src/tests/fixtures/phone.ts', people = '/src/tests/fixtures/game.ts', phone = '/src/domain/phone.ts',
      drafts = '/src/domain/drafts.ts';
    const { SaveRepository } = await import(storage), { settingsKey, defaultSettings } = await import(settingsPath),
      { defaultAiConfig, newChannel, saveAiConfig } = await import(configuration), { CredentialVault } = await import(credentials),
      { phoneGame } = await import(fixture), { npc } = await import(people), { recordPhone } = await import(phone),
      { createTurnDraft } = await import(drafts);
    const state = phoneGame(), settings = defaultSettings();
    state.npc.remote = { ...npc('remote'), name: '陈遥', onScene: false,
      lastInteractionAt: '2025-03-01T10:00:00+08:00', phoneContact: { status: 'unknown' } };
    state.npc.recover = { ...npc('recover'), name: '楚岚', onScene: false, phoneContact: { status: 'invalid', note: '旧联系方式失效' } };
    state.contactNpcIds.push('recover');
    state.npc.nearby = { ...npc('nearby'), name: '小周' };
    state.npc.doctor = { ...npc('doctor'), kind: 'special', name: '顾医生', onScene: false,
      detailedBackground: '值班医师', activeGoals: [], habits: [], longTermMemories: [], offscreenTaskIds: [] };
    recordPhone(state, 'colleague', { messageId: 'existing-message', sender: 'npc', medium: 'text', text: '上次的资料已送到。' }, 'evening', false);
    settings.display.appearance = appearance;
    settings.prompts.minNarrativeChars = 5;
    settings.prompts.actionOptions = false;
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));

    const config = defaultAiConfig(), channel = { ...newChannel(), baseUrl: endpoint + '/v1' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    for (const stage of ['entities', 'variables', 'world', 'phone'])
      config.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-contact-key');
    const entry = { state, draft: createTurnDraft(state.saveId, state.revision, 'register', 'regular', '') };
    const repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { appearance, endpoint });
  await page.goto('/#game/' + saveId);
  await page.reload();
  await expect(page.locator('.game-layout')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
}

async function mock(page: Page, passive = false) {
  const calls: string[] = [];
  const output: Record<string, string> = {
    story: `<正文>${narrative}</正文>\n<短期记忆>主角在书桌旁整理资料。</短期记忆>\n<变量规划>[]</变量规划>`,
    entities: '<接触者>[]</接触者>' + updates(...(passive ? [] : [
      `set npc[${newId}] = ${JSON.stringify(newPerson)}`, addContact(newId),
      `set npc[${specialId}] = ${JSON.stringify(specialPerson)}`,
      addContact('nearby'), addContact('remote'), addContact('missing'),
      'set npc[remote].locationId = null',
    ])),
    variables: passive ? updates('set worldClock = "2026-10-18T22:00:00+08:00"') : updates(
      addContact('doctor'), addContact('remote'), 'set npc[recover].contact = {}',
      'set npc[doctor].locationId = null', 'set protagonist.emotionText = "轻松"',
      'set worldClock = "2026-10-18T21:50:00+08:00"',
    ),
    world: JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }),
    phone: JSON.stringify({ npcId: 'remote', status: 'replied', text: '我已经看到你的留言。' }),
  };
  await page.route(endpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    const { model, stream, messages } = route.request().postDataJSON();
    calls.push(model);
    const wire = JSON.stringify(messages);
    if (!passive && ['story', 'entities', 'variables'].includes(model)) expect(wire).toContain(action);
    if (model === 'story') expect(wire).toContain('无需安排见面、互动或交换联系方式');
    if (model === 'entities') {
      expect(wire).toContain('玩家明确要求添加且未登记或已失效时，本阶段应写');
      expect(wire).toContain('场外人物保持onScene=false，不列入接触者，不视为出场');
    }
    if (model === 'variables') expect(wire).toContain('玩家明确要求且人物与实体阶段遗漏时，应按PLAYER_ACTION补登已建档人物');
    const content = output[model];
    if (!content) throw Error('未预期的模型请求 ' + model);
    if (stream) await route.fulfill({ contentType: 'text/event-stream', body:
      `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` });
    else await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  return calls;
}

async function saved(page: Page, roundtrip = false) {
  return page.evaluate(async ({ saveId, roundtrip }) => {
    const storage = '/src/services/storage/saveRepository.ts', backup = '/src/services/storage/backup.ts';
    const { SaveRepository } = await import(storage);
    const repo = await SaveRepository.open();
    try {
      if (roundtrip) {
        const { parseBackup, serializeBackup } = await import(backup);
        const parsed = await parseBackup(await serializeBackup(await repo.exportBackup([saveId]), 'test'));
        const entry = parsed.entries[0];
        if (!entry.ok) throw Error(entry.code);
        const restored = { ...entry, state: { ...entry.state, saveId: 'restored-contacts' }, draft: undefined };
        await repo.importBackup(restored, (await repo.compareBackup(restored)).confirmation);
        return (await repo.loadGame('restored-contacts')).state;
      }
      return (await repo.loadGame(saveId)).state;
    } finally { repo.close(); }
  }, { saveId, roundtrip });
}

async function contacts(page: Page) {
  const phone = page.getByRole('dialog', { name: '林舟的手机 · 游戏内' });
  await page.locator('[data-phone-entry]:visible').click();
  const unlock = phone.getByRole('button', { name: '点按进入' });
  if (await unlock.isVisible()) await unlock.click();
  await phone.getByRole('button', { name: /^信息/ }).click();
  return phone;
}

function row(phone: Locator, name: string) {
  return phone.locator('.ph-chat-row').filter({ has: phone.page().getByText(name, { exact: true }) });
}

async function play(page: Page, original: Awaited<ReturnType<typeof saved>>) {
  await page.getByLabel('你的行动', { exact: true }).fill(action);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await waitForCommittedTurn(page, 2);
  await expect(page.getByText(narrative, { exact: true })).toBeVisible();
  const state = await saved(page);
  expect(state.journal).toHaveLength(2);
  for (const [id, name, kind] of [[newId, '唐悦', 'ordinary'], [specialId, '沈老师', 'special']] as const) {
    expect(state.npc[id]).toMatchObject({ name, kind, onScene: false, phoneContact: { status: 'known' } });
    expect(state.npc[id]).not.toHaveProperty('appearedInStory');
  }
  expect(state.npc.remote).toEqual({ ...original.npc.remote, phoneContact: { status: 'known' } });
  expect(state.npc.doctor).toEqual({ ...original.npc.doctor, phoneContact: { status: 'known' } });
  expect(state.npc.nearby).toEqual({ ...original.npc.nearby, phoneContact: { status: 'known' } });
  expect(state.npc.recover).toEqual({ ...original.npc.recover, phoneContact: { status: 'known', note: '旧联系方式失效' } });
  expect(state.npc).not.toHaveProperty('missing');
  expect(state.protagonist.emotionText).toBe('轻松');
  expect(state.worldClock).toBe('2026-10-18T21:50:00+08:00');
  expect(state.contactNpcIds).toEqual([...original.contactNpcIds, newId, specialId, 'nearby', 'remote', 'doctor']);
  expect(state.phone.threads).toEqual(original.phone.threads);
  return state;
}

test('新建及场外人物的联系人实际结算、刷新、通讯录和私聊', { tag: '@core' }, async ({ page }, info) => {
  const appearance = info.repeatEachIndex % 2 === 0 ? 'day' : 'night';
  await seed(page, appearance);
  const original = await saved(page);
  const calls = await mock(page);

  await play(page, original);
  expect(calls).toEqual(stages);
  await expect(row(await contacts(page), '陈遥')).toContainText('已添加联系人');
  await page.reload();
  const phone = await contacts(page);
  for (const name of ['唐悦', '沈老师', '陈遥', '顾医生', '小周', '楚岚'])
    await expect(row(phone, name)).toContainText('已添加联系人');
  await expect(row(phone, '顾远')).toContainText('联系方式失效');
  await expect(row(phone, '许舟')).toContainText('上次的资料已送到。');
  const image = info.outputPath(info.project.name + '-' + appearance + '-contacts.png');
  await page.screenshot({ path: image, animations: 'disabled' });
  await info.attach('通讯录 · ' + appearance, { path: image, contentType: 'image/png' });
  await row(phone, '陈遥').click();
  const field = phone.getByRole('textbox', { name: '私聊消息' });
  await expect(field).toBeEnabled();
  await field.fill('你好，想和你确认明天的安排。');
  await field.press('Enter');
  await expect(phone.getByText('我已经看到你的留言。', { exact: true })).toBeVisible();
  expect(calls).toEqual([...stages, 'phone']);
});

test('撤回及重新生成联系人回合，备份导入保留状态及原消息', async ({ page }) => {
  await seed(page, 'day');
  const original = await saved(page);
  const calls = await mock(page);
  await play(page, original);
  await openTurnTools(page);
  await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
  const undo = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
  await undo.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(undo).toBeHidden();
  const reverted = await saved(page);
  expect(reverted.journal).toEqual(original.journal);
  expect(reverted.npc).toEqual(original.npc);
  expect(reverted.contactNpcIds).toEqual(original.contactNpcIds);
  expect(reverted.phone.threads).toEqual(original.phone.threads);

  const regenerated = await play(page, original);
  expect(calls).toEqual([...stages, ...stages]);
  const restored = await saved(page, true);
  expect(restored.npc).toEqual(regenerated.npc);
  expect(restored.contactNpcIds).toEqual(regenerated.contactNpcIds);
  expect(restored.phone.threads).toEqual(original.phone.threads);

  await page.unroute(endpoint + '/**');
  const next = await mock(page, true);
  await page.getByLabel('你的行动', { exact: true }).fill('继续在书桌旁整理资料。');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await waitForCommittedTurn(page, 3);
  const later = await saved(page);
  expect(later.npc).toEqual(regenerated.npc);
  expect(later.contactNpcIds).toEqual(regenerated.contactNpcIds);
  expect(later.phone.threads).toEqual(original.phone.threads);
  expect(next).toEqual(stages);
});

test('变量管理通过原有修订界面写入联系人状态', async ({ page }) => {
  await seed(page, 'night');
  const original = await saved(page);
  const calls = await mock(page);
  await openSettings(page);
  const panel = page.getByRole('dialog', { name: '设置', exact: true });
  await panel.getByRole('button', { name: '变量管理', exact: true }).click();
  await panel.getByRole('button', { name: '路径修订' }).click();
  await panel.getByLabel('变量路径').fill('/npc/remote/phoneContact');
  await panel.getByLabel('变量值（JSON）').fill('{"status":"known"}');
  await panel.getByRole('button', { name: '加入待保存修改' }).click();
  await expect(panel.getByLabel('修改差异')).toContainText('/npc/remote/phoneContact');
  await panel.getByRole('button', { name: '保存变量修改' }).click();
  await expect(panel.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
  const updated = await saved(page);
  expect(updated.npc.remote).toEqual({ ...original.npc.remote, phoneContact: { status: 'known' } });
  expect(updated.contactNpcIds).toEqual([...original.contactNpcIds, 'remote']);
  expect(updated.journal).toEqual(original.journal);
  expect(updated.phone.threads).toEqual(original.phone.threads);
  await page.reload();
  await expect(row(await contacts(page), '陈遥')).toContainText('已添加联系人');
  expect(calls).toEqual([]);
});
