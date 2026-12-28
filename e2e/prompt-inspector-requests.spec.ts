import { isDeepStrictEqual } from 'node:util';
import { settingsCategory } from './helpers/aiSettings';
import { ask, chat, credential, mockAssistant, open as openAssistant } from './helpers/assistantActions';
import { openSettings } from './helpers/gameLayout';
import { generateLiteraryOpening, seedLiteraryGame } from './helpers/literaryGame';
import { toolReply } from './helpers/literaryTool';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

type StoryBody = {
  model: string;
  top_p: number;
  temperature?: number;
  tools: { function: { name: string } }[];
  tool_choice: unknown;
  messages: { role: string; content: string | null; tool_call_id?: string; tool_calls?: { id: string }[] }[];
};

test('最近实际请求区分工具消息与原生调用，核对采样参数并隔离两种助手协议', async ({ page, isMobile }) => {
  const privateQuestion = '本次助手会话专用标记';
  const sensitive = (text: string) => [credential, 'fixture-only', privateQuestion].some(value => text.includes(value));
  let leaked = false, pageErrors = 0;
  page.on('console', message => { leaked ||= sensitive(message.text()); });
  page.on('pageerror', error => { pageErrors++; leaked ||= sensitive(error.message); });
  await seedLiteraryGame(page);
  await page.evaluate(async () => {
    const { savePresetSettings } = await import('/src/presets/settings.ts' as string);
    const { readAiConfig, saveAiConfig } = await import('/src/services/ai/configuration.ts' as string);
    savePresetSettings({ enabled: true, selected: 'meowssiah-219', packages: {} });
    const config = readAiConfig(localStorage);
    config.channels[0].name = '合成正文渠道';
    config.channels[0].compatibility.temperature = false;
    config.routes.story.modelId = 'inspector-story-model';
    saveAiConfig(localStorage, config);
  });
  const requests: StoryBody[] = [];
  await page.route('https://peinture.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    requests.push(route.request().postDataJSON());
    const game_content = '<正文>林舟在灯下翻开账册。</正文><短期记忆>翻开账册。</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill(toolReply('openai', false, { game_content, think_nya: '合成作者附注' }, 'soliumbra_reply'));
  });
  const assistant = await mockAssistant(page, (_, round) => '助手答复第' + round + '次');
  await generateLiteraryOpening(page);
  await expect(page.getByTestId('story-reader')).toContainText('林舟在灯下翻开账册。');
  const sent = requests[0];
  expect(sent.model).toBe('inspector-story-model');
  expect(sent.tools.some(tool => tool.function.name === 'soliumbra_reply')).toBe(true);
  expect(sent.tool_choice !== undefined).toBe(true);
  const calls = sent.messages.flatMap(message => message.tool_calls ?? []);
  expect(sent.messages.some(message => message.role === 'tool' && message.content &&
    calls.some(call => call.id === message.tool_call_id))).toBe(true);

  await openAssistant(page, isMobile);
  const dialog = chat(page);
  for (const [index, protocol] of ['native', 'text'].entries()) {
    await dialog.getByLabel('工具协议').selectOption(protocol);
    await ask(page, privateQuestion + index);
    await expect(dialog.locator('.assistant-answer').last()).toHaveText('助手答复第' + (index + 1) + '次');
  }
  expect(assistant.map(body => 'tools' in body)).toEqual([true, false]);
  expect(assistant[1].messages.some(message => message.content.includes('tool_results'))).toBe(true);
  await dialog.getByRole('button', { name: '关闭智能助手', exact: true }).click();

  await openSettings(page);
  await settingsCategory(page, '提示词管理');
  await page.getByRole('region', { name: '完整组装' }).getByRole('button', { name: '最近实际请求' }).click();
  const inspection = page.getByRole('region', { name: '上下文与统计' });
  await expect(inspection.getByLabel('选择请求').locator('option')).toHaveText(['选择真实请求', /^opening 正文生成 · .+ · received$/]);
  await expect(inspection.getByText('路由：合成正文渠道 / inspector-story-model / openai')).toBeVisible();
  const sampling = inspection.getByRole('list', { name: '预设采样参数' });
  expect(sent.temperature).toBeUndefined();
  expect(sent.top_p).toEqual(expect.any(Number));
  await expect(sampling).toContainText(/temperature · 预设 [\d.]+ · 未发送（渠道设置关闭）/);
  await expect(sampling).toContainText(`top_p · 预设 ${sent.top_p} · 已发送 ${sent.top_p}`);
  await expect(inspection.getByLabel('完整内部上下文', { exact: true })).toHaveCount(0);
  await inspection.getByRole('button', { name: '主动查看完整内部上下文' }).click();
  const content = inspection.getByLabel('完整内部上下文', { exact: true });
  // Compare only booleans in the report so a mismatch never prints the wire or tool arguments.
  const messages = sent.messages.map(({ role, content }) => ({ role, content: content ?? '' }));
  expect(isDeepStrictEqual(JSON.parse(await content.innerText()), messages)).toBe(true);
  await inspection.getByLabel('内部内容视图').selectOption('body');
  expect(isDeepStrictEqual(JSON.parse(await content.innerText()), sent)).toBe(true);
  const visible = await inspection.innerText();
  expect(sensitive(visible) || /Authorization|\.mock\.invalid|合成作者附注/u.test(visible)).toBe(false);
  expect(leaked).toBe(false);
  expect(pageErrors).toBe(0);
  expect(requests.length).toBe(1);
});
