import type { Page } from '@playwright/test';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const endpoint = 'https://assistant-chat.mock.invalid';
const question = '不希望模型替我做决定，能查查官方原文吗？';
const secret = 'fixture-private-assistant-key';
const dialog = (page: Page) => page.getByRole('dialog', { name: '智能助手', exact: true });
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const calls = (name: string, args: object) => JSON.stringify({ kind: 'calls', calls: [{ id: 'query', name, args }] });

async function open(page: Page) {
  await page.getByRole('button', { name: '智能助手', exact: true }).click();
  await expect(dialog(page).getByRole('textbox')).toBeEditable();
}

async function setup(page: Page) {
  await page.goto('/');
  await page.evaluate(async ({ endpoint, secret }) => {
    const paths = ['/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ defaultAiConfig, saveAiConfig, newChannel }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const config = defaultAiConfig();
    const channel = { ...newChannel(), baseUrl: endpoint + '/v1' };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'fixture-story' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, secret);
  }, { endpoint, secret });
  await open(page);
  await dialog(page).getByRole('checkbox', { name: '流式' }).check();
}

async function send(page: Page, text: string) {
  await dialog(page).getByRole('textbox').fill(text);
  await button(page, '发送').click();
}

function stream(text: string) {
  return [...[text.slice(0, 6), text.slice(6), ''].map((content, i) => 'data: ' + JSON.stringify({
    choices: [{ delta: { content }, index: 0, finish_reason: i === 2 ? 'stop' : null }],
    usage: i === 2 ? { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 } : undefined,
  })), 'data: [DONE]', ''].join('\n\n');
}

test('@core 智能助手按需检索、读取原文、流式回答并在刷新后保留来源', async ({ page }) => {
  const bodies: { model: string; stream: boolean; tools?: unknown }[] = [];
  const replies = [calls('knowledge_search', { query: 'prompt:writing.no_control' }),
    calls('knowledge_read', { id: 'prompt:writing.no_control', includeText: true }),
    '可以查看 NoControl 的说明 [K2]。'];
  await page.route(endpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ contentType: 'text/event-stream', body: stream(replies[bodies.length - 1] ?? '多余调用') });
  });
  await setup(page);
  const chat = dialog(page);
  expect(bodies).toHaveLength(0);
  await send(page, question);
  await expect(chat.locator('.assistant-answer')).toHaveText(replies[2]);
  await expect(chat.locator('.assistant-stats')).toContainText('3 次模型请求 · 输入 60 · 输出 15 · 共 75 Token');
  expect(bodies).toHaveLength(3);
  expect(bodies.every(body => body.stream && !body.tools && body.model === 'fixture-story')).toBe(true);
  expect(JSON.stringify(bodies)).not.toContain(secret);
  expect(JSON.stringify(bodies[0])).not.toContain('writing.no_control');
  expect(JSON.stringify(bodies[1])).toContain('prompt:writing.no_control');
  expect(JSON.stringify(bodies[1])).not.toContain('不能替玩家补写');
  expect(JSON.stringify(bodies[2])).toContain('不能替玩家补写');
  await expect(chat.locator('.assistant-source')).toHaveCount(2);
  await page.reload();
  await open(page);
  const source = chat.locator('.assistant-source').filter({ hasText: '[K2] 官方资料' });
  await source.locator('summary').click();
  await expect(source.locator('p')).toContainText('不能替玩家补写');
  await expect(source.locator('code')).toHaveText([
    'prompts/manifest.json#writing.no_control', 'prompts/writing/no_control.md', 'src/prompts/selection.ts#moduleActivation',
  ]);
  await expect(source.locator('small')).toHaveText([/读取于/, /构建.*目录/]);
  expect(bodies).toHaveLength(3);
});

test('原生工具拒绝后由玩家主动改用兼容文本，新建、切回与清除会话', async ({ page, isMobile }) => {
  const bodies: { tools?: { function: { name: string } }[] }[] = [];
  await page.route(endpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    const body = route.request().postDataJSON();
    bodies.push(body);
    if (body.tools) return route.fulfill({ status: 400, json: { error: { message: 'tools unsupported ' + secret } } });
    await route.fulfill({ json: { choices: [{ message: { content: '模型推断 · 答复' + bodies.length }, finish_reason: 'stop' }] } });
  });
  await setup(page);
  const chat = dialog(page);
  const mode = chat.getByLabel('工具协议');
  await chat.getByRole('checkbox', { name: '流式' }).uncheck();
  await mode.selectOption('native');
  await send(page, question);
  await expect(chat.getByRole('alert')).toContainText('兼容文本');
  await expect(chat).not.toContainText(secret);
  expect(bodies).toHaveLength(1);
  expect(bodies[0].tools?.map(tool => tool.function.name)).toEqual([
    'knowledge_search', 'knowledge_read', 'tools_list', 'conversation_search', 'settings_read', 'model_routes',
    'preset_read', 'prompt_read', 'worldbook_list', 'worldbook_read',
  ]);
  await mode.selectOption('text');
  await button(page, '重新生成').click();
  await expect(chat.locator('.assistant-answer')).toHaveText('模型推断 · 答复2');
  await button(page, '新建会话').click();
  await expect(chat.locator('.assistant-intro')).toBeVisible();
  await send(page, '第二个会话');
  await expect(chat.locator('.assistant-answer')).toHaveText('模型推断 · 答复3');
  expect(JSON.stringify(bodies[2])).not.toContain(question);

  const manager = page.getByRole('dialog', { name: '会话管理', exact: true });
  const history = page.getByRole('navigation', { name: '历史会话', exact: true });
  const threads = history.locator('.fs-thread-list');
  const first = threads.getByRole('button', { name: question, exact: true });
  const second = threads.getByRole('button', { name: '第二个会话', exact: true });
  const clear = history.getByRole('button', { name: '清除会话', exact: true });
  if (isMobile) await button(page, '会话管理').click();
  await expect(threads.getByRole('button')).toHaveCount(2);
  await expect(first).toHaveAttribute('aria-current', 'false');
  await expect(second).toHaveAttribute('aria-current', 'true');
  await first.click();
  await expect(manager).toBeHidden();
  await expect(chat.locator('.assistant-answer')).toHaveText('模型推断 · 答复2');
  if (isMobile) await button(page, '会话管理').click();
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect(second).toHaveAttribute('aria-current', 'false');
  await clear.click();
  await expect(manager).toBeHidden();
  await expect(chat.locator('.assistant-intro')).toBeVisible();
  await expect(chat.locator('.assistant-turn')).toHaveCount(0);
  await button(page, '会话管理').click();
  await expect(manager).toBeVisible();
  await expect(threads.getByRole('button')).toHaveCount(1);
  await expect(first).toHaveCount(0);
  await expect(second).toHaveAttribute('aria-current', 'false');
  await expect(clear).toHaveCount(0);
  await manager.getByRole('button', { name: '关闭会话管理' }).click();
  await page.reload();
  await open(page);
  await expect(chat.locator('.assistant-answer')).toHaveText('模型推断 · 答复3');
  if (isMobile) await button(page, '会话管理').click();
  await expect(threads.getByRole('button')).toHaveCount(1);
  await expect(first).toHaveCount(0);
  await expect(second).toHaveAttribute('aria-current', 'true');
  await expect(second).toContainText('第二个会话');
  if (isMobile) await manager.getByRole('button', { name: '关闭会话管理' }).click();
  expect(bodies).toHaveLength(3);
  await mode.selectOption('native');
  await button(page, '重新生成').click();
  await expect(chat.getByRole('alert')).toContainText('兼容文本');
  await expect(chat.locator('.assistant-answer')).toHaveText('模型推断 · 答复3');
  expect(bodies).toHaveLength(4);
});

test('流式回复中途停止，保留已查依据与部分回复，随后能再生成', async ({ page }) => {
  await page.addInitScript(({ endpoint, first, final }) => {
    const original = fetch.bind(window);
    let count = 0;
    window.fetch = async (input, init) => {
      if (!String(input).startsWith(endpoint) || init?.method !== 'POST') return original(input, init);
      const options = { headers: { 'Content-Type': 'text/event-stream' } };
      count++;
      if (count !== 2) return new Response(count === 1 ? first : final, options);
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"index":0,"delta":{"content":"第一段尚未结束"}}]}\n\n'));
          init.signal?.addEventListener('abort', () => { document.body.dataset.stopped = 'true'; });
        },
      }), options);
    };
  }, { endpoint, first: stream(calls('tools_list', {})), final: stream('重新生成完毕') });
  await setup(page);
  const chat = dialog(page);
  await send(page, '可以做哪些事？');
  await expect(chat.locator('.assistant-answer')).toHaveText('第一段尚未结束');
  await button(page, '停止生成').click();
  await expect(page.locator('body')).toHaveAttribute('data-stopped', 'true');
  await expect(chat.getByRole('status')).toContainText('已停止');
  await expect(chat.locator('.assistant-answer')).toHaveText('第一段尚未结束');
  await expect(chat.locator('.assistant-source')).toContainText('助手能力目录');
  await button(page, '重新生成').click();
  await expect(chat.locator('.assistant-answer')).toHaveText('重新生成完毕');
});

test('原生工具按调用 ID 回传缺失依据，追问不重放签名、工具历史或凭证', async ({ page }) => {
  const bodies: { messages: { role: string; content: string; tool_call_id?: string }[] }[] = [];
  const signature = 'transient-test-signature';
  await page.route(endpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    bodies.push(route.request().postDataJSON());
    const first = bodies.length === 1;
    const message = first ? {
      role: 'assistant', content: null, reasoning_content: signature,
      tool_calls: [{ type: 'function', id: 'read-missing', function: {
        name: 'knowledge_read', arguments: JSON.stringify({ id: 'feature:fixtureDoesNotExist' }),
      } }],
    } : { content: bodies.length === 2 ? '缺少官方依据 [K1]。' : '还不能确认。' };
    await route.fulfill({ json: { choices: [{ message, finish_reason: first ? 'tool_calls' : 'stop' }] } });
  });
  await setup(page);
  const chat = dialog(page);
  await chat.getByRole('checkbox', { name: '流式' }).uncheck();
  await chat.getByLabel('工具协议').selectOption('native');
  await send(page, '这个功能是否存在？ ' + secret);
  await expect(chat.locator('.assistant-answer')).toHaveText('缺少官方依据 [K1]。');
  await expect(chat.locator('.assistant-source summary')).toContainText('[K1] 缺少证据');
  const result = bodies[1].messages.at(-1)!;
  expect(result).toMatchObject({ role: 'tool', tool_call_id: 'read-missing' });
  expect(JSON.parse(result.content)).toMatchObject({ ref: 'K1', kind: 'missing' });
  await send(page, '刚才那个呢？');
  await expect(chat.locator('.assistant-answer').last()).toHaveText('还不能确认。');
  expect(bodies).toHaveLength(3);
  expect(JSON.stringify(bodies)).not.toContain(secret);
  expect(JSON.stringify(bodies[1])).toContain(signature);
  expect(JSON.stringify(bodies[2])).not.toContain(signature);
  expect(bodies[2].messages.map(row => row.role)).toEqual(['system', 'user', 'assistant', 'user']);
  expect(bodies[2].messages[2].content).toContain('资料不足');
  await page.reload();
  await open(page);
  await expect(chat.locator('.assistant-answer')).toHaveCount(2);
  await expect(chat).not.toContainText(secret);
  await expect(chat).not.toContainText(signature);
});
