import { expect, test } from './helpers/test';
import { paintedContrast } from './helpers/readabilityContrast';
import { configure, shot } from './helpers/systemFlow';

for (const theme of ['night', 'day'] as const) {
  test(`创角系统选择保持信号色和可读性 · ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await configure(page, theme);
    await page.getByRole('button', { name: /开始新游戏/ }).click();

    const panel = page.getByRole('group', { name: '系统（可选）', exact: true });
    const noSystem = panel.getByRole('radio', { name: '不绑定系统', exact: true });
    const faction = panel.getByRole('radio', { name: '黑道养成系统', exact: true });
    const checkin = panel.getByRole('radio', { name: '打卡签到系统', exact: true });
    await expect(noSystem).toBeChecked();
    await expect(panel).toHaveCSS('color-scheme', 'dark');
    await expect(panel).toHaveCSS('background-color', theme === 'day'
      ? 'rgba(13, 23, 30, 0.94)'
      : 'rgba(9, 17, 24, 0.91)');

    await faction.check();
    await expect(faction).toBeChecked();
    await expect(checkin).not.toBeChecked();
    await expect(panel).toHaveCSS('--signal-rgb', '224, 179, 84');

    const ratios: Record<string, number> = {};
    for (const text of ['系统（可选）', '黑道养成系统', '打卡签到系统', '不绑定系统', '编辑系统设定']) {
      const paint = await paintedContrast(page, panel.getByText(text, { exact: true }));
      ratios[text] = paint.ratio;
      expect(paint.ratio, `${text}的最小文字对比度`).toBeGreaterThanOrEqual(4.5);
    }
    await info.attach('文字对比度', { body: JSON.stringify(ratios), contentType: 'application/json' });
    await shot(page, info, theme, 'creation-system', panel);

    await panel.getByText('编辑系统设定', { exact: true }).click();
    const name = panel.getByRole('textbox', { name: '系统名称', exact: true });
    await name.fill('社区联络系统');
    await expect(name).toHaveValue('社区联络系统');
    await noSystem.check();
    await expect(noSystem).toBeChecked();
    await expect(name).toHaveCount(0);
    await checkin.check();
    await expect(checkin).toBeChecked();
    await expect(panel).toHaveCSS('--signal-rgb', '63, 209, 165');
  });
}
