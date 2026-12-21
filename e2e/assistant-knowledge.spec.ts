import { expect, test } from './helpers/test';

test('游戏启动不取助手资料，目录按需加载，缺片仍能创角', async ({ page }) => {
  const reads: string[] = [];
  let offline = false;
  await page.route('**/assistant-knowledge/*', async route => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
    reads.push(name);
    if (offline) await route.fulfill({ status: 404 });
    else await route.continue();
  });
  await page.goto('/');
  const start = page.getByRole('button', { name: /开始新游戏/ });
  await expect(start).toBeVisible();
  expect(reads).toEqual([]);
  // Phase 1 exposes a library without adding controls or hooks to the game.
  const client = await page.evaluateHandle(async () => {
    const path = '/src/assistant/library.ts';
    const module: typeof import('../src/assistant/library') = await import(path);
    return module.createLibrary();
  });
  expect(reads).toEqual([]);
  const result = await client.evaluate(api => api.search('/economy/balances/JPY/cash'));
  expect(result?.hits[0].id).toBe('variable:/economy/balances/*/cash');
  expect(reads).toEqual(['catalog.json']);
  const detail = await client.evaluate((api, id) => api.read(id), result!.hits[0].id);
  expect(detail?.detail.title).toContain('现金');
  expect(reads).toHaveLength(2);
  const geography = await client.evaluate(api => api.search('feature:internationalOpening'));
  expect(geography?.hits[0].id).toBe('feature:internationalOpening');
  expect(reads).toHaveLength(2);
  const source = await client.evaluate(api => api.read('feature:internationalOpening'));
  expect(source?.detail.sources).toContain('src/domain/openingCity.ts#openingCityScope');
  expect(source).toMatchObject({ version: geography!.version, buildId: geography!.buildId, revision: geography!.revision });
  expect(await client.evaluate(api => api.discover())).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'worldbook_list' }), expect.objectContaining({ id: 'knowledge_search' }),
  ]));
  expect(reads).toHaveLength(3);
  offline = true;
  expect(await client.evaluate(api => api.read('feature:diary'))).toBeUndefined();
  expect(await client.evaluate(api => api.read('variable:/economy/balances/*/cash'))).toEqual(detail);
  expect(reads).toHaveLength(4);
  await start.click();
  await expect(page.getByRole('heading', { name: '玩法', exact: true, level: 2 })).toBeVisible();
  expect(reads).toHaveLength(4);
});
