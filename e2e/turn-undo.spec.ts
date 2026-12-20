import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { openSettings, openWorkflow } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';

async function seed(page: Page, turns = 7, automaticMemory = false, pendingPhone = false) {
  await page.goto('/');
  await page.evaluate(async ({ turns, automaticMemory, pendingPhone }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts',
      '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { worldState }, { completeDraft, elapsedVariables, submission }, { defaultSettings, settingsKey },
      { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const state = worldState();
      if (pendingPhone) {
        for (const id of ['npc-a', 'scene']) state.npc[id].phoneContact = { status: 'known' };
      }
      await repo.create(state);
      for (let i = 1; i <= turns; i++) {
        const game = await repo.loadGame('save-a');
        if (game.draft) await repo.bindTurnAction(game.draft, `第${i}回合原行动`, true, true);
        const draft = await completeDraft(repo, { variables: await elapsedVariables(repo, '日常活动', 60) });
        await repo.commitTurn(submission(draft, ''));
      }
      if (pendingPhone) {
        const { state, draft, instance } = await repo.loadGame('save-a');
        const at = state.worldClock, baseTurnId = state.journal.at(-1).turnId, groupId = crypto.randomUUID();
        const signal = new AbortController().signal;
        const withPrivate = await repo.appendPhoneExchange(state, draft, instance ?? null, {
          id: crypto.randomUUID(), at, baseTurnId, text: '今晚有空吗？',
          reply: { npcId: 'npc-a', status: 'replied', text: '晚些时候见。' },
        }, signal);
        const withGroup = await repo.appendPhoneExchange(state, withPrivate, instance ?? null, {
          kind: 'group', id: groupId, groupId, at, baseTurnId,
          action: { type: 'create', name: '工作群', category: '工作', invitees: ['npc-a', 'scene'] },
          audience: ['npc-a', 'scene'], outcomes: [{ npcId: 'npc-a', status: 'joined' }, { npcId: 'scene', status: 'joined' }],
        }, signal);
        await repo.changeMoment(state, withGroup, instance ?? null, {
          id: 'pending-post', kind: 'publish', text: '下班后去公园。',
        });
      }
    } finally { repo.close(); }
    const settings = defaultSettings(); settings.prompts.minNarrativeChars = 5; settings.prompts.actionOptions = false;
    for (const config of Object.values(settings.memory.summaries) as { automatic: boolean }[]) config.automatic = automaticMemory;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig(), channel = newChannel(); channel.baseUrl = 'https://undo.mock.invalid/v1';
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'story' };
    for (const stage of ['entities', 'variables', 'world', 'memory']) config.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
    saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, 'undo-mock-key');
  }, { turns, automaticMemory, pendingPhone });
  await page.goto('/#game/save-a'); await page.reload();
  await expect(page.locator('.game-layout')).toBeVisible();
}
async function read(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return { ...await repo.loadGame('save-a'), undo: await repo.undoStatus('save-a'), raw: await repo.exportRaw('save-a') }; }
    finally { repo.close(); }
  });
}
// Poll and calculate mock time from the same read-only game snapshot.
// Inspect undo records and raw exports only at the full-state assertions.
async function progress(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame('save-a');
      return { turn: state.turnNumber, clock: state.worldClock, world: draft?.stageStatus.world };
    } finally { repo.close(); }
  });
}
async function mock(page: Page) {
  const calls: string[] = [], control = { failWorld: false, hold: undefined as Promise<void> | undefined };
  await page.route('https://undo.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const stage = String(route.request().postDataJSON().model); calls.push(stage);
    const clock = stage === 'variables' ? new Date(Date.parse((await progress(page)).clock) + 60000).toISOString() : '';
    const text = stage === 'story'
      ? '<thinking>继续当前行动。</thinking><正文>【旁白】主角来到公园，沿着小路慢慢散步。</正文><短期记忆>在公园散步。</短期记忆><变量规划>[]</变量规划>'
      : stage === 'entities' ? '<接触者>[]</接触者><thinking>没有人物变更。</thinking><说明></说明><命令></命令>' : stage === 'variables' ? `<thinking>记录时间与支出。</thinking><说明>更新现场。</说明><命令>\nset worldClock = "${clock}"\nadd economy.balances[CNY].cash = -100\n</命令>`
        : control.failWorld ? '{broken' : JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
    if (control.hold) await control.hold;
    await route.fulfill({ contentType: stage === 'story' ? 'text/event-stream' : 'application/json', body: stage === 'story'
      ? `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`
      : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }) }).catch(() => undefined);
  });
  return { calls, control };
}
async function undo(page: Page, count: number) {
  await page.getByRole('button', { name: `撤回（${count}）`, exact: true }).click();
  await page.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '撤回上一回合' })).not.toBeVisible();
}

async function discardDialog(page: Page) {
  await page.getByRole('button', { name: /^舍弃(?:本回合)?$/ }).click();
  return page.getByRole('dialog', { name: '舍弃本回合', exact: true });
}

async function dismissFailureDetails(page: Page, isMobile: boolean) {
  if (!isMobile) return;
  const diagnostics = page.getByRole('dialog', { name: '重试与变更详情', exact: true });
  await expect(diagnostics).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(diagnostics).toBeHidden();
}

test('连续五次撤回、刷新恢复、回填覆盖和无Redo，全程零模型请求', async ({ page }, info) => {
  await seed(page); const server = await mock(page);
  for (let count = 5; count >= 1; count--) {
    await undo(page, count);
    await expect(page.getByLabel('你的行动', { exact: true })).toHaveValue(`第${count + 2}回合原行动`);
    const data = await read(page); expect(data.state.turnNumber).toBe(count + 1);
    expect(data.raw.records.turnUndo).toHaveLength(count - 1); expect(data.raw.records.turnReceipts).toHaveLength(0);
    if (count === 4) {
      await page.getByLabel('你的行动', { exact: true }).fill('我先编辑一下');
      await expect.poll(async () => (await read(page)).undo.input).toBe('我先编辑一下');
      await page.reload(); await expect(page.getByLabel('你的行动', { exact: true })).toHaveValue('我先编辑一下');
    }
  }
  await expect(page.getByRole('button', { name: '撤回', exact: true })).toBeDisabled(); expect(server.calls).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('undo-waiting-input.png') });
});
test('撤回后编辑发送才开始三阶段，失败可恢复且只保存新分支', async ({ page, isMobile }) => {
  await seed(page, 3); const server = await mock(page), original = await read(page);
  await undo(page, 2); expect(server.calls).toHaveLength(0);
  const action = '改去公园\n林舟：<先等等>。';
  const reader = page.getByTestId('story-reader');
  const shownAction = reader.locator('.player-action').filter({ hasText: '改去公园' });
  const actionText = shownAction.locator('.player-action-text');
  const nextCard = shownAction.locator('xpath=following-sibling::*[1]');
  await page.getByLabel('你的行动', { exact: true }).fill(action);
  server.control.failWorld = true;
  let release!: () => void;
  server.control.hold = new Promise<void>(resolve => { release = resolve; });
  try {
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(shownAction).toBeVisible();
    expect(await actionText.textContent()).toBe(action);
    await expect(actionText).toHaveCSS('white-space', 'pre-wrap');
    await expect(nextCard).toHaveAttribute('aria-label', '流式正文预览');
  } finally { release(); }
  await expect.poll(() => server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  await expect.poll(async () => (await read(page)).draft.stageStatus.world).toBe('failed');
  expect((await read(page)).state.turnNumber).toBe(2);
  await dismissFailureDetails(page, isMobile);
  await expect(nextCard).toContainText('正文草稿');
  server.control.failWorld = false; await openWorkflow(page);
  await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  await expect.poll(async () => (await read(page)).state.turnNumber).toBe(3);
  const fresh = await read(page); expect(fresh.state.economy.balances.CNY.cash).toBe(original.state.economy.balances.CNY.cash! - 100);
  expect(fresh.state.journal.at(-1).turnId).not.toBe(original.state.journal.at(-1).turnId);
  expect(fresh.state.journal.at(-1).playerAction).toBe(action);
  await expect(shownAction.locator('xpath=preceding-sibling::*[1]')).toHaveClass(/\bstory-entry\b/);
  await expect(nextCard).toHaveClass(/\bstory-entry\b/);
  await expect(nextCard).toContainText('主角来到公园');
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'world']);
  await page.reload(); expect((await read(page)).state).toEqual(fresh.state); expect(server.calls).toHaveLength(5);
  await expect(shownAction).toBeVisible();

  async function readingSettings() {
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: '设置', exact: true });
    await dialog.getByRole('button', { name: '外观与提示音', exact: true }).click();
    return { dialog, toggle: dialog.getByRole('group', { name: '正文显示', exact: true }).getByRole('checkbox', { name: '显示玩家行动' }) };
  }
  const settings = await readingSettings();
  await expect(settings.toggle).toBeChecked();
  await settings.toggle.uncheck();
  await settings.dialog.getByRole('radio', { name: /^日间/ }).check();
  await settings.dialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await expect(reader.locator('.player-action')).toHaveCount(0);
  await page.reload();
  await expect(reader.locator('.settled-story-content')).toHaveCount(3);
  await expect(reader.locator('.player-action')).toHaveCount(0);
  const reopened = await readingSettings();
  await expect(reopened.toggle).not.toBeChecked();
  await reopened.toggle.check();
  await reopened.dialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'day');
  await expect(shownAction).toHaveCSS('border-inline-start-width', '2px');
  await expect(shownAction).toBeVisible();
  await undo(page, 2);
  await expect(shownAction).toHaveCount(0);
  await expect(page.getByLabel('你的行动', { exact: true })).toHaveValue(action);
});
test('@core 未完成回合可舍弃，保留正式剧情和待结算手机操作，回填后可重发或撤回', async ({ page, isMobile }) => {
  await seed(page, 2, false, true);
  const server = await mock(page), initial = await read(page);
  const input = page.getByLabel('你的行动', { exact: true });
  await expect(page.getByRole('button', { name: '撤回（1）', exact: true })).toBeEnabled();
  expect(initial.draft.phonePending).toHaveLength(2);
  expect(initial.draft.momentPending).toHaveLength(1);
  server.control.failWorld = true;
  await input.fill('尚未完成的下一回合');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(async () => (await progress(page)).world).toBe('failed');
  await dismissFailureDetails(page, isMobile);
  const before = await read(page);
  expect(before.draft.stageStatus.world).toBe('failed');
  expect(before.draft.story?.narrative).toContain('主角来到公园');
  expect(before.draft.entities).toBeDefined();
  expect(before.draft.variables.result.commands).toContainEqual(expect.objectContaining({ type: 'SpendFunds', account: { currencyId:'CNY', kind:'cash' }, amount: 100 }));
  expect(before.state).toEqual(initial.state);
  const dialog = await discardDialog(page);
  await expect(dialog).toContainText('已结算的剧情和状态保持不变');
  await dialog.getByRole('button', { name: '保留当前回合', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await read(page)).toEqual(before);
  await discardDialog(page);
  await dialog.getByRole('button', { name: '确认舍弃', exact: true }).click();
  await expect(input).toHaveValue('尚未完成的下一回合');
  await expect(page.getByRole('button', { name: '撤回（1）', exact: true })).toBeEnabled();
  const discarded = await read(page);
  expect(discarded.state).toEqual(before.state);
  expect(discarded.raw.records.turnUndo).toEqual(before.raw.records.turnUndo);
  expect(discarded.raw.records.turnReceipts).toEqual(before.raw.records.turnReceipts);
  expect(discarded.draft.turnId).not.toBe(before.draft.turnId);
  expect(discarded.draft.userInput).toBe('');
  for (const key of ['story', 'entities', 'variables', 'world', 'phoneFreeze']) expect(discarded.draft[key]).toBeUndefined();
  expect(discarded.draft.phonePending).toEqual(before.draft.phonePending);
  expect(discarded.draft.momentPending).toEqual(before.draft.momentPending);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  await page.reload();
  await expect(page.getByRole('button', { name: '撤回（1）', exact: true })).toBeEnabled();
  expect(await read(page)).toEqual(discarded);
  server.control.failWorld = false;
  await input.fill('修改行动后重新发送');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(async () => (await progress(page)).turn).toBe(3);
  const committed = await read(page);
  expect(committed.state.turnNumber).toBe(3);
  expect(committed.undo.available).toBe(2);
  expect(committed.raw.records.turnUndo).toHaveLength(2);
  expect(committed.state.economy.balances.CNY.cash).toBe(before.state.economy.balances.CNY.cash! - 100);
  expect(committed.state.journal.slice(0, -1)).toEqual(before.state.journal);
  await undo(page, 2);
  await expect(input).toHaveValue('修改行动后重新发送');
  expect((await read(page)).state.journal).toEqual(before.state.journal);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'story', 'entities', 'variables', 'world']);
});
test('跨标签页旧确认不能多退一层；刷新后重新核对剩余恢复点', async ({ page, context }) => {
  await seed(page, 4); const server = await mock(page), second = await context.newPage();
  await second.goto('/#game/save-a'); await expect(second.getByRole('button', { name: '撤回（3）' })).toBeEnabled();
  await second.getByRole('button', { name: '撤回（3）' }).click();
  await undo(page, 3);
  await second.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(second.getByRole('dialog')).toContainText('请重新读取');
  expect((await read(page)).state.turnNumber).toBe(3);
  await second.reload(); await expect(second.getByRole('button', { name: '撤回（2）' })).toBeEnabled();
  await undo(second, 2); expect((await read(page)).state.turnNumber).toBe(2); expect(server.calls).toHaveLength(0);
  await second.close();
});
test('开局不撤回，生成期间舍弃禁用；取消后可舍弃再撤回且没有额外请求', async ({ page }) => {
  await seed(page, 1); const server = await mock(page);
  await expect(page.getByRole('button', { name: '撤回', exact: true })).toBeDisabled();
  await page.getByLabel('你的行动', { exact: true }).fill('走到街口'); await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(async () => (await read(page)).state.turnNumber).toBe(2);
  let release!: () => void; server.control.hold = new Promise(resolve => { release = resolve; });
  await page.getByLabel('你的行动', { exact: true }).fill('再走一步'); await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(() => server.calls.length).toBe(5);
  await expect(page.getByRole('button', { name: /^舍弃(?:本回合)?$/ })).toBeDisabled();
  await openWorkflow(page); await page.getByRole('button', { name: '取消自动执行', exact: true }).click(); release();
  const discard = await discardDialog(page);
  await discard.getByRole('button', { name: '确认舍弃', exact: true }).click();
  await expect(page.getByLabel('你的行动', { exact: true })).toHaveValue('再走一步');
  expect((await read(page)).state.turnNumber).toBe(2);
  await undo(page, 1); expect((await read(page)).state.turnNumber).toBe(1); expect(server.calls).toHaveLength(5);
});

test('跨标签的旧舍弃确认不能删除另一标签已替换的草稿', async ({ page, context, isMobile }) => {
  await seed(page, 2);
  const server = await mock(page);
  server.control.failWorld = true;
  await page.getByLabel('你的行动', { exact: true }).fill('生成待舍弃的回合');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(async () => (await read(page)).draft.stageStatus.world).toBe('failed');
  await dismissFailureDetails(page, isMobile);
  const second = await context.newPage();
  await second.goto('/#game/save-a');
  const stale = await discardDialog(second);
  const first = await discardDialog(page);
  await first.getByRole('button', { name: '确认舍弃', exact: true }).click();
  await expect(first).toBeHidden();
  const replaced = await read(page);
  await stale.getByRole('button', { name: '确认舍弃', exact: true }).click();
  await expect(stale.getByRole('alert').first()).toContainText('请重新读取');
  expect(await read(page)).toEqual(replaced);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  await second.close();
});
test('后台总结在撤回时取消，刷新后不自动收费或复活旧总结', async ({ page }) => {
  const server = await mock(page); let release!: () => void;
  server.control.hold = new Promise(resolve => { release = resolve; });
  await seed(page, 33, true);
  await expect.poll(() => server.calls).toEqual(['memory']);
  await undo(page, 5); release();
  await expect(page.getByLabel('你的行动', { exact: true })).toHaveValue('第33回合原行动');
  const before = await read(page); expect(before.undo.memoryPaused).toBe(true);
  await page.reload(); await expect(page.getByLabel('你的行动', { exact: true })).toHaveValue('第33回合原行动');
  expect((await read(page)).state).toEqual(before.state); expect(server.calls).toEqual(['memory']);
});
test('快照写满时正式回合可保存，明确提示不可撤回，刷新不重复扣款', async ({ page }) => {
  await seed(page, 3); const server = await mock(page);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'turnUndo') throw new DOMException('mock snapshot quota', 'QuotaExceededError');
      return original.apply(this, args);
    };
  });
  await page.getByLabel('你的行动', { exact: true }).fill('存储压力下行动');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(async () => (await read(page)).state.turnNumber).toBe(4);
  await expect(page.getByText('回合已正式保存；受存储容量限制，本回合不支持撤回。')).toBeVisible();
  await expect(page.getByRole('button', { name: '撤回', exact: true })).toBeDisabled();
  const before = await read(page); expect(before.undo.available).toBe(0);
  await page.reload(); expect((await read(page)).state).toEqual(before.state); expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
});
test('另一个标签仍在生成时撤回明确拒绝，取消并舍弃未完成回合后才可撤回', async ({ page, context }) => {
  await seed(page, 3); const server = await mock(page), second = await context.newPage();
  const before = await read(page);
  await second.goto('/#game/save-a'); await expect(second.getByRole('button', { name: '撤回（2）' })).toBeEnabled();
  let release!: () => void; server.control.hold = new Promise(resolve => { release = resolve; });
  await page.getByLabel('你的行动', { exact: true }).fill('持有工作流锁');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(() => server.calls).toEqual(['story']);
  await second.getByRole('button', { name: '撤回（2）' }).click();
  await second.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(second.getByRole('dialog')).toContainText('正在另一处操作');
  expect((await read(page)).state).toEqual(before.state);
  await openWorkflow(page); await page.getByRole('button', { name: '取消自动执行', exact: true }).click(); release();
  await expect(page.getByRole('button', { name: /^舍弃(?:本回合)?$/ })).toBeEnabled();
  await second.reload();
  const discard = await discardDialog(second);
  await discard.getByRole('button', { name: '确认舍弃', exact: true }).click();
  await expect(second.getByLabel('你的行动', { exact: true })).toHaveValue('持有工作流锁');
  expect((await read(second)).state).toEqual(before.state);
  await undo(second, 2); expect((await read(page)).state.turnNumber).toBe(2);
  expect(server.calls).toEqual(['story']); await second.close();
});
test('无 Web Locks 时双标签同时撤回仍由 IndexedDB CAS 保证仅一次成功', async ({ page, context }) => {
  await seed(page, 4); const second = await context.newPage(); await second.goto('/');
  for (const target of [page, second]) await target.evaluate(() => Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true }));
  const before = await read(page);
  const invoke = (target: Page, operationId: string) => target.evaluate(async ({ expectedRevision, expectedDraft, operationId }) => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { await repo.undoTurn({ saveId: 'save-a', expectedRevision, expectedDraft, operationId }); return 'success'; }
    catch (error) { return error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unexpected'; }
    finally { repo.close(); }
  }, { expectedRevision: before.state.revision, expectedDraft: before.draft, operationId });
  expect((await Promise.all([invoke(page, 'tab-one'), invoke(second, 'tab-two')])).sort()).toEqual(['REVISION_CONFLICT', 'success']);
  expect((await read(page)).state.turnNumber).toBe(3); expect((await read(page)).undo.available).toBe(2);
  await second.close();
});
