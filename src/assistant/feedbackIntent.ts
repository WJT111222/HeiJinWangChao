import { feedbackErrorStages, technicalErrorCodes } from '../services/feedback/contract';
import type { Incident } from '../services/feedback/incidents';

type Selection = { records: Incident[]; includeContent?: false } | { clarify: string };
const ask = { clarify: '你想反馈哪次故障？请说明阶段、错误码或最近几次。还没有发送。' };
const missing = { clarify: '本页没有找到完整匹配的故障记录，未发送反馈。请核对阶段、错误码或数量。' };

const omitSuffix = /(?:请|麻烦)?(?:先)?(?:(?:不要|别|不必|不用|不|无需|取消)(?:再)?(?:附带|附上|带上|带|上传|发|发送|提交|上报|附)(?:模型|回复)?(?:原文|正文|附件)|(?:模型)?(?:原文|正文|附件)(?:就)?(?:别|不用|不要|不必)(?:发|发送|上传|提交|附带)|只(?:发|发送|上传|提交|上报)(?:技术|错误|诊断|报错)(?:信息|报告|数据))(?:了|吧|啦)?$/u;
const omitClause = new RegExp('^' + omitSuffix.source, 'u');
const cancelClause = /^(?:请)?(?:先)?(?:(?:不用|不要|别|不|不必)(?:再)?(?:发送|发|上报|提交|反馈)|(?:取消|停止|撤销)(?:这次|本次)?(?:反馈|上报|提交|发送))(?:了|吧|啦)?$/u;

function addressedTo(input: string, name = '浮生') {
  const text = input.normalize('NFKC').trim().replace(/[ \t]/gu, '');
  const prefix = name.normalize('NFKC').replace(/[ \t]/gu, '') + ',';
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

export function feedbackChoice(input: string, name?: string) {
  const text = addressedTo(input, name).replace(/[。!]+$/u, '');
  if (cancelClause.test(text)) return 'cancel';
  if (omitClause.test(text)) return 'omit';
}

// A complete, immediate request has a verb outside the object. Never search for a
// command inside narrative, quotes, previous turns or an arbitrary suffix of the input.
function request(input: string) {
  let text = input.normalize('NFKC').trim().replace(/[ \t]/gu, '')
    .replace(/[。!]+$/u, '').replace(/,?(?:谢谢|辛苦了)$/u, '');
  if (!text || /[?\n\r]/u.test(text)) return;
  // Time and destination are modifiers, not evidence that the player asked for help.
  let addressed = false;
  const prefix = /^(?:(请你?|麻烦你?|劳烦你?|拜托你?|你?帮我|你?替我|你?代我|帮忙)|现在|马上|立即|直接|顺便|重新|向(?:作者|开发者|开发组|官方)),?/u;
  for (let match; (match = prefix.exec(text));) {
    addressed ||= !!match[1];
    text = text.slice(match[0].length);
  }
  const recipient = /给(?:作者|开发者|开发组|官方)(?:一下|吧)?$/u;
  const directed = recipient.test(text);
  text = text.replace(recipient, '').replace(/吧$/u, '');

  // “请上报…”, “帮我把…发给作者”, “这个问题，你帮我上报一下”.
  const first = /^(上报|反馈|报送|提交|发送|转发)(?:一下|下)?(.+)$/u.exec(text);
  const last = /^(把|将)?(.+?)(,?(?:(?:请|麻烦|劳烦)?你?(?:帮我|替我|代我)|请你?|麻烦你?))?(上报|反馈|报送|提交|发送|转发|发|交|报|转)(?:一下|下|出去)?$/u.exec(text);
  if (!first && !last) return;
  const verb = first?.[1] ?? last![4];
  if (!directed && !/^(上报|反馈|报送|提交)$/u.test(verb)) return;
  const object = first?.[2] ?? last![2];
  // Bare nouns such as “反馈失败” can be a status. An object-first request needs a disposal
  // marker or an explicit address; a recipient alone is not an instruction.
  if (!first && !last?.[1] && !last?.[3]) return;
  const explicit = addressed || !first;
  if (!explicit && !/^(?:刚才|刚刚|最近|最新|全部|所有|本次|这次)/u.test(object)) return;
  return { object, explicit, verb };
}

type Filter = { stage?: Incident['stage'] | 'generation'; code?: string; status?: number };
const stages: Partial<Record<Incident['stage'], string[]>> = {
  story: ['正文', '故事正文'], entities: ['人物', '实体', '人物和实体', '人物实体'],
  variables: ['主角', '现场', '变量', '主角和现场', '主角现场'],
  world: ['场外', '场外和网络', '场外网络阶段'], memory: ['记忆', '总结', '记忆压缩'],
  workflow: ['工作流'], commit: ['结算'], assistant: ['助手', '你自己'],
  storage: ['存档', '读档', '存档读取'], 'blackbook-posts': ['小黑书帖子'], 'system-shop-refresh': ['系统商城'],
};
const descriptions: Record<string, string[]> = {
  network: ['网络', '网络请求', '网络连接', '连接失败', '断网'],
  timeout: ['超时', '请求超时', '连接超时'],
  stream_interrupted: ['流式中断', '流式响应中断', '流式传输中断', '断流'],
  tool_protocol: ['工具协议', '工具调用格式'],
  tool_failed: ['工具调用', '工具失败', '工具执行失败'],
  time_data: ['时间冲突', '日期无效', '时间校验', '时间倒退', '时钟冲突', '时间数据', '时间'],
  time_preflight: ['时间预检'], candidate_conflict: ['候选冲突', '变量冲突'],
  configuration: ['配置', '模型配置', '渠道配置'], credentials: ['缺少凭证', '缺少密钥'],
  authorization: ['授权错误', '鉴权失败', '认证失败'], rate_limit: ['限流', '请求受限'],
  server: ['服务器错误', '服务不可用'], output_limit: ['输出上限', '输出截断', '输出预算耗尽'],
  empty: ['空响应', '内容为空', '空内容'], invalid_output: ['输出校验', '模型输出异常', '输出格式错误'],
  invalid_json: ['无效json', 'json解析失败'], variable_text_syntax: ['变量语法错误'],
  data_integrity: ['数据完整性', '实体引用', '地点引用'], amount_balance: ['余额异常', '金额异常'],
  storage: ['存储失败', '存储错误'], MEMORY_OUTPUT: ['记忆输出异常'],
};

// Longest match keeps e.g. 场外与网络 as one official stage. Technical IDs come
// from the wire contract; never infer a match from substrings of an unknown ID.
const terms = new Map<string, Filter>();
for (const [stage, label] of Object.entries(feedbackErrorStages)) {
  const key = stage as Incident['stage'];
  for (const name of [key, label, ...stages[key] ?? []]) terms.set(name, { stage: key });
}
for (const code of technicalErrorCodes) {
  for (const name of [code.toLowerCase(), ...descriptions[code] ?? []]) terms.set(name, { code });
}
const names = [...terms.keys()].sort((a, b) => b.length - a.length);
const generation = new Set(['story', 'entities', 'variables', 'world']);
const quotes: Record<string, string> = { '“': '”', '「': '」', '『': '』', '‘': '’', '"': '"', "'": "'", '`': '`', '«': '»' };

function term(text: string) {
  const status = /^(?:(?:http)?状态码(?:为|是|:)?|http:?)?([1-5]\d\d)(?!\d)/u.exec(text);
  if (status) return { filter: { status: Number(status[1]) }, length: status[0].length };
  const name = names.find(key => text.startsWith(key) && !(/[a-z_]$/u.test(key) && /^[a-z_0-9]/u.test(text.slice(key.length))));
  if (name) return { filter: terms.get(name)!, length: name.length };
}

// Only a recognized literal can be quoted. A quoted verb never contributes to
// authorization, and an unrecognized quote cannot disappear from the target.
function literal(text: string) {
  const end = quotes[text[0]];
  if (!end) return term(text);
  const i = text.indexOf(end, 1);
  if (i < 2) return;
  const value = text.slice(1, i);
  const found = term(value);
  if (found && /^(?:报错|错误|故障|异常|失败)?$/u.test(value.slice(found.length)))
    return { ...found, length: i + 1 };
}

function countValue(raw: string) {
  if (/^\d+$/u.test(raw)) return Number(raw);
  const number = (n: string) => '一二三四五六七八九'.indexOf(n.replace('两', '二')) + 1;
  const [tens, units] = raw.split('十');
  return units === undefined ? number(raw) : (tens ? number(tens) : 1) * 10 + (units ? number(units) : 0);
}

function parseTarget(object: string) {
  let rest = object.toLowerCase();
  if (rest.endsWith('的')) return;
  const groups: Filter[] = [{}];
  let latest = false, all = false, each = false, failure = false;
  let count: number | undefined;
  let approximate = false, namedFailure = false;
  while (rest) {
    const current = groups[groups.length - 1];
    const marker = /^(?:错误码|故障码)(?:是|为|:)?/u.exec(rest)?.[0];
    if (marker) rest = rest.slice(marker.length);
    const found = literal(rest);
    if (marker && !found?.filter.code && !found?.filter.status) return;
    if (found) {
      if (Object.keys(found.filter).some(key => Object.hasOwn(current, key))) return;
      Object.assign(current, found.filter);
      rest = rest.slice(found.length);
      continue;
    }
    const join = /^(以及|还有|和|与|及|、|,)/u.exec(rest);
    if (join) {
      if (!Object.keys(current).length) return;
      groups.push({});
      namedFailure = false;
      rest = rest.slice(join[0].length);
      continue;
    }
    const size = /^(几|\d+|[一二两三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])(?:次|条|份|个)/u.exec(rest);
    if (size) {
      if (count !== undefined || all) return;
      approximate = size[1] === '几';
      count = approximate ? 3 : countValue(size[1]);
      if (count < 1 || count > 50) return;
      rest = rest.slice(size[0].length);
      continue;
    }
    const word = /^(?:发生的|出现的|遇到的|最近|刚才|刚刚|方才|最新|上一次|上次|本次|这次|这一条|这条|所有|全部|每次|每条|各(?:自)?|生成|报错|错误|异常|失败|故障|问题|bug|日志|记录|技术报告|报告|这个|该|阶段|的)/u.exec(rest)?.[0];
    if (!word) return;
    if (/^(最近|刚|方才|最新|上|本次|这次|这条|这一条)/u.test(word)) {
      if (all) return;
      latest = true;
    }
    if (/^(所有|全部|每)/u.test(word)) {
      if (count !== undefined || latest) return;
      all = true;
    }
    if (word === '阶段' && !current.stage) return;
    if (word.startsWith('各')) each = true;
    if (word === '生成' && !current.stage) current.stage = 'generation';
    if (/^(报错|错误|异常|失败|故障|问题|bug|日志)/u.test(word)) {
      if (word === '失败' && namedFailure) return;
      namedFailure = failure = true;
    }
    rest = rest.slice(word.length);
  }
  if (groups.length > 1 && !Object.keys(groups.at(-1)!).length) return;
  if (!failure && !groups.some(g => g.code || g.status)) return;
  return { groups, latest, all, each, count, approximate };
}

const axes = ['stage', 'code', 'status'] as const;
function matches(row: Incident, filter: Filter) {
  const stage = filter.stage === 'generation' ? generation.has(row.stage) : !filter.stage || row.stage === filter.stage;
  return stage && (!filter.code || row.code === filter.code) && (!filter.status || row.httpStatus === filter.status);
}

// One varying axis can share modifiers (“正文和场外的网络错误”). Fully
// specified pairs stay paired (“正文超时和场外断流”), never a cartesian product.
function combine(groups: Filter[]) {
  if (groups.length === 1) return groups;
  const common = axes.filter(key => groups.every(group => group[key] !== undefined));
  if (!common.length) return;
  const shared: Filter = {};
  for (const key of axes) {
    if (common.includes(key)) continue;
    const values = groups.filter(group => group[key] !== undefined);
    if (!values.length) continue;
    if (common.length !== 1 || values.length !== 1) return;
    Object.assign(shared, { [key]: values[0][key] });
  }
  return groups.map(group => ({ ...shared, ...group }));
}

export function selectFeedback(question: string, incidents: readonly Incident[], name?: string): Selection | undefined {
  const text = addressedTo(question, name).replace(/[。!]+$/u, '');
  const parts = text.split(/[,。!;]/u);
  // A trailing opt-out also works without punctuation. The remainder must still be a complete delegation.
  const omit = omitSuffix.test(text) || parts.some(part => omitClause.test(part));
  const order = request(omit ? parts.filter(part => !omitClause.test(part)).join(',').replace(omitSuffix, '') : text);
  if (!order) return;
  const target = parseTarget(order.object);
  if (!target) {
    // Leave ordinary conversation to the assistant. An incomplete target in an
    // otherwise direct request should get a local clarification even when offline.
    if (!order.explicit && /多久|什么|如何|怎么|在哪|[吗呢]/u.test(order.object)) return;
    if (order.verb !== '上报' && !/报错|错误|故障|失败|问题|异常|反馈|日志|原文|正文|http|网络|[“「『`"]/iu.test(order.object)) return;
    return ask;
  }
  const filters = combine(target.groups);
  if (!filters) return ask;
  const rows = [...incidents].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const sets = filters.map(filter => rows.filter(row => matches(row, filter)));
  if (sets.some(set => !set.length)) return missing;
  const { all, each, latest, count, approximate } = target;
  const limit = count ?? 1;
  const matched = rows.filter(row => sets.some(set => set.includes(row)));
  const batches = each || (!all && !latest && !count) ? sets : [matched];
  if (!all && !latest && !count && batches.some(set => set.length !== 1)) return ask;
  if (count && !approximate && batches.some(set => set.length < limit)) return missing;
  if (!all && batches.some(set => set.length > limit && set.at(-limit)?.time === set.at(-limit - 1)?.time)) return ask;
  const selected = new Set(batches.flatMap(set => all ? set : set.slice(-limit)));
  const records = matched.filter(row => selected.has(row));
  if (records.length > 50 || sets.some(set => !set.some(row => selected.has(row)))) return ask;
  return omit ? { records, includeContent: false } : { records };
}
