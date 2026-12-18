import { goToCreationStep, showCreationReview } from './helpers/creation';
import { openLibrary, openStoredSave, waitForTicket } from './helpers/home';
import { openGameTools, goHome, openWorldArchive, openProfile } from './helpers/gameLayout';
import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { aiTab, settingsCategory } from './helpers/aiSettings';

async function seed(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts';
    const fixturePath = '/src/tests/fixtures/ui.ts';
    const { SaveRepository } = await import(repoPath);
    const { uiFixture } = await import(fixturePath);
    const repo = await SaveRepository.open();
    repo.close();
    // 隔离浏览器上下文中的界面测试数据，生产代码无此入口。
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('heijinwangchao');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('saves', 'readwrite');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
        tx.objectStore('saves').put(uiFixture());
      };
    });
  });
  await page.reload(); await openGameTools(page);
}
async function begin(page: Page, name: string) {
  await page.goto('/');
  await expect(page.locator('.mobile-home, .home-experience').first()).toBeVisible();
  if (await page.locator('.mobile-home').isVisible()) {
    const tickets = page.getByRole('navigation', { name: '车票页码' });
    const blank = tickets.getByRole('button', { name: /空白车票/ });
    await blank.click();
    await waitForTicket(page, (await tickets.getByRole('button').count()) - 1);
  }
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await goToCreationStep(page, 3);
  await page.getByLabel('姓名', { exact: true }).fill(name);
  await page.getByLabel('年龄', { exact: true }).fill('30');
  await page.getByRole('radio', { name: '女性', exact: true }).check();
  await page.getByLabel('外貌', { exact: true }).fill('短发');
  await page.getByLabel('性格', { exact: true }).fill('沉稳');
  await page.getByRole('button', { name: /下一步/ }).click();
}
async function finishCreation(page: Page) {
  await page.getByRole('button', { name: '确认并创建存档' }).click();
  await expect(page.getByTestId('story-reader')).toBeVisible();
  if (await page.locator('.mobile-city-pill').isVisible()) {
    const diagnostic = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: '重试与变更详情' }) });
    await expect(diagnostic).toContainText('错误码：configuration');
    await diagnostic.getByRole('button', { name: '关闭资料界面' }).click();
  }
}

async function readSave(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const saveId = location.hash.slice('#game/'.length);
      return {
        state: await repo.load(saveId),
        draft: await repo.loadDraft(saveId),
      };
    } finally {
      repo.close();
    }
  });
}
test('六步完整创建、返回修改及刷新恢复，保存特殊同伴和开局偏好', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await begin(page, '林舟');
  const steps = page.getByRole('navigation', { name: '角色创建步骤' });
  await expect(steps.getByRole('button', { name: '职业与能力' })).toHaveAttribute('aria-current', 'step');
  const jobs = page.getByRole('group', { name: '选择职业' });
  await jobs.getByRole('button', { name: '学生与人生阶段' }).click();
  await expect(jobs.getByRole('radio')).toHaveCount(await page.locator('.mobile-creation').isVisible() ? 6 : 7);
  await expect(page.getByRole('group', { name: '开局天赋（可选）' }).getByRole('radio', { checked: true })).toHaveAccessibleName(/不选择天赋/);
  await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
  await page.getByRole('radio', { name: /^教师/ }).check();
  const teacherSkills = await page.getByLabel('个人技能与专长').inputValue();
  await page.getByRole('radio', { name: /^律师/ }).check();
  const lawyerSkills = await page.getByLabel('个人技能与专长').inputValue();
  expect(lawyerSkills).not.toBe(teacherSkills);
  await page.reload(); await openGameTools(page);
  await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
  await page.getByRole('radio', { name: /^教师/ }).check();
  await expect(page.getByLabel('个人技能与专长')).toHaveValue(teacherSkills);
  const skillDisclosure = page.locator('.creation-manual-skills > summary');
  if (await skillDisclosure.isVisible()) await skillDisclosure.click();
  await page.getByLabel('个人技能与专长').fill('我填写的技能\n沟通');
  await goToCreationStep(page, 3);
  const background = '已婚，有明确家庭经历，不应被覆盖。';
  await page.getByLabel('人物背景（可选）').fill(background);
  await goToCreationStep(page, 2);
  await expect(page.getByRole('group', { name: '初始城市' }).getByRole('radio')).toHaveCount(9);
  for (const city of ['上海', '哈尔滨', '广州', '重庆']) {
    await page.getByRole('radio', { name: new RegExp(city) }).check();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.creation.v2')!).background)).toBe(background);
  }
  await page.getByRole('button', { name: /下一步/ }).click();
  await page.reload(); await openGameTools(page);
  await expect(page.getByLabel('人物背景（可选）')).toHaveValue(background);
  await page.getByRole('button', { name: /下一步/ }).click();
  await expect(page.getByLabel('个人技能与专长')).toHaveValue('我填写的技能\n沟通');
  await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
  await page.getByRole('radio', { name: /^律师/ }).check();
  await expect(page.getByLabel('个人技能与专长')).toHaveValue('我填写的技能\n沟通');
  await page.getByRole('button', { name: /下一步/ }).click();
  await page.getByRole('button', { name: '新增同伴', exact: true }).click();
  for (const [label, value] of Object.entries({
    同伴姓名: '陈宁',
    '同伴年龄（可选）': '29',
    同伴身份: '记者',
    同伴外貌: '戴眼镜',
    同伴性格: '耐心',
    '同伴能力（一行一项）': '采访',
    同伴个人经历: '大学时期相识',
    与主角的关系: '多年朋友',
  }))
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole('button', { name: /下一步/ }).click();
  await showCreationReview(page);
  await expect(page.getByText('大学时期相识', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '修改主角' }).click();
  await expect(page.getByLabel('姓名', { exact: true })).toHaveValue('林舟');
  await page.getByRole('button', { name: '返回确认', exact: true }).click();
  await page.getByLabel('开局偏好（可选）').fill('从日常工作开始。');
  await finishCreation(page);
  await expect(page.getByRole('heading', { name: '故事，尚未落笔。' })).toBeVisible();
  await openGameTools(page);
  await expect(page.getByRole('button', { name: '继续未完成阶段', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '生成开局正文', exact: true })).toBeEnabled();
  const { state, draft } = await readSave(page);
  expect(state.economy.balances.CNY.cash).toBeNull();
  expect(state.economy.balances.CNY.onlineBalance).toBeNull();
  expect(state.items).toEqual({});
  expect(state.journal).toEqual([]);
  expect(state.npc.companion.kind).toBe('special');
  expect(state.npc.companion.background).toBe('大学时期相识');
  expect(draft.userInput).toBe('从日常工作开始。');
  expect(draft.story).toBeUndefined();
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible();
  const mobile = await page.locator('.mobile-city-pill').isVisible();
  const sidebar = mobile ? page.getByRole('dialog', { name: '此时此地' }) : page.getByRole('complementary', { name: '主角信息' });
  if (mobile) await page.getByRole('button', { name: '此时此地与主角状态' }).click();
  await expect(sidebar).toContainText('林舟');
  await expect(sidebar).toContainText('未确认');
  await expect(sidebar).not.toContainText('0.00 元');
  if (mobile) await sidebar.getByRole('button', { name: '人物档案', exact: true }).click();
  else await openProfile(page);
  const equipment = page.getByRole('dialog', { name: '人物档案', exact: true });
  await expect(equipment.getByText('主武器', { exact: true }).locator('..').getByRole('definition')).toHaveText('无');
  await page.keyboard.press('Escape');
  const workflow = await page.getByRole('region', { name: '四阶段工作流' }).boundingBox();
  const input = await page.getByLabel('你的行动').boundingBox();
  expect(workflow!.y).toBeLessThan(input!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // 仅测试环境推进到后续回合，并加入不可公开的内部变化。
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('heijinwangchao');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('saves', 'readwrite');
        const store = tx.objectStore('saves');
        const request = store.getAll();
        request.onsuccess = () => {
          const saved = request.result[0];
          // 此处人为建立已提交历史，必须同步建立正式时钟，清除两个仅限新档的初始化标记。
          delete saved.openingTimePending;
          delete saved.openingInitializationPending;
          saved.worldClock = '2015-07-08T14:02:00+08:00';
          saved.turnNumber = 2;
          saved.revision = 2;
          saved.journal = [1, 2].map((revision) => ({
            turnId: `test-turn-${revision}`,
            revision,
            story: {
              turnKind: 'regular',
              narrative: '隔离测试后续回合',
              summary: '',
              variableGuide: [],
            },
            relatedActorRefs: [],
          }));
          saved.npc.companion.identity = '后续内部身份不可见';
          saved.npc.companion.relationshipText = '后续内部关系不可见';
          saved.npc.companion.background = '后续内部背景不可见';
          saved.npc.companion.affinity = 90;
          store.put(saved);
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  });
  await page.reload(); await openGameTools(page);
  await openWorldArchive(page);
  await page
    .getByRole('complementary', { name: '世界资料' })
    .getByRole('button', { name: /NPC/ })
    .click();
  const companionPanel = page.getByRole('dialog', { name: 'NPC', exact: true });
  await companionPanel.getByRole('button', { name: '查看人物：陈宁', exact: true }).click();
  for (const fact of [
    '创角原始设定',
    '记者',
    '多年朋友',
    '戴眼镜',
    '耐心',
    '采访',
    '大学时期相识',
    '尚未确认',
  ])
    await expect(companionPanel).toContainText(fact);
  await expect(companionPanel).toContainText('后续内部背景不可见');
  await expect(companionPanel.locator('.detail').filter({ hasText: '关系倾向' })).not.toContainText(
    '90',
  );
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
test('自定义职业、跳过同伴，多存档选择切换与确认删除', async ({ page }) => {
  await seed(page);
  await begin(page, '自定义角色');
  const customTab = page.getByRole('navigation', { name: '职业方向' }).getByRole('button', { name: /自由选择/ });
  if (await customTab.isVisible()) await customTab.click();
  else await page.getByRole('radio', { name: '自由选择', exact: true }).check();
  await page.getByLabel('职业名称', { exact: true }).fill('独立策展人');
  await page.getByRole('button', { name: /下一步/ }).click();
  await page.getByRole('button', { name: '跳过同伴，继续' }).click();
  await finishCreation(page);
  const { state } = await readSave(page);
  expect(state.protagonist.name).toBe('自定义角色');
  expect(state.protagonist.profession).toBe('独立策展人');
  expect(state.npc.companion).toBeUndefined();
  await goHome(page);
  const mobile = await page.locator('.mobile-home').isVisible();
  const cards = page.locator(mobile ? '.mh-ticket:not(.blank)' : '.save-card');
  await expect(cards).toHaveCount(2);
  async function actionsFor(title: string) {
    if (!mobile) return cards.filter({ hasText: title });
    await expect(page.getByRole('article', { name: title })).toHaveCount(1);
    const index = await cards.evaluateAll((rows, name) => rows.findIndex(row => row.getAttribute('aria-label')?.includes(name)), title);
    expect(index).toBeGreaterThanOrEqual(0);
    await page.getByRole('button', { name: new RegExp('^第 ' + (index + 1) + ' 张') }).click();
    await expect(cards.nth(index).locator('..')).toHaveAttribute('aria-current', 'true');
    return page.locator('.mobile-home');
  }
  const first = await actionsFor('界面测试存档（隔离）');
  await first.getByRole('button', { name: '选择', exact: true }).click();
  if (mobile) await first.getByRole('button', { name: /继续游戏/ }).click();
  else await openStoredSave(page, '界面测试存档（隔离）');
  await expect(page.getByText('这是隔离测试用正文。').first()).toBeVisible();
  await goHome(page);
  const target = await actionsFor('自定义角色');
  await target.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(cards).toHaveCount(2);
  await target.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('button', { name: '确认删除' }).click();
  await expect(cards).toHaveCount(1);
  await page.reload();
  await openLibrary(page);
  await expect(cards).toHaveCount(1);
  if (mobile) await expect(cards).toHaveAccessibleName(/界面测试存档（隔离）/);
  else await expect(cards).toContainText('界面测试存档（隔离）');
});
test('七面板一键打开、键盘关闭、全量资料只读且保留阅读位置', async ({ page }) => {
  await seed(page);
  await openStoredSave(page); await openGameTools(page);
  const reader = page.getByTestId('story-reader');
  await reader.evaluate((el) => {
    el.scrollTop = 500;
  });
  const position = await reader.evaluate((el) => el.scrollTop);
  const worldTab = page.getByRole('navigation', { name: '底部导航' }).getByRole('button', { name: '世界资料', exact: true });
  for (const title of ['NPC', '势力组织', '地图', '物品栏', '世界事件', '历史时间轴', '记忆']) {
    await openWorldArchive(page);
    const opener = page
      .getByRole('complementary', { name: '世界资料' })
      .getByRole('button', { name: new RegExp(title) });
    await opener.click();
    const modal = page.getByRole('dialog', { name: title, exact: true });
    await expect(modal).toBeVisible();
    await expect.poll(() => modal.evaluate(el => el.contains(document.activeElement))).toBe(true);
    if (title === 'NPC') {
      await page.getByLabel('搜索人物').fill('同事');
      await page.getByRole('button', { name: '查看人物：同事', exact: true }).click();
      await expect(modal).toContainText('内部关系判断不可见');
      await expect(modal).toContainText('在场人物内部身份不可见');
      await expect(modal.locator('.detail').filter({ hasText: '关系倾向' })).toContainText('30');
    }
    if (title === '世界事件') {
      await modal.getByText('旧版独立事件资料', { exact: false }).first().click();
      await modal.getByRole('button', { name: /公开会面/ }).first().click();
      await expect(modal).toContainText('2099');
      const back = modal.getByRole('button', { name: '返回事件列表', exact: true });
      if (await back.isVisible()) {
        // 在详情按钮卸载的同一轮 DOM 更新观察焦点，避免自动等待掩盖下一帧才恢复焦点的回归。
        const focusOnRemoval = await back.evaluateHandle(button => {
          const dialog = button.closest('dialog, [role=dialog]')!;
          const result = { inside: false };
          const observer = new MutationObserver(() => {
            if (button.isConnected) return;
            result.inside = dialog.contains(document.activeElement);
            observer.disconnect();
          });
          observer.observe(dialog, { childList: true, subtree: true });
          return result;
        });
        await back.press('Enter');
        expect(await focusOnRemoval.evaluate(result => result.inside)).toBe(true);
        await focusOnRemoval.dispose();
        await expect(modal.getByRole('button', { name: /公开会面/ }).first()).toBeFocused();
      }
      await expect(modal).toContainText('秘密计划不可见');
    }
    if (title === '历史时间轴')
      expect(await modal.getByRole('region', { name: '史料记录', exact: true }).getByRole('heading', { level: 3 }).allTextContents()).toEqual([
        '更早的公开事件',
        '公开会面',
      ]);
    if (title === '记忆') {
      await modal.getByRole('button', { name: '短期记忆', exact: true }).click();
      await expect(modal).toContainText('已知记忆：一次公开会面');
      for (const name of ['即时记忆', '短期记忆', '中期记忆', '长期记忆']) {
        await modal.getByRole('button', { name, exact: true }).click();
        await expect(modal.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
      }
    }
    await page.keyboard.press('Tab');
    expect(await modal.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    const returnTarget = await worldTab.isVisible() ? worldTab : opener;
    await expect(returnTarget).toBeFocused();
    expect(await reader.evaluate((el) => el.scrollTop)).toBe(position);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('四类设置可键盘操作、保存恢复，七项提示词与两个运行开关独立', { tag: '@core' }, async ({ page, baseURL }) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== new URL(baseURL!).origin) external.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await aiTab(page);
  // 还没有渠道：只显示添加入口，没有可填写的密钥或可点的测试按钮。
  await expect(page.getByRole('button', { name: '＋ 添加渠道', exact: true })).toBeVisible();
  await expect(page.getByLabel('API 密钥')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /测试回复/ })).toHaveCount(0);
  await settingsCategory(page, '正文与风格');
  // 叙事人称下拉 + 四个开关；剧情风格与正文篇幅各是单独的选项组。
  await settingsCategory(page, '提示词开关');
  await expect(page.locator('.settings-fields input[type=checkbox]')).toHaveCount(4);
  await settingsCategory(page, '正文与风格');
  await expect(page.getByRole('group', {name:'叙事人称'})).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: '剧情风格' })).toBeVisible();
  await expect(page.getByRole('group', { name: '正文篇幅' })).toBeVisible();
  await page.getByRole('group', { name: '叙事人称' }).getByRole('button', { name: '第一人称' }).click();
  await page.getByLabel('正文最低字数').fill('2000');
  await settingsCategory(page, '提示词开关');
  await page.getByLabel('防抢话 NoControl').uncheck();
  await page.getByRole('button', { name: '保存本地设置' }).click();
  await settingsCategory(page, '记忆');
  await expect(page.getByRole('button', { name: '记忆总结', exact: true })).toHaveCount(0);
  await page.getByLabel('即时记忆完整回合数').fill('0');
  await page.getByRole('button', { name: '保存记忆设置', exact: true }).click();
  await expect(page.getByText(/即时记忆完整回合数须为1～10000的正整数/)).toBeVisible();
  await page.getByLabel('即时记忆完整回合数').fill('12');
  await page.getByRole('button', { name: '保存记忆设置', exact: true }).click();
  await expect(page.getByText(/记忆设置已保存/)).toBeVisible();
  await settingsCategory(page, '生成阶段');
  await page.getByLabel('主角与现场', { exact: true }).uncheck();
  await expect(page.getByLabel('场外与网络', { exact: true })).toBeChecked();
  await page.getByRole('button', { name: '保存本地设置' }).click();
  await page.keyboard.press('Escape');
  await page.reload(); await openGameTools(page);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await settingsCategory(page, '正文与风格');
  await expect(page.getByRole('group', { name: '叙事人称' }).getByRole('button', { name: '第一人称' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('正文最低字数')).toHaveValue('2000');
  await settingsCategory(page, '提示词开关');
  await expect(page.getByLabel('防抢话 NoControl')).not.toBeChecked();
  await settingsCategory(page, '记忆');
  await expect(page.getByLabel('即时记忆完整回合数')).toHaveValue('12');
  await settingsCategory(page, '生成阶段');
  await expect(page.getByLabel('主角与现场', { exact: true })).not.toBeChecked();
  await expect(page.getByLabel('场外与网络', { exact: true })).toBeChecked();
  expect(external).toEqual([]);
});
