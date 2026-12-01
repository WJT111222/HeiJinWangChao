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
  try {
    await expect(page.getByText(`已导入 ${files.length} 首。`)).toBeVisible();
  } catch (error) {
    console.error(await page.evaluate(() => (window as Window & { musicImportTrace?: string[] }).musicImportTrace));
    throw error;
  }
}

async function openMusic(page: Page) {
  const button = page.getByRole('button', { name: '设置', exact: true }).filter({ visible: true }).first();
  const menu = page.getByRole('button', { name: '打开游戏菜单' }).filter({ visible: true });
  await expect(button.or(menu)).toBeVisible();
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
  return win.observedAudio.filter(node => !node.paused && !node.ended).map(node => ({ time: node.currentTime, duration: node.duration }));
});

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    const events: string[] = [];
    Object.assign(window, { musicImportTrace: events });
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args: Parameters<typeof open>) {
      const request = open.apply(this, args);
      if (args[0] === 'heijin.background-music.v1') {
        events.push('open');
        for (const name of ['upgradeneeded', 'success', 'error', 'blocked']) {
          request.addEventListener(name, () => events.push(name === 'error' ? name + ':' + request.error?.name : name));
        }
      }
      return request;
    };
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args: Parameters<typeof add>) {
      const request = add.apply(this, args);
      if (this.transaction.db.name === 'heijin.background-music.v1') {
        events.push('add:' + this.name);
        request.addEventListener('success', () => events.push('add-success:' + this.name));
        request.addEventListener('error', () => events.push('add-error:' + request.error?.name));
        this.transaction.addEventListener('abort', () => events.push('abort:' + this.transaction.error?.name));
        this.transaction.addEventListener('complete', () => events.push('complete:' + this.name));
      }
      return request;
    };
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

test('批量导入、实际播放、暂停进度、歌单和偏好跨刷新保留', async ({ page, isMobile }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await page.getByRole('button', { name: '外观与提示音', exact: true }).click();
  await page.getByRole('radio', { name: isMobile ? /夜间/ : /日间/ }).check();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', isMobile ? 'night' : 'day');
  await page.keyboard.press('Escape');
  const requests: string[] = [];
  page.on('request', request => { if (/\.mp3(?:\?|$)/.test(request.url())) requests.push(request.url()); });
  await openMusic(page);
  if (isMobile) await expect(page.locator('.music-console')).toHaveCSS('background-color', 'rgb(23, 21, 17)');
  await expect(page.getByRole('slider', { name: '背景音量' })).toHaveValue('25');
  await expect(now(page)).toHaveText('Quest For Truth');
  await expect(page.getByRole('region', { name: '官方曲目' }).getByRole('listitem')).toHaveCount(10);
  expect(requests.length).toBeLessThanOrEqual(1);

  await importAudio(page, info, [
    wave('江湾.wav', 220), wave('桥灯.wav', 330), { name: '坏文件.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid') },
  ]);
  await page.getByRole('button', { name: '试听 坏文件', exact: true }).click();
  await expect(playState(page).getByText(/音乐暂时无法播放|播放中断/)).toBeVisible();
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
  await expect(playState(page).getByRole('button', { name: '暂停', exact: true })).toBeVisible();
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
  await expect.poll(async () => (await audioNodes(page)).length).toBe(1);
  await page.getByRole('button', { name: '结束试听' }).click();
  await expect.poll(() => audioNodes(page)).toEqual([]);

  await page.getByRole('region', { name: '个人音乐库' }).getByRole('listitem').filter({ hasText: '桥畔灯火' }).getByRole('button', { name: '删除' }).click();
  await expect(page.getByRole('region', { name: '个人音乐库' }).getByRole('listitem')).toHaveCount(1);
});

test('按开局城市使用配乐，关闭设置不中断，跨标签只播放一份', async ({ page, context }, info) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts', fixturePath = '/src/tests/fixtures/game.ts';
    const [{ SaveRepository }, { game }] = await Promise.all([import(repoPath), import(fixturePath)]);
    const repository = await SaveRepository.open();
    try {
      await repository.create({ ...game('music-harbin'), title: '哈尔滨验收存档', openingCityId: 'harbin' });
    } finally { repository.close(); }
  });
  await page.reload();
  await openMusic(page);
  await expect(now(page)).toHaveText('Quest For Truth');
  await importAudio(page, info, [wave('北国音轨.wav', 260)]);
  await page.getByLabel('哈尔滨配乐').selectOption({ label: '北国音轨' });
  await page.keyboard.press('Escape');
  await openStoredSave(page, '哈尔滨验收存档');
  await expect(page).toHaveURL(/#game\/music-harbin/);
  await openMusic(page);
  await expect(now(page)).toHaveText('北国音轨');
  await expect.poll(async () => (await audioNodes(page))[0]?.time ?? 0).toBeGreaterThan(0);
  const before = (await audioNodes(page))[0].time;
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await audioNodes(page))[0]?.time ?? 0).toBeGreaterThan(before);

  const second = await context.newPage();
  try {
    await second.goto('/');
    await openMusic(second);
    await expect(second.getByRole('region', { name: '个人音乐库' }).getByText('北国音轨', { exact: true })).toBeVisible();
    await second.getByLabel('播放模式').selectOption('library');
    await second.getByRole('button', { name: '试听 北国音轨', exact: true }).click();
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
