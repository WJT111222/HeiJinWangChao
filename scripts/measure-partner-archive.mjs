/* global localStorage */
// Run against the local Vite dev server. Each device gets a fresh browser context.
import { chromium, devices, expect } from '@playwright/test';
import { env } from 'node:process';
import { performance } from 'node:perf_hooks';
import console from 'node:console';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function run(browser, mobile) {
  const device = mobile ? 'Pixel 7' : 'Desktop Chrome';
  const page = await browser.newPage({ baseURL: 'http://127.0.0.1:5174', ...devices[device] });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let start = performance.now();
  function measured(step) {
    const end = performance.now();
    console.log(device, step, Math.round(end - start), 'ms');
    start = end;
  }

  await page.goto('/prompts/manifest.json');
  const id = await page.evaluate(async theme => {
    const { settingsKey, defaultSettings } = await import('/src/ui/settings/model.ts');
    const settings = defaultSettings();
    settings.display.appearance = theme;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const now = new Date();
    localStorage.setItem('heijin.notices.hidden-on.v1', [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0')].join('-'));
    const { longPartnerArchive } = await import('/src/tests/fixtures/longPartnerArchive.ts');
    const { state } = longPartnerArchive();
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts');
    const repo = await SaveRepository.open();
    try { await repo.importBackup({ state }, (await repo.compareBackup({ state })).confirmation); }
    finally { repo.close(); }
    return state.saveId;
  }, mobile ? 'day' : 'night');
  measured('fixture');
  await page.goto('/#game/' + id);
  const ready = () => page.locator('article.story-entry.latest h2').filter({ hasText: '第 1001 回合' }).waitFor();
  await ready();
  measured('load');
  if (mobile) await button(page.getByRole('navigation', { name: '底部导航' }), '世界资料').click();
  await page.locator('[data-archive-panel="伴侣"]').click();
  const panel = page.locator('.partner-album');
  await expect(panel).toContainText('收拾诊室');
  measured('album');
  await button(panel, '共同记录').click();
  await expect(panel).toContainText('收到第300封回信');
  measured('shared');
  await button(panel, '伴侣日记').click();
  const rows = panel.locator('.diary-row');
  await expect(panel).toContainText('共 1000 篇');
  await expect(rows).toHaveCount(12);
  measured('list');
  await button(panel, '下一页').click();
  await expect(rows.first()).toHaveAttribute('value', 'PL_ARCHIVE_entry_987');
  measured('page');
  await rows.first().click();
  expect(await panel.locator('article[aria-label=日记原文]').textContent())
    .toBe('PL_ARCHIVE_start_987' + '手写纪念'.repeat(200) + 'PL_ARCHIVE_end_987');
  measured('read');
  await button(page.getByRole('dialog', { name: '伴侣档案' }), '关闭资料界面').click();
  const directory = page.getByRole('dialog', { name: '世界资料', exact: true });
  if (await directory.isVisible()) await button(directory, '关闭资料界面').click();
  await button(page, '设置').click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await button(settings, '变量管理').click();
  await button(settings.getByRole('navigation', { name: '变量分区' }), '伴侣').click();
  measured('manager');
  await button(settings, '编辑 正式关系').click();
  await settings.getByRole('combobox', { name: '变量值', exact: true }).selectOption('engaged');
  await button(settings, '加入待保存修改').click();
  await expect(settings.getByLabel('修改差异')).toContainText('engaged');
  measured('edit');
  await button(settings, '保存变量修改').click();
  await expect(settings.locator('p[role=status]').filter({ hasText: '已保存' })).toBeVisible();
  measured('save');
  await page.reload();
  await ready();
  measured('reload');
  const summary = await page.evaluate(async id => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts');
    const repo = await SaveRepository.open();
    try {
      const { pureLove } = await repo.load(id);
      const segment = pureLove.segments[pureLove.activeSegmentId];
      return [segment.status, pureLove.diaries.length, segment.keepsakes.length, segment.promises.length,
        segment.jointPlans.length, segment.timeline.length];
    } finally { repo.close(); }
  }, id);
  expect(summary).toEqual(['engaged', 1000, 300, 300, 300, 300]);
  expect(errors).toEqual([]);
  console.log(device, summary);
  await page.close();
}

const browser = await chromium.launch({ executablePath: env.CHROMIUM_PATH });
try {
  await run(browser, false);
  await run(browser, true);
} finally { await browser.close(); }
