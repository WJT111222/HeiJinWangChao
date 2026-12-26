import { expect, it } from 'vitest';
import { publicDiagnosticText } from '../services/ai/diagnosticSource';
import { prepareErrorPayload } from '../services/feedback/report';
import { cleanFeedbackText } from '../services/feedback/textSafety';

const unregistered = 'mock-sensitive-value-42';

it.each(['｜', '|', '｜｜', '||'])('反馈不附带有凭证字段的 DSML，包含截断和属性换序 · %s', bars => {
  const tag = bars + 'DSML' + bars + 'parameter';
  const ordinary = `<${tag} name="query" string="true">查看 access_token 用法</${tag}>`;
  expect(publicDiagnosticText(ordinary)).toBe(ordinary);
  for (const attrs of ['name="api_key" string="true"', "string='true' name='accessToken'", 'name = "api-token"']) {
    const start = `<${tag} ${attrs}>${unregistered}`;
    for (const raw of [start, start + '</' + tag + '>', start + '\n' + ordinary]) {
      expect(publicDiagnosticText(raw)).toBeUndefined();
      expect(cleanFeedbackText(raw)).not.toContain(unregistered);
      expect(prepareErrorPayload([], [], { content: false, reasoning: false })(raw).text).not.toContain(unregistered);
    }
  }
});

it.each(['api_token', 'apiToken', 'API-token', 'API Token'])('反馈隐藏未登记的 JSON 令牌，保留可分离的非敏感字段 · %s', key => {
  const raw = JSON.stringify({ args: { [key]: unregistered, query: '现金' } });
  const safe = cleanFeedbackText(raw);
  expect(safe).not.toContain(unregistered);
  expect(safe).toContain('现金');
  expect(cleanFeedbackText(safe)).toBe(safe);
  for (const truncated of [unregistered, 'value ' + unregistered, 'value\n' + unregistered, 'a\\"' + unregistered + '\\']) {
    const cut = `{"${key}":"${truncated}`;
    expect(cleanFeedbackText(cut)).not.toContain(unregistered);
    expect(cleanFeedbackText(cleanFeedbackText(cut))).toBe(cleanFeedbackText(cut));
  }
});

it.each([
  '＜｜DSML｜parameter name="api_token" string="true"＞',
  '<‖DSML‖parameter name="api_token" string="true">',
  '<||DSML||parameter name=" api_token " string="true">',
  '<||DSML||parameter name="api&#95;token" string="true">',
  '{"api_token":["first","', '{"api_token":{"text":"first ',
])('反馈省略无法分离的凭证参数或集合 · %s', start => {
  const raw = start + unregistered;
  expect(publicDiagnosticText(raw)).toBeUndefined();
  expect(cleanFeedbackText(raw)).not.toContain(unregistered);
});
