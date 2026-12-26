import { readFileSync } from 'node:fs';
import { expect, test } from './helpers/test';

const rule = readFileSync('scripts/prompt-fragments/command-catalog.md', 'utf8').slice(0, -1);

for (const domain of ['protagonist', 'items', 'npc_ordinary', 'npc_special']) {
  test(`L002 ${domain} 初始化与更新分别编辑、导出、恢复默认`, async ({ page }) => {
    await page.route('https://**', route => route.abort());
    await page.goto('/');
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '提示词管理', exact: true }).click();
    const library = page.getByRole('region', { name: '模块库' });
    const group = library.locator(`[data-domain="${domain}"]`);
    const source = page.getByRole('region', { name: '模块原文' });
    const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
    const current = source.getByLabel('当前模块内容');
    const original = source.getByLabel('模块完整原文');
    const close = source.getByRole('button', { name: /返回列表/u });
    const overrides: Record<string, string> = {};
    const parts = [['init', /初始化规则$/u], ['update', /常规更新规则$/u]] as const;
    for (const [part, name] of parts) {
      const id = `variableGroups.${domain}.${part}`;
      const raw = readFileSync(`prompts/variableGroups/${domain}/${part}.md`, 'utf8');
      await group.getByRole('button', { name }).click();
      await expect(source).toContainText(id);
      await expect.poll(() => original.textContent()).toBe(raw);
      await expect(current).toHaveCount(0);
      await source.getByRole('button', { name: '编辑', exact: true }).click();
      const input = editor.getByRole('textbox', { name: '自定义提示词正文' });
      await expect(input).toHaveValue(raw);
      overrides[id] = raw.replace(rule, part === 'init' ? '玩家自定。' : '');
      await input.fill(overrides[id]);
      await editor.getByRole('button', { name: '保存修改' }).click();
      await expect.poll(() => current.textContent()).toBe(overrides[id]);
      await close.click();
    }

    await library.getByRole('button', { name: '提示词方案', exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'), library.getByRole('button', { name: '导出全部自定义', exact: true }).click(),
    ]);
    expect(JSON.parse(readFileSync(await download.path(), 'utf8'))).toEqual({ overrides });
    for (const [part, name] of parts) {
      const row = group.getByRole('button', { name });
      await row.click();
      await expect.poll(() => current.textContent()).toBe(overrides[`variableGroups.${domain}.${part}`]);
      await source.getByRole('button', { name: '恢复默认', exact: true }).click();
      await expect(current).toHaveCount(0);
      await expect.poll(() => original.textContent()).toBe(readFileSync(`prompts/variableGroups/${domain}/${part}.md`, 'utf8'));
      await close.click();
      await expect(row).toHaveAttribute('data-content-status', '官方默认');
    }
  });
}
