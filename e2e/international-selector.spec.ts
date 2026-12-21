import type { Locator, Page } from '@playwright/test';
import { goToCreationStep } from './helpers/creation';
import { citySearch, confirmCity, countrySearch, openInternational, searchCity, selectCountry, travelFile } from './helpers/international';
import { beginCityChoice } from './helpers/internationalCreation';
import { configure } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, id: number) => page.locator(`button[data-city-id="geo-gn-${id}"]`);
const intro = (page: Page) => page.getByLabel('城市介绍（可选）');
const draft = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('heijin.creation.v2')!));

async function inspect(page: Page, name: string, focus: Locator) {
  await expect(focus).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (!process.env.GLOBAL_UI_SHOTS || test.info().repeatEachIndex) return;
  await focus.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.evaluate(() => document.fonts.ready);
  const path = [process.env.GLOBAL_UI_SHOTS, test.info().project.name + '-' + name + '.png'].join('/');
  await page.screenshot({ path, animations: 'disabled', scale: 'css' });
}

async function start(page: Page) {
  await page.goto('/');
  await beginCityChoice(page);
  await expect(button(page, '中国开局')).toHaveAttribute('aria-pressed', 'true');
}

// GeoNames 3.0.2 快照。不以显示名反推行政区，SG 在本版没有可连接的一级行政区。
const examples = [
  ['JP', '東京', 1850147, 'Tokyo', 'Asia/Tokyo'],
  ['SG', '新加坡', 1880252, 'Singapore', 'Asia/Singapore'],
  ['GB', '伦敦', 2643743, 'London', 'Europe/London'],
  ['FR', 'Paris', 2988507, 'Paris', 'Europe/Paris'],
  ['US', 'Big Apple', 5128581, 'New York City', 'America/New_York'],
  ['US', '洛杉磯', 5368361, 'Los Angeles', 'America/Los_Angeles'],
  ['BR', 'sao paulo', 3448439, 'São Paulo', 'America/Sao_Paulo'],
  ['AU', '雪梨', 2147714, 'Sydney', 'Australia/Sydney'],
  ['EG', 'القاهرة', 360630, 'Cairo', 'Africa/Cairo'],
  ['IN', 'New Delhi', 1261481, 'New Delhi', 'Asia/Kolkata'],
  ['NP', '加德滿都', 1283240, 'Kathmandu', 'Asia/Kathmandu'],
  ['KW', '科威特市', 285787, 'Kuwait City', 'Asia/Kuwait'],
  ['BT', '廷布', 1252416, 'Thimphu', 'Asia/Thimphu'],
  ['PH', 'Pamayanang University', 8610419,
    'Pamayanang University of Philippines Employment Housing Cooperative Subdivision', 'Asia/Manila'],
] as const;

for (const [country, query, number, name, timeZone] of examples) {
  test(`国际目录 · ${country} · ${name} 真实选城并保存身份 @ui-webkit`, async ({ page }) => {
    const id = 'geo-gn-' + number;
    await start(page);
    await openInternational(page);
    await searchCity(page, country, query, id);
    const file = travelFile(page);
    await expect(file.locator('.journey-name')).toHaveText(name);
    await expect(file).toContainText(timeZone);
    await expect(file).toContainText('V3.0');
    await expect(file).toContainText('开局时间确定后确认');
    await confirmCity(page);
    await inspect(page, 'city-' + number, file.locator('.journey-name'));
    await goToCreationStep(page, 3);
    const form = await draft(page);
    expect(form).toMatchObject({ city: 'custom', cityConfirmed: true, clockMode: 'local', openingTimePending: true,
      customCity: { id, name, geography: { source: 'geonames', country: { code: country }, timeZone,
        coordinates: { latitude: expect.any(Number), longitude: expect.any(Number) } } } });
    expect(form.customCity.geography).not.toHaveProperty('currencySuggestion');
    expect(form.customCity).not.toHaveProperty('aliases');
    if (country === 'SG') {
      expect(form.customCity.geography).not.toHaveProperty('admin1');
      expect(form.customCity.region).toBe('Singapore');
    }
  });
}

test('切换地域、返回、刷新和重进保留独立介绍，只有主动补全才发送一次请求 @core @ui-webkit', async ({ page }) => {
  const generated = '车站两侧有相连的商场和商店街，早晚通勤车经过，远处的住宅区渐渐安静下来。';
  const requests: { model: string; stream: boolean; max_tokens: number; messages: { content: string }[] }[] = [];
  await page.exposeFunction('mockCityIntro', (raw: string) => {
    requests.push(JSON.parse(raw));
    return generated;
  });
  await page.addInitScript(() => {
    const native = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.origin === location.origin) return native(input, init);
      if (url.origin !== 'https://system-flow.mock.invalid') throw Error('不允许外部请求');
      if (init?.method === 'GET' && url.pathname.endsWith('/models')) return Response.json({ data: [] });
      const content = await Reflect.get(window, 'mockCityIntro')(String(init?.body));
      return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    };
  });
  const files: string[] = [];
  page.on('request', req => { if (new URL(req.url()).pathname.startsWith('/geography/')) files.push(req.url()); });
  await configure(page, 'day');
  await beginCityChoice(page, 'pureLove');
  await expect(page.locator('.city-card')).toHaveCount(9);
  await inspect(page, 'day-china', button(page, '中国开局'));
  await page.getByRole('radio', { name: '自定义城市', exact: true }).check();
  const detail = page.getByRole('region', { name: '自定义城市' });
  for (const [name, code] of [['香港', '810000'], ['澳门', '820000'], ['臺北市', '963000'], ['苏州', '320500']]) {
    if (name !== '香港') await detail.getByRole('button', { name: '更换城市' }).click();
    await detail.getByRole('searchbox', { name: '搜索城市' }).fill(name);
    await detail.getByRole('button', { name: new RegExp('^' + name) }).click();
    await expect(detail.locator('.creation-city-chosen')).toContainText('区划 ' + code);
    expect((await draft(page)).customCity).toMatchObject({ id: 'cn-' + code, name });
  }
  await intro(page).fill('江南水巷。');
  await inspect(page, 'day-suzhou', detail.locator('.creation-city-chosen'));
  expect(files).toHaveLength(0);
  await openInternational(page);
  await inspect(page, 'day-directory', countrySearch(page));
  await selectCountry(page, 'JP');
  await button(page, '一级行政区').click();
  await page.getByRole('searchbox', { name: '搜索一级行政区' }).fill('Tokyo');
  const tokyo = page.locator('button[data-division="40"]');
  await expect(tokyo).toContainText('Tokyo');
  await inspect(page, 'day-division', tokyo);
  await tokyo.click();
  await citySearch(page).fill('东京');
  await inspect(page, 'day-results', row(page, 1850147));
  await row(page, 1850147).click();
  await confirmCity(page);
  await expect(intro(page)).toHaveValue('');
  await expect(travelFile(page)).toHaveAttribute('data-seed', '1801910292');
  expect(files.length).toBeGreaterThan(0);
  expect(requests).toEqual([]);
  const budget = await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.ai.v1')!).channels[0].parameters.maxOutputTokens);
  await button(page, 'AI补全城市介绍').click();
  await expect(intro(page)).toHaveValue(generated);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ model: 'story', stream: false, max_tokens: budget });
  const { messages } = requests[0];
  expect(messages).toHaveLength(2);
  expect(messages[0].content).toContain('开局城市介绍补全');
  expect(JSON.parse(messages[1].content)).toEqual({ cityName: 'Tokyo', cityRegion: 'Japan · Tokyo', cityIntro: '',
    foundation: { official: [expect.stringContaining('世界观｜V3.0'), expect.stringContaining('地下社会生态｜V3.0')], books: [] } });
  await inspect(page, 'day-tokyo', intro(page));
  await goToCreationStep(page, 3);
  await page.getByLabel('姓名', { exact: true }).fill('林舟');
  await goToCreationStep(page, 2);
  const explicit = page.getByRole('radio', { name: '现代中国 V2.0' });
  await explicit.check();
  await button(page, '中国开局').click();
  await expect(intro(page)).toHaveValue('江南水巷。');
  await page.reload();
  await expect(button(page, '中国开局')).toHaveAttribute('aria-pressed', 'true');
  await expect(detail.locator('.creation-city-chosen')).toContainText('苏州');
  await openInternational(page);
  await expect(intro(page)).toHaveValue(generated);
  await page.reload();
  await expect(button(page, '国际开局')).toHaveAttribute('aria-pressed', 'true');
  await expect(explicit).toBeChecked();
  await expect(travelFile(page)).toContainText('V2.0');
  await expect(intro(page)).toHaveValue(generated);
  await page.locator('.creation-page').getByRole('button', { name: /首页$/ }).click();
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(travelFile(page)).toHaveAttribute('data-selected-city', 'geo-gn-1850147');
  await expect(intro(page)).toHaveValue(generated);
  await button(page, '中国开局').click();
  await expect(intro(page)).toHaveValue('江南水巷。');
  expect(await draft(page)).toMatchObject({ person: { name: '林舟' }, relationshipMode: 'pureLove', officialEdition: 'v2' });
  expect(requests).toHaveLength(1);
});

test('跨地区同名、已发出的慢检索、目录失败和重试均不污染新选择 @ui-webkit', async ({ page }) => {
  await start(page);
  await page.route('**/geography/v1/catalog.bin', route => route.fulfill({ status: 503 }), { times: 1 });
  await openInternational(page);
  const retry = button(page, '重试');
  await inspect(page, 'directory-error', retry);
  await retry.click();
  await expect(page.locator('button[data-country]').first()).toBeVisible();
  await button(page, '跨地区搜城市').click();
  const search = citySearch(page);
  const pattern = '**/geography/v1/search-*.bin';
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(pattern, async route => {
    await gate;
    await route.continue();
  }, { times: 1 });
  const requested = page.waitForRequest(pattern);
  await search.fill('Tokyo');
  await requested;
  try {
    await search.fill('Paris');
    await expect(row(page, 2988507)).toContainText('France');
    await expect(row(page, 6942553)).toContainText('Canada');
  } finally { release(); }
  await inspect(page, 'paris', row(page, 2988507));
  await expect(row(page, 1850147)).toHaveCount(0);
  const rows = page.locator('button[data-city-id]');
  await expect(rows).toHaveCount(20);
  const ids = () => rows.evaluateAll(items => items.map(item => item.getAttribute('data-city-id')));
  const first = await ids();
  await button(page, '下一页').click();
  await expect(row(page, 6269531)).toBeVisible();
  await expect(rows).toHaveCount(20);
  expect(new Set([...first, ...await ids()]).size).toBe(40);
  await button(page, '上一页').click();
  await expect(row(page, 2988507)).toBeVisible();
  expect(await ids()).toEqual(first);
  await search.fill('zzzz-no-place-3456701');
  await expect(page.locator('.journey-status')).toContainText('没有找到匹配的城市');
  await expect(rows).toHaveCount(0);
  await expect(button(page, '手动填写城市')).toBeVisible();
  await search.fill('紐約');
  await row(page, 5128581).click();
  await confirmCity(page);
  await expect(travelFile(page)).toContainText('America/New_York');
});

test('不同州同名检索、选择后取消、移动端返回保留查询和已确认起点 @ui-webkit', async ({ page, isMobile }) => {
  await start(page);
  await openInternational(page);
  await selectCountry(page, 'US');
  await citySearch(page).fill('Springfield');
  await expect(row(page, 5440032)).toContainText('Colorado');
  await expect(row(page, 4173892)).toContainText('Florida');
  await inspect(page, 'springfield', row(page, 5440032));
  await row(page, 5440032).click();
  await confirmCity(page);
  await intro(page).fill('高原上的小镇。');
  if (isMobile) await button(page, '更换城市').click();
  await expect(citySearch(page)).toHaveValue('Springfield');
  await row(page, 4173892).click();
  await expect(travelFile(page)).toContainText('America/Chicago');
  await button(page, '取消选择').click();
  await expect(travelFile(page)).toHaveAttribute('data-selected-city', 'geo-gn-5440032');
  await expect(intro(page)).toHaveValue('高原上的小镇。');
  expect(await draft(page)).toMatchObject({ cityConfirmed: true, customCity: {
    id: 'geo-gn-5440032', geography: { admin1: { code: 'CO' }, timeZone: 'America/Denver' } } });
});

test('冒险模式取消换城时可恢复原城世界观或明确保留改稿 @ui-webkit', async ({ page, isMobile }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await page.getByRole('radio', { name: /冒险模式/ }).check();
  await page.getByRole('button', { name: /下一步/ }).click();
  await openInternational(page);
  await searchCity(page, 'US', 'Springfield', 'geo-gn-5440032');
  await confirmCity(page);
  const worldview = page.getByRole('textbox', { name: '城市世界观', exact: true });
  await worldview.fill('高原小镇的故事。');
  for (const choice of ['恢复原稿', '保留改稿']) {
    if (isMobile) await button(page, '更换城市').click();
    await row(page, 4173892).click();
    await worldview.fill('海湾小镇的故事。');
    if (choice === '保留改稿') await page.reload();
    await button(page, '取消选择').click();
    await button(page, choice).click();
    await expect(travelFile(page)).toHaveAttribute('data-selected-city', 'geo-gn-5440032');
    const content = choice === '保留改稿' ? '海湾小镇的故事。' : '高原小镇的故事。';
    await expect(worldview).toHaveValue(content);
    expect(await draft(page)).toMatchObject({ cityConfirmed: true, cityWorldview: content });
  }
});

test('手填同名地点只在时区确认后获得独立身份，刷新和修改后保留 UUID @ui-webkit', async ({ page, isMobile }) => {
  await start(page);
  await openInternational(page);
  await searchCity(page, 'US', 'New York City', 'geo-gn-5128581');
  await confirmCity(page);
  if (isMobile) await button(page, '更换城市').click();
  await button(page, '手动填写城市').click();
  const country = page.getByLabel('国家或地区', { exact: true });
  await expect(country).toHaveValue('US');
  await expect(country.locator('option[value=AQ]')).toHaveCount(1);
  const division = page.getByLabel('一级行政区（可选）');
  await expect(division.locator('option[value=NY]')).toHaveCount(1);
  if (!isMobile) {
    await button(page, '返回上一级').click();
    await button(page, '手动填写城市').click();
    await expect(country).toHaveValue('');
    await expect(division).toHaveCount(0);
    await selectCountry(page, 'US');
    await button(page, '手动填写城市').click();
    await expect(country).toHaveValue('US');
  }
  await button(page, 'AI补全城市介绍').click();
  await expect(travelFile(page).getByRole('alert')).toHaveText('请先选择国家或地区，并填写城市或聚落名称。');
  await country.selectOption('US');
  await division.selectOption('NY');
  const name = page.getByLabel('城市或聚落名称', { exact: true });
  const zone = page.getByLabel(/IANA 时区/);
  await name.fill('New York City');
  await page.getByLabel(/当地名称/).fill('紐約市');
  await expect(zone).toHaveValue('');
  await button(page, '确认起点').click();
  await expect(page.getByRole('alert')).toContainText('填写并确认');
  await inspect(page, 'manual-empty', zone);
  await zone.fill('America/Unknown');
  await button(page, '确认起点').click();
  await expect(page.getByRole('alert')).toContainText('时区');
  await inspect(page, 'manual-error', zone);
  expect(JSON.stringify(await draft(page))).not.toContain('geo-local-');
  await page.reload();
  await expect(name).toHaveValue('New York City');
  await expect(zone).toHaveValue('America/Unknown');
  await zone.fill('America/New_York');
  await confirmCity(page);
  await expect(travelFile(page)).toContainText('紐約市');
  const manual = (await draft(page)).customCity;
  expect(manual.id).toMatch(/^geo-local-[a-f\d-]{36}$/);
  expect(manual.geography).not.toHaveProperty('coordinates');
  expect(manual.geography).toMatchObject({ source: 'manual', timeZone: 'America/New_York', country: { code: 'US' }, admin1: { code: 'NY' } });
  await intro(page).fill('码头旁的旧书店。');
  await button(page, '修改时区').click();
  await zone.fill('US/Eastern');
  await confirmCity(page);
  expect((await draft(page)).customCity).toMatchObject({ id: manual.id, geography: { timeZone: 'US/Eastern' } });
  await page.reload();
  await expect(travelFile(page)).toHaveAttribute('data-selected-city', manual.id);
  await expect(intro(page)).toHaveValue('码头旁的旧书店。');
  await inspect(page, 'manual-corrected', travelFile(page).locator('.journey-name'));
});

test('按洲过滤、上一级恢复列表位置，缩短视口后仍能点击搜索结果与确认 @ui-webkit', async ({ page, isMobile }) => {
  await start(page);
  await openInternational(page);
  await button(page, '亚洲').click();
  await expect(button(page, '亚洲')).toHaveAttribute('aria-pressed', 'true');
  const countries = page.locator('button[data-country]');
  await expect(countries).toHaveCount(20);
  const list = page.locator('.journey-results');
  const selected = countries.last();
  await selected.scrollIntoViewIfNeeded();
  const offset = await list.evaluate(el => el.scrollTop);
  expect(offset).toBeGreaterThan(0);
  const code = await selected.getAttribute('data-country');
  await selected.click();
  await expect(citySearch(page)).toBeVisible();
  await button(page, '返回上一级').click();
  await expect(button(page, '亚洲')).toHaveAttribute('aria-pressed', 'true');
  await expect(countries).toHaveCount(20);
  await expect(selected).toHaveAttribute('data-country', code!);
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(offset);
  await button(page, '跨地区搜城市').click();
  const search = citySearch(page);
  const viewport = page.viewportSize()!;
  await search.focus();
  if (isMobile) await page.setViewportSize({ width: 320, height: 340 });
  await search.fill('東京');
  await expect(search).toBeFocused();
  await inspect(page, 'keyboard-search', search);
  await inspect(page, 'keyboard-results', row(page, 1850147));
  await row(page, 1850147).click();
  await inspect(page, 'keyboard-confirm', button(page, '确认起点'));
  await confirmCity(page);
  await expect(travelFile(page)).toHaveAttribute('data-selected-city', 'geo-gn-1850147');
  if (isMobile) await page.setViewportSize(viewport);
  await goToCreationStep(page, 3);
});
