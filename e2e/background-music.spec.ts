import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openStoredSave } from './helpers/home';

function wave(filename: string, frequency: number) {
  const rate = 8000, samples = rate * 24;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; ++i)
    bytes.writeInt16LE(Math.round(800 * Math.sin(2 * Math.PI * frequency * i / rate)), 44 + i * 2);
  return { name: filename, mimeType: 'audio/wav', buffer: bytes };
}

async function importAudio(page: Page, info: TestInfo, files: ReturnType<typeof wave>[]) {
  const paths = await Promise.all(files.map(async file => {
    const path = info.outputPath('fixtures', file.name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.buffer);
    return path;
  }));
  await page.getByLabel('导入音乐').setInputFiles(paths);
  await expect(page.getByText(`已导入 ${files.length} 首。`)).toBeVisible();
}

async function openMusic(page: Page, fromHeader = false) {
  const button = page.getByRole('button', { name: fromHeader ? /^(?:设置|设置快捷入口)$/ : '设置', exact: true }).filter({ visible: true }).first();
  const menu = page.getByRole('button', { name: '打开游戏菜单' }).filter({ visible: true });
  await expect(button.or(menu).first()).toBeVisible();
  if (!await button.isVisible()) await menu.click();
  await button.click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  const nav = settings.getByRole('button', { name: '背景音乐', exact: true });
  const back = settings.getByRole('button', { name: '返回设置', exact: true });
  await expect(nav.or(back).filter({ visible: true }).first()).toBeVisible();
  if (!await nav.isVisible()) await back.click();
  await nav.click();
  await expect(page.getByRole('region', { name: '背景音乐播放器' })).toBeVisible();
}

const playState = (page: Page) => page.getByRole('region', { name: '背景音乐播放器' });
const now = (page: Page) => page.getByTestId('music-now-playing');
const time = (page: Page) => page.getByRole('slider', { name: '播放进度' });
const audioNodes = (page: Page) => page.evaluate(() => {
  const win = window as typeof window & { observedAudio: HTMLAudioElement[] };
  return win.observedAudio.filter(node => !node.paused && !node.ended).map(node => ({
    time: node.currentTime, duration: node.duration, src: node.currentSrc, loop: node.loop,
  }));
});

async function waitForPlayback(page: Page, expected: ReturnType<Page['getByRole']>) {
  const authorization = playState(page).getByRole('status').filter({ hasText: '点击「播放」' });
  await expect(expected.or(authorization)).toBeVisible();
  if (await authorization.isVisible()) await playState(page).getByRole('button', { name: '播放', exact: true }).click();
  await expect(expected).toBeVisible();
}

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    const constructor = window.Audio;
    const nodes: HTMLAudioElement[] = [];
    Object.assign(window, { observedAudio: nodes });
    window.Audio = new Proxy(constructor, {
      construct(target, args) {
        const element = Reflect.construct(target, args) as HTMLAudioElement;
        nodes.push(element);
        return element;
      },
    });
  });
});

const bundledTracks = [
  ['home', 'Quest For Truth', 261],
  ['harbin', 'Winter In The Woods (Piano)', 144],
  ['chongqing', 'Darkening of the Light', 215],
  ['shanghai', 'Jazz Lounge Relaxing Background Music', 138],
  ['guangzhou', 'Relaxing Acoustic Guitar - "School Buses"', 154],
  ['beijing', 'Quiet Years (Less Is More Mix II)', 157],
  ['hangzhou', 'Crystal Brook', 182],
  ['changsha', 'Dream Diary', 126],
  ['sanya', 'Ocean', 216],
  ['custom', 'One And Only', 134],
] as const;

const shortcut = (page: Page) => page.locator('button.music-quick-button[aria-pressed]').filter({ visible: true });
type Ramp = { from: number; to: number; milliseconds: number };

async function observeRamps(page: Page, rejectFirst = false) {
  await page.addInitScript(reject => {
    const ramps: Ramp[] = [];
    Object.assign(window, { observedMusicRamps: ramps });
    const starts = new WeakMap<AudioParam, { value: number; time: number }>();
    const set = AudioParam.prototype.setValueAtTime;
    const ramp = AudioParam.prototype.linearRampToValueAtTime;
    AudioParam.prototype.setValueAtTime = function (value, time) {
      starts.set(this, { value, time });
      return set.call(this, value, time);
    };
    AudioParam.prototype.linearRampToValueAtTime = function (value, time) {
      const start = starts.get(this);
      if (start) ramps.push({ from: start.value, to: value, milliseconds: Math.round((time - start.time) * 1000) });
      return ramp.call(this, value, time);
    };
    if (reject) {
      const play = HTMLMediaElement.prototype.play;
      let first = true;
      HTMLMediaElement.prototype.play = function () {
        if (first) {
          first = false;
          return Promise.reject(new DOMException('测试浏览器播放手势限制', 'NotAllowedError'));
        }
        return play.call(this);
      };
    }
  }, rejectFirst);
}

function ramps(page: Page) {
  return page.evaluate(() => (window as Window & { observedMusicRamps?: Ramp[] }).observedMusicRamps ?? []);
}

test('首次拒播后成功播放才从零渐入，重开设置不重复渐入', async ({ page }) => {
  await observeRamps(page, true);
  await page.goto('/');
  await openMusic(page);
  const gestureNotice = playState(page).getByRole('status').filter({ hasText: '等待播放授权' });
  await expect(gestureNotice).toBeVisible();
  await page.keyboard.press('Escape');
  await openMusic(page);
  await expect(gestureNotice).toBeVisible();
  expect(await ramps(page)).toEqual([]);
  await playState(page).getByRole('button', { name: '播放', exact: true }).click();
  await expect.poll(() => ramps(page)).toEqual([{ from: 0, to: 0.25, milliseconds: 3000 }]);
  await expect.poll(async () => (await audioNodes(page))[0]?.time ?? 0).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await openMusic(page);
  expect(await ramps(page)).toEqual([{ from: 0, to: 0.25, milliseconds: 3000 }]);
});

test('全局快捷开关在首页和创角共享设置，淡出后保留播放位置', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 700 });
  await observeRamps(page);
  await page.goto('/');
  await openMusic(page);
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  const volume = page.getByRole('slider', { name: '背景音量' });
  await volume.fill('39');
  await expect(volume).toHaveValue('39');
  await page.keyboard.press('Escape');
  const toggle = shortcut(page);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await audioNodes(page))[0]?.time ?? 0).toBeGreaterThan(0.5);

  const homeAudio = () => page.evaluate(() => {
    const nodes = (window as Window & { observedAudio?: HTMLAudioElement[] }).observedAudio ?? [];
    return nodes.map(node => ({ paused: node.paused, time: node.currentTime }));
  });
  const before = (await homeAudio())[0].time;
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await ramps(page)).some(r => r.to === 0 && r.milliseconds === 220)).toBe(true);
  await expect.poll(() => audioNodes(page)).toEqual([]);
  const paused = (await homeAudio())[0].time;
  expect(paused).toBeGreaterThanOrEqual(before);

  await page.getByRole('button', { name: /开始新游戏/ }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/#create$/);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await openMusic(page, true);
  const enabled = playState(page).getByRole('checkbox', { name: '背景音乐' });
  await expect(enabled).not.toBeChecked();
  await expect(volume).toHaveValue('39');
  await expect.poll(() => homeAudio()).toEqual([{ paused: true, time: paused }]);
  await page.keyboard.press('Escape');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await homeAudio())[0]?.time ?? 0).toBeGreaterThan(paused);
  expect(await homeAudio()).toHaveLength(1);
  await expect.poll(async () => (await ramps(page)).some(r => r.from === 0 && r.to === 0.39 && r.milliseconds === 450)).toBe(true);
  expect((await ramps(page)).filter(r => r.milliseconds === 3000)).toHaveLength(1);
  await toggle.click();
  await expect.poll(() => audioNodes(page)).toEqual([]);
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await audioNodes(page)).toEqual([]);
  await openMusic(page, true);
  await enabled.check();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  await expect(volume).toHaveValue('39');
});

test('官方曲库逐首实播并按需请求，主题曲循环回到起点', async ({ page }, info) => {
  const urls = new Set<string>();
  async function requested(): Promise<string[]> {
    if (!process.env.MUSIC_CAPTURE_HTTP) return [...urls];
    const response = await page.request.get('/__music-test/requests');
    expect(response.ok()).toBe(true);
    return response.json();
  }
  if (process.env.MUSIC_CAPTURE_HTTP) {
    const response = await page.request.post('/__music-test/requests');
    expect(response.ok()).toBe(true);
  } else {
    page.on('request', request => {
      if (request.resourceType() === 'media' && new URL(request.url()).pathname.endsWith('.mp3')) urls.add(request.url());
    });
  }
  await page.goto('/');
  await expect(page.getByRole('button', { name: '设置', exact: true }).first()).toBeVisible();
  expect(await requested()).toEqual([]);
  await openMusic(page);

  const track = async (id: string) => (await audioNodes(page)).find(node =>
    new URL(node.src).pathname.split('/').at(-1)?.match(new RegExp(`^${id}(?:-[^/.]+)?\\.mp3$`)));
  const playing = playState(page).getByRole('button', { name: '暂停', exact: true });
  await waitForPlayback(page, playing);
  await expect.poll(async () => (await track('home'))?.time ?? 0).toBeGreaterThan(0);
  const origin = new URL(page.url()).origin;
  const initial = await requested();
  expect(initial.map(url => new URL(url, origin).origin)).toEqual([origin]);
  expect(initial[0]).toMatch(/\/home(?:-[^/]+)?\.mp3$/);

  const official = page.getByRole('region', { name: '官方曲目' });
  for (const [id, title, seconds] of bundledTracks) {
    await official.getByRole('button', { name: '试听 ' + title, exact: true }).click();
    await expect(now(page)).toHaveText(title);
    await waitForPlayback(page, playing);
    try {
      await expect.poll(async () => (await track(id))?.time ?? 0).toBeGreaterThan(0.1);
    } catch (error) {
      const media = await page.evaluate(() => Array.from(document.querySelectorAll('audio'), node => ({
        src: node.currentSrc, time: node.currentTime, paused: node.paused, seeking: node.seeking,
        ready: node.readyState, network: node.networkState, error: node.error?.code,
        buffered: Array.from({ length: node.buffered.length }, (_, i) => [node.buffered.start(i), node.buffered.end(i)]),
      })));
      console.error('试听进度未推进', id, JSON.stringify({ media, requested: await requested() }));
      throw error;
    }
    const active = (await track(id))!;
    expect(Math.round(active.duration)).toBe(seconds);
    expect(new URL(active.src).origin).toBe(origin);
  }

  await playState(page).getByRole('button', { name: '结束试听' }).click();
  await expect(now(page)).toHaveText('Quest For Truth');
  await waitForPlayback(page, playing);
  await expect.poll(async () => (await track('home'))?.loop).toBe(true);
  expect(await requested()).toHaveLength(bundledTracks.length);

  const end = Number(await time(page).getAttribute('max'));
  await time(page).fill(String(Math.floor(end) - 1));
  await expect.poll(async () => (await track('home'))?.time ?? 0).toBeGreaterThan(end - 2);
  await expect.poll(async () => (await track('home'))?.time ?? Infinity).toBeLessThan(3);

  await playState(page).scrollIntoViewIfNeeded();
  const image = await page.screenshot({ animations: 'disabled' });
  if (process.env.MUSIC_SCREENSHOTS) {
    await writeFile(`${process.env.MUSIC_SCREENSHOTS}/official-${info.project.name}.png`, image);
  }
  await info.attach('official-music', { contentType: 'image/png', body: image });
});

test('批量导入、实际播放、暂停进度、歌单和偏好跨刷新保留', async ({ page, isMobile }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await page.getByRole('button', { name: '外观与提示音', exact: true }).click();
  await page.getByRole('radio', { name: isMobile ? /夜间/ : /日间/ }).check();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', isMobile ? 'night' : 'day');
  await page.keyboard.press('Escape');
  await openMusic(page);
  if (isMobile) await expect(page.locator('.music-console')).toHaveCSS('background-color', 'rgb(23, 21, 17)');
  await expect(page.getByRole('slider', { name: '背景音量' })).toHaveValue('25');
  await expect(now(page)).toHaveText('Quest For Truth');
  await expect(page.getByRole('region', { name: '官方曲目' }).getByRole('listitem')).toHaveCount(10);

  await importAudio(page, info, [
    wave('江湾.wav', 220), wave('桥灯.wav', 330), { name: '坏文件.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid') },
  ]);
  await page.getByRole('button', { name: '试听 坏文件', exact: true }).click();
  await waitForPlayback(page, playState(page).getByText(/音乐暂时无法播放|播放中断/));
  await page.getByRole('button', { name: '结束试听' }).click();
  await page.getByRole('region', { name: '个人音乐库' }).getByRole('listitem')
    .filter({ hasText: '坏文件' }).getByRole('button', { name: '删除' }).click();
  await expect(page.getByRole('button', { name: '试听 坏文件', exact: true })).toHaveCount(0);
  await page.getByLabel('歌单名称').fill('夜行');
  await page.getByRole('button', { name: '新建歌单' }).click();
  await page.getByRole('checkbox', { name: '加入「夜行」' }).nth(0).check();
  await page.getByRole('checkbox', { name: '加入「夜行」' }).nth(1).check();
  await page.getByLabel('播放模式').selectOption('library');
  await expect(now(page)).toHaveText('江湾');
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  await expect.poll(async () => Number(await time(page).inputValue())).toBeGreaterThan(0.15);
  await expect.poll(async () => (await audioNodes(page)).some(node => node.duration === 24 && node.time > 0)).toBe(true);
  await expect(playState(page).getByText('0:24')).toBeVisible();
  await playState(page).scrollIntoViewIfNeeded();
  const evidence = process.env.MUSIC_SCREENSHOTS;
  if (evidence) await page.screenshot({ path: `${evidence}/${info.project.name}.png`, animations: 'disabled' });
  await info.attach('music-settings', { contentType: 'image/png', body: await page.screenshot({ animations: 'disabled' }) });

  await playState(page).getByRole('button', { name: '暂停', exact: true }).click();
  await expect.poll(() => audioNodes(page)).toEqual([]);
  await time(page).press('Home');
  await expect(time(page)).toHaveValue('0');
  await playState(page).getByRole('button', { name: '播放', exact: true }).click();
  await page.getByLabel('播放顺序').selectOption('list');
  await playState(page).getByRole('button', { name: '下一首' }).click();
  await expect(now(page)).toHaveText('桥灯');
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  await expect.poll(async () => (await audioNodes(page)).length).toBe(1);

  const lamp = page.getByRole('region', { name: '个人音乐库' }).getByRole('listitem').filter({ hasText: '桥灯' });
  await lamp.getByRole('button', { name: '重命名' }).click();
  await page.getByLabel('新曲名').fill('桥畔灯火');
  await page.getByRole('button', { name: '保存曲名' }).click();
  await expect(now(page)).toHaveText('桥畔灯火');
  const volume = page.getByRole('slider', { name: '背景音量' });
  await volume.press('Home');
  await volume.press('ArrowRight');
  await expect(volume).toHaveValue('1');
  await page.getByRole('checkbox', { name: '背景音乐', exact: true }).uncheck();
  await expect.poll(() => audioNodes(page)).toEqual([]);
  await page.reload();
  await openMusic(page);
  await expect(volume).toHaveValue('1');
  await expect(page.getByLabel('播放顺序')).toHaveValue('list');
  await expect(page.getByLabel('当前列表').locator('option:checked')).toHaveText('夜行');
  await expect(now(page)).toHaveText('桥畔灯火');
  await expect(page.getByRole('checkbox', { name: '背景音乐', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: '试听 江湾', exact: true }).click();
  await expect(playState(page).getByText('试听中')).toBeVisible();
  await expect(now(page)).toHaveText('江湾');
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  await expect.poll(async () => (await audioNodes(page)).length).toBe(1);
  await page.getByRole('button', { name: '结束试听' }).click();
  await expect.poll(() => audioNodes(page)).toEqual([]);

  await page.getByRole('region', { name: '个人音乐库' }).getByRole('listitem').filter({ hasText: '桥畔灯火' }).getByRole('button', { name: '删除' }).click();
  await expect(page.getByRole('region', { name: '个人音乐库' }).getByRole('listitem')).toHaveCount(1);

  await page.getByLabel('导入音乐').setInputFiles('src/services/music/tracks/sanya.mp3');
  await expect(page.getByText('已导入 1 首。')).toBeVisible();
  await page.reload();
  await openMusic(page);
  await page.getByRole('button', { name: '试听 sanya', exact: true }).click();
  await expect(now(page)).toHaveText('sanya');
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  await expect.poll(async () => (await audioNodes(page)).some(node =>
    node.src.startsWith('blob:') && Math.round(node.duration) === 216 && node.time > 0.1)).toBe(true);
});

test('按开局城市使用配乐，关闭设置不中断，跨标签只播放一份', async ({ page, context }, info) => {
  await observeRamps(page);
  await page.goto('/');
  await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts', fixturePath = '/src/tests/fixtures/game.ts';
    const [{ SaveRepository }, { game }] = await Promise.all([import(repoPath), import(fixturePath)]);
    const repository = await SaveRepository.open();
    try {
      await repository.create({ ...game('music-guangzhou'), title: '广州验收存档', openingCityId: 'guangzhou' });
    } finally { repository.close(); }
  });
  await page.reload();
  await openMusic(page);
  await expect(now(page)).toHaveText('Quest For Truth');
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  await page.keyboard.press('Escape');
  const toggle = shortcut(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => audioNodes(page)).toEqual([]);
  await openStoredSave(page, '广州验收存档');
  await expect(page).toHaveURL(/#game\/music-guangzhou/);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await audioNodes(page)).toEqual([]);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await openMusic(page);
  await expect(now(page)).toHaveText('Relaxing Acoustic Guitar - "School Buses"');
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  await expect.poll(async () => (await audioNodes(page)).some(node => node.time > 0 && /guangzhou[^/]*\.mp3/.test(node.src))).toBe(true);
  await expect.poll(async () => (await ramps(page)).some(r => r.from === 0 && r.to === 0.25 && r.milliseconds === 450)).toBe(true);
  const beforeSwitch = (await ramps(page)).length;
  await page.evaluate(() => { location.hash = ''; });
  await expect(page.locator('.mobile-home, .home-experience').first()).toBeVisible();
  await openMusic(page);
  await expect(now(page)).toHaveText('Quest For Truth');
  await expect.poll(async () => (await ramps(page)).slice(beforeSwitch)
    .filter(r => r.milliseconds === 450).map(r => r.to)).toEqual([0.25, 0]);
  await importAudio(page, info, [wave('珠江音轨.wav', 260)]);
  await page.getByLabel('广州配乐').selectOption({ label: '珠江音轨' });
  await page.keyboard.press('Escape');
  await openStoredSave(page, '广州验收存档');
  await expect(page).toHaveURL(/#game\/music-guangzhou/);
  await openMusic(page);
  await expect(now(page)).toHaveText('珠江音轨');
  await waitForPlayback(page, playState(page).getByRole('button', { name: '暂停', exact: true }));
  await expect.poll(async () => (await audioNodes(page))[0]?.time ?? 0).toBeGreaterThan(0);
  const before = (await audioNodes(page))[0].time;
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await audioNodes(page))[0]?.time ?? 0).toBeGreaterThan(before);

  const second = await context.newPage();
  try {
    await second.goto('/');
    await openMusic(second);
    await expect(second.getByRole('region', { name: '个人音乐库' }).getByText('珠江音轨', { exact: true })).toBeVisible();
    await second.getByLabel('播放模式').selectOption('library');
    await second.getByRole('button', { name: '试听 珠江音轨', exact: true }).click();
    await expect.poll(async () => (await audioNodes(page)).length + (await audioNodes(second)).length).toBe(1);
  } finally { await second.close(); }

  await page.evaluate(() => { location.hash = ''; });
  await expect(page.locator('.mobile-home, .home-experience').first()).toBeVisible();
  await openMusic(page);
  // The second tab updated the shared preference. Restore automatic mode and verify the exact home mapping.
  await page.getByLabel('播放模式').selectOption('city');
  await expect(now(page)).toHaveText('Quest For Truth');
});

test('浏览器需要额外播放手势时，使用同一个已加载的音轨重试', async ({ page }, info) => {
  await page.goto('/');
  await openMusic(page);
  await importAudio(page, info, [wave('授权音轨.wav', 310)]);
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    let first = true;
    HTMLMediaElement.prototype.play = function () {
      if (first && this.src.startsWith('blob:')) {
        first = false;
        return Promise.reject(new DOMException('需要手势', 'NotAllowedError'));
      }
      return play.call(this);
    };
  });
  await page.getByRole('button', { name: '试听 授权音轨', exact: true }).click();
  await expect(playState(page).getByRole('status').filter({ hasText: '点击「播放」' })).toBeVisible();
  const count = () => page.evaluate(() => {
    const win = window as typeof window & { observedAudio: HTMLAudioElement[] };
    return win.observedAudio.length;
  });
  const loaded = await count();
  await playState(page).getByRole('button', { name: '播放', exact: true }).click();
  await expect.poll(async () => (await audioNodes(page))[0]?.time ?? 0).toBeGreaterThan(0);
  expect(await count()).toBe(loaded);
});
