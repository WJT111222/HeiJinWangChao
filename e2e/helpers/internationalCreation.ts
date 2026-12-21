import { expect, type Page } from '@playwright/test';
import { aiConfigKey } from '../../src/services/ai/configuration';
import type { AiMessage } from '../../src/services/ai/protocols';
import { talentAi } from '../../src/tests/fixtures/talentAi';
import { variableTextEnvelope } from '../../src/tests/fixtures/variableReply';
import { defaultSettings, settingsKey } from '../../src/ui/settings/model';
import { assistantEndpoint } from './assistantActions';
import { waitForCommittedTurn } from './gameLayout';
import { cmd } from './systemFlow';

export type JourneyTurn = {
  story: string;
  variables: string[];
  contacts?: string[];
  entities?: string[];
  failWorld?: boolean;
};
export type JourneyCall = { model: string; messages: AiMessage[] };

export const tokyoOpening: JourneyTurn = {
  story: '东京的车站里，林舟翻开了旅行手册。距午夜还有十分钟，明天是他的三十岁生日。行李里有一枚估值三千日元的怀表，钱包里有一万日元和五十美元。',
  variables: [
    cmd('worldClock', '2026-12-20T23:40:00+09:00'), cmd('worldClock', '2026-12-20T23:50:00+09:00'),
    cmd('opening.initialState', { balances: [
      { account: { currencyId: 'JPY', kind: 'cash' }, amount: 10000 },
      { account: { currencyId: 'USD', kind: 'cash' }, amount: 5000 },
    ] }),
    cmd('economy.otherAssets[watch]', { kind: 'other', ownerRef: { kind: 'protagonist', id: 'protagonist' },
      name: '怀表', category: '收藏', details: '祖传', currencyId: 'JPY', estimatedValue: 3000, statusText: '自有', source: '玩家设定' }),
  ],
};

const envelope = (lines: string[]) => variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');

// Use the ordinary four-stage settings and streaming Story transport. No draft or save is seeded.
export async function setupJourney(page: Page, theme: 'day' | 'night' = 'night', opening = tokyoOpening) {
  const mock = { calls: [] as JourneyCall[], turn: opening };
  await page.context().exposeFunction('journeyProvider', (raw: string) => {
    const request: JourneyCall = JSON.parse(raw);
    mock.calls.push(request);
    const { story, entities, contacts, variables, failWorld } = mock.turn;
    switch (request.model) {
      case 'story': return '<正文>' + story + '</正文><短期记忆>' + story + '</短期记忆><变量规划>[]</变量规划>';
      case 'entities': return '<接触者>' + JSON.stringify(contacts ?? []) + '</接触者>' + envelope(entities ?? []);
      case 'variables': return envelope(variables);
      case 'world': return failWorld ? null
        : JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
      default: throw Error('意外的生成请求 ' + request.model);
    }
  });
  await page.context().addInitScript(assistantEndpoint => {
    const native = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.origin === location.origin || url.origin === assistantEndpoint) return native(input, init);
      if (url.origin !== 'https://system-flow.mock.invalid') throw Error('不允许外部请求');
      if (init?.method === 'GET') return Response.json({ data: [] });
      const body = String(init?.body);
      const content = await Reflect.get(window, 'journeyProvider')(body);
      if (content === null) return new Response('mock request rejected', { status: 400 });
      if (!JSON.parse(body).stream) return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
      const frame = JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] });
      return new Response('data: ' + frame + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    };
  }, assistantEndpoint);
  const { config } = talentAi('openai');
  config.channels[0].baseUrl = 'https://system-flow.mock.invalid/v1';
  const settings = defaultSettings();
  settings.display.appearance = theme;
  settings.prompts.minNarrativeChars = 5;
  settings.prompts.actionOptions = false;
  await page.addInitScript(({ aiConfigKey, config, settingsKey, settings }) => {
    if (location.pathname !== '/' || localStorage.getItem(aiConfigKey)) return;
    localStorage.setItem(aiConfigKey, JSON.stringify(config));
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    sessionStorage.setItem('heijin.credential.v1:' + config.channels[0].id, 'system-flow-mock');
  }, { aiConfigKey, config, settingsKey, settings });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /开始新游戏/ })).toBeEnabled();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', theme);
  return mock;
}

const next = (page: Page) => page.getByRole('button', { name: /下一步/ });

export async function beginCityChoice(page: Page, mode: 'harem' | 'pureLove' = 'harem') {
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(page.getByRole('radio', { name: /后宫模式/ })).toBeChecked();
  if (mode === 'pureLove') await page.getByRole('radio', { name: /纯爱模式/ }).check();
  await next(page).click();
  await expect(page.getByRole('heading', { level: 2, name: '城市与世界', exact: true })).toBeVisible();
}

export async function finishCityChoice(page: Page, mode: 'harem' | 'pureLove' = 'harem') {
  await next(page).click();
  await page.getByLabel('姓名', { exact: true }).fill('林舟');
  await page.getByLabel('年龄', { exact: true }).fill('29');
  await page.getByRole('radio', { name: '男性', exact: true }).check();
  await page.getByLabel('人物背景（可选）', { exact: true }).fill('出生于1996年12月21日，喜欢在旅途中收集明信片。');
  await next(page).click();
  await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
  await page.getByRole('radio', { name: /^教师/ }).check();
  await next(page).click();
  if (mode === 'pureLove') {
    await page.getByRole('button', { name: '新增同伴', exact: true }).click();
    const card = page.getByRole('group', { name: '同伴 1', exact: true });
    await card.getByLabel('同伴姓名').fill('陈宁');
    await card.getByLabel('同伴年龄').fill('28');
    await card.getByLabel('同伴身份').fill('摄影师');
    await card.getByLabel('与主角的关系').fill('妻子');
    await card.getByLabel('同伴性别').selectOption('female');
    await card.getByRole('checkbox', { name: '指定为伴侣档案' }).check();
    await card.getByLabel('开局关系').selectOption('married');
    await next(page).click();
  } else await page.getByRole('button', { name: '跳过同伴，继续' }).click();
  await expect(page.locator('.creation-review')).toBeVisible();
}

export async function confirmCreation(page: Page) {
  await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
  await waitForCommittedTurn(page, 1);
}
