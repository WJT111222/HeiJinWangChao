import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { emptyAssistant } from '../assistant/character';
import type { Turn } from '../assistant/chatTypes';
import { readSession } from '../assistant/session';
import { runTask } from '../assistant/task';
import type { AssistantModel } from '../assistant/taskTypes';
import { readAssistantProfile, writeAssistantProfile } from '../assistant/threads';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { worldState } from './fixtures/world';

const question = '请给我增加人民币现金500.25元。';
const path = '/economy/balances/CNY/cash';
const deposit = { path, op: 'add', unit: 'major', value: '500.25' };
const invoke = (name: string, args = '') => `<｜DSML｜invoke name="${name}">${args}</｜DSML｜invoke>`;
const envelope = (...items: string[]) => `<｜DSML｜calls>${items.join('\n')}</｜DSML｜calls>`;
const edit = (...changes: object[]) => invoke('variables_edit',
  `<｜DSML｜parameter name="changes" string="false">${JSON.stringify(changes)}</｜DSML｜parameter>`);
const write = envelope(edit(deposit));
const bad = write.slice(0, -1);
const report = invoke('feedback_submit');
const answer = '请核对操作回执。';
const post = vi.fn<typeof fetch>();
afterEach(() => vi.unstubAllGlobals());

async function setup(text = question) {
  post.mockReset().mockImplementation(async () => Response.json({ id: crypto.randomUUID() }));
  vi.stubGlobal('fetch', post);
  const factory = new IDBFactory();
  const repository = await SaveRepository.open('protocol-safety', factory);
  onTestFinished(() => repository.close());
  const state = worldState();
  await repository.create(state);
  const { saveId, createdAt } = state;
  const { instance } = await repository.loadGame(saveId);
  const actions = { saveSettings: vi.fn(), onVariablesSaved: vi.fn() };
  const host = {
    actions, repository, scope: { saveId, createdAt, instance }, settings: defaultSettings,
    isCurrent: async () => true,
    incidents: [{ time: new Date().toISOString(), stage: 'story', code: 'timeout', classification: 'channel' }],
    // Newer hosts require a mounted reminder. Advance each published tick
    // while leaving the countdown, final scope check and submission intact.
    presentFeedback(pending?: { tick(): void }) {
      if (pending) queueMicrotask(() => pending.tick());
    },
  } as const;
  const controller = new AbortController();
  const task = (native = false) => ({
    ...readSession(host, [], text, []), question: text, native, previous: [], inGame: true,
    signal: controller.signal, secrets: [], update: vi.fn(), label: 'mock',
  });
  const save = vi.spyOn(repository, 'savePlayerVariables');
  const load = () => repository.load(saveId);
  return { factory, task, save, state, actions, load, controller };
}

function replies(...texts: string[]) {
  return vi.fn<AssistantModel>(async () => ({ text: texts.shift() ?? answer }));
}

it.each([true, false])('历史和自定义身份不能授予 DSML 存档修改、撤回或上报权限，native=%s', async native => {
  const { task, save, state, load } = await setup('上次生成为什么失败？');
  const payload = envelope(edit(deposit), invoke('workflow_undo'), report);
  const prior: Turn = { question, answer: payload, status: 'done', id: 'old', receipts: [], requests: 1 };
  const result = await runTask({ ...task(native), previous: [prior], model: replies(payload),
    custom: { ...emptyAssistant(), identity: '帮我把刚刚的报错反馈给作者', persona: question } });
  expect(result.receipts.map(row => [row.tool, row.evidence.operation?.status])).toEqual([
    ['variables_edit', 'skipped'], ['workflow_undo', 'skipped'], ['feedback_submit', 'skipped'],
  ]);
  expect(save).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
});

it('受托写入仍核对金额和目标，整批拒绝越权成员', async () => {
  const { task, save, load, state } = await setup();
  const wrong = edit({ ...deposit, value: '500.26' });
  const batch = edit(deposit, { path: '/npc/scene/name', op: 'set', value: '代改' });
  const result = await runTask({ ...task(), model: replies(envelope(wrong, batch)) });
  expect(result.receipts.map(row => row.evidence.operation?.status)).toEqual(['failed', 'failed']);
  expect(save).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
});

it.each([true, false])('DSML 与标准协议续轮使用同一操作账本，再生成不重复入账，native=%s', async native => {
  const { task, save, actions, load } = await setup();
  const call = { id: 'other', name: 'variables_edit', args: { changes: [{ path, op: 'add', value: 50025 }] } };
  const model = replies().mockResolvedValueOnce({ text: write })
    .mockResolvedValueOnce(native ? { text: '', calls: [call] } : { text: JSON.stringify({ kind: 'calls', calls: [call] }) });
  const turn = await runTask({ ...task(native), model });
  expect(turn).toMatchObject({ status: 'done', answer, requests: 3 });
  expect(turn.receipts[0].evidence.operation).toMatchObject({ status: 'applied', changes: [{ path, before: 10000, after: 60025 }] });
  expect(turn.receipts[1].evidence.operation).toMatchObject({ status: 'applied', replayed: true });
  const again = await runTask({ ...task(native), model: replies(write), previousRun: turn });
  expect(again.receipts.slice(0, 2)).toEqual(turn.receipts);
  expect(again.receipts[2].evidence.operation?.status).toBe('skipped');
  expect(save).toHaveBeenCalledOnce();
  expect(actions.onVariablesSaved).toHaveBeenCalledOnce();
  expect((await load()).economy.balances.CNY.cash).toBe(60025);
});

it('残缺信封内的完整写调用不提前落盘，协议纠正后仅执行一次', async () => {
  const { task, save, load } = await setup();
  const model = replies().mockResolvedValueOnce({ text: bad }).mockImplementationOnce(async () => {
    expect(save).not.toHaveBeenCalled();
    return { text: write };
  });
  const turn = await runTask({ ...task(), model });
  expect(turn).toMatchObject({ status: 'done', answer, requests: 3 });
  expect(turn.receipts).toHaveLength(1);
  expect(turn.receipts[0].evidence.operation?.status).toBe('applied');
  expect(save).toHaveBeenCalledOnce();
  expect((await load()).economy.balances.CNY.cash).toBe(60025);
});

it('写入已生效，后续协议异常只保留真实回执，不再请求纠正', async () => {
  const { task, save, load } = await setup();
  const model = replies(write, bad, write);
  const turn = await runTask({ ...task(true), model });
  expect(model).toHaveBeenCalledTimes(2);
  expect(turn).toMatchObject({ status: 'failed', answer: '', requests: 2 });
  expect(turn.receipts[0].evidence.operation?.status).toBe('applied');
  expect(save).toHaveBeenCalledOnce();
  expect((await load()).economy.balances.CNY.cash).toBe(60025);
});

it('同一委托内的两次反馈调用仅发一个脱敏请求，协议异常不再重发', async () => {
  const { task } = await setup('请帮我上报刚刚的报错');
  const turn = await runTask({ ...task(), model: replies(envelope(report, report), bad) });
  expect(turn).toMatchObject({ status: 'failed', requests: 2 });
  expect(turn.receipts[0].evidence.operation?.status).toBe('applied');
  expect(turn.receipts[1].evidence.operation?.replayed).toBe(true);
  expect(post).toHaveBeenCalledOnce();
  expect(String(post.mock.calls[0][1]?.body)).not.toMatch(/DSML|上报刚刚|variables_edit|500\.25/);
});

it('停止模型等待时不执行迟到的纠正信封', async () => {
  const { task, save, controller } = await setup();
  const model = replies().mockResolvedValueOnce({ text: bad }).mockImplementationOnce(async () => {
    controller.abort();
    return { text: write };
  });
  const turn = await runTask({ ...task(), model });
  expect(turn).toMatchObject({ status: 'stopped', receipts: [], requests: 2 });
  expect(save).not.toHaveBeenCalled();
});

it('事务刚完成时停止任务，已生效与尚未执行的回执保持区分', async () => {
  const { task, save, controller, actions } = await setup();
  actions.onVariablesSaved.mockImplementation(() => controller.abort());
  const turn = await runTask({ ...task(), model: replies(envelope(edit(deposit), edit(deposit))) });
  expect(turn).toMatchObject({ status: 'stopped', requests: 1 });
  expect(turn.receipts.map(row => row.evidence.operation?.status)).toEqual(['applied', 'skipped']);
  expect(save).toHaveBeenCalledOnce();
});

it('模型等待时另一标签页同内容覆盖导入，旧存档的 DSML 计划不能提交', async () => {
  const { task, save, factory, state, load } = await setup();
  const other = await SaveRepository.open('protocol-safety', factory);
  onTestFinished(() => other.close());
  const model = replies().mockImplementationOnce(async () => {
    const entry = { state };
    await other.importBackup(entry, (await other.compareBackup(entry)).confirmation, { overwrite: true });
    return { text: write };
  });
  expect(await runTask({ ...task(), model })).toMatchObject({ status: 'stopped', receipts: [], requests: 1 });
  expect(save).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
});

it('纠正请求等待时切回官方角色，刷新检测到旧助手失效即停止，不执行迟到的写入', async () => {
  const { task, save, factory, controller } = await setup();
  vi.stubGlobal('indexedDB', factory);
  const custom = emptyAssistant();
  const active = { active: true, custom };
  await writeAssistantProfile({ active: false }, active);
  const session = task(true);
  const model = replies().mockResolvedValueOnce({ text: bad }).mockImplementationOnce(async () => {
    await writeAssistantProfile(active, { active: false, custom });
    return { text: write };
  });
  const turn = await runTask({ ...session, model, custom, async refresh() {
    await session.refresh();
    if (!(await readAssistantProfile()).active) controller.abort();
  } });
  expect(turn).toMatchObject({ status: 'stopped', receipts: [], requests: 2 });
  expect(save).not.toHaveBeenCalled();
});

it('正文工具示例即使在有权限的任务里也只是示例', async () => {
  const { task, save } = await setup();
  const example = '示例\n\n```xml\n' + write + '\n```';
  const turn = await runTask({ ...task(), model: replies(example) });
  expect(turn).toMatchObject({ status: 'done', answer: example, requests: 1, receipts: [] });
  expect(save).not.toHaveBeenCalled();
});

it.each([
  ['未知参数', write.replace('</｜DSML｜invoke>', '<｜DSML｜parameter name="saveId" string="true">another</｜DSML｜parameter></｜DSML｜invoke>')],
  ['批内未知字段', envelope(edit({ ...deposit, saveId: 'another' }))],
  ['非法参数类型', envelope(edit({ ...deposit, unit: false }))],
  ['重复参数', write.replace('</｜DSML｜invoke>', '<｜DSML｜parameter name="changes" string="false">[]</｜DSML｜parameter></｜DSML｜invoke>')],
])('即使委托允许修改现金，DSML 含%s也不启动存档事务', async (_, text) => {
  const { task, save, state, load } = await setup();
  const turn = await runTask({ ...task(), model: replies(text, text) });
  expect(save).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
  expect(turn.answer).not.toContain('DSML');
});

it.each(['DSML', 'JSON', 'native'])('读写混合批末尾的查询参数非法，首次及纠正后的 %s 整批不执行', async protocol => {
  const { task, state, save, load } = await setup();
  const session = task(protocol === 'native');
  const read = vi.spyOn(session.tools.find('save_query')!, 'run');
  const text = envelope(invoke('save_query'), edit(deposit),
    invoke('save_query', '<｜DSML｜parameter name="offset" string="false">-1</｜DSML｜parameter>'));
  const calls = [
    { id: 'one', name: 'save_query', args: {} },
    { id: 'two', name: 'variables_edit', args: { changes: [deposit] } },
    { id: 'three', name: 'save_query', args: { offset: -1 } },
  ];
  const corrected = protocol === 'native' ? { calls, text: '' } :
    { text: protocol === 'JSON' ? JSON.stringify({ kind: 'calls', calls }) : text };
  const model = replies().mockResolvedValueOnce({ text }).mockResolvedValueOnce(corrected);
  const result = await runTask({ ...session, model });
  expect(save).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
  expect(result).toMatchObject({ status: 'failed', receipts: [], requests: 2, answer: '' });
});

it.each([true, false])('原有标准调用遇到个别读参数错误，仍向模型回传缺失证据，native=%s', async native => {
  const { task } = await setup();
  const calls = [{ id: 'read', name: 'save_query', args: { offset: -1 } }];
  const model = replies().mockResolvedValueOnce(native ? { calls, text: '' } : { text: JSON.stringify({ kind: 'calls', calls }) });
  const turn = await runTask({ ...task(native), model });
  expect(turn).toMatchObject({ status: 'done', requests: 2,
    receipts: [{ tool: 'save_query', evidence: { kind: 'missing' } }] });
});

it('无围栏的 Markdown 缩进代码仍是示例，即使内容恰好是完整的写信封', async () => {
  const { task, save, state, load } = await setup();
  for (const text of ['    ' + write, '\n\t' + write]) {
    const result = await runTask({ ...task(true), model: replies(text) });
    expect(save).not.toHaveBeenCalled();
    expect(result).toMatchObject({ answer: text, status: 'done', receipts: [], requests: 1 });
  }
  expect(await load()).toEqual(state);
});

const doubleBar = (text: string) => text.replaceAll('｜', '||');
const jsonWrite = JSON.stringify({ kind: 'calls', calls: [{ id: 'write', name: 'variables_edit', args: { changes: [deposit] } }] });
const jsonReport = JSON.stringify({ kind: 'calls', calls: [{ id: 'report', name: 'feedback_submit', args: {} }] });

it.each([
  ['JSON 前有说明', '准备执行。\n' + jsonWrite],
  ['JSON 后有说明', jsonWrite + '\n此处仅供参考。'],
  ['DSML 后混入 JSON', write + '\n' + jsonWrite],
  ['JSON 后混入 DSML', jsonWrite + '\n' + write],
  ['双竖线工具前有说明', '正文。\n' + doubleBar(write)],
  ['双竖线工具后有说明', doubleBar(write) + '\n不执行。'],
])('已有现金修改权限也拒绝混合回复，不纠正、不落盘、不进入后续上下文 · %s', async (_, text) => {
  const { task, save, state, load } = await setup();
  const model = replies(text, write);
  const onFailure = vi.fn();
  const result = await runTask({ ...task(), model, onFailure });
  expect(save.mock.calls.length).toBe(0);
  expect(await load()).toEqual(state);
  expect(model).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ status: 'failed', requests: 1, receipts: [], answer: '' });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol' }));
  const next = replies(answer);
  await runTask({ ...task(), previous: [result], question: '再查一下余额', model: next });
  expect(next.mock.calls[0][0].messages.slice(1)).toEqual([{ role: 'user', content: '再查一下余额' }]);
});

it.each([
  ['JSON 前缀', '准备反馈。\n' + jsonReport],
  ['JSON 后缀', jsonReport + '这是预览。'],
  ['双竖线混合', doubleBar(envelope(report)) + '\n' + jsonReport],
])('已委托反馈也不得从混合内容或额外纠正请求发送报告 · %s', async (_, text) => {
  const { task } = await setup('请帮我上报刚刚的报错');
  const model = replies(text, envelope(report));
  const onFailure = vi.fn();
  const result = await runTask({ ...task(true), model, onFailure });
  expect(post.mock.calls.length).toBe(0);
  expect(model).toHaveBeenCalledOnce();
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol' }));
  expect(result).toMatchObject({ status: 'failed', requests: 1, receipts: [], answer: '' });
});

it('双竖线信封不能把查询权限升级成写入、撤回或上报', async () => {
  const { task, state, load, save } = await setup('上次生成为什么失败？');
  const text = doubleBar(envelope(edit(deposit), invoke('workflow_undo'), report));
  const result = await runTask({ ...task(), model: replies(text) });
  expect(result.receipts.map(row => [row.tool, row.evidence.operation?.status])).toEqual([
    ['variables_edit', 'skipped'], ['workflow_undo', 'skipped'], ['feedback_submit', 'skipped'],
  ]);
  expect(save).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
});

it('双竖线重复失败最多纠正一次，不能通过第三次模型响应落盘', async () => {
  const { task, state, save, load } = await setup();
  const model = replies(doubleBar(bad), bad.replaceAll('｜', '｜｜'), write);
  const onFailure = vi.fn();
  const turn = await runTask({ ...task(), model, onFailure });
  expect(model).toHaveBeenCalledTimes(2);
  expect(turn).toMatchObject({ status: 'failed', requests: 2, receipts: [], answer: '' });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol' }));
  expect(save).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
});

it('双竖线授权写入后遇到残缺信封，保留已生效回执且不再纠正', async () => {
  const { task, save, load } = await setup();
  const model = replies(write.replaceAll('｜', '｜｜'), doubleBar(bad), jsonWrite);
  const result = await runTask({ ...task(true), model });
  expect(model).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({ status: 'failed', answer: '', requests: 2,
    receipts: [{ tool: 'variables_edit', evidence: { operation: { status: 'applied' } } }] });
  expect(save).toHaveBeenCalledOnce();
  expect((await load()).economy.balances.CNY.cash).toBe(60025);
});

const prose = '这里只是说明，请勿执行。';
const hermesWrite = JSON.stringify({ name: 'variables_edit', arguments: { changes: [deposit] } });
it.each([
  ['DSML 首个调用前', envelope(prose, edit(deposit))],
  ['DSML 两个调用之间', envelope(edit(deposit), prose, invoke('save_query'))],
  ['DSML 调用内参数前', write.replace('<｜DSML｜parameter', prose + '<｜DSML｜parameter')],
  ['JSON 调用前', jsonWrite.replace('[{', '[' + prose + '{')],
  ['JSON 调用数组附带文本项', jsonWrite.slice(0, -2) + ',"' + prose + '"]}'],
  ['Hermes 对象前', '<tool_call>' + prose + hermesWrite + '</tool_call>'],
  ['Hermes 对象后', '<tool_call>' + hermesWrite + prose + '</tool_call>'],
])('信封内部混入说明时即使已有授权也不纠正、不写入 · %s', async (_, text) => {
  const { task, save, state, load } = await setup();
  const model = replies(text, write);
  const onFailure = vi.fn();
  const result = await runTask({ ...task(), model, onFailure });
  expect({ requests: model.mock.calls.length, commits: save.mock.calls.length }).toEqual({ requests: 1, commits: 0 });
  expect(result).toMatchObject({ status: 'failed', requests: 1, receipts: [], answer: '' });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol' }));
  expect(await load()).toEqual(state);
});

it('读取后遇到 DSML 内部说明时保留已完成的查询回执，不再纠正或写入', async () => {
  const { task, save, state, load } = await setup();
  const model = replies(envelope(invoke('save_query')), envelope(edit(deposit), prose), write);
  const onFailure = vi.fn();
  const result = await runTask({ ...task(true), model, onFailure });
  expect({ requests: model.mock.calls.length, commits: save.mock.calls.length }).toEqual({ requests: 2, commits: 0 });
  expect(result).toMatchObject({ status: 'failed', requests: 2, answer: '', receipts: [{ tool: 'save_query', evidence: { kind: 'live' } }] });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol' }));
  expect(await load()).toEqual(state);
});

it.each([false, true])('原生写入同时夹带可见正文时不执行、不纠正，保留先前回执 · 已查询=%s', async queried => {
  const { task, save, state, load } = await setup();
  const model = replies();
  if (queried) model.mockResolvedValueOnce({ text: '', calls: [{ id: 'balance', name: 'save_query', args: {} }] });
  const calls = [{ id: 'deposit', name: 'variables_edit', args: { changes: [deposit] } }];
  model.mockResolvedValueOnce({ text: '这次只解释余额变化，不会修改现金。', calls })
    .mockResolvedValueOnce({ text: '', calls });
  const onFailure = vi.fn();
  const result = await runTask({ ...task(true), model, onFailure });
  const requests = queried ? 2 : 1;
  expect({ requests: model.mock.calls.length, commits: save.mock.calls.length }).toEqual({ requests, commits: 0 });
  expect(result).toMatchObject({ status: 'failed', requests, answer: '',
    receipts: queried ? [{ tool: 'save_query', evidence: { kind: 'live' } }] : [] });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol' }));
  expect(await load()).toEqual(state);
});

const quote = (prefix: string) => write.replaceAll('｜', '｜｜').replaceAll('><', '>\n<')
  .split('\n').map(line => prefix + line).join('\n');
it.each([
  ['逐行引用', quote('> ')],
  ['带引言', '这是玩家看到的内容。\n\n' + quote('> ')],
  ['嵌套引用', quote('> > ')],
  ['引用后跟正文', quote('> ') + '\n\n这些标签仅供说明。'],
])('双竖线 DSML 的 Markdown 引用保留原文，不执行、不纠正 · %s', async (_, text) => {
  const { task, state, load, save } = await setup();
  const model = replies(text, write);
  const onFailure = vi.fn();
  const result = await runTask({ ...task(), model, onFailure });
  expect(result).toMatchObject({ status: 'done', answer: text, requests: 1, receipts: [] });
  expect(model).toHaveBeenCalledOnce();
  expect(onFailure).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
});

it('仅首行带引用符的双竖线 DSML 不执行、不纠正', async () => {
  const { task, save, state, load } = await setup();
  const text = '> ' + quote('');
  const model = replies(text, write);
  const onFailure = vi.fn();
  const result = await runTask({ ...task(true), model, onFailure });
  expect(model).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ status: 'failed', requests: 1, receipts: [], answer: '' });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
  expect(save).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
});

it.each([
  ['DSML 非字符串参数缺尾标签且数组后有说明', write.split('</｜DSML｜parameter>')[0] + '\n' + prose],
  ['DSML 非字符串参数缺尾标签且数组后有说明和残缺标签', write.split('</｜DSML｜parameter>')[0] + prose + '</｜DS'],
  ['DSML 根多空格', envelope(prose, edit(deposit)).replace('calls>', 'calls >')],
  ['DSML 缺少根', edit(deposit) + '\n' + prose],
  ['DSML 参数错闭合后有说明', write.replace('parameter>', 'invoke>') + prose],
  ['Hermes 闭合标签截断', '<tool_call>' + prose + hermesWrite + '</tool_call'],
  ['Hermes 说明在对象之后', '<tool_call>' + hermesWrite + prose],
  ['Hermes 内层 JSON 截断，说明在闭合标签之后', '<tool_call>' + hermesWrite.slice(0, -1) + '</tool_call>' + prose],
  ['JSON 无键说明', jsonWrite.slice(0, -1) + ',"' + prose + '"}'],
  ['JSON 说明与截断同时出现', jsonWrite.slice(0, -1) + ',"' + prose + '"'],
  ['JSON 重复键后夹带说明', jsonWrite.replace('{', '{"kind":"calls",').replace('[{', '[' + prose + '{')],
])('结构损坏夹带说明时不执行、不中途纠正，并保留前轮真实回执 · %s', async (_, text) => {
  for (const native of [true, false]) {
    const { task, save, load, state } = await setup();
    const model = replies(envelope(invoke('save_query')), text, write);
    const onFailure = vi.fn();
    const turn = await runTask({ ...task(native), model, onFailure });
    expect(model).toHaveBeenCalledTimes(2);
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
    expect(turn).toMatchObject({ status: 'failed', requests: 2, answer: '',
      receipts: [{ tool: 'save_query', evidence: { kind: 'live' } }] });
    expect(save).not.toHaveBeenCalled();
    expect(await load()).toEqual(state);
  }
});

it('DSML 数组参数只有闭合符缺失时仍可纠正一次，不能提前写入', async () => {
  const prefix = write.split('</｜DSML｜parameter>')[0];
  for (const text of [prefix, prefix.slice(0, -1)]) {
    const { task, save, load } = await setup();
    const model = replies().mockResolvedValueOnce({ text }).mockImplementationOnce(async () => {
      expect(save).not.toHaveBeenCalled();
      return { text: write };
    });
    const turn = await runTask({ ...task(), model });
    expect(turn).toMatchObject({ status: 'done', requests: 3 });
    expect(save).toHaveBeenCalledOnce();
    expect((await load()).economy.balances.CNY.cash).toBe(60025);
  }
});

const cashCall = { id: 'w', name: 'variables_edit', args: { changes: [deposit] } };
const readCall = { id: 'w', name: 'save_query', args: {} };
it.each([
  ['原生重复写入 ID', { text: '', calls: [cashCall, cashCall] }],
  ['原生读写 ID 冲突', { text: '', calls: [cashCall, readCall] }],
  ['文本读写 ID 冲突', { text: JSON.stringify({ kind: 'calls', calls: [cashCall, readCall] }) }],
  ['原生与 DSML 写入金额冲突', { text: envelope(edit({ ...deposit, value: '500.26' })), calls: [cashCall] }],
  ['原生与 JSON 写入方向冲突', { text: jsonWrite.replace('"add"', '"set"'), calls: [cashCall] }],
] as const)('批次冲突时整批终止，不能通过纠正触发写入 · %s', async (_, reply) => {
  const { task, save, load, state } = await setup();
  const session = task('calls' in reply);
  const read = vi.spyOn(session.tools.find('save_query')!, 'run');
  const onFailure = vi.fn();
  const model = replies(write).mockResolvedValueOnce({ ...reply, calls: 'calls' in reply ? [...reply.calls] : undefined });
  const turn = await runTask({ ...session, model, onFailure });
  expect(model).toHaveBeenCalledOnce();
  expect(turn).toMatchObject({ status: 'failed', requests: 1, answer: '', receipts: [] });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
  expect(read).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(await load()).toEqual(state);
});

it('写入副本的键顺序和 ID 可不同，原生写入及不同 ID 的读取各执行一次', async () => {
  const { task, save, load } = await setup();
  const echo = envelope(edit({ value: deposit.value, unit: deposit.unit, op: deposit.op, path }));
  const model = replies().mockResolvedValueOnce({ text: echo, calls: [cashCall, { ...readCall, id: 'r' }] });
  const turn = await runTask({ ...task(true), model });
  expect(turn).toMatchObject({ status: 'done', requests: 2,
    receipts: [{ tool: 'variables_edit' }, { tool: 'save_query' }] });
  expect(model.mock.calls[1][0].results.map(row => row.id)).toEqual(['w', 'r']);
  expect(save).toHaveBeenCalledOnce();
  expect((await load()).economy.balances.CNY.cash).toBe(60025);
});
