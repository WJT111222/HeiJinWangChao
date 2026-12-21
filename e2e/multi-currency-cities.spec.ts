import { goToCreationStep } from './helpers/creation';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, shot, stages, state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

for (const [city, code, recommended, selected, region, query] of [
  ['香港', '810000', 'HKD', 'HKD', '特别行政区', '香港特别行政区'],
  ['澳门', '820000', 'MOP', 'USD', '特别行政区', '澳门特别行政区'],
  ['臺北市', '963000', 'TWD', 'TWD', '台湾 · 直辖市', '台北'],
  ['嘉義縣', '910010', 'TWD', 'USD', '台湾 · 县', '嘉义县'],
] as const) {
  test(`${city}自选开局、货币建议、明确设定优先与重读`, { tag: '@core' }, async ({ page, isMobile }, info) => {
    const theme = city === '香港' ? 'day' : 'night';
    await configure(page, theme, true);
    const amount = 125_000;
    const preference = selected === 'USD' ? '我的线上账户已有1250美元，保留美元。'
      : selected === 'TWD' ? '我的线上账户已有1250元当地货币。' : '我的线上账户已有1250港币。';
    const reply = await mockSystemModel(page, {
      narrative: () => `2026年11月8日上午九点，林舟来到${city}的住处。过了一分钟，他查看了自己的线上账户。${preference}`,
      scene: () => [cmd('worldClock', clock(1)), cmd('opening.initialState', {
        balances: [{ account: { currencyId: selected, kind: 'onlineBalance' }, amount }],
      })],
    });
    await page.getByRole('button', { name: /开始新游戏/ }).click();
    await page.getByRole('radio', { name: /冒险模式/ }).check();
    await goToCreationStep(page, 2);
    await expect(page.getByRole('group', { name: '初始城市' }).getByRole('radio')).toHaveCount(9);
    await page.getByRole('radio', { name: '自定义城市', exact: true }).check();
    const detail = page.getByRole('region', { name: '自定义城市' });
    if (isMobile && city === '澳门')
      await detail.getByRole('combobox', { name: '地区', exact: true }).selectOption(city);
    else await detail.getByRole('searchbox', { name: '搜索城市' }).fill(query);
    const option = detail.getByRole('button', { name: new RegExp('^' + city) });
    await expect(option).toContainText(region);
    await option.click();
    await expect(detail).toContainText(recommended);
    await expect(page.getByLabel('城市介绍（可选）')).toHaveValue('');
    await page.getByLabel('城市介绍（可选）').fill('玩家提供的起点描述。');
    await shot(page, info, theme, city + '-city-picker');
    await goToCreationStep(page, 6);
    await expect(page.locator('.creation-review, .creation-card').first()).toContainText(city);
    await page.getByLabel('开局偏好（可选）').fill(preference);
    await shot(page, info, theme, city + '-creation-review');
    await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
    await waitForCommittedTurn(page, 1);
    await expect(page.locator('.game-layout')).toHaveAttribute('data-city', 'custom');
    const saved = await state(page);
    expect(saved.openingCityId).toBe('cn-' + code);
    expect(saved.openingCityProfile).toEqual({ name: city, region, intro: '玩家提供的起点描述。' });
    expect(saved.economy.balances).toEqual({ [selected]: { onlineBalance: amount } });
    expect(reply.storyMessages[0]).toContain(recommended);
    expect(reply.storyMessages[0]).toContain(preference);
    expect(reply.calls).toEqual(stages);
    await page.reload();
    await waitForCommittedTurn(page, 1);
    expect(await state(page)).toEqual(saved);
  });
}
