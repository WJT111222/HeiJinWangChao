import { openSettings, workflowTrigger } from './helpers/gameLayout';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect, test } from './helpers/test';
import { openStoredSave } from './helpers/home';
import { seedNightSeal, nightSealStored } from './helpers/nightSeal';
import { setAppearance } from './helpers/dayReadability';
import { paintedContrast } from './helpers/readabilityContrast';
import type { Page } from '@playwright/test';

const directory = 'docs/main-screen-city-night/screenshots';
async function enter(page: Page) {
  await seedNightSeal(page);
  await openStoredSave(page, '沈砚 · 重庆');
  await expect(page.getByTestId('story-reader')).toBeVisible();
}
async function changeScene(page: Page, values: { city?: string | null; place?: string; time?: string; weather?: string; long?: boolean; legacy?: boolean; title?: string }) {
  await page.evaluate(async values => {
    const op = indexedDB.open('heijinwangchao');
    const db = await new Promise<IDBDatabase>((resolve,reject) => { op.onsuccess=()=>resolve(op.result);op.onerror=()=>reject(op.error); });
    await new Promise<void>((resolve,reject) => {
      const tx=db.transaction('saves','readwrite'),store=tx.objectStore('saves'),get=store.get('save-a');
      get.onsuccess=()=>{
        const state=get.result;
        if(values.city!==undefined)state.openingCityId=values.city;
        if(values.legacy)delete state.openingCityId;
        if(values.title)state.title=values.title;
        if(values.place){state.locations.shanghai={id:'shanghai',name:'上海',parentId:'china'};state.locations.china={id:'china',name:'中国'};state.locations.shop={id:'shop',name:'北京东路通宵便利店',parentId:'shanghai'};state.protagonist.locationId='shop';Object.values(state.npc).forEach((npc: unknown)=>{(npc as {onScene:boolean}).onScene=false;});}
        if(values.time)state.worldClock=values.time;
        if(values.weather)state.weatherText=values.weather;
        if(values.long){state.environmentText='店里只剩两桌客人，咖啡机的蒸汽声盖过了雨声。'.repeat(20);state.weatherText='阵雨、气温九摄氏度、江面起雾。'.repeat(20);}
        store.put(state);
      };
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
    });db.close();
  },values);
  const reader = page.getByTestId('story-reader');
  await page.evaluate(() => { window.location.hash = ''; });
  await expect(reader).toHaveCount(0);
  await page.evaluate(() => { window.location.hash = 'game/save-a'; });
  await expect(reader).toBeVisible();
}

async function persistLegacyCity(page: Page, turnId: string) {
  return page.evaluate(async (turnId) => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const state = await repo.load('save-a');
      await repo.save(state.saveId, state.revision, turnId, []);
      // Read the stored value without applying the legacy title inference again.
      const { records } = await repo.exportRaw(state.saveId);
      return records.saves[0].value.openingCityId;
    } finally {
      repo.close();
    }
  }, turnId);
}

test('UI-2：真实 React 双端截图、五视口对齐与 HTML 对照', async ({page},info)=>{
  test.skip(info.project.name!=='desktop'); test.setTimeout(90000);
  await mkdir(directory,{recursive:true}); await page.emulateMedia({reducedMotion:'reduce'});
  const external: string[]=[]; await page.route('https://**/*',route=>{external.push(route.request().url());return route.abort();});
  await enter(page);
  const measures=[];
  for(const [width,height] of [[1920,1080],[1440,900],[1280,800],[1100,800],[390,844]]){
    await page.setViewportSize({width,height});
    await page.getByTestId('story-reader').evaluate(e=>{e.scrollTop=0;});
    await expect(page.getByRole('button',{name:'发送',exact:true})).toBeInViewport({ratio:1});
    await expect(page.getByLabel('你的行动',{exact:true})).toBeInViewport({ratio:1});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight)).toBe(true);
    if(width>900){
      const reader=(await page.locator('.reader-heading').boundingBox())!, composer=(await page.locator('.composer-action-row').boundingBox())!;
      // The reader and composer share the margin and navigation gutter.
      const column = (await page.locator('.story-column').boundingBox())!;
      const margin = Math.max(28, (column.width - 1120) / 2);
      const gutter = await page.evaluate(() => matchMedia('(pointer: coarse)').matches ? 64 : 56);
      const widthWithNavigation = column.width - margin - Math.max(margin, gutter);
      expect(reader.x).toBeCloseTo(column.x + margin, 0);
      expect(composer.x).toBeCloseTo(reader.x, 0);
      expect(reader.width).toBeCloseTo(widthWithNavigation, 0);
      expect(composer.width).toBeCloseTo(widthWithNavigation, 0);
      expect(composer.width).toBeCloseTo(reader.width, 0);
      const shortcuts = page.getByRole('navigation', { name: '正文快捷导航', exact: true });
      await expect(shortcuts).toBeInViewport({ ratio: 1 });
      expect((await shortcuts.boundingBox())!.x).toBeGreaterThanOrEqual(reader.x + reader.width);
      // Match the reader width in whole CSS pixels across fractional sidebar tracks.
      expect(Math.round(reader.width)).toBeLessThanOrEqual(1120);
      await expect(page.locator('.bar')).toBeVisible();await expect(page.locator('.status-wear dd')).toHaveCount(7);
      measures.push({width,height,reader,composer});
    } else {
      await expect(page.locator('.bar')).toHaveCount(0);await expect(page.locator('.atmo')).toHaveAttribute('aria-hidden','true');
      await expect(page.getByRole('navigation',{name:'底部导航'})).toBeVisible();
    }
    await page.screenshot({path:`${directory}/react-${width}x${height}.png`});
    await page.getByTestId('story-reader').evaluate(e=>{e.scrollTop=e.scrollHeight;});
    await page.screenshot({path:`${directory}/react-actions-${width}x${height}.png`});
  }
  const reference=await page.context().newPage();
  for(const [width,height] of [[1920,1080],[1440,900],[1280,800],[1100,800]]){
    await reference.setViewportSize({width,height});await reference.emulateMedia({reducedMotion:'reduce'});
    await reference.goto('/docs/main-screen-city-night/heijin-main.html#city=cq&time=day&wx=rain');
    await reference.locator('#reader').evaluate(e=>{e.scrollTop=0;});
    await reference.screenshot({path:`${directory}/html-${width}x${height}.png`});
  }
  await reference.close();expect(external).toEqual([]);
  await writeFile('docs/main-screen-city-night/layout-measurements.json',JSON.stringify(measures,null,2)+'\n');
});

test('UI-2：城市贴图对齐输入区，紧凑布局只保留天气层', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  if (!isMobile) await page.setViewportSize({ width: 900, height: 800 });

  const column = page.locator('.story-column');
  const skyline = column.locator(':scope > .city-skyline');
  const frame = column.locator(':scope > .story-reader-frame');
  const reader = frame.getByTestId('story-reader');
  const composer = column.locator(':scope > .composer');
  const rain = page.locator('.atmo .wx-rain');
  await expect(rain).toHaveCSS('opacity', '0.22');
  await expect(skyline).toHaveCount(0);
  if (isMobile) return;

  await page.setViewportSize({ width: 901, height: 800 });
  const svg = skyline.locator('svg');
  await expect(svg).toHaveAttribute('preserveAspectRatio', 'xMidYMax meet');
  await expect(skyline).toHaveCSS('pointer-events', 'none');
  await expect(reader.locator('.city-skyline')).toHaveCount(0);
  await expect(frame.getByRole('navigation', { name: '正文快捷导航', exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', { name: '世界资料' })
    .getByRole('navigation', { name: '正文快捷导航', exact: true })).toHaveCount(0);

  async function measure() {
    const [clip, story, input] = await Promise.all([skyline.boundingBox(), reader.boundingBox(), composer.boundingBox()]);
    if (!clip || !story || !input) throw new Error('游戏正文、城市贴图或输入区不可见');
    expect(await frame.boundingBox()).toEqual(story);
    expect(clip.x).toBeCloseTo(story.x, 0);
    expect(clip.width).toBeCloseTo(story.width, 0);
    expect(clip.height).toBeCloseTo(Math.min(320, story.height), 0);
    expect(story.y + story.height).toBeCloseTo(input.y, 0);
    expect(clip.y + clip.height).toBeCloseTo(input.y, 0);
    return { clip, input };
  }

  await reader.evaluate(element => element.scrollTo(0, 0));
  await expect.poll(() => reader.evaluate(element => element.scrollTop)).toBe(0);
  const initial = await measure();
  await reader.evaluate(element => element.scrollTo(0, element.scrollHeight));
  await expect.poll(() => reader.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  expect(await measure()).toEqual(initial);

  // Reflow the actual textarea without generating a turn or changing the test save.
  await page.getByRole('textbox', { name: '你的行动', exact: true }).evaluate(element => {
    element.style.minHeight = '126px';
    element.style.maxHeight = 'none';
  });
  const resized = await measure();
  expect(resized.input.height).toBeGreaterThan(initial.input.height);
  expect(resized.input.y).toBeLessThan(initial.input.y);

  await page.setViewportSize({ width: 900, height: 800 });
  await expect(skyline).toHaveCount(0);
  await expect(rain).toHaveCSS('opacity', '0.22');
});

test('昼夜随分钟变化，阴天仍显示阴，日月贴合桌面输入区', async ({ page, isMobile }, info) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page);
  await changeScene(page, { time: '2026-11-12T06:30:00+08:00', weather: '阴伴小雨' });

  const game = page.locator('main.city-night');
  const horizon = () => game.evaluate(el => getComputedStyle(el).getPropertyValue('--sky-3').trim());
  const atmo = game.locator('.atmo');
  await expect(atmo).toHaveAttribute('data-wx', 'clear');
  await expect(atmo).toHaveAttribute('data-time', 'dawn');
  await expect(atmo.locator('.wx')).toHaveCount(0);
  await expect(atmo.locator('.wx-cloud')).toHaveCount(0);
  expect(await horizon()).toBe('rgb(176, 106, 72)');

  if (isMobile) {
    const weather = game.locator('.mobile-weather');
    await expect(weather).toHaveText('阴');
    await expect(weather).toHaveAttribute('aria-label', '天气：阴伴小雨');
    await expect(game.locator('.city-skyline, .city-orb, .stars')).toHaveCount(0);
  } else {
    const weather = game.getByRole('button', { name: '查看天气详情', exact: true });
    await expect(weather).toContainText('阴伴小雨');
    await expect(weather.locator('.seal')).toHaveText('阴');
  }

  const skyline = game.locator('.story-column > .city-skyline');
  const art = skyline.locator('.skyline-art');
  const input = game.locator('.story-column > .composer');
  async function orbit(name: 'sun' | 'moon') {
    const orb = art.locator(`.city-orb.${name}`);
    const [body, canvas, land, atmosphere, composer] = await Promise.all([
      orb.boundingBox(), art.boundingBox(), skyline.boundingBox(), atmo.boundingBox(), input.boundingBox(),
    ]);
    if (!body || !canvas || !land || !atmosphere || !composer) throw new Error('日月、贴图、天气层或输入区不可见');
    expect((body.x + body.width / 2 - canvas.x) / canvas.width).toBeCloseTo(.92, 2);
    expect(land.y + land.height).toBeCloseTo(composer.y, 0);
    expect(atmosphere.y + atmosphere.height).toBeCloseTo(composer.y, 0);
    await expect(art.locator(`.city-orb.${name} ~ .skyline-svg svg`)).toHaveAttribute('preserveAspectRatio', 'xMidYMax meet');
    return body.y;
  }

  const firstHorizon = await horizon();
  const dawnY = isMobile ? undefined : await orbit('sun');
  await changeScene(page, { time: '2026-11-12T06:31:00+08:00', weather: '晴' });
  await expect(atmo).toHaveAttribute('data-time', 'dawn');
  expect(await horizon()).not.toBe(firstHorizon);
  if (!isMobile) {
    expect(await orbit('sun')).toBeLessThan(dawnY!);
    await expect(skyline.locator('.stars')).toHaveCSS('opacity', '0');
  }

  await changeScene(page, { time: '2026-11-12T23:00:00+08:00', weather: '晴' });
  await expect(atmo).toHaveAttribute('data-time', 'late');
  if (isMobile) await expect(game.locator('.city-skyline, .city-orb, .stars')).toHaveCount(0);
  else {
    await orbit('moon');
    await expect(skyline.locator('.city-orb.sun')).toHaveCount(0);
    await expect(skyline.locator('.stars')).not.toHaveCSS('opacity', '0');
    await setAppearance(page, 'day');
    await expect(page.locator('html')).toHaveAttribute('data-appearance', 'day');
    const suggestions = game.locator('.action-options > p:first-child > span');
    await expect(suggestions).toHaveCSS('background-color', 'rgb(243, 245, 244)');
    const contrast = await paintedContrast(page, suggestions);
    await info.attach('suggestions-over-night-sky', { body: JSON.stringify(contrast), contentType: 'application/json' });
    expect(contrast.ratio).toBeGreaterThanOrEqual(4.5);
  }
});

test('雨雪暂停、减少动态效果及关闭动效后同步到场景', async ({ page, isMobile }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await enter(page);
  const game = page.locator('main.city-night');
  const atmo = game.locator('.atmo');
  const rain = atmo.locator('.wx-rain');
  const animationStates = (layer = rain) => layer.evaluate(layer =>
    layer.getAnimations({ subtree: true }).filter(animation => animation instanceof CSSAnimation).map(animation => animation.playState),
  );
  const windowFlickerStates = () => game.locator('.city-skyline').evaluate(skyline =>
    skyline.getAnimations({ subtree: true })
      .filter(animation => animation instanceof CSSAnimation && animation.animationName === 'city-window-light')
      .map(animation => animation.playState),
  );

  // Emulate the browser visibility signal while keeping the test tab inspectable.
  async function hideDocument(hidden: boolean) {
    await page.evaluate(hidden => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  }
  for (const [weather, wx] of [['雪伴小雨', 'snow'], ['雨夹雪', 'rain']]) {
    await changeScene(page, { time: '2026-11-12T15:30:00+08:00', weather });
    const layer = atmo.locator(`.wx-${wx}`);
    await expect.poll(() => animationStates(layer)).toContain('running');
    await hideDocument(true);
    await expect(game).toHaveAttribute('data-atmosphere-paused', '');
    await expect.poll(() => animationStates(layer)).toContain('paused');
    await expect.poll(() => animationStates(layer)).not.toContain('running');
    await hideDocument(false);
    await expect(game).not.toHaveAttribute('data-atmosphere-paused', '');
    await expect.poll(() => animationStates(layer)).toContain('running');
  }

  await expect(game).toHaveAttribute('data-weather-effects', 'on');
  await expect(game).toHaveAttribute('data-time-effects', 'on');
  const wet = isMobile ? game.locator('.composer > .atmosphere-wet') : atmo.locator('.atmosphere-wet');
  await expect(wet).toBeVisible();
  await expect(game).toHaveCSS('transition-duration', /1\.2s/);
  if (!isMobile) await expect.poll(windowFlickerStates).toContain('running');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (!isMobile) await expect.poll(windowFlickerStates).toEqual([]);
  await expect.poll(() => animationStates()).not.toContain('running');
  await expect(rain).toBeAttached();
  await expect.poll(() => game.evaluate(el => getComputedStyle(el).transitionDuration.split(',').every(value => parseFloat(value) === 0))).toBe(true);

  await openSettings(page);
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '外观与提示音', exact: true }).click();
  await settings.getByRole('checkbox', { name: '天气动效', exact: true }).uncheck();
  await expect(game).toHaveAttribute('data-weather-effects', 'off');
  await expect(game).toHaveAttribute('data-time-effects', 'on');
  await expect(atmo).toHaveAttribute('data-wx', 'clear');
  await expect(atmo.locator('.wx')).toHaveCount(0);
  await expect(wet).toHaveCount(0);
  if (!isMobile) await expect(game.locator('.city-orb.sun')).toBeAttached();
  await settings.getByRole('checkbox', { name: '时间动效', exact: true }).uncheck();
  await expect(game).toHaveAttribute('data-time-effects', 'off');
  await expect(game).toHaveCSS('--sky-3', 'rgb(16, 22, 26)');
  await expect(game).toHaveCSS('--lights', '1');
  await expect(game.locator('.city-orb, .stars')).toHaveCount(0);

  await settings.getByRole('radio', { name: /^跟随系统/ }).check();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'day');
  await expect(game).toHaveCSS('--sky-3', 'rgb(238, 242, 238)');
  await expect(game).toHaveCSS('--lights', '0');
  await expect(atmo).toHaveAttribute('data-time', 'day');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  const weather = game.locator(isMobile ? '.mobile-weather' : '.bar .chip .seal').first();
  await expect(weather).toHaveText('雨');
});

test('UI-2：固定身份、跨城、历史副标题、日期与天气独立更新',async({page},info)=>{
  test.skip(info.project.name!=='desktop');await enter(page);await page.emulateMedia({reducedMotion:'reduce'});
  const skylineGeometry = () => page.locator('.story-column > .city-skyline svg').evaluate(svg => {
    const land = svg.cloneNode(true) as SVGElement;
    land.querySelector('.skyline-snowcap')?.remove();
    return land.innerHTML;
  });
  const before=await nightSealStored(page), skyline=await skylineGeometry();
  const history=await page.locator('.c-sub').allTextContents();
  await changeScene(page,{place:'shanghai',time:'2026-11-11T00:05:00+08:00',weather:'雪'});
  await expect(page.locator('.city-night')).toHaveAttribute('data-city','cq');
  expect(await skylineGeometry()).toBe(skyline);
  await expect(page.locator('.city-skyline .skyline-snowcap')).toBeAttached();
  await expect(page.locator('.where')).toContainText('上海');await expect(page.locator('.where')).toContainText('北京东路');
  await expect(page.locator('.clock')).toContainText('00:05');await expect(page.locator('.clock')).toContainText('星期三');
  await expect(page.locator('.atmo')).toHaveAttribute('data-wx','snow');
  expect(await page.locator('.c-sub').allTextContents()).toEqual(history);
  const after=await nightSealStored(page);expect(after.state.journal).toEqual(before.state.journal);
  await page.screenshot({path:`${directory}/react-cq-in-shanghai.png`});
  await page.reload();await expect(page.locator('.city-night')).toHaveAttribute('data-city','cq');
});

test('UI-2：旧档身份一次恢复与未知身份的持久降级',async({page},info)=>{
  test.skip(info.project.name!=='desktop');await enter(page);
  await changeScene(page,{legacy:true,title:'人物 · 上海'});
  await expect(page.locator('.city-night')).toHaveAttribute('data-city','sh');
  expect((await nightSealStored(page)).state.openingCityId).toBe('shanghai');
  expect(await persistLegacyCity(page, 'persist-inferred-city')).toBe('shanghai');
  await changeScene(page,{title:'重命名 · 广州',place:'shanghai'});
  await expect(page.locator('.city-night')).toHaveAttribute('data-city','sh');
  await changeScene(page,{legacy:true,title:'未知起点'});
  await expect(page.locator('.city-night')).toHaveAttribute('data-city','other');
  expect((await nightSealStored(page)).state.openingCityId).toBeNull();
  await expect(page.locator('.story-column > .city-skyline svg')).toHaveCount(0);
  await expect(page.locator('.plain-chapter')).toHaveCount(2);
  expect(await persistLegacyCity(page, 'persist-unknown-city')).toBeNull();
  await changeScene(page,{title:'新的标题 · 重庆'});
  await expect(page.locator('.city-night')).toHaveAttribute('data-city','other');
});

for(const [city,key] of [['chongqing','cq'],['shanghai','sh'],['harbin','hrb'],['guangzhou','gz']]){
  test(`UI-2：${city} 五时段、四种视觉天气和无指针拦截`,async({page},info)=>{
    test.skip(info.project.name!=='desktop');
    test.setTimeout(300000);
    await enter(page);await page.emulateMedia({reducedMotion:'reduce'});
    for(const [hour,time] of [[6,'dawn'],[14,'day'],[18,'dusk'],[21,'night'],[23,'late']] as const){
      for(const [weather,wx,seal,opacity] of [['晴转多云','clear','晴','0'],['阴转雪','clear','阴','0'],['雨夹雪','rain','雨','0.22'],['雪转小雨','snow','雪','1'],['轻度霾','fog','雾','0.4']]){
        await changeScene(page,{city,time:`2026-11-12T${String(hour).padStart(2,'0')}:05:00+08:00`,weather});
        await expect(page.locator('.atmo')).toHaveAttribute('data-city',key);await expect(page.locator('.atmo')).toHaveAttribute('data-time',time);await expect(page.locator('.atmo')).toHaveAttribute('data-wx',wx);
        const weatherChip=page.getByRole('button',{name:'查看天气详情',exact:true});
        await expect(weatherChip).toContainText(weather);
        await expect(weatherChip.locator('.seal')).toHaveText(seal);
        await expect(page.locator('.atmo .wx-cloud')).toHaveCount(0);
        expect(await page.locator('.atmo').evaluate(e=>getComputedStyle(e).pointerEvents)).toBe('none');
        const layer=wx==='clear'?undefined:page.locator(`.atmo .wx-${wx}`);
        if(layer)await expect(layer).toHaveCSS('opacity',opacity);
        else await expect(page.locator('.atmo .wx')).toHaveCount(0);
      }
    }
    await page.screenshot({path:`${directory}/react-city-${key}.png`});
  });
}

test('UI-2：长状态全文、桌面五尺寸和 reduced-motion',async({page},info)=>{
  test.skip(info.project.name!=='desktop');
  await enter(page);await page.emulateMedia({reducedMotion:'reduce'});
  await changeScene(page,{long:true});
  for(const width of [901,1100,1280,1440,1920]){
    await page.setViewportSize({width,height:800});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.getByRole('button',{name:'查看天气详情',exact:true}).click();
    await expect(page.getByRole('dialog',{name:'天气与环境详情',exact:true}).locator('dd').first()).toContainText('阵雨');
    await page.keyboard.press('Escape');
  }
  await expect.poll(() => page.locator('.atmo').evaluate(layer =>
    layer.getAnimations({ subtree: true }).some(animation => animation.playState === 'running'),
  )).toBe(false);
  await page.screenshot({path:`${directory}/react-long-text.png`});
});

test('UI-2：行动快捷键遵守输入、IME、弹窗与发送条件',async({page},info)=>{
  test.skip(info.project.name!=='desktop');await enter(page);
  const input=page.getByLabel('你的行动',{exact:true});
  await page.getByTestId('story-reader').focus();await page.keyboard.press('1');
  await expect(input).toHaveValue('回复编辑，确认明天的会面');
  await input.fill('输入中');await input.press('2');await expect(input).toHaveValue('输入中2');
  await input.fill('');await input.press('Control+Enter');
  expect((await nightSealStored(page)).state.turnNumber).toBe(2);
  await page.getByRole('button',{name:'人物档案',exact:true}).click();
  await page.keyboard.press('2');await expect(input).toHaveValue('');await page.keyboard.press('Escape');
  await page.getByTestId('story-reader').focus();
  await page.getByTestId('story-reader').dispatchEvent('keydown',{key:'1',isComposing:true});await expect(input).toHaveValue('');
});

test('UI-2：待定开局不显示设备日期，旧回合缺 scene 时保持主题',async({page},info)=>{
  test.skip(info.project.name!=='desktop');
  await page.goto('/');
  await page.evaluate(async()=>{
    const model='/src/ui/creation/model.ts',settings='/src/ui/settings/model.ts',storage='/src/services/storage/saveRepository.ts';
    const {newCreation,buildCreationState}=await import(model),{defaultSettings}=await import(settings),{SaveRepository}=await import(storage);
    const form=newCreation();form.saveId='save-a';form.person={name:'林舟',age:'30',gender:'男性',appearance:'',personality:''};form.customProfession='记者';form.city='harbin';
    const repo=await SaveRepository.open();await repo.create(buildCreationState(form,defaultSettings()));repo.close();
  });
  await page.goto('/#game/save-a');await page.reload();await expect(page.locator('.clock')).toContainText('--:--');
  await expect(page.locator('.clock')).toContainText('开局时间待确认');await expect(page.locator('.atmo')).toHaveAttribute('data-time','night');
  await expect(page.locator('.clock')).not.toContainText('0001');
  await page.screenshot({path:`${directory}/react-pending-opening.png`});
  await page.goto('/');
  // A separate legacy save, with journal scenes removed, must still render fixed city plates.
  await page.evaluate(async()=>{await new Promise<void>((resolve,reject)=>{const op=indexedDB.open('heijinwangchao');op.onsuccess=()=>{const db=op.result,tx=db.transaction(['saves','drafts'],'readwrite');tx.objectStore('saves').clear();tx.objectStore('drafts').clear();tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);};});});
  await enter(page);
  await page.evaluate(async()=>{const op=indexedDB.open('heijinwangchao');await new Promise<void>((resolve,reject)=>{op.onsuccess=()=>{const db=op.result,tx=db.transaction('saves','readwrite'),store=tx.objectStore('saves'),get=store.get('save-a');get.onsuccess=()=>{const state=get.result;state.journal.forEach((entry:{scene?:unknown})=>{delete entry.scene;});store.put(state);};tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);};});});
  await page.reload();await expect(page.locator('.c-sub')).toHaveText(['时间地点未记录','时间地点未记录']);
  await expect(page.locator('.city-night')).toHaveAttribute('data-city','cq');
});

test('UI-2：剧本台词、草稿与详情的真实 React 截图',async({page},info)=>{
  test.skip(info.project.name!=='desktop');await enter(page);await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(async()=>{
    const storage='/src/services/storage/saveRepository.ts',drafts='/src/domain/drafts.ts';
    const {SaveRepository}=await import(storage),{rerollStory}=await import(drafts),repo=await SaveRepository.open();
    let draft=await repo.loadDraft('save-a');draft=await repo.bindTurnAction(draft,'继续采访',true,true);
    await repo.saveDraft(rerollStory(draft,{turnKind:'regular',narrative:'【旁白】雨渐渐停了。沈砚站在街边，翻开手中的采访记录。\n【许知遥】那家旧书店就在前面。我们明天还可以再来。\n【沈砚】好。我会把这些记下来。\n【许知遥】第一行的约定。\n第二行的补充。',summary:'沈砚和许知遥确认了明天的安排。',variableGuide:[],actionOptions:['继续沿江采访','回到旧书店核对记录','联系编辑说明情况']}),draft.draftRevision);repo.close();
  });
  await page.reload();
  for(const [width,height] of [[1440,900],[390,844]]){
    await page.setViewportSize({width,height});await page.getByTestId('story-reader').evaluate(e=>{e.scrollTop=e.scrollHeight;});
    const latest=page.locator('.story-entry').last();await expect(latest.locator('.story-speaker')).toHaveText(['许知遥','沈砚','许知遥']);
    await expect(latest.locator('.story-bubble').last()).toContainText('第二行的补充');
    if(width>900){
      const avatar=(await latest.locator('.story-dialogue-hero .story-avatar').boundingBox())!,speech=(await latest.locator('.story-dialogue-hero .story-bubble').boundingBox())!;
      expect(avatar.x+avatar.width).toBeLessThan(speech.x);
    }
    await page.screenshot({path:`${directory}/react-dialogue-${width}x${height}.png`});
  }
  await page.setViewportSize({width:1440,height:900});await workflowTrigger(page).click();
  await expect(page.locator('.workflow-details')).toBeVisible();await page.screenshot({path:`${directory}/react-workflow-details.png`});
});
