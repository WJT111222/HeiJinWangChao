import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { variableStatements } from '../parsers/variableText/isolation';
import { jsonCommandReader } from '../services/validation/commandJson';
import { modelJsonCandidates, readModelJson } from '../services/validation/embeddedJson';
import { readWorldResponse } from '../services/validation/worldResponse';

const schema = z.strictObject({
  worldCommands: z.array(z.strictObject({
    commandId: z.string(),
    type: z.literal('RecordNpcMemory'),
    memory: z.strictObject({ text: z.string(), visibility: z.literal('npc_private'), sourceTurnIds: z.array(z.string()) }),
  })).min(1),
  taskCommands: z.array(z.unknown()),
  eventCommands: z.array(z.unknown()),
});

function world(text: string) {
  const paragraphs = [
    '傍晚，渡口的调度员把停航通知贴到售票窗口。沿江商户还在等潮位回落，有人把没卖完的热汤分给排队的客人。',
    '周岚按顺序抄下三班船的时间，请老顾核对最后一班是否改走东岸。她只记了自己看见的事，传闻留待明天查证。',
    '下雨以后，桥下旧仓库亮起两盏灯。夜班的人把湿掉的货单摊在桌上，逐项核对盖章和运单号。',
  ];
  return {
    worldCommands: Array.from({ length: 75 }, (_, index) => ({
      commandId: `world-memory-${index}`,
      type: 'RecordNpcMemory',
      memory: {
        text: index === 39 ? text : `渡口第 ${index + 1} 次走访。${paragraphs[index % paragraphs.length]}`,
        visibility: 'npc_private',
        sourceTurnIds: ['turn-harbor-02'],
      },
    })),
    taskCommands: [],
    eventCommands: [],
  };
}

const base = '周岚在值班簿里抄下交换信号：先看水尺，再通知渡工。';
const encoded = (text: string) => JSON.stringify(world(text));
const inProse = (text: string) => '下面是场外命令。\n```json\n' + text + '\n```\n核对完毕。';

describe('模型 JSON 的语法兜底', () => {
  it.each([
    ['英文双引号', '周岚说："等一下", "再看看水位"。随后关上仓库门。', (text: string) => text.replaceAll(String.raw`\"`, '"')],
    ['原始换行和控制字符', '第一行\r\n第二行\t第三栏\u0000\b\v\f\u001f收尾', (text: string) =>
      text.replace(/\\(?:[rntbf]|u00(?:00|0b|1f))/gu, token => JSON.parse('"' + token + '"') as string)],
    ['嵌套和根对象的尾逗号', base, (text: string) => text.replace('["turn-harbor-02"]', '["turn-harbor-02",]').replace(/\}$/u, ',}')],
    ['行注释和块注释', '保留 https://example.invalid/渡口和 /* 告示原文 */。', (text: string) =>
      text.replace('"taskCommands":', '// 涨潮前暂无任务\n"taskCommands": /* 空数组保留 */ ')],
    ['单引号字符串及转义', '她抄下 O\'Brien 的班次和 "东岸" 两字。', (text: string) =>
      text.replace('"memory":', "'memory':").replace(JSON.stringify('她抄下 O\'Brien 的班次和 "东岸" 两字。'), String.raw`'她抄下 O\'Brien 的班次和 "东岸" 两字。'`)],
  ] as const)('保留约万字的中文候选与字段值：%s', (_name, narrative, damage) => {
    const malformed = damage(encoded(narrative));
    expect(malformed.length).toBeGreaterThan(11_000);
    expect(() => JSON.parse(malformed)).toThrow(SyntaxError);
    const onRepaired = vi.fn();
    expect(readModelJson(inProse(malformed), schema, { onRepaired })).toEqual({
      kind: 'valid', data: world(narrative), jsonRepaired: true,
    });
    expect(onRepaired).toHaveBeenCalledTimes(1);
  });

  it('组合修复保留全部数据和正常转义', () => {
    const narrative = '周岚说："等一下", "看水位"。\n值班簿放在 C:\\渡口。';
    const malformed = encoded(narrative).replaceAll(String.raw`\"`, '"').replace(String.raw`\n`, '\n')
      .replace('"taskCommands":[],', "'taskCommands': [/* 暂无 */], // 交接结束\n")
      .replace(/\}$/u, ',}');
    expect(readModelJson(malformed, schema)).toEqual({ kind: 'valid', data: world(narrative), jsonRepaired: true });
  });

  it.each([
    ['后一个对象', '{"commands":[{"type":"A","text":"他"说},{"type":"B","meta":{"x":1}}]}'],
    ['带注释的后一个对象', '{"commands":[{"type":"A","text":"他"说}, /* 下一条 */ {"type" /* 字段 */: "B","meta":{"x":1}}]}'],
    ['后一个数组', '{"commands":[["他"说],["B","尾巴"]]}'],
    ['紧贴的后一个数组', '{"commands":[["他"说]["B","尾巴"]]}'],
    ['借用后一个数组的左引号', '{"commands":[["他说"对"],[",1,"B"]]}'],
    ['同一对象的下一个键', '{"commands":[{"type":"A","text":"他"说,"next":"B","meta":{"x":1}}]}'],
    ['缺少逗号的下一个键', '{"commands":[{"type":"A","text":"他"说 "next":"B","meta":{"x":1}}]}'],
  ])('拒绝将 JSON 结构拼进字符串：%s', (_name, malformed) => {
    const onRepaired = vi.fn();
    const options = { onRepaired, finishReason: 'stop' };
    const permissive = z.object({ commands: z.array(z.unknown()) });
    const fenced = '```json\n' + malformed + '\n```';
    for (const text of [malformed, fenced, inProse(malformed)]) {
      expect([...modelJsonCandidates(text, options)]).toEqual([]);
      expect(readModelJson(text, permissive, options)).toEqual({ kind: 'json' });
    }
    for (const text of [malformed, fenced])
      expect(() => readWorldResponse(text, options)).toThrow(expect.objectContaining({ code: 'invalid_json' }));
    expect(onRepaired).not.toHaveBeenCalled();
  });

  it.each(['周岚说："等一下"，随后看了看水位。', '周岚说："等一下"'])(
    '修复中间或紧贴末尾的成对引语：%s', narrative => {
      const malformed = encoded(narrative).replaceAll(String.raw`\"`, '"');
      for (const text of [malformed, inProse(malformed)])
        expect(readModelJson(text, schema)).toEqual({ kind: 'valid', data: world(narrative), jsonRepaired: true });
    },
  );

  it('保留同一字符串里已经正确转义的 JSON 片段', () => {
    const narrative = '周岚说："看文档"。原文是 {"键":1},{"键":2}。';
    const strict = encoded(narrative);
    const malformed = strict.replace(JSON.stringify('"看文档"').slice(1, -1), '"看文档"');
    expect(readModelJson(strict, schema)).toEqual({ kind: 'valid', data: world(narrative) });
    expect(readModelJson(malformed, schema)).toEqual({ kind: 'valid', data: world(narrative), jsonRepaired: true });
  });

  it('正常候选直接沿用原有路径', () => {
    const onRepaired = vi.fn();
    for (const input of [encoded(base), inProse(encoded(base))])
      expect(readModelJson(input, schema, { onRepaired })).toEqual({ kind: 'valid', data: world(base) });
    expect(onRepaired).not.toHaveBeenCalled();
  });

  it.each([
    encoded(base).slice(0, -1),
    encoded(base).slice(0, encoded(base).indexOf(base) + 12),
    encoded(base).replace(JSON.stringify(base), '"周岚说："等一下"'),
    encoded(base).replace(JSON.stringify(base), '"周岚上班了').slice(0, encoded(base).indexOf(base) + 60),
  ])('只认原有的右括号和右引号 %#', truncated => {
    const onRepaired = vi.fn();
    expect(readModelJson(truncated, schema, { onRepaired })).toEqual({ kind: 'json' });
    expect(readModelJson(inProse(truncated), schema, { onRepaired })).toEqual({ kind: 'json' });
    expect(onRepaired).not.toHaveBeenCalled();
  });

  it.each([{ finishReason: 'length' }, { finishReason: 'output_limit' }, { finishReason: 'MAX_TOKENS' }, { outputLimited: true }])(
    '收到输出上限标记时只走严格解析 %o', options => {
      const onRepaired = vi.fn();
      const malformed = encoded(base).replace(/\}$/u, ',}');
      expect(readModelJson(malformed, schema, { ...options, onRepaired })).toEqual({ kind: 'json' });
      expect(readModelJson(encoded(base), schema, { ...options, onRepaired })).toMatchObject({ kind: 'valid' });
      expect(onRepaired).not.toHaveBeenCalled();
    },
  );

  it('修复只恢复语法，schema 不合格时返回原有错误和实际字段值', () => {
    const invalid = encoded(base).replace('"npc_private"', "'player_known'");
    expect(readModelJson(invalid, schema)).toMatchObject({
      kind: 'schema', raw: JSON.parse(invalid.replace("'player_known'", '"player_known"')),
      error: { issues: [{ path: ['worldCommands', 0, 'memory', 'visibility'] }] }, jsonRepaired: true,
    });
  });

  it('实体和变量共用的命令值解析保留原始行号和后续命令', () => {
    const text = '<命令>\nset 记录.详情 = {\'原文\': "她说"等等"。\n换行",} // 备注\nset 记录.编号 = 42\n</命令>';
    const onRepaired = vi.fn();
    const rows = variableStatements(text, jsonCommandReader({ onRepaired }));
    expect(rows).toMatchObject({ ok: true, value: [
      { ast: { value: { 原文: '她说"等等"。\n换行' }, source: { start: { line: 2 } } } },
      { ast: { value: 42, source: { start: { line: 4 } } } },
    ] });
    expect(onRepaired).toHaveBeenCalledTimes(1);
    expect(variableStatements(text, jsonCommandReader({ finishReason: 'length' }))).toMatchObject({ ok: false });
  });
});
