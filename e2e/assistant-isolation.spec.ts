import type { Page } from '@playwright/test';
import { openWorkflow, waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const assistant = (page: Page) => page.getByRole('dialog', { name: '智能助手', exact: true });
const question = (page: Page) => assistant(page).getByRole('textbox', { name: '向助手提问' });
const answer = (n: number) => `第${n}份假设推演，海岛开设新码头。`;

async function seed(page: Page, home = false) {
  const wires: { model: string; messages: { role: string; content: string }[] }[] = [];
  let replies = 0;
  await page.route('https://chat-isolation.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const body = route.request().postDataJSON();
    wires.push(body);
    const content = body.model === 'mock-assistant' ? answer(++replies) :
      '<正文>渔船驶入渡口，岸边的灯笼映红了河面。</正文><短期记忆>渡口有渔船靠岸。</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const paths = [
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts',
      '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts',
      '/src/domain/drafts.ts',
    ];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultAiConfig, newChannel, saveAiConfig },
      { CredentialVault }, { defaultSettings, settingsKey }, { createTurnDraft }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    Object.assign(settings.prompts, { minNarrativeChars: 5, actionOptions: false });
    const stages = { useEntityStage: false, useVariableStage: false, useWorldStage: false };
    Object.assign(settings.runtime, stages, { streamStory: false });
    settings.memory.automaticMaintenance = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig();
    const channel = { ...newChannel(), baseUrl: 'https://chat-isolation.mock.invalid/v1' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'mock-story' };
    config.routes.assistant = { mode: 'independent', channelId: channel.id, modelId: 'mock-assistant' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'fixture-assistant-credential');
    const repo = await SaveRepository.open();
    try {
      await repo.create(worldState());
      await repo.commitTurn({ draft: await completeDraft(repo), nextAction: '', ...stages });
      const other = { ...worldState(), saveId: 'save-b' };
      await repo.create(other);
      await repo.saveDraft(createTurnDraft(other.saveId, other.revision, 'opening-b', 'opening', '', false, false, false), null);
    } finally { repo.close(); }
  });
  await page.goto('/?assistant-isolation' + (home ? '' : '#game/save-a'));
  return wires;
}

async function openAssistant(page: Page, mobile: boolean) {
  if (new URL(page.url()).hash.startsWith('#game/')) {
    await page.locator('.game-layout').waitFor();
    if (mobile) await page.getByRole('button', { name: '打开游戏菜单', exact: true }).click();
  }
  await page.getByRole('button', { name: '智能助手', exact: true }).click();
  await expect(question(page)).toBeEditable();
}

async function ask(page: Page, text: string, number: number) {
  await question(page).fill(text);
  await assistant(page).getByRole('button', { name: '发送', exact: true }).click();
  await expect(assistant(page)).toContainText(answer(number));
}

async function closeAssistant(page: Page) {
  await assistant(page).getByRole('button', { name: '关闭智能助手', exact: true }).click();
  await expect(assistant(page)).toBeHidden();
}

async function game(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return await repo.loadGame('save-a'); }
    finally { repo.close(); }
  });
}

test('未使用助手时只有正文请求，假设推演不修改创作输入、存档或下一回合', async ({ page, isMobile }) => {
  const wires = await seed(page);
  const action = page.getByRole('textbox', { name: '你的行动', exact: true });
  const send = page.getByRole('button', { name: '发送', exact: true });
  await action.fill('走到渡口');
  await send.click();
  await waitForCommittedTurn(page, 2);
  expect(wires.map(item => item.model)).toEqual(['mock-story']);

  const before = await game(page);
  const hypothetical = '假如转行当岛主呢？';
  await action.fill('看看岸边的灯笼');
  await openAssistant(page, isMobile);
  await ask(page, hypothetical, 1);
  await closeAssistant(page);
  await expect(action).toHaveValue('看看岸边的灯笼');
  // 包括正式 journal、各层记忆、NPC 和尚未提交的草稿。
  expect(await game(page)).toEqual(before);
  expect(wires[1].model).toBe('mock-assistant');
  expect(JSON.stringify(wires[1])).toContain(hypothetical);
  expect(JSON.stringify(wires[1])).not.toContain('fixture-assistant-credential');
  expect(JSON.stringify(wires[1])).not.toContain('渔船驶入渡口');

  await send.click();
  await waitForCommittedTurn(page, 3);
  expect(wires.map(item => item.model)).toEqual(['mock-story', 'mock-assistant', 'mock-story']);
  expect(JSON.stringify(wires[2].messages)).toContain('看看岸边的灯笼');
  for (const text of [hypothetical, answer(1)]) {
    expect(JSON.stringify(wires[2])).not.toContain(text);
    expect(JSON.stringify(await game(page))).not.toContain(text);
  }
});

test('首页和两个存档的对话相互独立，刷新后能继续原会话', async ({ page, isMobile }) => {
  const wires = await seed(page, true);
  await openAssistant(page, isMobile);
  await ask(page, '首页如何查看说明？', 1);

  await page.goto('/?assistant-isolation#game/save-a');
  await expect(assistant(page)).toBeHidden();
  await openAssistant(page, isMobile);
  await ask(page, '甲档怎样管理人物？', 2);
  await expect(assistant(page)).not.toContainText(answer(1));
  await closeAssistant(page);
  await page.reload();
  await openAssistant(page, isMobile);
  await expect(assistant(page)).toContainText(answer(2));
  await ask(page, '接着说一下', 3);

  await page.goto('/?assistant-isolation#game/save-b');
  await expect(assistant(page)).toBeHidden();
  await openAssistant(page, isMobile);
  await ask(page, '乙档如何管理资产？', 4);
  await expect(assistant(page)).not.toContainText(answer(2));
  expect(wires.map(item => item.model)).toEqual(Array(4).fill('mock-assistant'));
  expect(JSON.stringify(wires[1])).not.toContain(answer(1));
  expect(JSON.stringify(wires[2])).toContain(answer(2));
  expect(JSON.stringify(wires[3])).not.toContain('甲档怎样管理人物');
  expect(JSON.stringify(wires[3])).not.toContain(answer(3));
});

test('使用原备份覆盖同名同 ID 存档后，新实例不继承旧助手对话', async ({ page, isMobile }) => {
  const wires = await seed(page);
  await openAssistant(page, isMobile);
  await ask(page, '覆盖前的远航计划', 1);
  await closeAssistant(page);
  const original = await game(page);
  await page.goto('/?assistant-isolation');
  await overwriteWithSameBackup(page);
  const replaced = await game(page);
  expect(replaced.state.createdAt).toBe(original.state.createdAt);
  expect(replaced.instance).not.toBe(original.instance);
  await page.goto('/?assistant-isolation#game/save-a');
  await openAssistant(page, isMobile);
  await ask(page, '覆盖后的田园计划', 2);
  await expect(assistant(page)).not.toContainText(answer(1));
  expect(wires).toHaveLength(2);
  expect(JSON.stringify(wires[1])).not.toContain('覆盖前的远航计划');
  expect(JSON.stringify(wires[1])).not.toContain(answer(1));
});

async function overwriteWithSameBackup(page: Page) {
  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame('save-a');
      const entry = { state, draft };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
    } finally { repo.close(); }
  });
}

const oldQuestion = '请从存档确认甲档当前回合';
const partial = '已经查到原先的回合';
const lateAnswer = '迟到的旧资料结论';
const freshAnswer = '新档会话已就绪';
type PendingWindow = typeof window & {
  heldReply: {
    requests: { stream: boolean; messages: { content: string }[] }[];
    finish?: () => void;
    aborted: boolean;
  };
};

// Keep just the final model stream open. The query, read transaction, result packing,
// page switch and thread persistence all run through the normal application.
async function beginRead(page: Page, mobile: boolean, turn: 1 | 2) {
  await page.addInitScript(({ partial, lateAnswer, freshAnswer }) => {
    const original = fetch.bind(window);
    const held: PendingWindow['heldReply'] = { requests: [], aborted: false };
    Object.assign(window, { heldReply: held });
    window.fetch = async (input, init) => {
      if (!String(input).startsWith('https://chat-isolation.mock.invalid/') || init?.method !== 'POST')
        return original(input, init);
      const body = JSON.parse(String(init.body));
      if (body.model !== 'mock-assistant') return original(input, init);
      held.requests.push(body);
      const headers = { 'Content-Type': 'text/event-stream' };
      const frame = (content: string, done = false) => 'data: ' + JSON.stringify({
        choices: [{ index: 0, delta: { content }, finish_reason: done ? 'stop' : null }],
      }) + '\n\n' + (done ? 'data: [DONE]\n\n' : '');
      if (held.requests.length === 1) {
        const calls = [{ id: 'read-turn', name: 'save_query', args: { path: '/turnNumber' } }];
        return new Response(frame(JSON.stringify({ kind: 'calls', calls }), true), { headers });
      }
      if (held.requests.length !== 2) return body.stream
        ? new Response(frame(freshAnswer, true), { headers })
        : Response.json({ choices: [{ message: { content: freshAnswer }, finish_reason: 'stop' }] });
      const encoder = new TextEncoder();
      let cancelled = false;
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(frame(partial)));
          init.signal?.addEventListener('abort', () => { held.aborted = true; });
          held.finish = () => {
            if (cancelled) return;
            controller.enqueue(encoder.encode(frame(lateAnswer, true)));
            controller.close();
          };
        },
        cancel() { cancelled = true; },
      }), { headers });
    };
  }, { partial, lateAnswer, freshAnswer });
  await seed(page);
  if (turn === 2) {
    await page.getByRole('textbox', { name: '你的行动', exact: true }).fill('走到渡口');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await waitForCommittedTurn(page, 2);
  }
  await openAssistant(page, mobile);
  const chat = assistant(page);
  await chat.getByRole('checkbox', { name: '流式' }).check();
  await question(page).fill(oldQuestion);
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(chat.locator('.assistant-answer')).toHaveText(partial);
  const requests = await page.evaluate(() => (window as PendingWindow).heldReply.requests);
  expect(requests).toHaveLength(2);
  expect(requests[1].stream).toBe(true);
  const result = JSON.parse(requests[1].messages.at(-1)!.content).results[0];
  expect(result.name).toBe('save_query');
  const output = JSON.parse(result.content);
  expect(output).toMatchObject({
    kind: 'live', layer: 'save', owner: { saveId: 'save-a', turn }, data: { path: '/turnNumber', value: turn },
  });
  const { state, instance } = await game(page);
  expect(output.owner.instance).toBe(instance);
  return { saveId: state.saveId, createdAt: state.createdAt, instance };
}

async function finishRead(page: Page) {
  await page.evaluate(() => (window as PendingWindow).heldReply.finish!());
}

async function verifyStopped(page: Page, scope: Awaited<ReturnType<typeof beginRead>>) {
  const chat = assistant(page);
  await expect(chat).toContainText(/数据已变化|已停止/);
  await expect(chat).not.toContainText(lateAnswer);
  const last = await page.evaluate(async scope => {
    const path = '/src/assistant/threads.ts';
    const { createThreads } = await import(path);
    return (await createThreads(scope).list())[0].turns.at(-1);
  }, scope);
  expect(last).toMatchObject({ question: oldQuestion, status: 'stopped', requests: 2 });
  expect(last.answer).not.toContain(lateAnswer);
}

test('助手读档后跨标签撤回回合，迟到的完整答复不会保存在本地或显示为有效答案', async ({ page, context, isMobile }) => {
  const scope = await beginRead(page, isMobile, 2);
  const other = await context.newPage();
  await other.goto('/?assistant-isolation#game/save-a');
  await waitForCommittedTurn(other, 2);
  await openWorkflow(other);
  await other.getByRole('button', { name: /^撤回（/ }).click();
  const confirm = other.getByRole('dialog', { name: '撤回上一回合', exact: true });
  await confirm.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect(confirm).toBeHidden();
  const restored = await game(other);
  expect(restored.state.turnNumber).toBe(1);
  expect(restored.instance).toBe(scope.instance);
  await page.bringToFront();
  await finishRead(page);
  await verifyStopped(page, scope);
  await expect(assistant(page).locator('.assistant-answer')).toHaveCount(0);
  expect(await game(page)).toEqual(restored);
});

test('助手流式答复中另一标签用原备份覆盖同 ID 存档，不保留旧结果或继承旧线程', async ({ page, context, isMobile }) => {
  const scope = await beginRead(page, isMobile, 1);
  const other = await context.newPage();
  await other.goto('/?assistant-isolation');
  await overwriteWithSameBackup(other);
  const replaced = await game(other);
  expect(replaced.state.createdAt).toBe(scope.createdAt);
  expect(replaced.instance).not.toBe(scope.instance);
  await page.bringToFront();
  await finishRead(page);
  await verifyStopped(page, scope);
  await expect(assistant(page).locator('.assistant-answer')).toHaveCount(0);
  await page.reload();
  await openAssistant(page, isMobile);
  await expect(assistant(page).locator('.assistant-turn')).toHaveCount(0);
});

test('助手读取后切换存档会中止原流，晚到回答和旧档查询不进入新档会话', async ({ page, isMobile }) => {
  const scope = await beginRead(page, isMobile, 1);
  await page.evaluate(() => { location.hash = '#game/save-b'; });
  await expect(assistant(page)).toBeHidden();
  await openAssistant(page, isMobile);
  await expect.poll(() => page.evaluate(() => (window as PendingWindow).heldReply.aborted)).toBe(true);
  await finishRead(page);
  await question(page).fill('这是乙档的问题');
  await assistant(page).getByRole('button', { name: '发送', exact: true }).click();
  await expect(assistant(page).locator('.assistant-answer')).toHaveText(freshAnswer);
  const requests = await page.evaluate(() => (window as PendingWindow).heldReply.requests);
  expect(requests).toHaveLength(3);
  expect(requests[2].stream).toBe(false);
  for (const text of [oldQuestion, partial, lateAnswer, 'read-turn']) {
    expect(JSON.stringify(requests[2])).not.toContain(text);
    await expect(assistant(page)).not.toContainText(text);
  }
  await page.evaluate(() => { location.hash = '#game/save-a'; });
  await expect(assistant(page)).toBeHidden();
  await openAssistant(page, isMobile);
  await verifyStopped(page, scope);
  await expect(assistant(page)).not.toContainText(freshAnswer);
});
