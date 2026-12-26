import { expect, it } from 'vitest';
import { compareLiterary, readArchive, type RecordCase } from './fixtures/literaryRequestBytes';

function pick(shard: string, name = shard + '_exploration_regular_v3_openai') {
  const row = readArchive(shard).samples.find(item => item.sample.name === name);
  if (!row) throw Error('缺少文学基线 ' + name);
  return row;
}

const cat = pick('meowssiah');
const wave = pick('peinture-1118');
const context = pick('replies', 'reply-219-context-openai');

function diagnostic(base: RecordCase, changed: RecordCase) {
  let detail = '';
  try { compareLiterary(base, changed); }
  catch (error) {
    if (!(error instanceof Error)) throw error;
    detail = error.message;
  }
  const { name, preset, kind, mode, edition, protocol } = base.sample;
  expect(detail).toContain([name, preset, base.registration.version, kind, mode, edition, protocol].join(' / '));
  return detail;
}

function wireDifference(base: RecordCase, changed: RecordCase, path: string, index = 0) {
  const before = base.calls[index].body, after = changed.calls[index].body;
  const a = Buffer.from(before), b = Buffer.from(after);
  const offset = a.findIndex((byte, i) => byte !== b[i]);
  expect(offset).toBeGreaterThanOrEqual(0);
  const detail = diagnostic(base, changed);
  expect(detail).toContain('request #' + (index + 1));
  expect(detail).toContain('HTTP body\n' + path);
  expect(detail).toContain('UTF-8 byte ' + offset + ', bytes ' + a.length + ' → ' + b.length +
    ', characters ' + Array.from(before).length + ' → ' + Array.from(after).length);
  expect(detail).toMatch(/\n- ".+"\n\+ ".+"/u);
}

// Leave the recorded digests and all intermediate observations untouched. Only the wire can expose this fault.
function change(base: RecordCase, path: string, edit: (body: string) => string) {
  const changed = structuredClone(base);
  const wire = changed.calls[0];
  wire.body = edit(wire.body);
  if (path === 'serialization') expect(JSON.parse(wire.body)).toEqual(JSON.parse(base.calls[0].body));
  wireDifference(base, changed, path);
}

it('01 改一个汉字，按不同的首字节定位', () => {
  change(cat, '$.messages.0.content', body => body.replace('本回合', '此回合'));
});

it('02 改一个中文标点', () => {
  change(cat, '$.messages.0.content', body => body.replace('的行动。', '的行动！'));
});

it('03 字段间增加一个空格，解析值相同', () => {
  change(cat, 'serialization', body => '{ ' + body.slice(1));
});

it('04 改变消息中的换行', () => {
  change(cat, '$.messages.2.content', body => body.replace('可见性】\\n\\n', '可见性】\\n'));
});

it('05 删除呼噜呼噜的一处 U+2800', () => {
  const hulu = pick('huluhulu-120');
  change(hulu, '$.messages.3.content', body => body.replace('\u2800', ''));
});

it('06 改变消息角色', () => {
  change(cat, '$.messages.0.role', body => body.replace('"role":"system"', '"role":"user"'));
});

it('07 交换相邻的两条系统消息', () => {
  change(cat, '$.messages.0.content', body => {
    const data = JSON.parse(body);
    [data.messages[0], data.messages[1]] = [data.messages[1], data.messages[0]];
    return JSON.stringify(data);
  });
});

it('08 改变用户角色宏的展开结果', () => {
  change(cat, '$.messages.17.content', body => body.replace('|用户：林舟|', '|用户：林江|'));
});

it('09 改变已提交的历史正文', () => {
  change(cat, '$.messages.22.content', body => body.replace('主角阅读了物流企业的公开资料。', '主角查阅了物流企业的公开资料。'));
});

it('10 移动世界书消息，内容和数量不变', () => {
  const path = cat.calls[0].books[0].paths[0];
  expect(path).toBe('$.messages.20.content');
  change(cat, path, body => {
    const data = JSON.parse(body);
    const [book] = data.messages.splice(20, 1);
    expect(book.content).toContain('<世界观>');
    data.messages.splice(21, 0, book);
    return JSON.stringify(data);
  });
});

it('11 删除玩家世界书的一条常驻资料', () => {
  const books = pick('books', 'books-meowssiah');
  const entry = books.calls[0].books.find(book => book.id === 'ordinary/always')!;
  expect(entry.paths).toHaveLength(1);
  change(books, entry.paths[0], body => body.replace('ordinary 常驻河道资料。', ''));
});

it('12 改动参考工具说明中嵌套的资料文本', () => {
  change(wave, '$.tools.0.function.description', body => body.replace('这些材料里，哪些', '这些档案里，哪些'));
});

it('13 删除交付工具的可选参数', () => {
  change(cat, '$.tools.0.function.parameters.properties.comment', body => {
    const data = JSON.parse(body);
    delete data.tools[0].function.parameters.properties.comment;
    return JSON.stringify(data);
  });
});

it('14 改变工具选择方式', () => {
  change(cat, '$.tool_choice', body => body.replace('"tool_choice":"auto"', '"tool_choice":"required"'));
});

it('15 改变温度', () => {
  change(cat, '$.temperature', body => body.replace('"temperature":1.09', '"temperature":1.08'));
});

it('16 改变 Anthropic 缓存标记', () => {
  const anthropic = pick('meowssiah', 'meowssiah_exploration_regular_v3_anthropic');
  change(anthropic, '$.system.0.cache_control.type', body => body.replace('"type":"ephemeral"', '"type":"changed"'));
});

it('17 只改变参考工具中嵌套 JSON 的引号转义，解析值相同', () => {
  change(wave, 'serialization', body => body.replace('[{\\"role\\"', '[{\\u0022role\\"'));
});

it('18 增加一次模型请求', () => {
  const changed = structuredClone(cat);
  changed.calls.push(structuredClone(changed.calls[0]));
  expect(diagnostic(cat, changed)).toContain('extra request #2');
});

it('19 删除第二次 context 工具往返', () => {
  expect(context.calls).toHaveLength(3);
  const changed = structuredClone(context);
  const removed = JSON.parse(changed.calls.pop()!.body);
  expect(removed.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'fixture-1' });
  expect(diagnostic(context, changed)).toContain('missing request #3');
});

it('20 交换两次工具回传后的模型请求', () => {
  const changed = structuredClone(context);
  [changed.calls[1], changed.calls[2]] = [changed.calls[2], changed.calls[1]];
  wireDifference(context, changed, '$.messages.', 1);
});
