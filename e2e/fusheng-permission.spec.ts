import { data, setup } from './helpers/actionRecovery';
import { ask, askTools, assistantEndpoint, chat, mockAssistant, open, results, type Call, type Wire } from './helpers/assistantActions';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const balancePath = '/economy/balances/CNY/onlineBalance';
const correction: Call = { id: 'credit', name: 'variables_edit',
  args: { changes: [{ path: balancePath, op: 'add', unit: 'major', value: '580000' }] } };
const question = '检查并修复经济板块';
const answer = '已核对经济板块。';

for (const [protocol, stream] of [['text', false], ['native', true], ['text', true], ['native', false]] as const) {
  test(`浮生权限实时切换并持久化 · ${protocol} ${stream ? '流式' : '非流式'}`, { tag: protocol === 'native' && stream ? '@core' : [] }, async ({ page, isMobile }, info) => {
    const requests: (Omit<Wire, 'messages'> & { stream?: boolean; messages: (Wire['messages'][number] & { tool_call_id?: string })[] })[] = [];
    let proceed!: () => void;
    const gate = new Promise<void>(resolve => { proceed = resolve; });
    await setup(page);
    await mockAssistant(page, () => { throw new Error('应由权限测试提供 Mock 响应'); });
    await page.route(assistantEndpoint + '/**', async route => {
      if (await replyToModelProbe(route)) return;
      requests.push(route.request().postDataJSON());
      if (requests.length === 1) await gate;
      const call = requests.length % 2 === 1;
      const nativeTool = call && protocol === 'native';
      const content = call ? askTools(correction) : answer;
      const message = nativeTool ? { content: null, tool_calls: [{
        id: correction.id, type: 'function', function: { name: correction.name, arguments: JSON.stringify(correction.args) },
      }] } : { content };
      const finish_reason = nativeTool ? 'tool_calls' : 'stop';
      if (!stream) await route.fulfill({ json: { choices: [{ message, finish_reason }] } });
      else {
        const delta = nativeTool ? { tool_calls: [{ index: 0, ...message.tool_calls![0] }] } : { content };
        const frame = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n';
        await route.fulfill({ contentType: 'text/event-stream', body:
          frame({ choices: [{ index: 0, delta }] }) +
          frame({ choices: [{ index: 0, delta: {}, finish_reason }] }) + 'data: [DONE]\n\n' });
      }
    });
    await open(page, isMobile);
    const dialog = chat(page);
    const delegated = dialog.getByRole('button', { name: '委托模式' });
    const autonomous = dialog.getByRole('button', { name: '自主模式' });
    await expect(delegated).toBeVisible();
    await expect(delegated).toHaveAccessibleDescription('浮生依照你的明确委托执行操作，未经委托不主动修改存档。');
    await dialog.getByLabel('工具协议').selectOption(protocol);
    await dialog.getByRole('checkbox', { name: '流式', exact: true }).setChecked(stream);
    const before = await data(page);
    await delegated.click();
    await expect(autonomous).toHaveAccessibleDescription('浮生可以自行判断并修改存档，无需逐项取得授权。');
    try {
      await ask(page, question);
      await expect(autonomous).toBeDisabled();
      await expect.poll(() => requests.length).toBe(1);
    } finally { proceed(); }
    await expect(dialog.locator('.assistant-answer')).toHaveText(answer);
    const receipt = (index: number) => protocol === 'text' ? results(requests[index])[0] :
      JSON.parse(requests[index].messages.find(message => message.tool_call_id === correction.id)!.content);
    const opening = before.state.economy.balances.CNY.onlineBalance;
    expect(requests[0].messages[0].content).toContain('玩家已开启自主模式');
    expect(requests[0].messages[0].content).not.toContain('收到明确操作委托后');
    expect(receipt(1).operation).toMatchObject({ status: 'applied',
      changes: [{ path: balancePath, before: opening, after: opening + 58_000_000 }] });
    const after = await data(page);
    expect(after.state.economy.balances.CNY.onlineBalance).toBe(opening + 58_000_000);
    expect(after.state.economy.balances.CNY.cash).toBe(before.state.economy.balances.CNY.cash);
    expect(after.state.journal).toEqual(before.state.journal);
    await expect(dialog.locator('.assistant-source[data-operation="applied"]')).toBeVisible();
    const bounds = await autonomous.boundingBox();
    const viewport = page.viewportSize()!;
    expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width).toBe(true);
    expect(bounds && bounds.y >= 0 && bounds.y + bounds.height <= viewport.height).toBe(true);
    if (process.env.FUSHENG_SCREENSHOTS && protocol === 'native' && stream) await dialog.screenshot({ path: info.outputPath('fusheng-autonomous.png'),
      animations: 'disabled', scale: 'css' });

    await dialog.getByRole('button', { name: '关闭智能助手', exact: true }).click();
    await open(page, isMobile);
    await expect(autonomous).toBeEnabled();
    await page.reload();
    await waitForCommittedTurn(page, 1);
    await open(page, isMobile);
    await expect(autonomous).toBeEnabled();
    expect(await data(page)).toEqual(after);
    await autonomous.click();
    await expect(delegated).toBeEnabled();
    await dialog.getByLabel('工具协议').selectOption(protocol);
    await dialog.getByRole('checkbox', { name: '流式', exact: true }).setChecked(stream);
    await ask(page, question);
    await expect(dialog.locator('.assistant-answer')).toHaveText([answer, answer]);
    await expect(delegated).toBeEnabled();
    expect(requests).toHaveLength(4);
    expect(requests.map(wire => Boolean(wire.stream))).toEqual([stream, stream, stream, stream]);
    expect(requests[2].messages[0].content).toContain('收到明确操作委托后');
    expect(receipt(3)).toMatchObject({ operation: { status: 'failed', detail: expect.stringContaining('超出本次委托') } });
    expect(await data(page)).toEqual(after);
  });
}
