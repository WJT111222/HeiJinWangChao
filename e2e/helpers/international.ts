import { expect, type Page } from '@playwright/test';

export const countrySearch = (page: Page) => page.getByRole('searchbox', { name: '搜索国家或地区' });
export const citySearch = (page: Page) => page.getByRole('searchbox', { name: '搜索城市或聚落' });
export const travelFile = (page: Page) => page.getByRole('region', { name: '城市行旅档案' });

export async function openInternational(page: Page) {
  const international = page.getByRole('button', { name: '国际开局', exact: true });
  await international.click();
  await expect(international).toHaveAttribute('aria-pressed', 'true');
}

export async function selectCountry(page: Page, country: string) {
  await countrySearch(page).fill(country);
  await page.locator(`button[data-country="${country}"]`).click();
  await expect(citySearch(page)).toBeVisible();
}

/** 从国家目录进入待确认档案。定位使用稳定身份，不按同名城市在列表中的顺序选择。 */
export async function searchCity(page: Page, country: string, query: string, id: string) {
  await selectCountry(page, country);
  await citySearch(page).fill(query);
  await page.locator(`button[data-city-id="${id}"]`).click();
  await expect(travelFile(page)).toHaveAttribute('data-selected-city', id);
}

export async function confirmCity(page: Page) {
  await page.getByRole('button', { name: '确认起点', exact: true }).click();
  await expect(travelFile(page).getByRole('status')).toContainText('起点已确认');
  await expect(page.getByLabel('城市介绍（可选）')).toBeVisible();
}
