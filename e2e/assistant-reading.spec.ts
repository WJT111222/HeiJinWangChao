import type { Page } from '@playwright/test';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

const endpoint = 'https://read-assistant.mock.invalid';
const ask = '当年在废弃码头救人的是谁？顺便看看我还有多少科威特第纳尔。';
const dialog = (page: Page) => page.getByRole('dialog', { name: '智能助手', exact: true });
const cash = { name: 'save_query', args: { path: '/economy/balances/KWD/cash' } };
const history = { name: 'memory_recall', args: { query: '当年废弃码头救下的船夫后来去哪了？', layer: 'journal', limit: 3 } };
const calls = (...items: { name: string; args: object }[]) =>
  JSON.stringify({ kind: 'calls', calls: items.map((item, index) => ({ ...item, id: 'read-' + index })) });

type Wire = { model: string; messages: { content: string }[] };
function results(body: Wire) {
  return JSON.parse(body.messages.at(-1)!.content).results.map((r: { content: string }) => JSON.parse(r.content));
}

async function setup(page: Page, isMobile: boolean, reply: (request: Wire, n: number) => string, count = 360) {
  const requests: Wire[] = [];
  await page.route(endpoint + '/**', async route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    const content = reply(body, requests.length);
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  await page.goto('/');
  await page.evaluate(async ({ endpoint, count }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/recallV2.ts',
      '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/domain/economy/money.ts',
      '/src/ui/settings/model.ts'];
    const [{ SaveRepository }, { recallV2Fixture }, { newChannel, defaultAiConfig, saveAiConfig },
      { CredentialVault }, { builtInCurrencies }, { settingsKey }] = await Promise.all(paths.map(path => import(path)));
    const { state, settings } = recallV2Fixture(count);
    settings.runtime.streamStory = false;
    settings.memory.automaticMaintenance = false;
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    state.economy.currencies.KWD = builtInCurrencies.KWD;
    state.economy.balances.KWD = { cash: 10203, onlineBalance: null };
    state.journal[300].story.narrative = '不可全量送模的无关正文';
    if (count === 1000) {
      for (const turn of state.journal) turn.story.narrative += '街道逐渐安静下来，灯光映在青石板上。'.repeat(120);
    }
    const repo = await SaveRepository.open();
    const entry = { state };
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
    const config = defaultAiConfig();
    const channel = { ...newChannel(), baseUrl: endpoint + '/v1', generationRoute: 'direct' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    config.routes.assistant = { mode: 'independent', channelId: channel.id, modelId: 'reader' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'fixture-only-reader-secret');
  }, { endpoint, count });
  await page.goto('/?read#game/recall-v2');
  await waitForCommittedTurn(page, count);
  await expect(page.getByTestId('story-reader')).toBeVisible();
  if (isMobile) await page.getByRole('button', { name: '打开游戏菜单', exact: true }).click();
  await page.getByRole('button', { name: '智能助手', exact: true }).click();
  await expect(dialog(page).getByRole('textbox')).toBeEditable();
  expect(requests).toHaveLength(0);
  return requests;
}

async function send(page: Page) {
  await dialog(page).getByRole('textbox').fill(ask);
  await dialog(page).getByRole('button', { name: '发送', exact: true }).click();
}

test('@core 智能助手跨域查余额与旧剧情，沿真实来源回合核对正文', async ({ page, isMobile }) => {
  const answer = '当年阿山和主角一起施救 [K3]。现金 10.203 KWD [K1]。';
  const wires = await setup(page, isMobile, (body, n) => {
    if (n === 1) return calls(cash, history);
    if (n === 2) return calls({ name: 'journal_read', args: { turnId: results(body)[1].data?.rows?.[0]?.sourceTurnIds?.[0] } });
    return answer;
  });
  await send(page);
  const chat = dialog(page);
  await expect(chat.locator('.assistant-answer')).toHaveText(answer);
  expect(wires.map(row => row.model)).toEqual(['reader', 'reader', 'reader']);
  expect(JSON.stringify(wires[0])).not.toContain('10203');
  expect(JSON.stringify(wires)).not.toMatch(/不可全量送模的无关正文|fixture-only-reader-secret/);
  const [balance, prior] = results(wires[1]);
  expect(balance).toMatchObject({ ref: 'K1', layer: 'save', owner: { saveId: 'recall-v2', turn: 360 },
    data: { value: 10203, formatted: '10.203 KWD' } });
  expect(prior.data.rows[0]).toMatchObject({ turnNumber: 8, sourceTurnIds: ['history-8'] });
  const [original] = results(wires[2]);
  expect(original).toMatchObject({ ref: 'K3', layer: 'history', references: ['/journal/7/story/narrative'] });
  expect(original.excerpt).toContain('阿山初识主角，在废弃码头一同救下受伤船夫');
  const source = chat.locator('.assistant-source').filter({ hasText: '[K3] 历史剧情' });
  await source.locator('summary').click();
  await expect(source).toContainText('读取于');
  await expect(source).toContainText('存档 recall-v2 · 第 360 回合');
  await expect(source.locator('code')).toHaveText('/journal/7/story/narrative');
});

for (const resume of [true, false]) test('重复查询没有新证据时玩家选择' + (resume ? '继续' : '停止'), async ({ page, isMobile }) => {
  const wires = await setup(page, isMobile, (_, n) => n < 3 ? calls(cash) : '继续后得到的回答');
  await send(page);
  const chat = dialog(page);
  const button = (name: string) => chat.getByRole('button', { name, exact: true });
  await expect(button('继续分析')).toBeVisible();
  expect(wires).toHaveLength(2);
  expect(results(wires[1])[0].readAt).toBeTruthy();
  await button(resume ? '继续分析' : '停止生成').click();
  if (resume) {
    await expect(chat.locator('.assistant-answer')).toHaveText('继续后得到的回答');
    expect(wires).toHaveLength(3);
    expect(results(wires[2])[0].readAt).toBe(results(wires[1])[0].readAt);
  } else {
    await expect(chat).toContainText('已停止');
    expect(wires).toHaveLength(2);
  }
  await expect(chat.locator('.assistant-source')).toHaveCount(2);
});

test('千回合档与长会话的本地读取成本和送模范围', async ({ page, isMobile }, info) => {
  const wires = await setup(page, isMobile, () => '无模型请求', 1000);
  const metrics = await page.evaluate(async () => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/assistant/session.ts', '/src/assistant/conversation.ts',
      '/src/ui/settings/model.ts'];
    const [{ SaveRepository }, { readSession }, { conversationHistory }, { defaultSettings }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const game = await repo.loadGame('recall-v2');
      const scope = { saveId: game.state.saveId, createdAt: game.state.createdAt, instance: game.instance };
      const turns = Array.from({ length: 500 }, (_, i) => ({
        id: 't' + i, status: 'done', question: '讨论' + i,
        answer: (i === 9 ? '标记船票' : '围绕人物讨论') + '仅是假设'.repeat(120), receipts: [], requests: 1,
      }));
      const ctx = readSession({ scope, repository: repo, settings: defaultSettings }, turns, '标记船票', []);
      const started = performance.now();
      const history = JSON.stringify(conversationHistory(turns, '标记船票', []));
      const trimmed = performance.now();
      const signal = new AbortController().signal;
      const result = await ctx.tools.find('memory_recall').run({ query: '废弃码头船夫', layer: 'journal' }, signal);
      const cold = performance.now();
      const cached = await ctx.tools.find('memory_recall').run({ layer: 'journal', query: '废弃码头船夫' }, signal);
      const warm = performance.now();
      await ctx.refresh();
      const reread = await ctx.tools.find('memory_recall').run({ query: '废弃码头船夫', layer: 'journal' }, signal);
      const refreshed = performance.now();
      return { saveSize: JSON.stringify(game.state).length, historySize: JSON.stringify(turns).length,
        sentSize: history.length, trimMs: trimmed - started, loadAndRecallMs: cold - trimmed, repeatMs: warm - cold, recheckMs: refreshed - warm,
        retained: history.includes('标记船票') && history.includes('讨论499'), same: result === cached && result === reread,
        found: result.data.rows[0].turnNumber };
    } finally { repo.close(); }
  });
  await info.attach('assistant-local-read', { body: JSON.stringify(metrics), contentType: 'application/json' });
  console.log('assistant-local-read', info.project.name, JSON.stringify(metrics));
  expect(metrics).toMatchObject({ retained: true, same: true, found: 8 });
  expect(metrics.saveSize).toBeGreaterThan(2000000);
  expect(metrics.sentSize).toBeLessThan(metrics.historySize / 10);
  expect(wires).toHaveLength(0);
});
