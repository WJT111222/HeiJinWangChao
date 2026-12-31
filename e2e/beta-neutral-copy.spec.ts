import { creationStepNames } from './helpers/creation';
import { test as base, expect, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import release151 from '../announcements/current.json' with { type: 'json' };
import release150 from '../announcements/history/1.5.0.json' with { type: 'json' };
import release145 from '../announcements/history/1.4.5.json' with { type: 'json' };
import { openWorkflow } from './helpers/gameLayout';
import { addChannel, backToList, openAiSettings, settingsCategory } from './helpers/aiSettings';

type NoticeOptions = { releaseNotice: typeof release151 };
type NoticeMock = { reply: typeof release151 | '请求失败' | '非法响应'; calls: number; posts: number };
const test = base.extend<NoticeOptions & { mock: NoticeMock }>({
  releaseNotice: [release151, { option: true }],
  mock: [async ({ context, releaseNotice }, use) => {
    const mock: NoticeMock = { reply: releaseNotice, calls: 0, posts: 0 };
    await context.route('**/*', route => {
      if (route.request().method() === 'POST') { mock.posts++; return route.abort('blockedbyclient'); }
      if (!route.request().url().endsWith('/api/announcement')) return route.continue();
      mock.calls++;
      if (mock.reply === '请求失败') return route.abort();
      const json = mock.reply === '非法响应' ? { ...release150, updates: [] } : mock.reply;
      return route.fulfill({ status: 200, json, headers: { 'X-Announcement-Source': 'kv' } });
    });
    await use(mock);
  }, { auto: true }],
});
const approved = readFileSync(new URL('../src/tests/fixtures/disclaimer-v1.md', import.meta.url), 'utf8');
const privacy = approved.split('### 四、个人信息与数据安全\n\n')[1].split('\n\n### 五、')[0].trim().split('\n\n');
test.afterEach(({ mock }) => expect(mock.posts).toBe(0));
async function mute(page: Page) {
  await page.addInitScript(() => {
    const now = new Date();
    localStorage.setItem('heijin.notices.hidden-on.v1', [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-'));
  });
}

// 远端与内置正文相同时，单看弹窗区分不了来源。读取本页已请求的公告快照。
async function checkLoaded(page: Page, mock: NoticeMock, calls: number, source: 'kv' | 'fallback', announcement = release151) {
  expect(mock.calls).toBe(calls);
  const loaded = await page.evaluate(async () => {
    const path = '/src/services/notices/client.ts';
    return (await import(path)).currentAnnouncementWithSource();
  });
  expect(loaded).toEqual({ source, announcement });
  expect(mock.calls).toBe(calls);
}

for (const releaseNotice of [release151, release150, release145]) {
  test.describe(`V${releaseNotice.version}`, () => {
    test.use({ releaseNotice });
    test('七章须知与云端公告保留完整隐私提醒、正式版更新及备份提醒', { tag: '@ui-webkit' }, checkReleaseNotice);
  });
}

async function checkReleaseNotice({ page, releaseNotice, isMobile, mock }: NoticeOptions & { page: Page; isMobile: boolean; mock: NoticeMock }, info: TestInfo) {
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: '黑金王朝 · 游玩须知与免责声明', exact: true });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveCount(7);
  await expect(dialog.getByRole('heading', { name: '七、版权与授权' })).toBeAttached();
  for (const paragraph of privacy) await expect(dialog.getByLabel('免责声明内容')).toContainText(paragraph);
  await expect(dialog).not.toContainText('允许玩家自行配置');
  await expect(dialog).not.toContainText('第三方 AI 服务与费用');
  if (isMobile) {
    const nav = dialog.getByRole('navigation', { name: '须知章节' });
    await nav.getByRole('button', { name: /个人信息与数据安全/ }).click();
    await expect(nav.getByRole('button', { name: /个人信息与数据安全/ })).toHaveAttribute('aria-current','true');
  } else await dialog.getByRole('heading', { name: '四、个人信息与数据安全' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('privacy.png'), animations: 'disabled' });
  await dialog.getByRole('button', { name: '关闭免责声明' }).click();
  const notice = page.getByRole('dialog', { name: releaseNotice.title, exact: true });
  await expect(notice.getByRole('heading', { name: releaseNotice.theme, exact: true })).toBeVisible();
  const updates = notice.getByRole('listitem');
  const updateText = isMobile ? updates.locator('p') : updates;
  await expect(updates).toHaveCount(releaseNotice.updates.length);
  await expect(updateText).toHaveText(releaseNotice.updates);
  await expect(updateText.first()).toContainText('到存档馆导出重要存档，并在「历史存档」单独导出要保留的收藏节点。');
  await expect(updateText.first()).toContainText('关闭旧标签页再打开新版');
  if (releaseNotice.version === '1.4.5') {
    await expect(updateText.first()).toContainText('【更新须知】旧存档仍按后宫模式继续，无需重新开局。想体验纯爱模式，请另开新档。');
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
  } else if (releaseNotice.version === '1.5.0') {
    await expect(updateText.first()).toContainText('【更新须知】V1.4.5 的有效存档可以继续游玩。');
    await expect(updateText.first()).toContainText('自定义世界书、天赋模板、预设和设置请另存。');
    await expect(updateText.filter({ hasText: '在首页或游戏里点开「浮生」' })).toContainText('展开来源');
    await expect(updateText.filter({ hasText: '讨论中的假设不会写进剧情' })).toContainText('已归档的伴侣日记');
    await expect(updateText.filter({ hasText: '请查看操作回执' })).toContainText('停止任务不会撤销已经完成的修改');
    await expect(updateText.filter({ hasText: '创建一位自定义助手' })).toContainText('切换时不会沿用上一位的任务授权');
    await expect(updateText.filter({ hasText: '「API 设置」' })).toContainText('助手配置和会话仅保存在本机当前浏览器，游戏存档导出不包含这些内容。');
    await expect(updateText.filter({ hasText: '「中国开局」或「国际开局」' })).toContainText('手动填写地点、时区和介绍');
    await expect(updateText.filter({ hasText: '中国开局默认沿用 V2.0，国际开局默认采用 V3.0 全球篇' })).toContainText('跨国旅行不会自动换书');
    await expect(updateText.filter({ hasText: '夏令时规则' })).toContainText('没有时区资料的中国旧档仍按东八区生活');
    await expect(updateText.filter({ hasText: '旧档里原有的人民币金额不变' })).toContainText('查看折合估值不会兑换余额');
    await expect(updateText.filter({ hasText: '存档内容由 V16 升至 V17，主存档库由 18 升至 22' })).toContainText('V1.4.5 无法再打开升级后的库');
    await expect(updateText.filter({ hasText: '另一个空白浏览器配置' })).toContainText('导入升级前的备份');
    await expect(updateText.last()).toContainText('不使用助手，正常回合不会增加助手请求。');
  } else {
    expect(releaseNotice.version).toBe('1.5.1');
    expect(releaseNotice.title).toBe('【更新公告】2026-12-31 · 《黑金王朝》V1.5.1 正式更新');
    expect(releaseNotice.theme).toBe('一城灯火，万般笔意');
    await expect(updateText.first()).toContainText('【更新须知】V1.5.0 的有效存档可以继续游玩。');
    await expect(updateText.first()).toContainText('更新前请等生成、结算和写入结束');
    await expect(updateText.first()).toContainText('自定义世界书、天赋模板、预设和设置请另存。助手配置和会话不随游戏存档导出。');
    await expect(updateText.first()).toContainText('切勿清除站点数据');
    await expect(updateText.filter({ hasText: '设置 → 文学预设' })).toContainText('旧版仍可选，各版调整分开保存');
    await expect(updateText.filter({ hasText: '我即浪潮 · 1228 sexuelle' })).toContainText('选「意识流」会联动第一人称和黑箱心声');
    await expect(updateText.filter({ hasText: '默认只带入共有开关' })).toContainText('同时导入共有正文');
    await expect(updateText.filter({ hasText: '呼噜呼噜 v1.2.5' })).toContainText('「顺毛急救」重写当前草稿');
    await expect(updateText.filter({ hasText: '创世回廊 v0.91_3' })).toContainText('只读内置文本、三个可编辑的自定义槽');
    await expect(updateText.filter({ hasText: '{{占位2}}' })).toContainText('直接写「上船」，就不会额外附上整份用户库');
    await expect(updateText.last()).toContainText('阅读公告和切换预设不会发起模型生成。');
  }
  await expect(notice).not.toContainText('服务商收取');
  await expect(notice).not.toContainText('收费的第三方');
  const lastUpdate = notice.getByText(/^【API 消耗说明】/);
  await lastUpdate.scrollIntoViewIfNeeded();
  await expect(lastUpdate).toBeInViewport();
  const message = notice.getByText(releaseNotice.message, { exact: true });
  await expect(message).toHaveClass('notice-message');
  await expect(message).toHaveText(releaseNotice.message);
  await expect(message).toContainText('王朝未央，来日方长。');
  expect(await message.textContent()).toBe(releaseNotice.message);
  expect(await message.textContent()).toMatch(releaseNotice.version === '1.4.5'
    ? /平静。\n\n王朝未央，来日方长。$/u
    : releaseNotice.version === '1.5.0'
      ? /沿着走过无数次的街道慢慢回家。\n\n王朝未央，来日方长。$/u
      : /我只是嫌这一生太短，便借着手中的一支笔，与你多过了几辈子。\n\n王朝未央，来日方长。$/u);
  await expect(message).toHaveCSS('white-space', 'pre-line');
  await expect(notice).not.toContainText('进城那天，车票只写了你的名字。');
  if (isMobile) {
    // 先确认印章可达，再核对寄语。
    await notice.getByLabel('公告内容', { exact: true }).evaluate(content =>
      content.scrollTo({ top: content.scrollHeight, behavior: 'instant' }));
    await expect(notice.locator('.notice-stamp')).toBeInViewport({ ratio: 1 });
    await message.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  } else await message.scrollIntoViewIfNeeded();
  if (isMobile && releaseNotice.version === '1.5.1') {
    // 长寄语在小屏上可能超过一屏。逐行核对首尾两屏，不能遗漏中间行。
    const reading = await message.evaluate(el => {
      const pane = el.closest('.notice-content')!;
      const range = document.createRange();
      range.selectNodeContents(el);
      const visibleLines = (block: 'start' | 'end') => {
        el.scrollIntoView({ block, behavior: 'instant' });
        const box = pane.getBoundingClientRect();
        return Array.from(range.getClientRects()).filter(r => r.width > 0 && r.height > 0)
          .map(r => r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right);
      };
      const first = visibleLines('start'), last = visibleLines('end');
      return { first, last, fits: el.getBoundingClientRect().height <= pane.clientHeight };
    });
    expect(reading.first.length).toBeGreaterThan(0);
    expect(reading.last).toHaveLength(reading.first.length);
    expect(reading.first[0]).toBe(true);
    expect(reading.last.at(-1)).toBe(true);
    expect(reading.first.every((visible, index) => visible || reading.last[index])).toBe(true);
    if (reading.fits) await expect(message).toBeInViewport({ ratio: 1 });
  } else await expect(message).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('announcement.png'), animations: 'disabled', scale: 'css' });
  const close = notice.getByRole('button', { name: '关闭王朝公告' });
  await close.click();
  await expect(notice).toBeHidden();
  await page.getByRole('button', { name: '王朝公告', exact: true }).click();
  await expect(message).toBeVisible();
  expect(await message.textContent()).toBe(releaseNotice.message);
  await close.click();
  await expect(notice).toBeHidden();
  await checkLoaded(page, mock, 1, 'kv', releaseNotice);
}

for (const failure of ['请求失败', '非法响应'] as const) {
  test(`公告${failure}时回退到内置 V1.5.1，手动重开沿用本页公告`, { tag: '@ui-webkit' }, async ({ page, mock, isMobile }) => {
    mock.reply = failure;
    await page.goto('/');
    await page.getByRole('button', { name: '关闭免责声明' }).click();
    const notice = page.getByRole('dialog', { name: release151.title, exact: true });
    await expect(notice).toBeVisible();
    await checkLoaded(page, mock, 1, 'fallback');
    const updates = notice.getByRole('listitem');
    await expect(isMobile ? updates.locator('p') : updates).toHaveText(release151.updates);
    const close = notice.getByRole('button', { name: '关闭王朝公告' });
    // 手机自动公告从底部主按钮进入，手动重开后再用页眉关闭。
    const enter = isMobile ? notice.getByRole('button', { name: '开始游玩', exact: true }) : close;
    await enter.click();
    await expect(notice).toBeHidden();
    await page.getByRole('button', { name: '王朝公告', exact: true }).click();
    await expect(notice.locator('.notice-message')).toHaveText(release151.message);
    await close.click();
    await expect(notice).toBeHidden();
    expect(mock.calls).toBe(1);
  });
}

for (const previous of [release150, release151]) {
  const upgrade = previous === release150;
  const reminder = upgrade ? '只弹新版公告' : '不再自动弹出';
  test(`V${previous.version} 免打扰后当日刷新到 V1.5.1 ${reminder}，可反复手动查看`, { tag: '@ui-webkit' }, async ({ page, mock }) => {
    await page.clock.setFixedTime(new Date('2026-12-31T04:00:00Z'));
    mock.reply = previous;
    await page.goto('/');
    const disclaimer = page.getByRole('button', { name: '关闭免责声明' });
    await disclaimer.click();
    const first = page.getByRole('dialog', { name: previous.title, exact: true });
    await expect(first).toBeVisible();
    await checkLoaded(page, mock, 1, 'kv', previous);
    const checkbox = page.getByRole('checkbox', { name: '今日不再弹出' });
    await checkbox.check();
    await first.getByRole('button', { name: '关闭王朝公告' }).click();
    await expect(first).toBeHidden();
    const mutedVersion = () => page.evaluate(() => localStorage.getItem('heijin.notices.hidden-version.v1'));
    expect(await mutedVersion()).toBe(previous.version);

    mock.reply = release151;
    // 免打扰时首页入口可先于公告请求出现。以本次刷新实际收到的响应为准。
    const [response] = await Promise.all([
      page.waitForResponse('**/api/announcement'),
      page.reload(),
    ]);
    expect(response.request().method()).toBe('GET');
    expect(response.status()).toBe(200);
    const current = page.getByRole('dialog', { name: release151.title, exact: true });
    const open = page.getByRole('button', { name: '王朝公告', exact: true });
    const close = current.getByRole('button', { name: '关闭王朝公告' });
    if (upgrade) {
      await expect(current).toBeVisible();
      await expect(disclaimer).toHaveCount(0);
      await expect(checkbox).not.toBeChecked();
      await close.click();
    }
    await expect(open).toBeVisible();
    await checkLoaded(page, mock, 2, 'kv');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    for (let i = 0; i < 2; i++) {
      await open.click();
      await expect(current.locator('.notice-theme')).toHaveText(release151.theme);
      await expect(checkbox).toBeChecked({ checked: !upgrade });
      await close.click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    expect(await mutedVersion()).toBe(previous.version);
    expect(mock.calls).toBe(2);
  });
}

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
