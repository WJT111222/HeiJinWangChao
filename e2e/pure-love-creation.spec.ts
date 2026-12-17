import type { Locator, Page } from '@playwright/test';
import { join } from 'node:path';
import { expect, test } from './helpers/test';
import { goToCreationStep, showCreationReview } from './helpers/creation';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, mockSystemModel, stages, state } from './helpers/systemFlow';

async function start(page: Page, theme: 'day' | 'night') {
  // Extend the existing legacy creation fixture once before the home screen reads it.
  await page.addInitScript(() => {
    if (location.pathname !== '/' || location.hash) return;
    const key = 'heijin.creation.v2', raw = localStorage.getItem(key);
    if (!raw) return;
    const form = JSON.parse(raw);
    if (form.companions) return;
    Object.assign(form, {
      city: 'hangzhou', cityConfirmed: true, background: '在杭州长大，毕业后回到运河边的中学教书。',
      companions: [{ id: 'companion', brief: '在运河边的旧书店遇见了中学同窗，约好下周再去看一批旧书。', fields: {
        name: '许望舒', age: '29', identity: '古籍修复师', relationship: '中学同窗，最近在书店重逢',
        appearance: '短发，戴着一副黑框眼镜。开工前总把衬衫的袖口仔细折好。',
        personality: '做事细致，待人诚恳。话不多，遇上感兴趣的事情却能聊上很久。',
        skills: '古籍修复\n纸张鉴定',
        background: '跟着师傅整理过一批地方志，三年前回到杭州，在图书馆做古籍修复。',
      } }],
    });
    localStorage.setItem(key, JSON.stringify(form));
  });
  await configure(page, theme, true);
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(page.getByRole('radio', { name: /后宫模式/ })).toBeChecked();
  await page.getByRole('radio', { name: /纯爱模式/ }).check();
}

async function capture(page: Page, name: string, focus: Locator) {
  const card = page.locator('.creation-card');
  expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (!process.env.PARTNER_SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await focus.evaluate(el => {
    const card = el.closest('.creation-card')!;
    card.scrollTop = 0;
    if (el.getBoundingClientRect().bottom > card.getBoundingClientRect().bottom) {
      const inset = el.tagName === 'FIELDSET' ? 64 : 12;
      card.scrollTop = el.getBoundingClientRect().top - card.getBoundingClientRect().top - inset;
    }
  });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(process.env.PARTNER_SHOTS, name + '.png'), scale: 'css', animations: 'disabled' });
}

const companion = (page: Page, index = 1) => page.getByRole('group', { name: '同伴 ' + index, exact: true });
const mark = (card: Locator) => card.getByRole('checkbox', { name: '指定为伴侣档案' });

for (const male of [false, true]) test(`纯爱创角 · ${male ? '冒险与男性婚约' : '探索与女性未确立'}独立选定并结算首回合`,
  async ({ page }, info) => {
    const mock = await mockSystemModel(page, {
      narrative: () => '上午九点，林舟沿运河走到旧书店，发现橱窗贴了张新海报。',
      scene: () => [cmd('worldClock', clock(0)), cmd('worldClock', clock(1))],
    });
    await start(page, male ? 'night' : 'day');
    if (male) await page.getByRole('radio', { name: /冒险模式/ }).check();
    await expect(page.getByRole('radio', { name: male ? /冒险模式/ : /探索模式/ })).toBeChecked();
    const prefix = info.project.name + (male ? '' : '-day');
    await capture(page, prefix + '-01-mode', page.getByRole('group', { name: '情感模式' }));
    await goToCreationStep(page, 5);
    const card = companion(page);
    const preference = page.getByRole('radio', { name: '仅男性' });
    if (male) await preference.check();
    await card.getByLabel('同伴性别').selectOption(male ? 'male' : 'female');
    await mark(card).check();
    const relation = card.getByLabel('开局关系');
    await expect(relation).toHaveValue('');
    if (male) await relation.selectOption('engaged');
    await page.reload();
    await expect(mark(card)).toBeChecked();
    await expect(relation).toHaveValue(male ? 'engaged' : '');
    await capture(page, prefix + '-02-companion', card);
    await page.getByRole('button', { name: /下一步/ }).click();
    const review = page.locator('.creation-review');
    await expect(review.getByText('纯爱模式', { exact: true })).toBeVisible();
    await expect(review.getByText('许望舒 · ' + (male ? '已订婚' : '尚未确立'))).toBeVisible();
    await capture(page, prefix + '-03-review', review);
    await showCreationReview(page);
    await review.getByRole('button', { name: '修改同伴' }).click();
    await expect(mark(card)).toBeChecked();
    await page.getByRole('button', { name: '返回确认' }).click();
    expect(mock.calls).toEqual([]);
    await page.getByRole('button', { name: '确认并创建存档' }).click();
    await waitForCommittedTurn(page, 1);
    const saved = await state(page);
    expect(saved.relationshipMode).toBe('pureLove');
    expect(saved.playMode?.kind).toBe(male ? 'adventure' : 'exploration');
    expect(saved.haremGenderPreference ?? 'female').toBe(male ? 'male' : 'female');
    const person = saved.npc.companion;
    expect(person).toMatchObject({ name: '许望舒', age: 29, gender: male ? 'male' : 'female',
      affinity: 0, relationshipText: '中学同窗，最近在书店重逢', temperament: '做事细致，待人诚恳。话不多，遇上感兴趣的事情却能聊上很久。' });
    expect(person.affinityConfirmed).toBeUndefined();
    const love = saved.pureLove!;
    expect(Object.values(love.segments)).toEqual([expect.objectContaining({
      id: love.activeSegmentId, npcId: person.id, identityKey: person.identityKey, origin: 'opening', status: male ? 'engaged' : 'unconfirmed',
    })]);
    expect(mock.calls).toEqual(stages);
  });

test('切回后宫只取消指定，资格提示随性别、年龄与偏好即时更新', { tag: '@ui-webkit' }, async ({ page }) => {
  await start(page, 'night');
  await goToCreationStep(page, 5);
  const card = companion(page);
  await mark(card).check();
  await expect(card.getByRole('status')).toContainText('同伴性别');
  await card.getByLabel('同伴性别').selectOption('male');
  await expect(card.getByRole('status')).toContainText('偏好不符');
  await page.getByRole('radio', { name: '不限性别' }).check();
  await expect(card.getByRole('status')).toHaveCount(0);
  await card.getByLabel('同伴年龄').fill('17');
  await expect(card.getByRole('status')).toContainText('18 岁');
  await page.getByRole('button', { name: /下一步/ }).click();
  await expect(page.getByRole('alert')).toContainText('18 岁');
  await card.getByLabel('同伴年龄').fill('29');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await card.getByLabel('开局关系').selectOption('married');
  const draft = () => page.evaluate(() => JSON.parse(localStorage.getItem('heijin.creation.v2')!));
  const initial = await draft();
  const original = structuredClone(initial.companions[0]);
  expect(original.openingPartner).toEqual({ status: 'married' });
  delete original.openingPartner;
  await goToCreationStep(page, 1);
  await page.getByRole('radio', { name: /后宫模式/ }).check();
  await page.reload();
  await expect(page.getByRole('radio', { name: /后宫模式/ })).toBeChecked();
  expect(await draft()).toEqual({ ...initial, step: 1, relationshipMode: 'harem', companions: [original] });
  await goToCreationStep(page, 5);
  await expect(mark(card)).toHaveCount(0);
  await expect(card.getByLabel('同伴姓名')).toHaveValue('许望舒');
  await goToCreationStep(page, 1);
  await page.getByRole('radio', { name: /纯爱模式/ }).check();
  await goToCreationStep(page, 5);
  await expect(mark(card)).not.toBeChecked();
  await page.getByRole('button', { name: /下一步/ }).click();
  await expect(page.locator('.creation-review')).toContainText('伴侣档案未指定');
});

test('多同伴改选后，迟到的 AI 资料补全保留指定对象与本人选择的开局关系', async ({ page }) => {
  await start(page, 'day');
  await goToCreationStep(page, 5);
  const first = companion(page), second = companion(page, 2);
  await first.getByLabel('同伴性别').selectOption('female');
  await mark(first).check();
  await first.getByLabel('开局关系').selectOption('dating');
  await page.getByRole('button', { name: '新增同伴' }).click();
  await second.getByLabel('同伴性别').selectOption('female');
  await second.getByLabel('同伴姓名').fill('沈清');
  await second.getByRole('textbox', { name: '同伴梗概', exact: true }).fill('在社区办报的老街坊');
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const requests: string[] = [];
  await page.route('https://system-flow.mock.invalid/**', async route => {
    requests.push(route.request().postData()!);
    await pending;
    const content = JSON.stringify({ name: '擅改姓名', age: '25', relationship: '老街坊',
      gender: 'male', identity: '社区报编辑', openingPartner: { status: 'married' } });
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  try {
    await second.getByRole('button', { name: 'AI补全同伴梗概' }).click();
    await expect.poll(() => requests.length).toBe(1);
    await mark(second).check();
    await expect(mark(first)).not.toBeChecked();
    await expect(second.getByLabel('开局关系')).toHaveValue('');
    await second.getByLabel('开局关系').selectOption('engaged');
  } finally {
    release();
  }
  await expect(second.getByLabel('同伴身份')).toHaveValue('社区报编辑');
  await expect(second.getByLabel('同伴姓名')).toHaveValue('沈清');
  await expect(second.getByLabel('同伴性别')).toHaveValue('female');
  await expect(second.getByLabel('开局关系')).toHaveValue('engaged');
  await expect(mark(first)).not.toBeChecked();
  await page.getByRole('button', { name: /下一步/ }).click();
  await expect(page.locator('.creation-review')).toContainText('沈清 · 已订婚');
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toContain('openingPartner');
});
