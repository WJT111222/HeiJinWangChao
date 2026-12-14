import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { test, expect } from './helpers/test';
import { loadGameReader } from './helpers/gameReader';
import { goToCreationStep, showCreationReview } from './helpers/creation';
import { defaultSettings, settingsKey } from '../src/ui/settings/model';
import { talentDefinitions } from '../src/domain/protagonist/talents';
import type { CustomTalent, CustomTalentFields } from '../src/domain/protagonist/customTalent';

const design: CustomTalentFields = {
  name: '见微知著',
  coreDomain: '商业谈判与人际洞察',
  mechanismName: '弦外之音',
  introduction:
    '谈判桌上，比起滴水不漏的说辞，你更留意一个停顿、一处改口，或是一张少了签名的单据。\n\n把细节与旧线索拼在一起，你往往能看见旁人忽略的转机。',
  mechanism: '当对方反复避开交货日期，你会想起港口即将封航的消息。与其急着压价，不如先试探分批交货的可能。',
  longTermImpact: '你会积累起一张由行业消息和人情往来织成的关系网。遇上谈不拢的生意，老搭档也愿意请你来听一听。',
  boundary: '判断依赖已经获得的线索。沉默也可能只是疲惫，推断仍需查证。',
};
const labels = {
  name: '天赋名称',
  coreDomain: '核心领域',
  mechanismName: '专属机制名称',
  introduction: '能力介绍',
  mechanism: '专属机制',
  longTermImpact: '长期影响',
  boundary: '能力边界',
};
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true });
const library = (page: Page) => dialog(page, '自定义天赋库');
const custom = (page: Page) => page.getByRole('radio', { name: '自定义天赋 · ' + design.name });
const selection = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('heijin.creation.v1')!));
const list = (page: Page): Promise<CustomTalent[]> =>
  page.evaluate(async () => (await import('/src/services/storage/talentLibrary.ts' as string)).talentLibrary.list());
async function start(page: Page, theme = 'night', items: CustomTalentFields[] = []) {
  const settings = defaultSettings();
  settings.display.appearance = theme === 'night' ? 'night' : 'day';
  await page.goto('/prompts/manifest.json');
  await page.evaluate(
    async ({ settings, settingsKey, items }) => {
      localStorage.setItem(settingsKey, JSON.stringify(settings));
      const { creationKey, newCreation } = await import('/src/ui/creation/model.ts' as string);
      const { talentLibrary } = await import('/src/services/storage/talentLibrary.ts' as string);
      const { createTalentId } = await import('/src/domain/protagonist/customTalent.ts' as string);
      for (const fields of items) await talentLibrary.save({ ...fields, id: createTalentId() });
      const form = newCreation();
      Object.assign(form, {
        step: 4,
        cityConfirmed: true,
        customProfession: '旧籍修复师',
        professionDescription: '修复旧籍，辨认手稿的年代。',
        skills: '装帧修复\n文献整理',
        skillsSource: 'manual',
        background: '在重庆的旧书街长大。',
      });
      form.person = {
        name: '林岚',
        age: '29',
        gender: '女性',
        appearance: '短发，常穿一件亚麻衬衣。',
        personality: '沉静，善于倾听。',
      };
      localStorage.setItem(creationKey, JSON.stringify(form));
    },
    { settings, settingsKey, items }
  );
  await page.goto('/#create');
  await page.waitForFunction(() => document.querySelector('.creation-page'));
  await expect(page.locator('.talent-picker')).toBeVisible();
}
async function shot(page: Page, info: TestInfo, state: string, target?: Locator) {
  const dir = process.env.TALENT_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const sheet = document.querySelector('dialog[open]');
    if (sheet) await Promise.allSettled(sheet.getAnimations().map(animation => animation.finished));
  });
  if (target)
    await target.evaluate((el) => {
      const container = el.closest<HTMLElement>('.creation-card,.modal-body,.ar-body');
      if (container) container.scrollTop += el.getBoundingClientRect().top - container.getBoundingClientRect().top - 12;
    });
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: resolve(dir, `${info.project.name}-${state}.png`),
    animations: 'disabled',
    scale: 'css',
  });
}
async function fill(root: Locator, fields: CustomTalentFields) {
  for (const key of Object.keys(labels) as (keyof CustomTalentFields)[])
    await root.getByRole('textbox', { name: labels[key], exact: true }).fill(fields[key]);
}
async function fits(page: Page) {
  expect(
    await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll<HTMLElement>(
          '.talent-picker,.talent-card,.talent-profile,dialog[open],dialog[open] .modal-body,.talent-workspace,.talent-collection,.talent-editor-foot,.creation-ticket-talent'
        ),
      ]
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.className, e.clientWidth, e.scrollWidth])
    )
  ).toEqual([]);
}

for (const theme of ['night', 'day'] as const)
  test(
    `手写自定义天赋、官方互斥、开局确认和只读档案 · ${theme}`,
    { tag: '@ui-webkit' },
    async ({ page, isMobile }, info) => {
      const calls: string[] = [];
      // 没有配置任何渠道，同时监测全页所有 POST，无需拦截 Vite 的模块加载。
      page.on('request', (request) => {
        if (request.method() === 'POST') calls.push(request.url());
      });
      await start(page, theme);
      await button(page, '新建天赋').click();
      const editor = dialog(page, '创作天赋');
      await fill(editor, design);
      if (isMobile) await button(editor, '天赋预览').click();
      await expect(editor.locator('.talent-proof')).toContainText(design.name);
      await editor.locator('summary').click();
      await fits(page);
      await shot(page, info, theme + '-preview');
      await button(editor, '保存到天赋库').click();
      await expect(library(page)).toContainText(design.name);
      await shot(page, info, theme + '-library');
      expect((await selection(page)).customTalent).toBeUndefined();
      await button(library(page), '选作开局天赋').click();
      await expect(custom(page)).toBeChecked();
      await page.getByRole('radio', { name: '天工奇才', exact: true }).check();
      expect((await selection(page)).customTalent).toBeUndefined();
      await custom(page).check();
      await button(page, '取消选择' + design.name).click();
      await expect(page.getByRole('radio', { name: /^不选择天赋/ })).toBeChecked();
      await custom(page).check();
      await page.reload();
      await expect(custom(page)).toBeChecked();
      await expect(page.locator('.talent-picker input:checked')).toHaveCount(1);
      const draft = await selection(page);
      expect(draft.customTalent).toMatchObject(design);
      expect(draft).not.toHaveProperty('talentId');
      await shot(page, info, theme + '-picker', page.locator('.talent-picker'));
      if (isMobile) await shot(page, info, theme + '-cards', page.locator('.talent-card.selected'));
      await goToCreationStep(page, 6);
      await showCreationReview(page);
      const profile = page.getByRole('region', { name: '开局天赋', exact: true });
      await expect(profile).toContainText(design.name);
      await expect(page.locator(isMobile ? '.creation-ticket-talent' : '.dz-talent')).toContainText(design.name);
      await profile.locator('summary').click();
      await shot(page, info, theme + '-review', profile);
      await button(page, '确认并创建存档').click();
      await expect(page.locator('.game-layout')).toBeVisible();
      // 重进正式存档，避开未配置渠道时开局自动显示的诊断弹窗。
      await loadGameReader(page, () => page.reload());
      await expect(page.locator('.game-layout')).toBeVisible();
      if (isMobile) await button(page.getByRole('navigation', { name: '底部导航' }), '人物').click();
      await button(page, '人物档案').click();
      await expect(profile).toBeVisible();
      await profile.locator('summary').click();
      for (const value of Object.values(design)) await expect(profile).toContainText(value);
      await expect(profile.locator('input,textarea,button,select')).toHaveCount(0);
      await fits(page);
      await shot(page, info, theme + '-profile', profile);
      expect(calls).toEqual([]);
    }
  );

test('天赋库复制、重命名、删除均不替换已选快照', { tag: '@ui-webkit' }, async ({ page }, info) => {
  await start(page, 'night', [design]);
  await custom(page).check();
  const before = await selection(page);
  const lib = library(page);
  await button(page, '自定义天赋库').click();
  await button(lib, '官方模板 8').click();
  await expect(button(lib, '编辑')).toHaveCount(0);
  await expect(button(lib, '删除')).toHaveCount(0);
  await button(lib, '复制为自定义天赋').click();
  const editor = dialog(page, '创作天赋');
  const title = editor.getByRole('textbox', { name: '天赋名称' });
  await expect(title).toHaveValue(talentDefinitions[0].name);
  await title.fill('江湖故人');
  await button(editor, '保存到天赋库').click();
  await expect(lib.getByRole('heading', { name: '江湖故人' })).toBeVisible();
  await button(lib, '复制').click();
  await title.fill('旧城来客');
  await button(editor, '保存到天赋库').click();
  await expect(lib.getByRole('heading', { name: '旧城来客' })).toBeVisible();
  expect(new Set((await list(page)).map((t) => t.id)).size).toBe(3);
  await lib.getByRole('button', { name: /见微知著/ }).click();
  await fits(page);
  await shot(page, info, 'library');
  await button(lib, '编辑').click();
  const edit = dialog(page, '编辑天赋');
  await edit.getByRole('textbox', { name: '天赋名称' }).fill('临场观察');
  await button(edit, '保存到天赋库').click();
  await expect(lib.getByRole('heading', { name: '临场观察' })).toBeVisible();
  await button(lib, '删除').click();
  await button(dialog(page, '删除天赋'), '确认删除').click();
  await expect(lib.getByRole('status')).toContainText('已从天赋库删除');
  await button(lib, '关闭天赋库').click();
  expect((await selection(page)).customTalent).toEqual(before.customTalent);
  await expect(custom(page)).toBeChecked();
  await expect(page.getByText(/本次创角保留/)).toBeVisible();
});

test('JSON 导入同标识不能静默覆盖，错误文件保留原件，导出完整定义', { tag: '@ui-webkit' }, async ({ page }) => {
  await start(page, 'day', [design]);
  const lib = library(page);
  await button(page, '自定义天赋库').click();
  const [original] = await list(page);
  const download = page.waitForEvent('download');
  await button(lib, '导出 JSON').click();
  const data = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(data).toEqual({ format: 'heijin-custom-talent', version: 1, talent: original });
  const file = lib.locator('input[type=file]');
  const upload = (record: unknown) =>
    file.setInputFiles({
      name: '天赋.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(record)),
    });
  await upload(data);
  await expect(lib.getByRole('status')).toContainText('已有相同天赋');
  await upload({ ...data, talent: { ...original, id: 'cyber_tyrant' } });
  await expect(lib.getByRole('alert')).toContainText('格式');
  await upload({ ...data, talent: { ...original, name: '另一份天赋' } });
  const conflict = dialog(page, '天赋标识冲突');
  await expect(conflict).toBeVisible();
  expect(await list(page)).toEqual([original]);
  await button(conflict, '另存副本').click();
  await expect(lib.getByRole('heading', { name: '另一份天赋' })).toBeVisible();
  const entries = await list(page);
  expect(entries).toHaveLength(2);
  expect(entries).toContainEqual(original);
  expect(entries.find((t) => t.name === '另一份天赋')?.id).not.toEqual(original.id);
});

test('小屏、横屏、键盘收窄与长篇多语内容预览', { tag: '@ui-webkit' }, async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page, 'day', [design]);
  await button(page, '自定义天赋库').click();
  await expect(library(page)).toContainText(design.name);
  await fits(page);
  await shot(page, info, 'small-library');
  await button(library(page), '编辑').click();
  const editor = dialog(page, '编辑天赋');
  const long = {
    ...design,
    name: '细读城市的纹理与无声的线索'.repeat(3),
    coreDomain: 'Observation'.repeat(10),
    introduction: design.introduction.repeat(14),
  };
  await fill(editor, long);
  await editor.getByRole('textbox', { name: '能力边界' }).focus();
  await page.setViewportSize({ width: 360, height: 390 });
  await editor.getByRole('textbox', { name: '能力边界' }).scrollIntoViewIfNeeded();
  await expect(button(editor, '保存到天赋库')).toBeInViewport();
  await fits(page);
  await shot(page, info, 'keyboard');
  await page.setViewportSize({ width: 844, height: 390 });
  await button(editor, '天赋预览').click();
  await expect(editor.locator('.talent-proof')).toContainText(long.name);
  await fits(page);
  await shot(page, info, 'landscape');
  await page.setViewportSize({ width: 320, height: 640 });
  await fits(page);
  await shot(page, info, 'small');
  await button(editor, '保存到天赋库').click();
  await expect(library(page)).toContainText(long.name);
  await fits(page);
  await button(library(page), '选作开局天赋').click();
  await expect(page.locator('.talent-card.selected')).toContainText(long.introduction);
  await fits(page);
});
