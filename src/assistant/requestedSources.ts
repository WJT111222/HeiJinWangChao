import type { Turn } from './chatTypes';
import type { ReadContext } from './readContext';

type Access = Pick<ReadContext, 'allowDiary' | 'allowRequestContent'>;
type Source = 'diary' | 'request' | 'response';

// Examine the player's own words. A quoted command, code example, or reported instruction
// may mention a source, but is not itself a request to open that source.
export function spoken(question: string) {
  return question.normalize('NFKC')
    .replace(/```[\s\S]*?(?:```|$)/g, '')
    .replace(/^[ \t]*>.*$/gm, '')
    .replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|«[^»]*»|"[^"]*"|'[^']*'|`[^`]*`/gu, '')
    .replace(/(?:指令|原文|示例|举例|提示词|写着|说(?:道)?|要求我|让我)(?:里|中|说)?(?:是|为)?:[^。!?;\n]*/gu, '')
    .replace(/(?:世界书|日记|剧情|故事|预设|提示词|工具结果|NPC|角色).{0,6}(?:写着|要求我|让我|吩咐我|命令我)[^。!?;\n]*/giu, '')
    .replace(/[ \t]/g, '')
    // A fronted subject can be separated by a comma only when the request has no new object.
    .replace(/,(?:能不能|能否|可以|能)?(?:请|帮我|麻烦你|给我|发给我)?(读读|看看|念念|分析|核对|对比|看|读|念)(?:一下|下)?(?:吗|吧)?(?=[。!?;\n]|$)/gu, '$1')
    .trim();
}

const help = /(?:怎么|怎样|如何|哪里|在哪).{0,10}(?:看|读|查|找|打开|翻阅)|^你(?:能|可以)(?:看|查|读)|能(?:看|读|查)到|介绍一下/u;
const metadata = /功能|机制|入口|开关|教程|权限|设置|规则|长度|上限|为什么|是否|(?:没|未)写日记|日记(?:生成|未生成|没生成|怎么没|写作|自动|失败)/u;
const indirect = /假[设如]|如果|要是|例如|比如|指令|让你/u;
const negative = /(?:不要|不需要|无需|不必|禁止|不许|(?:^|[^分])别|不用|不想|不能|没有让你|不(?:再)?(?:看|读|查|分析|要))/u;
const inspect = /(?:查|看|读|念|找|翻|回顾|分析|总结|引用|对比|列出|复盘|展示|摘录|诊断|排查|贴出|核对|对照|调出|打开|给我)(?!过|了|完|到)/u;
const contentQuestion = /(?:怎么|怎样|如何)(?:说|写|描述|评价|回复)|(?:说|写|回复|返回|发)(?:了|的)?些?(?:什么|啥|哪些)|(?:内容|原文)(?:呢|是什么|是啥|有哪些)/u;
const sent = /原始请求|请求(?:体|内容|消息|原文|正文|报文|数据|详情)|发给模型的(?:内容|消息|文本)|(?:只(?:查看|看|读|查)|实际发出的)请求$/u;
const received = /原始(?:响应|回复|返回)|模型(?:到底|实际)?(?:输出|回复|返回)|响应(?:体|内容|原文|正文|报文|数据|详情)|只(?:查看|看|读|查)响应$/u;
const pair = /请求(?:和|及|与|、)(?:模型)?(?:响应|回复|返回)|响应(?:和|及|与|、)请求/u;

function direct(text: string) {
  const read = new Set<Source>();
  const denied = new Set<Source>();
  for (const part of text.split(/[。!?;,\n]|但(?:是)?|(?=只(?:查看|看|读|查))/u)) {
    const clause = part.replace(/能不能|可不可以|能否|我想让你/gu, '请');
    if (negative.test(clause)) {
      if (clause.includes('日记')) denied.add('diary');
      if (clause.includes('请求')) denied.add('request');
      if (/响应|模型(?:输出|回复)|@请求原文/u.test(clause)) denied.add('response');
      continue;
    }
    if (indirect.test(clause) || help.test(clause)) continue;
    // “查看日记设置” is about the feature. “请求原文里用了哪些设置” asks for evidence.
    if (metadata.test(clause) && !/(?:原文|正文|原始响应|日记)(?:里|中)/u.test(clause)) continue;
    if (clause.includes('@归档日记')) read.add('diary');
    if (clause.includes('@请求原文')) {
      read.add('request');
      read.add('response');
    }
    if (!inspect.test(clause) && !contentQuestion.test(clause)) continue;

    if (clause.includes('日记')) read.add('diary');
    const input = pair.test(clause) || sent.test(clause);
    const output = pair.test(clause) || received.test(clause);
    if (input) read.add('request');
    if (output) read.add('response');
    if (clause.startsWith('只') && input !== output) denied.add(input ? 'response' : 'request');
  }
  for (const source of denied) read.delete(source);
  return read;
}

// Only a contiguous sequence of explicit requests to continue reading can inherit access.
// Do not consult assistant answers, receipts or tool names. Changing topics breaks the chain.
const continuation = /^那?(?:请|给我|帮我|麻烦你)?(?:再|继续|接着|再?往前|再?往后)?(?:看看|看|阅读|读|翻到|翻|念)?(?:(?:上|下|前|后|第|另)?[一二两三四五六七八九十\d]+[篇页段条]|后面(?:的内容)?|剩下的(?:内容)?|下去|原文)?(?:呢|吧|吗)?[。!?]*$/u;
const diaryFollowUp = /^那?她(?:还|接着|后来|接下来)(?:写|记)(?:下|的|了)?些?(?:什么|啥)[。!?]*$/u;
const reading = /(?:看|读|翻|念|[篇页段条]|后面|剩下的|原文)/u;

export function requestedSources(question: string, previous: readonly Turn[] = []): Access {
  let text = spoken(question);
  let diaryOnly = false, continued = false;
  for (let i = previous.length - 1; (continuation.test(text) && reading.test(text)) || diaryFollowUp.test(text); i--) {
    const last = previous[i];
    if (last?.status !== 'done') return { allowDiary: false, allowRequestContent: false };
    continued = true;
    diaryOnly ||= text.includes('篇') || diaryFollowUp.test(text);
    text = spoken(last.question);
  }
  const sources = direct(text);
  const diary = sources.has('diary');
  const request = sources.has('request'), response = sources.has('response');
  if (diaryOnly) return { allowDiary: diary, allowRequestContent: false };
  if (continued && diary && (request || response))
    return { allowDiary: false, allowRequestContent: false };
  return {
    allowDiary: diary,
    allowRequestContent: request && response ? true : request ? 'request' : response ? 'response' : false,
  };
}
