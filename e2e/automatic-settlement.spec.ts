import { writeFile } from 'node:fs/promises';
import {stageFixtureReply} from '../src/tests/fixtures/variableReply';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';
import { geminiWorldResponse } from '../src/tests/fixtures/worldCommandRecovery';
import { projectedTime } from '../src/tests/fixtures/world';
import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { closeWorkflowSheet, openGameTools, openWorkflowDiagnostics, openStageRaw, openStageTab, waitForCommittedTurn } from './helpers/gameLayout';
import { openArchive } from './helpers/mobileArchives';
import { closeNpcRoster, openNpcRoster, selectNpc } from './helpers/npcRoster';
import { replyToModelProbe } from './helpers/modelProbe';

async function seed(page: Page, remoteLocation = false, organization = false, transport?: { stream: boolean; relay: 'off' | 'auto' }, adventure: boolean | 'scale' = false, enterGame = true) {
  await page.goto('/');
  await page.evaluate(async ([remoteLocation, organization, transport, adventure]) => {
    const storage = '/src/services/storage/saveRepository.ts', fixtures = '/src/tests/fixtures/world.ts', drafts = '/src/domain/drafts.ts',
      configuration = '/src/services/ai/configuration.ts', gameFixtures = '/src/tests/fixtures/game.ts', credentials = '/src/services/ai/credentials.ts', settingsPath = '/src/ui/settings/model.ts';
    const { SaveRepository } = await import(storage), { worldState } = await import(fixtures), { createTurnDraft } = await import(drafts),
      { defaultAiConfig, newChannel, saveAiConfig } = await import(configuration), { CredentialVault } = await import(credentials), { defaultSettings, settingsKey } = await import(settingsPath);
    const settings = defaultSettings(); settings.prompts.minNarrativeChars = 5; settings.prompts.actionOptions = false; localStorage.setItem(settingsKey, JSON.stringify(settings));
    if (transport) {
      settings.runtime.streamVariables = transport.stream;
      localStorage.setItem(settingsKey, JSON.stringify(settings));
      localStorage.setItem('heijin.ai.corsRelay', transport.relay);
    }
    const channel = newChannel(transport ? 'deepseek' : 'openai'), config = defaultAiConfig(); channel.baseUrl = 'https://auto-settlement.mock.invalid/v1'; channel.compatibility.jsonMode = true;
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'story' }; config.routes.entities = {mode:'independent',channelId:channel.id,modelId:'entities'}; config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' }; config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'world' };
    saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-auto-settlement-key');
    const state = worldState();
    if (adventure) state.playMode = {kind:'adventure',cityWorldview:'旧港的港务局负责码头修缮。',
      ...(adventure === 'scale' ? {initialScale:{government:1,business:0}} : {})};
    if (remoteLocation) state.locations.remote = { id: 'remote', name: '诊所' };
    if (organization) { const { organizations } = await import(gameFixtures); state.organizations['org-shop'] = { ...organizations[3], id: 'org-shop', name: '街口商行' }; }
    const repo = await SaveRepository.open(); try { await repo.create(state); await repo.saveDraft(createTurnDraft('save-a', 0, 'auto-opening', 'opening', ''), null); } finally { repo.close(); }
  }, [remoteLocation, organization, transport, adventure] as const);
  if (enterGame) await openPreparedGame(page);
}
async function openPreparedGame(page: Page) { await page.goto('/#game/save-a'); await page.reload(); await openGameTools(page); }
async function stored(page: Page) { return page.evaluate(async () => { const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open(); try { return await repo.loadGame('save-a'); } finally { repo.close(); } }); }
async function storedInspection(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return await repo.loadWorkflowInspection('save-a'); }
    finally { repo.close(); }
  });
}
function watchMockDispatch(page: Page) {
  const requests: Array<{ model: string; messages: unknown }> = [];
  page.on('request', request => {
    if (request.url().startsWith('https://auto-settlement.mock.invalid/') && request.method() === 'POST') {
      const { model, messages } = request.postDataJSON();
      requests.push({ model, messages });
    }
  });
  return requests;
}
async function mock(page: Page) {
  const calls: string[] = [], variableStreaming: boolean[] = [], responses = { entities: '', variables: '', world: '' };
  const control: { bad?: boolean; hold?: Promise<void>; narrative?: string; variables?: string; scene?: string; entities?: string; world?: string } = {};
  await page.route('https://auto-settlement.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const request = route.request().postDataJSON();
    const stage = String(request.model); calls.push(stage);
    if (stage === 'variables') variableStreaming.push(request.stream === true);
    const turn = calls.filter(stage => stage === 'story').length;
    const variables = variableTextEnvelope(control.variables ?? `<说明>原始说明：第${turn}轮消费，保留换行。🟡</说明>\n<命令>\nset worldClock = "2026-10-18T08:${turn === 1 ? '10' : '20'}:00+08:00"\nadd economy.balances[CNY].cash = -3000\n</命令>`);
    const world = control.world ?? (control.bad ? '{\n "worldCommands": [], "taskCommands": [], "eventCommands": [ {"type":"SaveEvent","commandId":"missing-end","evidence":"{}","event":{"id":"review","title":"清点","status":"scheduled","startAt":"2026-10-19T08:00:00+08:00","actorRefs":[{"kind":"npc","id":"npc-a"}],"linkedTaskIds":[],"prerequisites":[],"blockers":[],"visibility":"hidden","impact":"minor","sourceTurnIds":["auto-opening"],"backgroundText":"值班清点","goalText":"完成清点"}} ], "visibleHooks": [], "unresolved": []\n}'
      : '{\n "worldCommands": [], "taskCommands": [], "eventCommands": [], "visibleHooks": [], "unresolved": []\n}');
    const worldText = world.replace('"evidence":"{}"', `"evidence":${JSON.stringify(JSON.stringify({ version: 1, kind: 'planned', at: '2026-10-18T08:05:00+08:00', sources: ['npc:npc-a'], fact: '计划进行内部清点。', rationale: '根据日常工作安排准备清点。' }))}`);
    const text = stage === 'story'
      ? `<thinking>保持当前行动连续。</thinking>\n<正文>${control.narrative ?? `第${turn}幕：主角在街边用餐，观察来往行人。`}</正文>\n<短期记忆>在街边用餐。</短期记忆>\n<变量规划>[]</变量规划>`
      : stage === 'entities' ? control.entities ?? stageFixtureReply(stage, variables)
      : stage === 'variables' ? control.scene ?? stageFixtureReply(stage, variables) : worldText;
    if (stage === 'variables' || stage === 'entities') responses[stage] = text;
    if (stage === 'world') { responses.world = text; if (control.hold) await control.hold; }
    const streaming = stage === 'story' || stage === 'variables' && request.stream === true;
    await route.fulfill({ contentType: streaming ? 'text/event-stream' : 'application/json', body: streaming
      ? `data: ${JSON.stringify({ choices: [{ delta: { content: text }, ...(stage === 'variables' ? { finish_reason:'stop' } : {}) }] })}\n\ndata: [DONE]\n\n`
      : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }) }).catch(() => undefined);
  });
  return { calls, control, responses, variableStreaming };
}
async function requestMockWorld(page: Page, action: '自动生成开局' | '继续未完成阶段' | '发送') {
  const received = page.waitForResponse(response => response.url().startsWith('https://auto-settlement.mock.invalid/') &&
    response.request().postDataJSON()?.model === 'world');
  await page.getByRole('button', {name:action,exact:true}).click();
  await received;
}
const settled = (page: Page) => expect(page.getByRole('region', { name: '四阶段工作流' }).getByRole('status')).toContainText('本回合已结算');

test('修复草稿 · 自动开局遇到多级跟随的历史引用，手动保存后只执行一轮', { tag: '@ui-webkit' }, async ({ page, isMobile }) => {
  await seed(page);
  const { calls } = await mock(page);
  const before = await stored(page);
  await page.evaluate(() => {
    const config = JSON.parse(localStorage.getItem('heijin.ai.v1')!);
    config.routes.phoneGroup = { mode: 'follow-phone', independent: { channelId: 'private-deleted', modelId: '' } };
    localStorage.setItem('heijin.ai.v1', JSON.stringify(config));
  });
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  const failure = isMobile ? page.getByRole('dialog', { name: '重试与变更详情' }) : page.locator('.workflow-errors');
  await expect(failure).toContainText('【群聊回复】当前跟随主角与现场，但此前保留的独立配置引用了已不存在的渠道。');
  await failure.getByText('前往设置', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const row = dialog.locator('[data-model-route="phoneGroup"]');
  await expect(row).toBeInViewport();
  await row.getByRole('button', { name: '清除失效的独立配置' }).click();
  await dialog.getByRole('button', { name: '保存 AI 配置' }).click();
  await expect(dialog.locator('.ai-save-bar')).toContainText('已保存');
  await dialog.getByRole('button', { name: '关闭资料界面' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await stored(page)).toEqual(before);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.ai.v1')!).routes.phoneGroup)).toEqual({ mode: 'follow-phone' });
  expect(calls).toEqual([]);
  await openGameTools(page);
  await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  await waitForCommittedTurn(page, 1);
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
});

test('默认模型修复 · 开局从诊断进入渠道，补回场外依赖的默认模型后手动继续', { tag: '@ui-webkit' }, async ({ page, isMobile }) => {
  await seed(page);
  const { calls } = await mock(page);
  const before = await stored(page);
  await page.evaluate(() => {
    const config = JSON.parse(localStorage.getItem('heijin.ai.v1')!);
    config.channels[0].defaultModel = ' world ';
    config.routes.world.modelId = '';
    localStorage.setItem('heijin.ai.v1', JSON.stringify(config));
  });
  const settings = () => page.evaluate(() => ({
    config: JSON.parse(localStorage.getItem('heijin.ai.v1')!),
    credentials: [localStorage, sessionStorage].map(store =>
      Object.fromEntries(Object.entries(store).filter(([key]) => key.startsWith('heijin.credential.v1:')))),
  }));
  const original = await settings();
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  const failure = isMobile ? page.getByRole('dialog', { name: '重试与变更详情' }) : page.locator('.workflow-errors');
  await expect(failure).toContainText('模型 ID 首尾有空白');
  await failure.getByText('前往设置', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const input = dialog.getByLabel('默认模型 ID', { exact: true });
  const save = dialog.getByRole('button', { name: '保存 AI 配置', exact: true });
  await expect(input).toBeInViewport();
  await expect(input).toHaveValue(' world ');
  await dialog.getByRole('button', { name: '清除默认模型', exact: true }).click();
  await expect(input).toHaveValue('');
  await expect(save).toBeDisabled();
  await expect(dialog).toContainText('场外与网络');
  await input.fill('world');
  await expect(input).toBeFocused();
  expect(await settings()).toEqual(original);
  await save.click();
  await expect(dialog.locator('.ai-save-bar')).toContainText('已保存');
  await dialog.getByRole('button', { name: '关闭资料界面' }).click();
  await expect(dialog).toHaveCount(0);
  const [channel] = original.config.channels;
  expect(await settings()).toEqual({ ...original, config: { ...original.config, channels: [{ ...channel, defaultModel: 'world' }] } });
  expect(await stored(page)).toEqual(before);
  expect(calls).toEqual([]);
  await openGameTools(page);
  await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  await waitForCommittedTurn(page, 1);
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
});

test('世界书预算为零，World 说明和命令只有开标签时，开局仍一次结算', { tag: '@core' }, async ({ page }) => {
  await seed(page, false, false, undefined, false, false);
  const foundation = '必留旧港资料' + '潮'.repeat(1800);
  await page.evaluate(async (foundation) => {
    const { WorldbookLibrary } = await import('/src/services/storage/worldbookLibrary.ts' as string);
    const opened = await WorldbookLibrary.open();
    if (!opened.ok) throw Error(opened.code);
    const lib = opened.library;
    try {
      const book = await lib.createBook('港口常驻资料');
      if (!book.ok) throw Error(book.code);
      const { bookId, versionId } = book.release;
      const saved = await lib.reviseBook(bookId, {
        purpose: 'main',
        add: [
          { entryId: 'base', constant: true, content: foundation },
          { entryId: 'meal', keys: ['用餐'], content: '补充资料不占用必要请求' },
        ],
      }, { baseVersionId: versionId });
      if (!saved.ok || !(await lib.setSlot(0, bookId)).ok) throw Error('无法启用主世界书');
      if (!(await lib.savePreferences({ ...await lib.preferences(), contextTokens: 1000 })).ok)
        throw Error('无法设置世界书预算参考');
    } finally { lib.close(); }
  }, foundation);
  await openPreparedGame(page);
  const wires = watchMockDispatch(page);
  const request = page.waitForRequest(req => req.url().startsWith('https://auto-settlement.mock.invalid/') && req.postDataJSON()?.model === 'world');
  const server = await mock(page);
  server.control.world = geminiWorldResponse;
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  await settled(page);
  const { messages } = (await request).postDataJSON() as { messages: { content: string }[] };
  const context = messages.find(message => message.content.startsWith('<GAME_CONTEXT>'))!;
  expect(JSON.parse(context.content.split('\n')[1]).EVENT_SCHEDULE.nearby).toMatchObject({ count: 0, ongoingTotal: 0, softLimit: 8, events: [] });
  expect((await stored(page)).state.turnNumber).toBe(1);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  expect(wires.map(wire => wire.model)).toEqual(server.calls);
  for (const wire of wires) {
    expect(JSON.stringify(wire.messages).split(foundation)).toHaveLength(2);
    expect(JSON.stringify(wire.messages)).not.toContain('PLAYER_WORLDBOOK');
  }
  await openStageRaw(page, 'world');
  expect(await page.getByLabel('场外与网络模型完整原文').textContent()).toBe(geminiWorldResponse);
  await page.getByLabel('场外与网络原文内容').selectOption('diagnostics');
  const diagnostic = JSON.parse(await page.getByLabel('场外与网络安全响应诊断').inputValue());
  expect(diagnostic.nearbyEvents).toMatchObject({ before: 0, count: 0, ongoingTotal: 0, softLimitExceeded: false });
});

test('NPC 建档记录年龄，缺失的年龄随下一回合补齐并保留生日', { tag: '@core' }, async ({ page }) => {
  await seed(page);
  const server = await mock(page);
  const visitor = { kind: 'ordinary', identityKey: 'visitor', name: '许宁', aliases: [], skills: [], onScene: true,
    locationId: 'chongqing', affinity: 0, relationshipText: '初次见面', memories: [], knownInformation: [] };
  server.control.narrative = '许宁是三十二岁的钟表修理师。同行的周遥只提到自己在十月十九日过生日。';
  server.control.entities = '<接触者>["visitor","friend"]</接触者>' + variableTextEnvelope(`<命令>
set npc[visitor] = ${JSON.stringify({ ...visitor, age: 32 })}
set npc[friend] = ${JSON.stringify({ ...visitor, identityKey: 'friend', name: '周遥', birthDate: { month: 10, day: 19 } })}
</命令>`);
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  await settled(page);

  const readAge = async (name: string, expected: string) => {
    const detail = await selectNpc(page, name);
    await expect(detail.locator('dt').filter({ hasText: /^年龄$/ }).locator('..').locator('dd')).toHaveText(expected);
  };
  await openNpcRoster(page);
  await readAge('许宁', '32');
  await readAge('周遥', '未记录');
  await closeNpcRoster(page);

  server.control.narrative = '与周遥整理资料时，周遥说自己目前三十岁，再过一天就是生日。';
  server.control.entities = undefined;
  server.control.scene = variableTextEnvelope(`<命令>
set npc[friend].age = 30
set worldClock = "2026-10-18T08:20:00+08:00"
</命令>`);
  await page.getByLabel('你的行动', { exact: true }).fill('与周遥整理资料');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await waitForCommittedTurn(page, 2);
  await page.reload();
  await openNpcRoster(page);
  await readAge('周遥', '30');
  await expect(page.getByRole('region', { name: '人物详情' })).toContainText('1995年10月19日');
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'story', 'entities', 'variables', 'world']);
});

test('变形且未闭合的 thinking 中的 World 命令示例不结算', { tag: '@core' }, async ({ page }) => {
  await seed(page);
  const server = await mock(page);
  const raw = `＜ THINKING ＞以下只是命令示例：\n<命令>${JSON.stringify({
    worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [],
  })}</命令>`;
  server.control.world = raw;
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  await expect.poll(async () => (await stored(page)).draft.stageStatus.world).toBe('failed');
  const saved = await stored(page);
  expect(saved.state.turnNumber).toBe(0);
  expect(saved.draft.world).toBeUndefined();
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  const dialog = page.getByRole('dialog', { name: '重试与变更详情', exact: true });
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await openStageRaw(page, 'world');
  expect(await page.getByLabel('场外与网络模型完整原文').textContent()).toBe(raw);
});

async function expandSettlementSummary(page: Page, skipped: number) {
  await closeWorkflowSheet(page);
  const close = page.getByRole('button',{name:'收起四阶段详情',exact:true});
  if (await close.isVisible()) await close.click();
  const summary = page.getByText(`本回合已结算，跳过 ${skipped} 项更新`,{exact:true});
  await expect(summary).toBeVisible();
  await summary.click({timeout:10_000});
  return summary;
}

test('完整原文可读，开局与下一条行动各自动结算一次，刷新和空待输入不调用模型', async ({ page, isMobile }, info) => {
  test.skip(isMobile, '电脑端流程测试，手机界面由 mobile-* 专项覆盖');
  await seed(page); const server = await mock(page);
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click(); await settled(page);
  let data = await stored(page); expect(data.state.turnNumber).toBe(1); expect(data.state.economy.balances.CNY.cash).toBe(7000); expect(data.draft.userInput).toBe(''); expect(server.calls).toEqual(['story','entities','variables','world']);
  await openStageRaw(page, 'variables');
  await expect(page.getByLabel('主角与现场模型完整原文')).toHaveText(server.responses.variables, { useInnerText: false });
  expect(await page.getByLabel('主角与现场模型完整原文').textContent()).toBe(server.responses.variables);
  await openStageRaw(page, 'world'); expect(await page.getByLabel('场外与网络模型完整原文').textContent()).toBe(server.responses.world);
  await page.getByLabel('你的行动', { exact: true }).fill('继续在街边用餐'); await page.getByRole('button', { name: '发送', exact: true }).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2);
  await settled(page); data = await stored(page); expect(data.state.turnNumber).toBe(2); expect(data.state.economy.balances.CNY.cash).toBe(4000); expect(data.state.journal).toHaveLength(2); expect(data.draft.userInput).toBe(''); expect(server.calls).toHaveLength(8);
  await page.reload(); await openGameTools(page); await settled(page); expect(await stored(page)).toEqual(data); expect(server.calls).toHaveLength(8);
  await openStageRaw(page, 'variables'); await expect(page.locator('.stage-responses')).toContainText('本页面没有可恢复的模型原文');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('auto-settlement-raw-output.png') });
});
test('World字段错误定位为跳过，临时原文可读，合规更新一次结算', async ({page}) => {
  await seed(page); const server = await mock(page); server.control.bad = true;
  await requestMockWorld(page, '自动生成开局');
  await expandSettlementSummary(page,1);
  await expect(page.locator('.wf-rejected-updates')).toContainText('内部事件');
  await expect(page.locator('.wf-rejected-updates')).toContainText('预计结束时间');
  await expect(page.locator('.wf-rejected-updates')).toContainText('事件规划字段不完整');
  const storedGame = await stored(page);
  expect(storedGame.state.events.review).toBeUndefined();
  expect(storedGame.state.turnNumber).toBe(1);
  expect(server.calls).toEqual(['story','entities','variables','world']);
  await openStageRaw(page,'world');
  expect(await page.getByLabel('场外与网络模型完整原文').textContent()).toBe(server.responses.world);
});

test('发送下一条行动仅绑定草稿，commit日志必须等到三阶段完成才开始', async ({ page, isMobile }) => {
  test.skip(isMobile, '电脑端流程测试，手机界面由 mobile-* 专项覆盖');
  // 仅观察真实日志函数的调用，不替换返回值、工作流或存储行为。
  await page.route('**/src/ui/game/runtimeLog.ts*', async route => {
    // 仅本地 Vite 模块读取可重试一次 ECONNRESET；不重试任何模型或业务请求。
    const response = await route.fetch({ maxRetries: 1 }), source = await response.text();
    const anchor = 'const label = runtimeStageNames[stage];';
    expect(source).toContain(anchor);
    await route.fulfill({ response, body: source.replace(anchor, `${anchor}\n(window.__commitAudit ??= []).push({stage, kind});`) });
  });
  const commits = (kind: string) => page.evaluate(kind => {
    const events: unknown = Reflect.get(window, '__commitAudit');
    return Array.isArray(events) ? events.filter((entry: unknown) => entry && typeof entry === 'object' && 'stage' in entry && 'kind' in entry && entry.stage === 'commit' && entry.kind === kind).length : 0;
  }, kind);
  await seed(page); const server = await mock(page);
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click(); await settled(page);
  expect(await commits('started')).toBe(1); expect(await commits('completed')).toBe(1);
  let release!: () => void; server.control.hold = new Promise<void>(resolve => { release = resolve; });
  await page.getByLabel('你的行动', { exact: true }).fill('继续在街边用餐');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(() => server.calls.length).toBe(8);
  try {
    expect((await stored(page)).state.turnNumber).toBe(1);
    expect(await commits('started')).toBe(1); expect(await commits('completed')).toBe(1);
  } finally { release(); }
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2); await settled(page);
  expect(await commits('started')).toBe(2); expect(await commits('completed')).toBe(2);
  await page.reload(); await openGameTools(page); await settled(page); expect(server.calls).toHaveLength(8);
});

test('同批新建接触者和无权限更新：草稿保留有效名单，一次请求后四阶段结算', async ({page}) => {
  await seed(page);
  const server = await mock(page);
  const before = await stored(page);
  const visitor = {kind:'ordinary',identityKey:'visit-test',name:'来访者',aliases:[],skills:[],onScene:true,
    locationId:'chongqing',affinity:0,relationshipText:'初次见面',memories:[],knownInformation:[]};
  server.control.entities = '<接触者>["visitor"]</接触者>' + variableTextEnvelope('<说明>记录会面。</说明>\n<命令>\n' + [
    'set npc[visitor] = '+JSON.stringify(visitor),
    'set npc[npc-a].onScene = true',
    'push npc[visitor].memories = {"text":"收到资料","knowledgeKind":"observed","knowledgeSource":"本人在场","visibility":"npc_private"}',
    'set npc[scene].onScene = false',
  ].join('\n') + '\n</命令>');
  let release!: () => void;
  server.control.hold = new Promise<void>(resolve => { release = resolve; });
  await page.getByRole('button', {name:'自动生成开局',exact:true}).click();
  try {
    await expect.poll(() => server.calls).toEqual(['story','entities','variables','world']);
    const pending = await stored(page);
    expect(pending.state).toEqual(before.state);
    expect(pending.draft.entities.contactedNpcIds).toEqual(['visitor']);
    expect(pending.draft.entities.result.settlement.skipped).toMatchObject([{commandIndex:1,reason:'permission'}]);
  } finally { release(); }
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(before.state.turnNumber + 1);
  const next = await stored(page);
  expect(next.state.revision).toBe(before.state.revision + 1);
  expect(next.state.npc.visitor.memories).toHaveLength(1);
  expect(next.state.npc.scene.onScene).toBe(false);
  expect(next.state.npc['npc-a']).toEqual(before.state.npc['npc-a']);
  await page.reload();
  expect(await stored(page)).toEqual(next);
  expect(server.calls).toEqual(['story','entities','variables','world']);
});

test('隔离建档后：World 丢掉依赖命令并照常结算', async ({page}) => {
  await seed(page);
  const server = await mock(page);
  const before = await stored(page);
  server.control.entities = '<接触者>["visitor"]</接触者>' + variableTextEnvelope(
    '<说明>记录现场。</说明>\n<命令>\nset npc[visitor] = {"kind":"ordinary"}\nset npc[scene].healthText = "精神良好"\n</命令>');
  server.control.world = JSON.stringify({worldCommands:[{type:'UpdateNpc', commandId:'visit-again', evidence:'合成资料',
    npcId:'visitor', expectedRevision:0, changes:{healthText:'良好'}}], taskCommands:[], eventCommands:[], visibleHooks:[], unresolved:[]});
  await page.getByRole('button',{name:'自动生成开局',exact:true}).click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(before.state.turnNumber + 1);
  const saved = await stored(page);
  expect(saved.state.revision).toBe(before.state.revision + 1);
  expect(saved.state.npc.visitor).toBeUndefined();
  expect(saved.state.npc.scene.healthText).toBe('精神良好');
  const diagnostics = saved.state.journal.at(-1).settlement;
  expect(diagnostics.entities).toMatchObject({ accepted: 1, skipped: [{ commandIndex: 0 }] });
  expect(diagnostics.world).toMatchObject({ accepted: 0, skipped: [{ commandIndex: 0, reason: 'dependency' }] });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  expect(await stored(page)).toEqual(saved);
  expect(server.calls).toEqual(['story','entities','variables','world']);
});

for (const stream of [false, true]) {
  test(`DeepSeek ${stream ? 'SSE' : 'JSON'}：地点覆盖可隔离并结算，失效实体引用保留正式存档`, async ({ page }) => {
    test.setTimeout(60_000);
    await seed(page, true, false, { stream, relay: stream ? 'off' : 'auto' });
    const server = await mock(page);
    const relayed: string[] = [];
    await page.route('**/api/ai-relay?**', async route => {
      relayed.push(route.request().method());
      await route.abort();
    });
    const before = await stored(page);
    server.control.entities = '<接触者>[]</接触者>' + variableTextEnvelope('<命令>\n' + [
      'set npc[scene].locationId = "' + before.state.protagonist.locationId + '"',
      'set npc[scene].locationId = null',
      'set npc[scene].healthText = "精神好"',
    ].join('\n') + '\n</命令>');
    await page.getByRole('button', {name:'自动生成开局',exact:true}).click();
    await expect.poll(async () => (await stored(page)).state.turnNumber, {timeout:20_000}).toBe(1);
    const first = await stored(page);
    expect(first.state.revision).toBe(before.state.revision + 1);
    expect(first.state.npc.scene).toMatchObject({locationId:before.state.protagonist.locationId,onScene:true,healthText:'精神好'});
    expect(first.state.journal[0].settlement?.entities).toMatchObject({accepted:2,skipped:[{commandIndex:1,field:'locationId'}]});

    server.control.entities = '<接触者>[]</接触者>' + variableTextEnvelope(
      '<命令>\nset locations[private-place] = {"name":null}\n</命令>');
    server.control.variables = '<命令>\nset protagonist.emotionText = "安心"\nset protagonist.locationId = "private-place"\n</命令>';
    await closeWorkflowSheet(page);
    await page.getByLabel('你的行动', {exact:true}).fill('继续在街边用餐');
    const submit = page.getByRole('button', {name:'发送',exact:true});
    await submit.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect.poll(async () => (await stored(page)).state.turnNumber, {timeout:15_000}).toBe(2);
    const saved = await stored(page);
    expect(saved.state.revision).toBe(first.state.revision + 1);
    expect(saved.state.locations['private-place']).toBeUndefined();
    expect(saved.state.protagonist.locationId).toBe(first.state.protagonist.locationId);
    expect(saved.state.protagonist.emotionText).toBe('安心');
    expect(saved.state.economy.balances.CNY.cash).toBe(first.state.economy.balances.CNY.cash);
    expect(saved.state.journal.at(-1).settlement).toMatchObject({
      entities: { accepted: 0, skipped: [{ commandIndex: 0 }] },
      variables: { accepted: 1, skipped: [{ commandIndex: 1, reason: 'dependency' }] },
    });
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.reload();
    expect(await stored(page)).toEqual(saved);
    expect(server.calls).toEqual(['story','entities','variables','world','story','entities','variables','world']);
    expect(server.variableStreaming).toEqual([stream,stream]);
    expect(relayed).toEqual([]);
  });
}

test('NPC场景位置与World字段错误各自隔离，独立主角状态照常结算', async ({page}) => {
  await seed(page, true); const server = await mock(page);
  const before=await stored(page);
  server.control.variables='<命令>\nset worldClock = "2026-10-18T08:10:00+08:00"\nset npc[scene].locationId = null\nset protagonist.emotionText = "安心"\n</命令>';
  server.control.bad=true;
  await requestMockWorld(page, '自动生成开局');
  await expandSettlementSummary(page,2);
  await expect(page.getByRole('heading',{name:/第 1 条.*人物.*人物与实体/u})).toBeVisible();
  await expect(page.getByRole('heading',{name:/第 1 条.*事件.*场外与网络/u})).toBeVisible();
  const settledGame=await stored(page);
  expect(server.responses.entities).toContain('<接触者>["scene"]</接触者>');
  expect(before.state.npc.scene.appearedInStory).toBeUndefined();
  expect(settledGame.state.npc.scene).toEqual({ ...before.state.npc.scene, appearedInStory: true });
  expect(settledGame.state.protagonist.emotionText).toBe('安心');
  expect(settledGame.state.events.review).toBeUndefined();
  expect(server.calls).toEqual(['story','entities','variables','world']);
});

async function openingReceipts(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return (await repo.exportRaw('save-a')).records.turnReceipts; }
    finally { repo.close(); }
  });
}

test('源三标签截断保留正文；明确恢复后四操作自动结算并完整显示原文', async ({ page, isMobile }, info) => {
  test.skip(isMobile, '电脑端流程测试，手机界面由 mobile-* 专项覆盖');
  await seed(page); const server = await mock(page), before = await stored(page);
  // Match the incomplete assignment already rejected by candidate-envelope-runtime.test.ts.
  server.control.scene = `<命令>set worldClock = "${projectedTime}"\nset worldClock =`;
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  await expect(page.getByTestId('runtime-log')).toContainText('解析三个标签区块');
  await expect(page.getByTestId('runtime-log')).toContainText('错误码：variable_text_syntax');
  const failed = await stored(page); expect(failed.state).toEqual(before.state); expect(failed.draft.story).toBeDefined();
  expect(failed.draft.variables).toBeUndefined(); expect(failed.draft.world).toBeUndefined();
  expect(await openingReceipts(page)).toEqual([]);
  expect(server.calls).toEqual(['story','entities','variables']);
  server.control.scene = '<thinking>本轮变量变化分析结果。</thinking>\n<说明>\n- 用餐并更新技能记录。\n</说明>\n<命令>\nset worldClock = "2026-10-18T08:10:00+08:00"\nset protagonist = {"emotionText":"安心","skills":["驾驶","急救"]}\nadd economy.balances[CNY].cash = -3000\npush protagonist.skills = "烹饪"\ndelete protagonist.skills[0]\n</命令>';
  await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click(); await settled(page);
  const data = await stored(page); expect(data.state.turnNumber).toBe(1); expect(data.state.economy.balances.CNY.cash).toBe(7000); expect(data.state.protagonist.skills).toEqual(['急救','烹饪']);
  expect(data.state.worldClock).toBe(projectedTime);
  expect(data.state.protagonist.emotionText).toBe('安心');
  expect(data.state.revision).toBe(before.state.revision + 1);
  expect(data.state.journal).toHaveLength(1);
  expect(data.state.journal[0].story).toEqual(failed.draft.story);
  const receipts = await openingReceipts(page);
  expect(receipts).toHaveLength(1);
  expect(server.calls).toEqual(['story','entities','variables','variables','world']); expect(data.draft.userInput).toBe('');
  await openStageRaw(page, 'variables');
  expect(await page.getByLabel('主角与现场模型完整原文').textContent()).toBe(server.responses.variables);
  await page.screenshot({ path: info.outputPath('source-variable-protocol.png') });
  await page.reload(); await openGameTools(page); await settled(page); expect(await stored(page)).toEqual(data); expect(server.calls).toHaveLength(5);
  expect(await openingReceipts(page)).toEqual(receipts);
});

test('Variables 命令完整但缺少闭标签时自动恢复，一次结算并保留原文', async ({ page }) => {
  await seed(page);
  const server = await mock(page), before = await stored(page);
  const raw = '<thinking>本轮状态分析。</thinking><说明>- 更新本幕变量。</说明><命令>set protagonist.emotionText = "安心"';
  server.control.scene = raw;
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  await settled(page);
  const data = await stored(page), receipts = await openingReceipts(page);
  expect(data.state).toMatchObject({ turnNumber: 1, revision: before.state.revision + 1,
    protagonist: { emotionText: '安心' } });
  expect(data.state.journal).toHaveLength(1);
  expect(receipts).toHaveLength(1);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  await openStageRaw(page, 'variables');
  expect(await page.getByLabel('主角与现场模型完整原文').textContent()).toBe(raw);
  await page.reload();
  await openGameTools(page);
  await settled(page);
  expect(await stored(page)).toEqual(data);
  expect(await openingReceipts(page)).toEqual(receipts);
  expect(server.calls).toHaveLength(4);
});

test('候选写库配额失败显示具体步骤而非unknown，保留正文后只补失败阶段', async ({ page, isMobile }) => {
  test.skip(isMobile, '电脑端流程测试，手机界面由 mobile-* 专项覆盖');
  await seed(page); const server = await mock(page), before = await stored(page);
  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), original = SaveRepository.prototype.saveDraft;
    Reflect.set(window, '__failSourceSave', true);
    SaveRepository.prototype.saveDraft = async function(this: unknown, ...args: unknown[]) {
      const next = args[0], status = next && typeof next === 'object' && 'stageStatus' in next ? next.stageStatus : undefined;
      if (Reflect.get(window, '__failSourceSave') && status && typeof status === 'object' && 'variables' in status && status.variables === 'ready')
        throw new DOMException('private-storage-detail', 'QuotaExceededError');
      return Reflect.apply(original, this, args);
    };
  });
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  const log = page.getByTestId('runtime-log'); await expect(log).toContainText('错误码：storage'); await expect(log).toContainText('保存变量候选');
  await expect(log).not.toContainText('private-storage-detail');
  const failed = await stored(page); expect(failed.state).toEqual(before.state); expect(failed.draft.story).toBeDefined(); expect(failed.draft.stageStatus.variables).toBe('failed');
  expect(server.calls).toEqual(['story','entities','variables']);
  await page.evaluate(() => Reflect.set(window, '__failSourceSave', false));
  await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click(); await settled(page);
  const committed = await stored(page); expect(committed.state.turnNumber).toBe(1); expect(committed.state.economy.balances.CNY.cash).toBe(7000);
  expect(server.calls).toEqual(['story','entities','variables','variables','world']);
});

test('时间诊断保留重排前文本编号，原文可读，独立更新刷新后仍在', async ({page}) => {
  await seed(page); const server=await mock(page), before=await stored(page);
  server.control.variables='<命令>\nset protagonist.emotionText = "从容"\nset npc[scene].lastInteractionAt = "2026-10-18T09:00:00+08:00"\nset worldClock = "2026-10-18T08:10:00+08:00"\n</命令>';
  await requestMockWorld(page, '自动生成开局');
  const summary=await expandSettlementSummary(page,1);
  await expect(page.getByRole('heading',{name:/第 1 条.*人物.*人物与实体/u})).toBeVisible();
  await expect(page.locator('.wf-rejected-updates')).toContainText('时间');
  const committed=await stored(page);
  expect(committed.state.npc.scene.lastInteractionAt).toBe(before.state.npc.scene.lastInteractionAt);
  expect(committed.state.protagonist.emotionText).toBe('从容');
  await openStageRaw(page,'entities');
  expect(await page.getByLabel('人物与实体模型完整原文').textContent()).toBe(server.responses.entities);
  await page.reload(); await expect(summary).toBeVisible(); expect(await stored(page)).toEqual(committed);
  expect(server.calls).toEqual(['story','entities','variables','world']);
});

test('认知与组织字段错误各自隔离，World外层不合法时只重试World', async ({page}) => {
  await seed(page); const server=await mock(page), before=await stored(page);
  server.control.variables='<命令>\npush npc[scene].knownInformation = {"text":"收到安排","source":"当面通知","learnedAt":"2026-10-18T08:00:00+08:00"}\n</命令>';
  const world = {worldCommands:[{type:'CreateOrganization',commandId:'create-community',evidence:'登记社区团队',organization:{
    id:'org-community',name:'社区团队',kind:'civil',description:'日常协调',protagonistRelation:'暂无往来',
    relationHistory:['不应预填的历史'],keyNpcIds:[],currentTaskIds:[],activities:[],
  }}],taskCommands:[],eventCommands:[],visibleHooks:[],unresolved:[]};
  server.control.world=JSON.stringify({...world,timelineCandidates:[{eventId:'invented'}]});
  await page.getByRole('button',{name:'自动生成开局',exact:true}).click();
  await expect.poll(async()=>(await stored(page)).draft.stageStatus.world).toBe('failed');
  const failed=await stored(page);
  expect(failed.state).toEqual(before.state);
  expect(failed.draft.entities.result.settlement.skipped).toMatchObject([{commandIndex:0,category:'person'}]);
  const dialog=page.getByRole('dialog',{name:'重试与变更详情',exact:true});
  if(await dialog.isVisible()) await dialog.getByRole('button',{name:'关闭资料界面',exact:true}).click();
  server.control.world=JSON.stringify(world);
  await openGameTools(page);
  await page.getByRole('button',{name:'继续未完成阶段',exact:true}).click();
  await expect(page.getByText('本回合已结算，跳过 2 项更新',{exact:true})).toBeVisible();
  const saved=await stored(page);
  expect(saved.state.journal.at(-1)?.story).toEqual(failed.draft.story);
  expect(saved.state.npc.scene.knownInformation).toEqual(before.state.npc.scene.knownInformation);
  expect(saved.state.organizations['org-community']).toBeUndefined();
  expect(saved.state.timeline).toEqual(before.state.timeline);
  expect(server.calls).toEqual(['story','entities','variables','world','world']);
});

test('#186 World重复写入Variables本轮组织字段：以Variables为准剔除，阶段不失败，在未通过页说明', async ({ page }, info) => {
  await seed(page, false, true); const server = await mock(page);
  server.control.variables = '<命令>\nset worldClock = "2026-10-18T08:10:00+08:00"\nset organizations[org-shop].state = {"operatingStatus":"正文确认：今晚照常营业"}\n</命令>';
  server.control.world = JSON.stringify({ worldCommands: [{ type: 'UpdateOrganization', commandId: 'world-shop', evidence: '后台推演', organizationId: 'org-shop', expectedRevision: 0,
    changes: { operatingStatus: '模型另写：暂停营业', ownershipText: '股权结构不变' } }], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
  await requestMockWorld(page, '自动生成开局'); await settled(page);
  const committed = await stored(page);
  expect(committed.state.organizations['org-shop']).toMatchObject({ operatingStatus: '正文确认：今晚照常营业', ownershipText: '股权结构不变' });
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  await openWorkflowDiagnostics(page); await expect(page.getByTestId('runtime-log')).not.toContainText('scene_write_conflict');
  // 模型原文保留被忽略的字段，玩家可查看落选字段及结算结果。
  await openStageRaw(page, 'world'); expect(await page.getByLabel('场外与网络模型完整原文').textContent()).toBe(server.responses.world);
  const notes = page.locator('.wf-stage .stage-notes');
  await expect(notes).toContainText('程序处理说明'); await expect(notes).toContainText('operatingStatus 的值与变量阶段不同，以变量阶段为准');
  await openStageTab(page, 'world', '未通过');
  const rejected = page.getByRole('tabpanel', {name:/^未通过/u});
  await expect(rejected).toContainText('街口商行');
  await expect(rejected).toContainText('经营状态');
  await expect(rejected).toContainText('所列资料未应用，其余通过的部分已按规则结算');
  await expect(page.getByLabel('场外与网络规范化结果')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('world-scene-write-notes.png') });
});

test('诊断写入失败时保留部分结算，刷新后如实显示影响范围，查看不请求模型', async ({ page }) => {
  await seed(page, false, true);
  const server = await mock(page);
  const requests = watchMockDispatch(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const pending = put.apply(this, args);
      if (this.name === 'workflowInspection') this.transaction.abort();
      return pending;
    };
  });
  server.control.variables = '<命令>\nset worldClock = "2026-10-18T08:10:00+08:00"\nset organizations[org-shop].state = {"operatingStatus":"今晚照常营业"}\n</命令>';
  server.control.world = JSON.stringify({ worldCommands: [{ type: 'UpdateOrganization', commandId: 'world-partial', evidence: '后台推演', organizationId: 'org-shop', expectedRevision: 0,
    changes: { operatingStatus: '另写暂停营业', ownershipText: '股权结构不变' } }], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
  await requestMockWorld(page, '自动生成开局');
  await settled(page);
  const committed = await stored(page);
  expect(committed.state.organizations['org-shop']).toMatchObject({ operatingStatus: '今晚照常营业', ownershipText: '股权结构不变' });
  expect(committed.state.journal.at(-1)?.settlement?.world).toMatchObject({ accepted: 1, skipped: [{ reason: 'conflict' }] });
  expect(await storedInspection(page)).toEqual({ turns: [] });

  for (const refresh of [false, true]) {
    if (refresh) { await page.reload(); await openGameTools(page); await settled(page); }
    await openStageTab(page, 'world', '未通过');
    const rejected = page.getByRole('tabpanel', { name: /^未通过/u });
    await expect(rejected).toContainText('此命令存在未应用的更新，具体影响范围未保留');
    await expect(rejected).not.toContainText('本条更新未应用');
    expect(await stored(page)).toEqual(committed);
  }
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  expect(requests.map(entry => entry.model)).toEqual(server.calls);
});

for (const group of ['taskCommands','eventCommands'] as const) {
  test(`#190 ${group} 的非法分组命令跳过，独立 World 字段仍保存`,async ({page},info)=>{
    await seed(page,false,true);const server=await mock(page);
    server.control.variables='<命令>\nset worldClock = "2026-10-18T08:10:00+08:00"\nset organizations[org-shop].state = {"operatingStatus":"正文确认照常营业"}\n</命令>';
    const repeated={type:'UpdateOrganization',commandId:'repeated-shop',evidence:'后台',organizationId:'org-shop',expectedRevision:0,changes:{operatingStatus:'World重复值'}};
    const independent={...repeated,commandId:'independent-shop',changes:{ownershipText:'World独立合法字段'}};
    server.control.world=JSON.stringify({worldCommands:[repeated,independent],taskCommands:[],eventCommands:[],visibleHooks:[],unresolved:[],[group]:[{...repeated,commandId:'wrong-group'}]});
    await requestMockWorld(page, '自动生成开局');
    await expandSettlementSummary(page,2);
    const records = page.locator('.wf-rejected-updates > li');
    await expect(records).toHaveCount(2);
    await expect(records.nth(0)).toContainText('经营状态');
    await expect(records.nth(0)).toContainText('保留前置阶段确认的结果');
    await records.nth(1).getByText('技术详情',{exact:true}).click();
    await expect(records.nth(1)).toContainText(`${group}.0`);
    const saved=await stored(page);
    expect(saved.state.journal.at(-1)?.settlement?.world).toMatchObject({accepted:1,skipped:[
      {group:'worldCommands',commandIndex:0,reason:'conflict'},
      {group,commandIndex:2,groupIndex:0},
    ]});
    const inspection = await storedInspection(page);
    expect(inspection.turns.at(-1).rows).toMatchObject([{stage:'world',rows:[
      {detail:{normalization:true,fields:['operatingStatus']}},
      {detail:{rule:'command_structure'}},
    ]}]);
    expect(saved.state.organizations['org-shop']).toMatchObject({operatingStatus:'正文确认照常营业',ownershipText:'World独立合法字段'});
    expect(saved.state.revision).toBe(1);expect(saved.state.journal).toHaveLength(1);
    expect(server.calls).toEqual(['story','entities','variables','world']);
    await openStageRaw(page,'world');
    expect(await page.getByLabel('场外与网络模型完整原文').textContent()).toBe(server.responses.world);
    expect(await stored(page)).toEqual(saved);
    await page.screenshot({path:info.outputPath(`world-skipped-${group}.png`)});
  });
}

test('#193 刷新后只重试World，取消、重复点击与跨标签竞争不重跑上游或重复结算', async ({ page, context, isMobile }, info) => {
  test.setTimeout(90_000);
  await seed(page, false, true);
  const server = await mock(page);
  await page.getByRole('button', {name:'自动生成开局',exact:true}).click();
  await settled(page);
  const baseline = await stored(page);
  const boundAction = '在报亭买一份报纸，看看街边情况';
  const worldChange = {type:'UpdateOrganization',commandId:'org-background',evidence:'合成背景行动',
    organizationId:'org-shop',expectedRevision:baseline.state.revision,changes:{operatingStatus:'上午盘点后开门'}};
  const task = {id:'stock-check-a',actorRef:{kind:'organization',id:'org-shop'},goal:'内部盘点合成样品',
    startAt:'2026-10-18T08:10:00+08:00',dueAt:'2026-10-18T09:00:00+08:00',status:'active',prerequisites:[],blockers:[]};
  const planned = {type:'SaveTask',commandId:'background-task',evidence:'合成内部说明',task};
  const valid = {worldCommands:[worldChange],taskCommands:[planned],eventCommands:[],visibleHooks:[],unresolved:[]};
  server.control.world = '{"worldCommands": [';
  await page.getByLabel('你的行动',{exact:true}).fill(boundAction);
  await page.getByRole('button',{name:'发送',exact:true}).click();
  await expect.poll(async () => (await stored(page)).draft.stageStatus.world).toBe('failed');
  const failed = await stored(page);
  expect(failed.state).toEqual(baseline.state);
  expect(failed.draft).toMatchObject({userInput:boundAction,stageStatus:{story:'ready',variables:'ready',world:'failed'},
    variables:{validation:'validated'}});
  expect(failed.draft.world).toBeUndefined();
  expect(server.calls).toEqual(['story','entities','variables','world','story','entities','variables','world']);
  const modal = page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'重试与变更详情',exact:true})});
  if (!isMobile) await openWorkflowDiagnostics(page);
  const log = isMobile ? modal.getByTestId('runtime-log') : page.getByTestId('runtime-log');
  await expect(log).toContainText('invalid_json');
  await expect(log).not.toContainText('内部盘点合成样品');
  if (isMobile) await modal.getByRole('button',{name:'关闭资料界面',exact:true}).click();
  await page.reload();
  await openGameTools(page);
  expect(await stored(page)).toEqual(failed);
  expect(server.calls).toHaveLength(8);
  const hint = page.locator(isMobile ? '.wf-ft .workflow-fee' : '.workflow-primary small');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText('本次仅重试场外与网络，保留已通过的正文和变量。重新请求可能产生模型费用。');
  await page.screenshot({path:info.outputPath('world-only-retry.png')});
  const retry = page.getByRole('button',{name:'继续未完成阶段',exact:true});
  const other = await context.newPage();
  let release!: () => void;
  server.control.hold = new Promise<void>(done => { release=done; });
  server.control.world = JSON.stringify(valid);
  try {
    const credential = await page.evaluate(() => Object.entries(sessionStorage)
      .find(([key]) => key.startsWith('heijin.credential.v1:')));
    expect(credential).toBeDefined();
    await other.addInitScript(([key,value]) => sessionStorage.setItem(key,value),credential!);
    const second = await mock(other);
    await other.goto('/#game/save-a');
    await openGameTools(other);
    await retry.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
    await expect.poll(() => server.calls.slice(8)).toEqual(['world']);
    await other.getByRole('button',{name:'继续未完成阶段',exact:true}).click();
    await expect(other.getByText(/此存档已有阶段请求/).first()).toBeVisible();
    expect(second.calls).toEqual([]);
    expect((await stored(other)).state).toEqual(failed.state);
    await page.getByRole('button',{name:'取消自动执行',exact:true}).click();
    server.control.hold = undefined;
    release();
    await expect(retry).toBeEnabled();
    const cancelled = await stored(page);
    expect(cancelled.state).toEqual(failed.state);
    expect(cancelled.draft).toMatchObject({userInput:boundAction,story:failed.draft.story,variables:failed.draft.variables});
    expect(cancelled.draft.world).toBeUndefined();
    expect(server.calls).toHaveLength(9);
    await retry.click();
    await settled(page);
    const committed = await stored(page);
    expect(committed.state.revision).toBe(baseline.state.revision+1);
    expect(committed.state.journal).toHaveLength(baseline.state.journal.length+1);
    expect(committed.state.journal.at(-1)?.turnId).toBe(failed.draft.turnId);
    expect(committed.state.journal.at(-1)?.story).toEqual(failed.draft.story);
    expect(committed.state.tasks['stock-check-a'].status).toBe('active');
    expect(committed.state.tasks['stock-check-b']).toBeUndefined();
    expect(committed.state.organizations['org-shop'].operatingStatus).toBe('上午盘点后开门');
    expect(server.calls).toEqual(['story','entities','variables','world','story','entities','variables','world','world','world']);
    await page.reload();
    await openGameTools(page);
    expect(await stored(page)).toEqual(committed);
    expect(server.calls).toHaveLength(10);
    expect(second.calls).toEqual([]);
  } finally {
    release();
    await other.close();
  }
});

test('普通回合天气与环境结算后重载，下一次 Story 使用已保存的两个字段', async ({ page }) => {
  await seed(page);
  const server = await mock(page);
  await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
  const scene = { weatherText: '小雨，微风，略有凉意', environmentText: '商业街人流渐密，店铺灯牌陆续亮起。' };
  server.control.variables = '<命令>\n' + Object.entries(scene)
    .map(([field, value]) => `set ${field} = ${JSON.stringify(value)}`).join('\n') + '\n</命令>';
  await closeWorkflowSheet(page);
  const action = page.getByLabel('你的行动', { exact: true });
  const send = page.getByRole('button', { name: '发送', exact: true });
  await action.fill('穿过商业街');
  await send.click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2);
  await page.reload();
  expect((await stored(page)).state).toMatchObject(scene);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'story', 'entities', 'variables', 'world']);

  server.control.variables = '<命令></命令>';
  await action.fill('在街口等人');
  const next = page.waitForRequest(request => request.url().includes('auto-settlement.mock.invalid')
    && request.method() === 'POST' && request.postDataJSON().model === 'story');
  await send.click();
  const messages: { role: string; content: string }[] = (await next).postDataJSON().messages;
  const context = messages.find(m => m.role === 'user' && m.content.startsWith('<GAME_CONTEXT>'))!;
  expect(JSON.parse(context.content.slice('<GAME_CONTEXT>\n'.length, -'\n</GAME_CONTEXT>'.length)).SAVE_STATE).toMatchObject(scene);
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(3);
  expect((await stored(page)).state).toMatchObject(scene);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'story', 'entities', 'variables', 'world', 'story', 'entities', 'variables', 'world']);
});

for (const { from, result } of [
  { from: 70, result: '接受并列 100 分且只追加一次变动' },
  { from: 69, result: '隔离前值不符的地位变动' },
]) {
  test(`后宫开局登记、下一轮人物与实体${result}并结算`, { tag: '@ui-webkit' }, async ({ page }, info) => {
    await seed(page);
    const server = await mock(page);
    const person = (id: string) => 'set npc[' + id + '] = ' + JSON.stringify({
      kind: 'ordinary', identityKey: 'identity-' + id, name: '家庭成员' + id, age: 26, gender: 'female',
      aliases: [], skills: [], onScene: true, locationId: 'chongqing', affinity: 20, relationshipText: '共同生活',
      memories: [], knownInformation: [],
    });
    const join = (id: string, to: number) => ({ op: 'join', npcId: id, identityKey: 'identity-' + id, to, reason: '双方确认了家庭安排' });
    const changes = (list: unknown[]) => 'set harem.changes = ' + JSON.stringify(list);
    server.control.variables = '<命令>\n' + [person('family-a'), person('family-b'), changes([join('family-a', 100), join('family-b', 70)])].join('\n') + '\n</命令>';
    await page.getByRole('button', { name: '自动生成开局', exact: true }).click();
    await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
    const before = (await stored(page)).state;
    const members = before.harem.members;
    for (const [id, to] of [['family-a', 100], ['family-b', 70]] as const) {
      expect(members[id].changes).toEqual([{ turnId: 'auto-opening', at: before.worldClock, from: null, to, reason: '双方确认了家庭安排' }]);
      expect(before.npc[id]).toMatchObject({ affinity: 20, relationshipText: '共同生活' });
    }
    const stages = ['story', 'entities', 'variables', 'world'];
    expect(server.calls).toEqual(stages);
    await closeWorkflowSheet(page);

    // stageFixtureReply 将这里的 harem.changes 交给人物与实体。#460 允许地位并列，前值仍须匹配。
    const score = { op: 'score', npcId: 'family-b', from, to: 100, reason: '双方确认了地位调整' };
    server.control.variables = '<命令>\n' + changes([score]) + '\n</命令>';
    await page.getByLabel('你的行动', { exact: true }).fill('继续商议安排');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(before.turnNumber + 1);
    const saved = await stored(page);
    const turn = saved.state.journal.at(-1);
    const receipts = saved.state.appliedCommands.filter((row: { turnId: string }) => row.turnId === turn.turnId);
    expect(saved.state.revision).toBe(before.revision + 1);
    expect(saved.state.npc).toEqual(before.npc);
    expect(turn.story.narrative).toContain('第2幕');
    expect(server.responses.entities).toContain(changes([score]));
    expect(server.responses.variables).not.toContain('harem.changes');
    if (from === 70) {
      expect(turn.settlement.entities).toMatchObject({ accepted: 1, skipped: [] });
      expect(receipts).toHaveLength(1);
      expect(JSON.parse(receipts[0].fingerprint)).toMatchObject({
        commandId: expect.stringMatching(/^entity-v1:/), type: 'ApplyHaremChanges', expectedRevision: before.revision, changes: [score],
      });
      const change = { turnId: turn.turnId, at: before.worldClock, from: 70, to: 100, reason: score.reason };
      const member = members['family-b'];
      expect(saved.state.harem).toEqual({ ...before.harem, members: {
        ...members, 'family-b': { ...member, changes: [...member.changes, change] },
      } });
    } else {
      expect(saved.state.harem).toEqual(before.harem);
      expect(turn.settlement.entities).toMatchObject({ accepted: 0, skipped: [{ group: 'entities', commandIndex: 0 }] });
      expect(receipts).toEqual([]);
    }
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.reload();
    await waitForCommittedTurn(page, 2);
    expect(await stored(page)).toEqual(saved);
    if (from === 70) {
      const panel = await openArchive(page, '后宫');
      await expect(panel.getByText('并列正宫中的首位', { exact: true })).toBeVisible();
      await expect(panel.locator('.household-card')).toHaveCount(2);
      for (const id of ['family-a', 'family-b']) {
        const card = panel.locator(`[data-member-id="${id}"]`);
        await expect(card).toContainText(saved.state.npc[id].name);
        await expect(card).toContainText('正宫 · 100 分');
      }
      await panel.screenshot({ path: info.outputPath('standing.png'), scale: 'css' });
      const row = panel.locator('.hh-timeline li').filter({ hasText: '地位 70 → 100' });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('家庭成员family-b');
      await expect(row).toContainText(score.reason);
      await row.scrollIntoViewIfNeeded();
      await panel.screenshot({ path: info.outputPath('standing-change.png'), scale: 'css' });
      expect(await stored(page)).toEqual(saved);
      await writeFile(info.outputPath('standing.json'), JSON.stringify({
        turnId: turn.turnId, revision: saved.state.revision, settlement: turn.settlement, receipts,
        before: before.harem, after: saved.state.harem, calls: server.calls,
      }, null, 2));
    }
    expect(server.calls).toEqual([...stages, ...stages]);
  });
}

test('文生图等待不阻断正式结算，跨标签重复通知和关闭开关不重发付费请求',async({page,context})=>{
  test.setTimeout(80000);
  await seed(page);
  const server=await mock(page);
  const before = await stored(page);
  let releaseWorld!: () => void;
  server.control.hold = new Promise<void>(resolve => { releaseWorld = resolve; });
  let count=0,release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  await context.route('**/mock-settlement-image',async route=>{
    count++;await held;await route.fulfill({status:503,body:'mock failure'}).catch(()=>{});
  });
  await page.evaluate(async()=>{
    const path='/src/services/images/config.ts',{config,saveConfig}=await import(path),c=config();
    c.enabled=true;c.auto.story=true;c.connections.openai.base=location.origin;c.connections.openai.path='mock-settlement-image';await saveConfig(config(),c);
  });
  try{
    await page.getByRole('button',{name:'自动生成开局',exact:true}).click();
    await expect.poll(() => server.calls).toEqual(['story', 'entities', 'variables', 'world']);
    const pending = await stored(page);
    expect(pending.draft.stageStatus).toMatchObject({ entities: 'ready', variables: 'ready' });
    expect(pending.state).toEqual(before.state);
    expect(count).toBe(0);
    releaseWorld();
    await expect.poll(() => count).toBe(1);
    const saved = await stored(page);
    expect(saved.state.journal).toHaveLength(1);
    expect(saved.state.revision).toBe(before.state.revision + 1);
    expect(saved.state.economy.balances.CNY.cash).toBe(before.state.economy.balances.CNY.cash! - 3000);
    expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
    const second=await context.newPage();await second.goto('/#game/save-a');await expect(second.locator('.game-layout')).toBeVisible();
    await second.evaluate(async()=>{
      const qp='/src/services/images/queue.ts',rp='/src/services/storage/saveRepository.ts',cp='/src/services/images/config.ts';
      const {afterSettlement}=await import(qp),{SaveRepository}=await import(rp),{config,saveConfig}=await import(cp);
      const repo=await SaveRepository.open(),loaded=await repo.loadGame('save-a');
      try{
        afterSettlement(repo.images,{...loaded.state,journal:[]},loaded.state,loaded.instance);
        await saveConfig(config(),{...config(),enabled:false});
      }finally{repo.close();}
    });
    await expect.poll(()=>page.evaluate(async()=>{
      const rp='/src/services/storage/saveRepository.ts',{SaveRepository}=await import(rp),repo=await SaveRepository.open();
      try{return (await repo.images.read('save-a')).jobs.map((j:{phase:string})=>j.phase);}finally{repo.close();}
    })).toEqual(['取消']);
    expect(count).toBe(1);expect(await stored(page)).toEqual(saved);
    await second.close();
  }finally{releaseWorld();release();}
});


for (const scenario of ['自主空开局','指定规模不足','指定规模超额'] as const) {
  test('冒险开局按实际候选一次结算 · '+scenario,async({page})=>{
    const manual=scenario!=='自主空开局', extra=scenario==='指定规模超额';
    await seed(page,false,false,undefined,manual?'scale':true);
    const requests=new Map<string,string>();
    page.on('request', request=>{
      if(request.method()!=='POST'||!request.url().startsWith('https://auto-settlement.mock.invalid/')) return;
      const body=request.postDataJSON();
      requests.set(body.model,body.messages.map((message:{content:string})=>message.content).join('\n'));
    });
    const server=await mock(page);
    if(extra) server.control.world=JSON.stringify({worldCommands:[{type:'CreateOrganization',commandId:'port-office',evidence:'船运公司承接码头运输',organization:{
      id:'port-office',kind:'business',name:'旧港船运',description:'承担港区运输',protagonistRelation:'未接触',relationHistory:[],
      keyNpcIds:[],currentTaskIds:[],sectors:['航运'],businessRelations:[]}}],taskCommands:[],eventCommands:[],visibleHooks:[],unresolved:[]});
    const before=await stored(page);
    await page.getByRole('button',{name:'自动生成开局',exact:true}).click();
    await waitForCommittedTurn(page, 1);
    const completed=await stored(page);
    expect(completed.state.turnNumber).toBe(1);
    expect(completed.state.journal).toHaveLength(1);
    expect(completed.state.revision).toBe(before.state.revision+1);
    expect(completed.state.economy.balances.CNY.cash).toBe(before.state.economy.balances.CNY.cash!-3000);
    expect(Object.keys(completed.state.organizations)).toEqual(extra?['port-office']:[]);
    expect(server.calls).toEqual(['story','entities','variables','world']);
    expect(requests.get('story')).not.toContain('CITY_WORLDVIEW');
    for (const stage of ['entities','variables','world']) {
      expect(requests.get(stage)).toContain('旧港的港务局负责码头修缮。');
      expect(requests.get(stage)).not.toContain('CITY_SCALE_CONFLICT');
      if(manual) expect(requests.get(stage)).toContain('"targets":{"government":1,"business":0}');
      else expect(requests.get(stage)).not.toContain('CITY_INITIAL_SCALE');
    }
    await page.reload();
    await expect(page.getByTestId('story-reader')).toBeVisible();
    expect((await stored(page)).state).toEqual(completed.state);
    expect(server.calls).toEqual(['story','entities','variables','world']);
  });
}

test('未通过记录按阶段匹配当前候选、正式结算和刷新，查看全程零模型请求', { tag: '@ui-webkit' }, async ({ page }, info) => {
  await seed(page);
  const server = await mock(page);
  const secret = 'mock-auto-settlement-key';
  const openRejected = async (stage: 'entities' | 'variables' | 'world', count?: number) => {
    await openStageTab(page, stage, '未通过');
    const detail = page.locator('.wf-stage');
    if (count !== undefined) await expect(detail.getByRole('tab', { name: /^未通过/u })).toHaveText(`未通过${count}`);
    const panel = detail.getByRole('tabpanel', { name: /^未通过/u });
    if (count !== undefined) await expect(panel.locator('.wf-rejected-updates > li')).toHaveCount(count);
    return panel;
  };

  server.control.entities = '<接触者>["scene"]</接触者><命令>\nset npc[npc-a].lastInteractionAt = "2026-10-18T08:05:00+08:00"\n</命令>';
  server.control.scene = '<命令>\nset worldClock = "2026-10-18T08:10:00+08:00"\nset protagonist.locationId = "lost-place"\nset protagonist.emotionText = "安心"\n</命令>';
  server.control.world = '{"worldCommands":[';
  await requestMockWorld(page, '自动生成开局');
  await expect.poll(async () => (await stored(page)).draft.stageStatus.world).toBe('failed');
  const failure = page.getByRole('dialog', { name: '重试与变更详情', exact: true });
  if (await failure.isVisible()) await failure.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await expect(await openRejected('world')).toContainText('本阶段整体失败');
  const entities = await openRejected('entities', 1);
  await expect(entities).toContainText('内部人物');
  await expect(entities).not.toContainText('同事');
  await expect(entities).toContainText('最近互动时间');
  await expect(entities).toContainText('未纳入本回合的接触名单');
  await expect(entities.getByText('命令摘要（值已脱敏）')).toHaveCount(0);
  await entities.getByText('技术详情 · 含内部资料', { exact: true }).click();
  await expect(entities).toContainText('同事');
  await expect(entities).toContainText('npc[id].lastInteractionAt');
  await expect(entities).toContainText('contact_permission');
  await entities.getByText('技术详情 · 含内部资料', { exact: true }).click();
  await expect(await openRejected('variables', 1)).toContainText('林舟');
  expect((await stored(page)).state.turnNumber).toBe(0);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);

  await closeWorkflowSheet(page);
  server.control.bad = true;
  delete server.control.world;
  await openGameTools(page);
  await requestMockWorld(page, '继续未完成阶段');
  await settled(page);
  const committed = await stored(page);
  expect(committed.state.protagonist).toMatchObject({ locationId: 'chongqing', emotionText: '安心' });
  expect(committed.state.npc['npc-a'].lastInteractionAt).toBeUndefined();
  expect(committed.state.events.review).toBeUndefined();
  expect(committed.state.journal.at(-1)?.settlement).toMatchObject({
    entities: { skipped: [{ reason:'permission' }] },
    variables: { skipped: [{ reason:'reference' }] },
    world: { skipped: [{ group:'eventCommands' }] },
  });

  const inspection = await storedInspection(page);
  expect(inspection.turns.at(-1).rows).toMatchObject([
    {stage:'entities',rows:[{detail:{target:{name:'同事',internal:true},rule:'contact_permission'}}]},
    {stage:'variables',rows:[{detail:{target:{name:'林舟'}}}]},
    {stage:'world',rows:[{detail:{target:{kind:'event',internal:true}}}]},
  ]);
  await page.reload();
  await openGameTools(page);
  await settled(page);
  const worldPanel = await openRejected('world', 1);
  await expect(worldPanel).toContainText('内部事件');
  await expect(worldPanel).not.toContainText('清点');
  await expect(await openRejected('variables', 1)).toContainText('所引用地点不存在');
  const persisted = await openRejected('entities', 1);
  await expect(persisted).toContainText('本条更新未应用');
  await expect(page.getByRole('tab', { name: '校验结果', exact: true })).toHaveCount(0);
  await expect(page.getByLabel(/规范化结果/u)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('workflow-rejected-updates.png') });
  expect(await stored(page)).toEqual(committed);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'world']);
  expect(JSON.stringify(committed.state.journal.at(-1)?.settlement)).not.toContain(secret);
});

test('换回合和撤回只读取对应诊断，不写入后续模型请求', async ({ page }) => {
  await seed(page, false, false, undefined, false, false);
  await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts', fixtures = '/src/tests/fixtures/turn.ts', world = '/src/tests/fixtures/world.ts';
    const [{ SaveRepository }, { completeDraft, submission }, { worldResult }] = await Promise.all([import(repoPath), import(fixtures), import(world)]);
    const repo = await SaveRepository.open();
    try {
      const draft = await completeDraft(repo, {
        entitiesSettlement: { accepted: 0, skipped: [{
          commandIndex: 0, groupIndex: 0, group: 'entities', category: 'person', reason: 'permission',
          detail: { action: 'edit', rule: 'contact_permission', path: 'npc[id].lastInteractionAt',
            target: { kind: 'npc', id: 'npc-a', name: '同事', internal: true } },
        }] },
        world: { ...worldResult([]), settlement: { accepted: 0, skipped: [{
          commandIndex: 0, groupIndex: 0, group: 'eventCommands', category: 'event', reason: 'permission',
          detail: { action: 'edit', command: 'SaveEvent', rule: 'actor_permission', path: 'event.actorRefs.0',
            target: { kind: 'event', name: '仅供诊断的内部事件', internal: true } },
        }] } },
      });
      await repo.commitTurn(submission(draft, ''));
    } finally { repo.close(); }
  });
  const committed = await stored(page);
  const inspection = await storedInspection(page);
  expect(inspection.turns[0].rows).toMatchObject([
    { stage: 'entities', rows: [{ detail: { target: { name: '同事', internal: true } } }] },
    { stage: 'world', rows: [{ detail: { target: { name: '仅供诊断的内部事件', internal: true } } }] },
  ]);
  const requests = watchMockDispatch(page);
  const server = await mock(page);
  await openPreparedGame(page);
  await page.getByLabel('你的行动', { exact: true }).fill('继续观察来往行人');
  server.control.variables = '<命令>set worldClock = "2026-10-18T08:20:00+08:00"</命令>';
  await requestMockWorld(page, '发送');
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2);
  await openStageTab(page, 'entities', '未通过');
  const rejected = page.getByRole('tabpanel', { name: /^未通过/u });
  await expect(page.getByRole('tab', { name: /^未通过/u })).toHaveText('未通过0');
  await expect(rejected).toContainText('本阶段没有未通过的更新');
  await openStageTab(page, 'world', '未通过');
  await expect(page.getByRole('tab', { name: /^未通过/u })).toHaveText('未通过0');
  await expect(rejected).toContainText('本阶段没有未通过的更新');
  await closeWorkflowSheet(page);
  await openGameTools(page);
  await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
  const undo = page.getByRole('dialog', { name: '撤回上一回合', exact: true });
  await undo.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
  await page.reload();
  await openGameTools(page);
  expect((await stored(page)).state.journal.at(-1)?.settlement).toEqual(committed.state.journal.at(-1)?.settlement);
  expect(await storedInspection(page)).toEqual(inspection);
  await openStageTab(page, 'entities', '未通过');
  await expect(page.getByRole('tab', { name: /^未通过/u })).toHaveText('未通过1');
  await expect(rejected).toContainText('内部人物');
  await openStageTab(page, 'world', '未通过');
  await expect(page.getByRole('tab', { name: /^未通过/u })).toHaveText('未通过1');
  await expect(rejected).toContainText('内部事件');
  await expect(rejected).not.toContainText('仅供诊断的内部事件');
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  expect(requests.map(request => request.model)).toEqual(server.calls);
  for (const request of requests) {
    expect(Array.isArray(request.messages)).toBe(true);
    const messages = JSON.stringify(request.messages);
    for (const diagnostic of ['仅供诊断的内部事件', 'actor_permission', 'workflowInspection', '技术详情 · 含内部资料']) {
      expect(messages).not.toContain(diagnostic);
    }
  }
});

test('手动进货后候选和未通过使用同一份复核结果，查看与刷新零模型请求', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const repository = '/src/services/storage/saveRepository.ts', fixtures = '/src/tests/fixtures/turn.ts',
      world = '/src/tests/fixtures/world.ts', templates = '/src/domain/systemFlow/templates.ts';
    const [{ SaveRepository }, { completeDraft, elapsedVariables }, { worldState, worldResult }, { createSystemConfig, initializeSystem }] =
      await Promise.all([import(repository), import(fixtures), import(world), import(templates)]);
    const state = worldState();
    state.system = initializeSystem(createSystemConfig('faction'));
    const repo = await SaveRepository.open();
    try {
      await repo.create(state);
      const clock = await elapsedVariables(repo, '经过一分钟', 60);
      const product = { id:'automatic-book', name:'图册', description:'街区图册', price:8, delivery:{ kind:'item', name:'图册', quantity:1 } };
      await completeDraft(repo, { variables: { ...clock, commands: [...clock.commands,
        { type:'RestockSystemShop', commandId:'text-v1:s1:c1', evidence:'自动进货', products:[product] },
        { type:'ProposeSystemTask', commandId:'text-v1:s1:c2', evidence:'发布任务', task:{
          id:'job', kind:'normal', goal:'签收样货', condition:'已签收', deadline:'2026-10-18T14:00:00+08:00',
          reward:{points:7,deliveries:[]},
        }},
      ] }, world: worldResult([]) });
    } finally { repo.close(); }
  });
  const modelRequests: string[] = [];
  page.on('request', req => { if (req.method() === 'POST') modelRequests.push(req.url()); });
  await page.goto('/#game/save-a');
  await page.reload();
  await openGameTools(page);
  await openStageTab(page, 'variables', '候选');
  const panel = page.getByRole('tabpanel', {name:/^候选/u});
  await expect(panel).toContainText('RestockSystemShop');
  await expect(panel).toContainText('ProposeSystemTask');
  const original = (await stored(page)).draft;

  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', shop = '/src/domain/systemFlow/shop.ts';
    const { SaveRepository } = await import(path), { systemShopBasis } = await import(shop);
    const repo = await SaveRepository.open();
    try {
      const view = await repo.loadGame('save-a');
      await repo.updateSystemShop(systemShopBasis(view), {kind:'restock',products:[
        {id:'manual-book',name:'手选图册',description:'手动补货',price:8,delivery:{kind:'item',name:'图册',quantity:1}},
      ]}, 'manual-stock');
    } finally { repo.close(); }
  });
  await page.reload();
  await openGameTools(page);
  await openStageTab(page, 'variables', '概览');
  await expect(page.getByRole('tab',{name:/^候选/u})).toHaveText('候选2');
  await expect(page.getByRole('tab',{name:/^未通过/u})).toHaveText('未通过1');
  await openStageTab(page, 'variables', '候选');
  await expect(panel).not.toContainText('RestockSystemShop');
  await expect(panel).toContainText('ProposeSystemTask');
  await openStageTab(page, 'variables', '未通过');
  await expect(page.getByRole('tabpanel',{name:/^未通过/u})).toContainText('玩家已手动进货');
  const current = await stored(page);
  expect(current.draft.variables.result.commands).toEqual(original.variables.result.commands);
  expect(current.state.system.shop.products).toMatchObject([{id:'manual-book'}]);
  expect(modelRequests).toEqual([]);
});
