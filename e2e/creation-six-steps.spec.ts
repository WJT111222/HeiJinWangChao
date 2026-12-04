import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from './helpers/test';
import { clock, cmd, configure, mockSystemModel, stages, state } from './helpers/systemFlow';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { openArchive } from './helpers/mobileArchives';

const steps = ['玩法', '城市与世界', '主角', '职业与能力', '同伴', '确认与开局'];
for (const mode of ['exploration', 'adventure'] as const) {
  test(`六步创角：${mode} 回顾修改后提交原有资料并结算首回合`, { tag: '@core' }, async ({ page, isMobile }, info) => {
    const adventure = mode === 'adventure';
    const theme = adventure ? 'night' : 'day';
    const mock = await mockSystemModel(page, {
      narrative: () => '早上九点，林舟走过街口，驻足看向旧城的书店。',
      entities: () => adventure ? [] : [cmd('organizations[opening-family]', {
        kind: 'civil', name: '李系', description: '主角的家族', protagonistRelation: '家庭成员',
        relationHistory: [], keyNpcIds: [], currentTaskIds: [], activities: [],
        departments: [{ id: 'family-office', name: '族务', duty: '联络家族' }],
      })],
      scene: () => [cmd('worldClock', clock(0)), cmd('worldClock', clock(1)),
        ...(adventure ? [] : [cmd('organizations[opening-family].protagonistRelation', {
          relation: '家庭成员', reason: '长辈认可', faction: {
            action: 'bind', position: '管事', departmentId: 'family-office', bondText: '经长辈引荐',
          },
        })])],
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
    const factionName = page.getByLabel('势力名称', { exact: true });
    const factionPosition = page.getByLabel('在其中的身份', { exact: true });
    if (!adventure) {
      await factionName.fill('李系');
      await factionPosition.fill('家族子弟');
    }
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
      if (title === '主角' && !adventure) await expect(review.getByText('李系 · 家族子弟', { exact: true })).toBeVisible();
      await review.getByRole('button', { name: '修改' + title, exact: true }).click();
      await expect(card.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
      if (title === '主角') {
        await expect(background).toHaveValue('从旧城搬来，第一次独自开店。');
        await background.fill('以前在旧城教书，如今住在运河边。');
        if (!adventure) {
          await expect(factionName).toHaveValue('李系');
          await expect(factionPosition).toHaveValue('家族子弟');
        }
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
      expect(saved.protagonistFaction).toBeUndefined();
    } else {
      expect(saved.system).toBeUndefined();
      expect(saved.protagonistFaction).toMatchObject({
        organizationId: 'opening-family', position: '家族子弟', departmentId: 'family-office', bondText: '经长辈引荐',
      });
      expect(saved.organizations['opening-family']).toMatchObject({
        name: '李系', protagonistRelation: '家庭成员',
      });
      expect(Object.keys(saved.organizations)).toEqual(['opening-family']);
      expect(mock.storyMessages[0]).toContain('OPENING_FACTION');
      expect(mock.storyMessages[0]).toContain('家族子弟');
      const faction = await openArchive(page, '我的势力');
      await expect(faction.getByRole('button', { name: '李系', exact: true })).toBeVisible();
      await expect(faction.getByText('我的身份：家族子弟 · 族务', { exact: true })).toBeVisible();
    }
    expect(mock.calls).toEqual(stages);
  });
}
