import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from './helpers/test';
import { clock, cmd, configure, mockSystemModel, stages, state } from './helpers/systemFlow';
import { waitForCommittedTurn } from './helpers/gameLayout';

const steps = ['玩法', '城市与世界', '主角', '职业与能力', '同伴', '确认与开局'];
for (const mode of ['exploration', 'adventure'] as const) {
  test(`六步创角：${mode} 回顾修改后提交原有资料并结算首回合`, { tag: '@core' }, async ({ page, isMobile }, info) => {
    const adventure = mode === 'adventure';
    const theme = adventure ? 'night' : 'day';
    const mock = await mockSystemModel(page, {
      narrative: () => '早上九点，林舟走过街口，驻足看向旧城的书店。',
      scene: () => [cmd('worldClock', clock(0)), cmd('worldClock', clock(1))],
    });
    await configure(page, theme);
    await page.getByRole('button', { name: /开始新游戏/ }).click();
    const next = page.getByRole('button', { name: /下一步/ });
    const card = page.locator('.creation-card');
    async function visit(step: number) {
      const heading = card.getByRole('heading', { level: 2, name: steps[step - 1], exact: true });
      await expect(heading).toBeVisible();
      await expect(card.locator('.eyebrow').first()).toHaveText(`STEP 0${step} / 06`);
      if (process.env.CREATION_SCREENSHOTS) {
        await heading.scrollIntoViewIfNeeded();
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(0, 0);
        await mkdir(process.env.CREATION_SCREENSHOTS, { recursive: true });
        await page.screenshot({ path: join(process.env.CREATION_SCREENSHOTS, `${info.project.name}-${theme}-0${step}.jpg`),
          quality: 82, scale: 'css', animations: 'disabled' });
      }
    }
    if (adventure) {
      await page.getByRole('radio', { name: /冒险模式/ }).check();
      await page.getByRole('radio', { name: '打卡签到系统', exact: true }).check();
    } else {
      await expect(page.getByRole('radio', { name: /探索模式/ })).toBeChecked();
      await expect(page.getByRole('radio', { name: '不绑定系统' })).toBeChecked();
    }
    await visit(1);
    await next.click();
    await page.getByRole('radio', { name: /杭州/ }).check();
    const blueprint = page.getByRole('textbox', { name: '城市世界观', exact: true });
    if (adventure) await blueprint.fill('运河两岸的老店在筹办夜市。');
    else await expect(blueprint).toHaveCount(0);
    await visit(2);
    await next.click();
    await page.getByLabel('姓名', { exact: true }).fill('林舟');
    await page.getByLabel('年龄', { exact: true }).fill('30');
    await page.getByRole('radio', { name: '女性', exact: true }).check();
    const background = page.getByLabel('人物背景（可选）', { exact: true });
    await background.fill('从旧城搬来，第一次独自开店。');
    await visit(3);
    await next.click();
    await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
    await page.getByRole('radio', { name: /^教师/ }).check();
    await visit(4);
    await next.click();
    await visit(5);
    await page.getByRole('button', { name: '跳过同伴，继续' }).click();
    const preference = page.getByLabel('开局偏好（可选）');
    await preference.fill('从清晨的街口开始。');
    await visit(6);
    const review = page.locator('.creation-review');
    for (const title of steps.slice(0, 5)) {
      if (isMobile) {
        const fold = review.locator('details.creation-review-fold').filter({ has: page.locator('summary').getByText(title, { exact: true }) });
        if (await fold.getAttribute('open') === null) await fold.locator(':scope > summary').click();
      }
      await review.getByRole('button', { name: '修改' + title, exact: true }).click();
      await expect(card.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
      if (title === '主角') {
        await expect(background).toHaveValue('从旧城搬来，第一次独自开店。');
        await background.fill('以前在旧城教书，如今住在运河边。');
      }
      await page.getByRole('button', { name: '返回确认', exact: true }).click();
      await expect(preference).toHaveValue('从清晨的街口开始。');
    }
    expect(mock.calls).toEqual([]);
    await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
    await waitForCommittedTurn(page, 1);
    const saved = await state(page);
    expect(saved).toMatchObject({ turnNumber: 1, openingCityId: 'hangzhou',
      playMode: { kind: mode }, protagonist: { name: '林舟', profession: '教师', background: '以前在旧城教书，如今住在运河边。' } });
    if (adventure) {
      expect(saved.system?.templateId).toBe('checkin');
      expect(saved.playMode).toMatchObject({ kind: 'adventure', cityWorldview: '运河两岸的老店在筹办夜市。' });
    } else expect(saved.system).toBeUndefined();
    expect(mock.calls).toEqual(stages);
  });
}
