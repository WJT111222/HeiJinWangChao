import { readFileSync } from 'node:fs';
import { expect, test } from './helpers/test';

const rule = readFileSync('scripts/prompt-fragments/offscene.md', 'utf8').slice(0, -1);
const organizations = ['org_gang', 'org_government', 'org_civil', 'org_business'];
const domains = ['protagonist', 'items', 'economy', 'npc_ordinary', 'npc_special', ...organizations];
const cases = [
  ...domains.map(domain => ({ domain, part: 'offscreen' })),
  ...organizations.map(domain => ({ domain, part: 'init_world' })),
];

for (const { domain, part } of cases) {
  const id = `variableGroups.${domain}.${part.replace('_', '.')}`;
  test(`L001 ${id} 独立编辑、导出与恢复`, async ({ page }) => {
    await page.route('https://**', route => route.abort());
    await page.goto('/');
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '提示词管理', exact: true }).click();
    const library = page.getByRole('region', { name: '模块库' });
    async function open() {
      if (part === 'offscreen') {
        await library.locator(`[data-domain="${domain}"]`).getByRole('button', { name: /场外规则规则$/u }).click();
      } else {
        // The library's normal initialization button opens a different module.
        await library.getByRole('button', { name: '高级' }).click();
        const advanced = page.getByRole('region', { name: '高级', exact: true });
        await advanced.getByLabel('检查阶段').selectOption('world');
        const checkbox = advanced.getByRole('checkbox', { name: domain, exact: true });
        if (!await checkbox.isVisible()) await advanced.getByText(/本次预览的相关变量域/u).click();
        await checkbox.check();
        if (!await advanced.getByRole('region', { name: '回合模式差异' }).isVisible())
          await advanced.getByText('开局与普通回合的模块差异').click();
        await advanced.getByRole('button', { name: `读取 ${id} 原文` }).click();
      }
    }
    await open();
    const raw = readFileSync(`prompts/variableGroups/${domain}/${part}.md`, 'utf8');
    const custom = raw.replace(rule, part === 'offscreen' ? '自定义场外段落。' : '');
    const source = page.getByRole('region', { name: '模块原文' });
    const original = source.getByLabel('模块完整原文');
    const current = source.getByLabel('当前模块内容');
    await expect(source).toContainText(id);
    await expect.poll(() => original.textContent()).toBe(raw);
    await expect(current).toHaveCount(0);
    await source.getByRole('button', { name: '编辑', exact: true }).click();
    const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
    const input = editor.getByRole('textbox', { name: '自定义提示词正文' });
    await expect(input).toHaveValue(raw);
    await input.fill(custom);
    await editor.getByRole('button', { name: '保存修改' }).click();
    await expect.poll(() => current.textContent()).toBe(custom);
    await source.getByRole('button', { name: /返回列表/u }).click();
    await library.getByRole('button', { name: '提示词方案', exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'), library.getByRole('button', { name: '导出全部自定义', exact: true }).click(),
    ]);
    expect(JSON.parse(readFileSync(await download.path(), 'utf8'))).toEqual({ overrides: { [id]: custom } });
    await library.getByRole('button', { name: '提示词方案', exact: true }).click();
    await open();
    await expect.poll(() => current.textContent()).toBe(custom);
    await source.getByRole('button', { name: '恢复默认', exact: true }).click();
    await expect(current).toHaveCount(0);
    await expect.poll(() => original.textContent()).toBe(raw);
  });
}
