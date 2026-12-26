import { ask, chat, credential, open, prepare } from './helpers/assistantActions';
import { localFeedback } from './helpers/feedbackServer';
import { expect, test } from './helpers/test';

// Exercise an existing compatibility-text failure, without reinterpreting DSML as a tool.
test('助手兼容文本解析失败后，委托原文保留异常 DSML，网络、数据库和后台均无思考与凭证', async ({ page, isMobile }) => {
  const server = await localFeedback(page);
  try {
    await page.clock.install();
    const raw = '{"kind":"calls","calls":[<｜DSML｜invoke name="test"><bad-json>';
    const wires = await prepare(page, () => raw + '\nCookie: test=fake-cookie\n' + credential);
    await open(page, isMobile);
    await ask(page, '模拟一次工具协议故障');
    const latest = chat(page).locator('.assistant-turn').last();
    await expect(latest.getByRole('alert')).toBeVisible();
    const notice = page.getByRole('complementary', { name: '助手故障提醒' });
    await notice.getByText('查看原因').click();
    const failureCode = (await notice.locator('.fault-body b').innerText()).split(' · ')[2];
    expect(failureCode).toMatch(/^(invalid_json|tool_protocol)$/);
    const requests = wires.length;
    expect(requests).toBeGreaterThan(0);
    await notice.getByText('收起').click();
    await ask(page, '把刚才的报错反馈给作者');
    await expect(chat(page).getByRole('region', { name: '待发送反馈' })).toContainText('模型原文');
    await page.clock.runFor(15_000);
    await expect.poll(() => server.rows().length).toBe(1);
    const [row] = server.rows();
    await expect(latest.locator('.assistant-answer')).toContainText(row.id);
    expect(wires).toHaveLength(requests);
    expect(server.uploads).toHaveLength(1);
    expect(server.uploads[0].feedback).toEqual(row.payload);
    expect(row.payload).toMatchObject({ source: 'assistant', errors: [
      { ref: 1, stage: 'assistant', code: failureCode, attachmentStatus: 'attached' },
    ], attachments: [{ errorRef: 1, content: expect.stringContaining(raw) }] });
    expect(JSON.stringify(server.uploads)).not.toMatch(/fake-cookie|synthetic|模拟一次工具协议故障|反馈给作者|reasoning/);
    await page.goto('/admin/feedback/' + row.id);
    const detail = page.locator('#attachment-1');
    await detail.locator('summary').click();
    await expect(detail.locator('pre')).toContainText(raw);
    await expect(detail.locator('bad-json')).toHaveCount(0);
  } finally { server.close(); }
});
