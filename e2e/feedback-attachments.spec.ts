import { writeFile } from 'node:fs/promises';
import { test, expect } from './helpers/test';
import { localFeedback } from './helpers/feedbackServer';
import { cleanFeedbackText } from '../src/services/feedback/textSafety';

test('助手反馈经过真实收件、SQLite 和管理详情，按错误编号安全复制原文并兼容旧报告', async ({ page, context, isMobile, browserName }, info) => {
  const server = await localFeedback(page);
  try {
    await page.goto('/prompts/manifest.json');
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.emulateMedia({ colorScheme: isMobile ? 'light' : 'dark' });
    const time = '2026-11-24T03:08:00.000Z';
    const sample = cleanFeedbackText(
      '\n<｜DSML｜tool_calls><｜DSML｜invoke name="查询">\r\n</pre><script>alert(1)</script>\nAuthorization: Bearer synthetic-private-test',
    );
    const long = '错误命令开始\n' + '变量'.repeat(14_990) + '\n错误命令结束';
    const diagnosis = { ref: 1, stage: 'assistant', code: 'tool_failed', classification: 'program', protocol: 'deepseek', time };
    const legacy = {
      kind: 'error', version: 'V1.5.0', browser: 'chrome', device: isMobile ? 'phone' : 'desktop',
      source: 'automatic', errors: [diagnosis],
    };
    const report = {
      ...legacy, source: 'assistant',
      errors: [
        { ...diagnosis, attachmentStatus: 'attached', attachmentTime: time },
        { ...diagnosis, ref: 2, stage: 'variables', code: 'invalid_json', classification: 'model', attachmentStatus: 'truncated', attachmentTime: time },
        { ...diagnosis, ref: 3, stage: 'story', code: 'server', httpStatus: 503, classification: 'channel', attachmentStatus: 'unavailable' },
      ],
      attachments: [{ errorRef: 2, content: long, truncated: true }, { errorRef: 1, content: sample }],
    };
    const upload = async (feedback: unknown) => page.evaluate(async feedback => {
      const response = await fetch('/api/feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
        body: JSON.stringify({ submissionId: crypto.randomUUID(), feedback }),
      });
      return { status: response.status, id: (await response.json()).id };
    }, feedback);
    const old = await upload(legacy);
    const current = await upload(report);
    expect(old.status).toBe(201);
    expect(current.status).toBe(201);
    expect(server.uploads.map(item => item.feedback)).toEqual([legacy, report]);
    expect(JSON.stringify(server.uploads)).not.toContain('synthetic-private-test');
    expect(server.rows()).toEqual([{ id: old.id, payload: legacy }, { id: current.id, payload: report }]);
    await writeFile(info.outputPath('synthetic-upload.json'),
      JSON.stringify({ upload: server.uploads[1], receipt: current, stored: server.rows()[1] }, null, 2));

    await page.goto('/admin/feedback');
    await expect(page.getByText(/累计 2 次/)).toHaveCount(1);
    await expect(page.locator('body')).not.toContainText('错误命令开始');
    await page.getByRole('link', { name: '反馈列表' }).click();
    await expect(page.locator('body')).not.toContainText('错误命令开始');
    await page.locator('a[href$="' + old.id + '"]').click();
    await expect(page.locator('main')).toContainText('系统自动上报');
    await expect(page.locator('#diagnostics')).toBeVisible();
    await expect(page.getByText('模型原文', { exact: true })).toHaveCount(0);

    await page.goto('/admin/feedback/' + current.id);
    const first = page.locator('#attachment-1'), second = page.locator('#attachment-2');
    await expect(first).toContainText('智能助手');
    await expect(first).toContainText('已附带原文');
    await expect(second).toContainText('主角与现场');
    await expect(second).toContainText('原文已截断');
    await expect(page.locator('#attachment-3')).toContainText('原文不可用');
    await expect(first.locator('pre')).toBeHidden();
    await first.locator('summary').click();
    await expect(first.locator('pre')).toHaveCount(1);
    await expect(first.locator('script')).toHaveCount(0);
    expect(await first.locator('pre').textContent()).toBe(sample);
    await first.getByRole('button', { name: '复制模型原文' }).click();
    if (browserName === 'chromium') {
      await expect(first.getByRole('status')).toHaveText('已复制模型原文');
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sample);
    }
    await first.evaluate(node => node.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: info.outputPath('admin-detail.png'), scale: 'css' });
    await first.locator('summary').click();
    await expect(first.locator('pre')).toBeHidden();
    await second.locator('summary').click();
    expect(await second.locator('pre').textContent()).toBe(long);
    expect(await second.locator('pre').evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await second.getByRole('button', { name: '复制模型原文' }).click();
    if (browserName === 'chromium') {
      await expect(second.getByRole('status')).toHaveText('已复制模型原文');
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(long);
    }
    const diagnostics = await page.locator('#diagnostics').inputValue();
    expect(JSON.parse(diagnostics).errors).toEqual(report.errors);
    expect(diagnostics).not.toContain('错误命令开始');
    await page.getByRole('button', { name: '复制技术诊断' }).click();
    await expect(page.locator('#copy-status')).toContainText('技术诊断');
    if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(diagnostics);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await second.getByRole('button', { name: '复制模型原文' }).click();
    await expect(second.getByRole('status')).toHaveText('请复制选中的模型原文');
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(long);
    expect(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(true);
  } finally { server.close(); }
});
