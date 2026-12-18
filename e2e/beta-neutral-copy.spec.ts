import { creationStepNames } from './helpers/creation';
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import releaseNotice from '../announcements/current.json' with { type: 'json' };
import { openWorkflow } from './helpers/gameLayout';
import { addChannel, backToList, openAiSettings, settingsCategory } from './helpers/aiSettings';

const cloud = JSON.stringify(releaseNotice);
const approved = readFileSync(new URL('../src/tests/fixtures/disclaimer-v1.md', import.meta.url), 'utf8');
const privacy = approved.split('### 四、个人信息与数据安全\n\n')[1].split('\n\n### 五、')[0].trim().split('\n\n');
let posts = 0;
test.beforeEach(async ({ context }) => {
  posts = 0;
  await context.route('**/*', route => {
    if (route.request().method() === 'POST') { posts++; return route.abort('blockedbyclient'); }
    if (route.request().url().endsWith('/api/announcement')) return route.fulfill({ status: 200, contentType: 'application/json', body: cloud, headers: { 'X-Announcement-Source': 'kv' } });
    return route.continue();
  });
});
test.afterEach(() => expect(posts).toBe(0));
async function mute(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    const now = new Date();
    localStorage.setItem('heijin.notices.hidden-on.v1', [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-'));
  });
}

test('七章须知与云端公告保留完整隐私提醒、正式版更新及备份提醒', async ({ page }, info) => {
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: '黑金王朝 · 游玩须知与免责声明', exact: true });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveCount(7);
  await expect(dialog.getByRole('heading', { name: '七、版权与授权' })).toBeAttached();
  for (const paragraph of privacy) await expect(dialog.getByLabel('免责声明内容')).toContainText(paragraph);
  await expect(dialog).not.toContainText('允许玩家自行配置');
  await expect(dialog).not.toContainText('第三方 AI 服务与费用');
  if (info.project.name === 'mobile') {
    const nav = dialog.getByRole('navigation', { name: '须知章节' });
    await nav.getByRole('button', { name: /个人信息与数据安全/ }).click();
    await expect(nav.getByRole('button', { name: /个人信息与数据安全/ })).toHaveAttribute('aria-current','true');
  } else await dialog.getByRole('heading', { name: '四、个人信息与数据安全' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('privacy.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: '关闭免责声明' }).click();
  const notice = page.getByRole('dialog', { name: releaseNotice.title, exact: true });
  await expect(notice.getByRole('heading', { name: releaseNotice.theme, exact: true })).toBeVisible();
  const updates = notice.getByRole('listitem');
  const updateText = info.project.name === 'mobile' ? updates.locator('p') : updates;
  await expect(updates).toHaveCount(releaseNotice.updates.length);
  await expect(updateText).toHaveText(releaseNotice.updates);
  await expect(updateText.first()).toContainText('【更新须知】旧存档仍按后宫模式继续，无需重新开局。想体验纯爱模式，请另开新档。');
  await expect(updateText.first()).toContainText('到存档馆导出重要存档，并在「历史存档」单独导出要保留的收藏节点。');
  await expect(updateText.first()).toContainText('关闭旧标签页再打开新版');
  await expect(updateText.filter({ hasText: '「情感模式」' })).toContainText('建档后不能切换');
  await expect(updateText.filter({ hasText: '「指定为伴侣档案」' })).toContainText('开局关系');
  await expect(updateText.filter({ hasText: '世界资料 → 伴侣' })).toContainText('历史档案');
  await expect(updateText.filter({ hasText: '「共同记录」' })).toContainText('纪念物、约定、计划和子女资料');
  await expect(updateText.filter({ hasText: '自动写日记' })).toContainText('手动生成日记');
  await expect(updateText.filter({ hasText: '日记正文参考回合数' })).toContainText('设置 → 模型分配 → 伴侣日记');
  await expect(updateText.filter({ hasText: '设置 → 变量管理 → 伴侣' })).toContainText('保存变量修改');
  await expect(updateText.filter({ hasText: '设置 → 写作 → 私密设置' })).toContainText('不会移除已有成员');
  await expect(updateText.filter({ hasText: '重要男性人物' })).toContainText('私密档案');
  await expect(updateText.filter({ hasText: '女性后宫成员和女性伴侣可记录妊娠' })).toContainText('子女仍按实际剧情登记');
  await expect(updateText.filter({ hasText: '文学预设' })).toContainText('自由编辑词条');
  await expect(updateText.filter({ hasText: 'Google Vertex AI' })).toContainText('Express 模式');
  await expect(updateText.filter({ hasText: 'V1.4.2 无法再打开升级后的库' })).toContainText('另一个空白浏览器配置');
  await expect(notice).not.toContainText('服务商收取');
  await expect(notice).not.toContainText('收费的第三方');
  const lastUpdate = notice.getByText(/^【API 消耗说明】/);
  await lastUpdate.scrollIntoViewIfNeeded();
  await expect(lastUpdate).toBeInViewport();
  const message = notice.getByText(releaseNotice.message, { exact: true });
  await expect(message).toHaveClass('notice-message');
  await expect(message).toHaveText(releaseNotice.message);
  await expect(message).toContainText('王朝未央，来日方长。');
  expect(await message.textContent()).toMatch(/平静。\n\n王朝未央，来日方长。$/u);
  await expect(message).toHaveCSS('white-space', 'pre-line');
  await expect(notice).not.toContainText('进城那天，车票只写了你的名字。');
  if (info.project.name === 'mobile') {
    // Scroll the document to its closing stamp so the whole paragraph clears the footer.
    await notice.getByLabel('公告内容', { exact: true }).evaluate(content =>
      content.scrollTo({ top: content.scrollHeight, behavior: 'instant' }));
  } else await message.scrollIntoViewIfNeeded();
  await expect(message).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('announcement.png'), animations: 'disabled' });
});

test('六站创角与模型设置：中性费用提示、技术字段及密钥安全仍完整', async ({ page }, info) => {
  await mute(page); await page.goto('/');
  await page.evaluate(async () => {
    const path = '/src/ui/creation/model.ts', { newCreation } = await import(path);
    const form = newCreation();
    form.person = { name: '沈砚', age: '27', gender: '男性', appearance: '衣着素净', personality: '沉稳谨慎' };
    form.customProfession = '旧书修复师'; form.skills = '修补\n记录'; form.skillsSource = 'manual';
    form.openingPreference = '从旧书店开始。';
    localStorage.setItem('heijin.creation.v2', JSON.stringify(form));
  });
  await page.goto('/#create'); await page.reload();
  for (const [i, name] of creationStepNames.entries()) {
    await page.getByRole('navigation', { name: '角色创建步骤' }).getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.creation-card')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`creation-step${i+1}.png`), animations: 'disabled' });
  }
  await expect(page.locator('#opening-generation-notice')).toContainText('生成可能产生费用');
  await expect(page.locator('#opening-generation-notice')).toContainText('未配置 AI 时会安全停止');
  if (info.project.name === 'mobile') {
    await expect(page.locator('.creation-ticket-stub')).toContainText('生成可能产生费用');
    await expect(page.locator('.wizard-footer')).toContainText('生成可能产生费用');
  }
  await page.locator('#opening-generation-notice').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('creation-fee.png'), animations: 'disabled' });
  await page.goto('/');
  const settings = await openAiSettings(page);
  await addChannel(settings, { preset: 'OpenAI 兼容' });
  await expect(settings.getByLabel('服务地址', { exact: true })).toBeVisible();
  const key = settings.getByLabel('API 密钥', { exact: true });
  await expect(key).toHaveAttribute('type','password'); await expect(key).toHaveValue('');
  // 安全说明默认收起，点开后完整显示。
  await backToList(settings);
  await settingsCategory(page,'跨域与网络');
  await page.getByRole('button',{name:'放弃本次修改'}).click();
  const disclosure = settings.locator('.ai-sec');
  await disclosure.scrollIntoViewIfNeeded();
  await expect(disclosure).toBeVisible();
  await expect(disclosure).toContainText('直连时密钥只发往你填写的服务');
  await expect(disclosure).toContainText('启用中转时，本站服务器也会处理密钥和请求内容');
  await expect(settings).toContainText('直连没有取得可读响应时，服务商可能已受理或计费，请核对用量后再主动重试');
  await page.screenshot({ path: info.outputPath('ai-settings-security.png'), animations: 'disabled' });
  await expect(settings).toContainText('浏览器存储不是安全的密钥库');
  await expect(settings).toContainText('密钥不会进入游戏存档、提示词或诊断详情');
  await addChannel(settings, { preset:'OpenAI 兼容' });
  const test = settings.getByRole('button', { name: '测试回复（可能产生少量费用）', exact: true });
  await expect(test).toHaveAttribute('title', '会真实调用一次模型，可能产生少量费用');
  await test.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('ai-settings.png'), animations: 'disabled' });
});

test('游戏工作流保留中性费用提醒，纯浏览不写入正式状态或草稿', async ({ page }, info) => {
  await mute(page); await page.goto('/');
  const before = await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts', fixturePath = '/src/tests/fixtures/world.ts', draftPath = '/src/domain/drafts.ts';
    const { SaveRepository } = await import(repoPath), { worldState } = await import(fixturePath), { createTurnDraft } = await import(draftPath);
    const repo = await SaveRepository.open();
    try {
      const state = await repo.create(worldState());
      await repo.saveDraft(createTurnDraft(state.saveId,state.revision,'copy-preview','regular',''),null);
      await repo.readOracleNote(state.saveId);
      return repo.exportRaw(state.saveId);
    } finally { repo.close(); }
  });
  await page.goto('/#game/save-a'); await expect(page.locator('.game-layout')).toBeVisible();
  await openWorkflow(page);
  await expect(page.locator('.workflow-fee')).toHaveText('生成可能产生费用。');
  await page.locator('.workflow-fee').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('workflow.png'), animations: 'disabled' });
  const after = await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path);
    const repo = await SaveRepository.open(); try { return await repo.exportRaw('save-a'); } finally { repo.close(); }
  });
  expect(after).toEqual(before);
});
