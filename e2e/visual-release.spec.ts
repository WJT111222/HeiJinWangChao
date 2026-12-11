import type { Locator, Page, TestInfo } from '@playwright/test';
import { openLibrary } from './helpers/home';
import { paintedContrast } from './helpers/readabilityContrast';
import { settingsTextContrast } from './helpers/settingsContrast';
import { expect, test } from './helpers/test';

const palettes = {
  day: { ink: 'rgb(232, 235, 233)', panel: 'rgb(243, 245, 244)', sheet: 'rgb(224, 208, 174)', edge: '1px' },
  night: { ink: 'rgb(11, 13, 12)', panel: 'rgb(19, 22, 20)', sheet: 'rgb(228, 220, 202)', edge: '0px' },
} as const;

async function seedRelease(page: Page, appearance: keyof typeof palettes, includeUnselectedSave: boolean) {
  await page.goto('/');
  await page.evaluate(async ({ appearance, includeUnselectedSave }) => {
    const files = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/game.ts', '/src/ui/settings/model.ts', '/src/ui/creation/model.ts'];
    const [{ SaveRepository }, { game }, { defaultSettings, settingsKey }, { newCreation, creationKey, creationStep, selectProfession }] =
      await Promise.all(files.map(file => import(file)));
    const preferences = defaultSettings();
    preferences.display.appearance = appearance;
    localStorage.setItem(settingsKey, JSON.stringify(preferences));
    const form = selectProfession(newCreation(), '教师');
    form.step = creationStep.protagonist;
    form.city = 'chongqing';
    form.cityConfirmed = true;
    form.worldviewConfirmed = true;
    form.person = { name: '沈砚', age: '28', gender: '女性', appearance: '背着帆布书包。', personality: '沉静、有耐心。' };
    localStorage.setItem(creationKey, JSON.stringify(form));
    const repository = await SaveRepository.open();
    try {
      const state = game('visual-release');
      state.title = '沈砚 · 重庆';
      state.openingCityId = 'chongqing';
      state.protagonist.name = '沈砚';
      await repository.create(state);
      if (includeUnselectedSave) {
        const other = game('visual-release-shanghai');
        other.title = '林舟 · 上海';
        other.openingCityId = 'shanghai';
        other.protagonist.name = '林舟';
        await repository.create(other);
      }
      localStorage.setItem('heijin.selected.v1', JSON.stringify(state.saveId));
    } finally {
      repository.close();
    }
  }, { appearance, includeUnselectedSave });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
}

async function readable(page: Page, target: Locator, info: TestInfo, name: string) {
  const paint = await paintedContrast(page, target);
  await info.attach(name, { body: JSON.stringify(paint), contentType: 'application/json' });
  expect(paint.ratio, name).toBeGreaterThanOrEqual(4.5);
}

async function fits(box: Locator) {
  await expect(box).toBeVisible();
  expect(await box.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
}

async function expectMobileTicketPaper(ticket: Locator, appearance: keyof typeof palettes) {
  await expect(ticket).toHaveAttribute('data-tone', 'paper');
  await expect(ticket).toHaveAttribute('data-paper-palette', '');
  const paper = ticket.locator('.mh-paper');
  const stub = ticket.locator('.mh-stub');
  await expect(paper).toHaveCSS('border-top-width', palettes[appearance].edge);
  if (appearance === 'day') {
    await expect(paper).toHaveCSS('background-image', /^linear-gradient\((?:180deg, )?rgb\(244, 238, 225\), rgb\(236, 227, 208\)\)$/);
    await expect(stub).toHaveCSS('background-color', 'rgb(241, 234, 219)');
    await expect(paper).toHaveCSS('border-top-color', 'rgba(142, 108, 37, 0.35)');
    await expect(stub).toHaveCSS('border-bottom-color', 'rgba(142, 108, 37, 0.35)');
    await expect(paper).toHaveCSS('box-shadow', 'rgba(42, 31, 15, 0.4) 0px 14px 30px -16px');
    await expect(ticket.locator('.mh-info')).toHaveCSS('border-top-color', 'rgba(58, 44, 20, 0.2)');
    await expect(ticket.locator('.mh-perf')).toHaveCSS('border-top-color', 'rgba(58, 44, 20, 0.2)');
  } else {
    await expect(paper).toHaveCSS('background-image', 'none');
    await expect(paper).toHaveCSS('background-color', palettes.night.sheet);
    await expect(stub).toHaveCSS('background-color', palettes.night.sheet);
  }
}

async function expectMobileTicketAction(action: Locator, appearance: keyof typeof palettes) {
  await expect(action).toHaveCSS('background-color', appearance === 'day' ? 'rgb(31, 36, 33)' : 'rgb(201, 169, 97)');
  await expect(action).toHaveCSS('color', appearance === 'day' ? 'rgb(217, 188, 120)' : 'rgb(21, 19, 13)');
}

for (const appearance of ['day', 'night'] as const) {
  test(`1.4 视觉 · ${appearance} 首页、存档与创角纸墨分层可读`, async ({ page, isMobile }, info) => {
    test.setTimeout(60_000);
    await page.route('https://**/*', route => route.abort());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedRelease(page, appearance, isMobile);
    const palette = palettes[appearance];

    if (isMobile) {
      const home = page.locator('.mobile-home');
      const visibleTicket = home.locator('.mh-ticket-wrap[aria-current=true] .mh-ticket');
      await fits(home);
      await expectMobileTicketPaper(visibleTicket, appearance);
      await expect(visibleTicket.locator('.mh-band')).toHaveCSS('background-color', 'rgb(47, 111, 99)');
      await readable(page, visibleTicket.getByText('沈砚', { exact: true }), info, 'archive-ticket-name');
      const resume = home.getByRole('button', { name: /^继续游戏/ });
      await expectMobileTicketAction(resume, appearance);
      if (appearance === 'day') {
        await readable(page, visibleTicket.locator('.mh-info dt').first(), info, 'archive-ticket-date-label');
        await readable(page, visibleTicket.locator('.mh-stub small'), info, 'archive-ticket-stub-instruction');
        await readable(page, resume, info, 'archive-ticket-resume');
      }
      await home.getByRole('button', { name: '第 2 张', exact: true }).click();
      await expect(visibleTicket).toHaveAttribute('data-city', 'sh');
      await expectMobileTicketPaper(visibleTicket, appearance);
      const open = home.getByRole('button', { name: /^读取存档/ });
      await expectMobileTicketAction(open, appearance);
      if (appearance === 'day') await readable(page, open, info, 'archive-ticket-open');
      await home.getByRole('button', { name: /空白车票/ }).click();
      await expect(visibleTicket).toHaveClass(/blank/);
      await expectMobileTicketPaper(visibleTicket, appearance);
      const start = home.getByRole('button', { name: /^开始新游戏/ });
      await expectMobileTicketAction(start, appearance);
      if (appearance === 'day') {
        const band = visibleTicket.locator('.mh-band');
        await expect(band).toHaveCSS('background-color', 'rgb(31, 36, 33)');
        await expect(band).toHaveCSS('background-image', /^repeating-linear-gradient\(135deg, rgba\(255, 255, 255, 0\.03\)/);
        await expect(band).toHaveCSS('color', 'rgb(217, 188, 120)');
        await readable(page, visibleTicket.locator('.mh-band small'), info, 'new-ticket-band-caption');
        await expect(visibleTicket.locator('.mh-draft')).toContainText('有尚未完成的创角资料');
        await readable(page, visibleTicket.locator('.mh-pitch'), info, 'new-ticket-description');
      }
      await readable(page, start, info, 'new-ticket-button');
      await start.click();
    } else {
      const cover = page.locator('#cover');
      await expect(cover.locator('.btn-continue')).toContainText('沈砚');
      await fits(cover);
      await page.waitForTimeout(800);
      const shot = (await page.screenshot({ type: 'jpeg', quality: 72 })).toString('base64');
      for (let i = 0; i < shot.length; i += 8000) console.log(`SHOT:${appearance}:${String(i / 8000).padStart(3, '0')}:${shot.slice(i, i + 8000)}`);
      await expect(cover.locator('.stars')).toHaveCount(appearance === 'day' ? 0 : 1);
      await expect(cover.locator('.skyline-layer.on svg')).toHaveAttribute('preserveAspectRatio', 'xMidYMax slice');
      if (appearance === 'day') {
        await expect(cover.locator('.sky')).toHaveCSS('background-image', /rgb\(201, 211, 213\).*rgb\(226, 231, 229\).*rgb\(238, 230, 214\)/);
        await expect(cover.locator('.skyline-layer.on .w').first()).toHaveCSS('display', 'none');
        await expect(cover.locator('.desc')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await readable(page, cover.locator('.desc'), info, 'home-description');
      }
      await readable(page, cover.locator('.btn-start'), info, 'home-start');
      await readable(page, cover.locator('.cover-foot .notes span').first(), info, 'home-footer');
      await openLibrary(page);
      const archive = page.locator('#library');
      await fits(archive.locator('.lib-main'));
      const savedStory = archive.locator('.save-card').filter({ hasText: '沈砚' });
      await expect(savedStory.locator('.body')).toHaveCSS('background-color', palette.panel);
      await readable(page, savedStory.getByRole('heading', { name: '沈砚 · 重庆' }), info, 'archive-title');
      await readable(page, savedStory.locator('.saved'), info, 'archive-timestamp');
      await archive.getByRole('button', { name: /开启新的人生/ }).click();
    }

    const creation = page.locator('.creation-page');
    const card = creation.locator('.creation-card');
    await expect(card.getByRole('heading', { name: '主角', exact: true })).toBeVisible();
    await fits(card);
    const identity = card.getByRole('textbox', { name: '姓名', exact: true });
    await expect(identity).toHaveValue('沈砚');
    await readable(page, identity, info, 'creation-name-field');
    await readable(page, creation.getByRole('button', { name: /^下一步/ }), info, 'creation-next');
    const { controls, controlFailures } = await settingsTextContrast(card);
    await info.attach('creation-field-boundaries', { body: JSON.stringify(controls), contentType: 'application/json' });
    expect(controls.length).toBeGreaterThan(0);
    expect(controlFailures).toEqual([]);

    if (isMobile) {
      const ticket = creation.getByRole('button', { name: '展开完整车票预览' });
      await expect(ticket).toHaveAttribute('data-tone', 'paper');
      await expect(ticket).toHaveCSS('background-color', palette.sheet);
      await ticket.click();
      const preview = creation.getByRole('dialog', { name: '车票预览' });
      const fullTicket = preview.getByRole('article', { name: '人生车票' });
      await expect(fullTicket).toHaveAttribute('data-paper-palette', '');
      await expect(fullTicket.locator('.creation-ticket-paper')).toHaveCSS('background-color', palette.sheet);
      await page.keyboard.press('Escape');
      await expect(preview).toHaveCount(0);
      await expect(ticket).toBeFocused();
    } else {
      const paper = creation.locator('.creation-dossier');
      const desk = creation.locator('.creation-desk');
      await expect(paper).toHaveAttribute('data-tone', 'paper');
      await expect(paper).toHaveAttribute('data-paper-palette', '');
      await expect(paper).toHaveCSS('background-color', palette.sheet);
      await expect(paper).toHaveCSS('border-top-width', palette.edge);
      await expect(desk).toHaveAttribute('data-tone', 'ink');
      await expect(desk).toHaveCSS('background-color', palette.ink);
      const [left, right] = await Promise.all([paper.boundingBox(), desk.boundingBox()]);
      expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x);
      await readable(page, paper.getByText('沈砚', { exact: true }), info, 'creation-paper-name');
    }
  });
}
