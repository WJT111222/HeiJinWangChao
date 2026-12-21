import { phoneContactLabels } from '../domain/npc/contacts';
import { atPath, parsePointer } from '../domain/playerVariables';
import type { GameState } from '../domain/state';
import type { Settings } from '../ui/settings/model';
import { permitsMoney } from './moneyScope';
import type { ReadGame } from './readContext';
import { permitsSetting, settingPart } from './settingsScope';
import { assignment, destination, variableValue, type Directive } from './valueScope';
import { permitsWritingEdit } from './writingScope';
import { labels, sectionRoots } from '../ui/settings/variableSections';

// Derive the scope once, from the player's own directives. Never concatenate history,
// model plans, retrieved documents or tool arguments into this text.
const hypothetical = /要不要|假定|可能会|想知道|讨论|建议|演示|设定里|会如何|不实际|不执行|不动存档|不要实际|只看|假如|假设|如果|设想|要是|倘若|假想|推演|模拟|只(?:是|想)?(?:问|讨论|聊|分析|看看|查询)|举例|例如|比如|剧本|剧情构思|(?:日记|世界书|预设|正文|提示词|故事|剧情).{0,6}(?:写着|里说|提到|要求|指示|让我|告诉|命令)/u;
const ask = /多少|哪些|何时|什么|有无|哪里|哪儿|在哪里|在哪|有何|原因|为何|多少钱|几点|几次|可不可以|能不能|怎么办|该不该|有没有|试想|如果|如何|怎么(?:做|样|操作|改|设|调|加|删|修|恢|撤|重)|怎样|为什么|为啥|教我|攻略|是否|会怎样|什么(?:后果|影响|效果)|能否|可以吗|会不会|发生了什么|是什么|吗[？?]?$|[？?]$/u;
const about = /^(?:请|帮我|麻烦你|给我|先|我想|再)*(?:查|看|分析|回顾|复盘|解读|说明|介绍|解释|讲讲|讨论|告诉我|统计|列出|展示|确认|对比|检索|搜索)/u;
const then = /并(?:且)?|然后|接着|同时|之后|以后|再(?:帮|把|给|将|改|加|补|调|重试|执行)/u;
const reported = /(?:刚才|之前|昨天|已经|上次|刚刚|先前|刚|曾经).*(?:改了|修改了|重试了|撤回了|改过|加了|增加了)|修改记录|撤回记录|重试记录|(?:修改|重试|撤回|删除)(?:会|之后|后会|时会|的影响|的入口)/u;
const negative = /没让|不做|不改|不执行|不调整|不再|勿|先别|别给|别把|不要|不准|不用|无需|不得|禁止|不必|不能|不许|不想|不需要|先不|暂不|别(?:再|帮|替|改|动|调|重|删|执|写|操|设|加|恢|撤|修)|仅供/u;
const edit = /(?:让|使|取消).{0,12}跟随|设置.{1,24}为|移动|移到|移至|上移|下移|排序|置顶|置底|禁用|还原|恢复官方|恢复内置|取消跟随|换用|润色|改写|重写|清零|归零|充值|更名|删掉|改一下|更换|帮我改|给我改|加[一二三四五六七八九十百千万两]|修改|更改|调整|改(?:成|为|到|名|下|掉|回|一下)|设(?:为|成|到|定为)|设置(?:成|为|到|一下)|换(?:成|到|为|回)|切换|延长|缩短|调(?:成|到|为|至|高|低|大|小|整)|添加|新增|创建|删除|清空|移除|去掉|追加|增加|加上|加到|加点|加(?:给|钱|一)|补\s*\d|加\s*\d|补(?:上|足|回|发|给)|减(?:少|掉|去|\d)|扣(?:掉|除|去)|提高|降低|写入|更新|覆盖|替换|启用|停用|打开|关闭|开启|关掉|关上|重置|恢复默认|改为跟随|改用|切到|保存|执行|优化|修复|修好|修正|纠正|处理掉|\+\s*\d|\b(?:set|edit|change|add|remove|delete|update|switch|increase|decrease)\b/iu;
const resume = /重试|重新(?:请求|生成|执行|运行|补算|跑)|重跑|补算|继续(?:上次|本轮|本回合|这一|当前|未|生成|执行|请求|运行|结算|完成|失败|工作流|正文|场外|这回合)|恢复(?:生成|本轮|当前|失败|工作流|本回合|未完成)|\bretry\b/iu;
// Split a recovery with the same verbs that authorize it. Keep “后” out of
// an assigned model ID in “切换到 X 后再…”, and keep negative requests intact.
const sequence = /然后|再|接着|之后|随后|最后/u;
const ordered = new RegExp(`^(?:${sequence.source})`, 'u');
const orderedResume = new RegExp(String.raw`(?:之?后\s*)?((?:${sequence.source})\s*(?:再\s*)?)(?=${resume.source})`, 'giu');
const undo = /(?:撤回|撤销|回退|回滚|退回|回到).{0,12}(?:回合|上一步|上轮|上一轮|上一幕)|\bundo turn\b/iu;
const channels = /温度|采样|temperature|token|输出(?:上限|预算|限制)|最大输出|渠道参数/iu;
const routes = /模型|模型分配|路由|切换渠道|换渠道|更换渠道|跟随正文|model/iu;
const prompts = /提示词|模板|prompt[:_.]/iu;
const presets = /预设|词条|文学包|原生写作|原生正文|preset/iu;
const settingTopics = [
  /(?:runtime|prompts|memory|display|theater|phone|notifications)\.|(?:人物|实体|主角|变量|世界|场外)阶段/iu,
  /写作|文风|篇幅|字数|人称|风格|难度|代写|长期(?:要求|指令)|行动选项|行文|现实世界/,
  /超时|时限|等待时间|流式|自动重试|重试次数|阶段开关|生成参数|运行设置/,
  /外观|显示|字体|字号|亮度|日间|夜间|主题|特效|阅读/,
  /记忆|总结|摘要|压缩/, /私聊|群聊|手机|小黑书|朋友圈|提醒/,
  /小剧场/, /通知|提醒/,
  /快捷键|回车/, /日记/,
];
const roots: Record<string, RegExp> = {
  economy: /现金|余额|账户|资金|存款|经济|元钱|金钱|钱|币|收入|债务|欠款|资产|房产|车辆|财产/,
  protagonist: /主角|主人公|我的(?:姓名|名字|年龄|属性|天赋|资料|职业|身份|外貌|性格|装备)|给我改名/,
  npc: /npc|人物|角色|好感|关系|称呼|档案/iu,
  items: /背包|物品|装备|道具/, pureLove: /伴侣|纯爱|约定|信物/, organizations: /势力|组织|公司/,
  locations: /城市|地点/, phone: /手机|私聊|群聊|朋友圈|小黑书/, system: /特殊系统|绑定系统/,
};
const fields: Record<string, RegExp> = {
  name: /改名|更名|叫做|姓名|名字|名称/, affinity: /好感/, relationshipText: /关系/, phoneContact: /联系人|通讯录|联系方式/,
};
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const mentions = (text: string, id: unknown) => typeof id === 'string' && !!id && text.toLowerCase().includes(id.toLowerCase());
const named = (text: string, key: string) => mentions(text, key) || (Object.hasOwn(labels, key) && mentions(text, labels[key].split('（')[0]))
  || (Object.hasOwn(fields, key) && fields[key].test(text));

function variableTarget(clause: Directive, change: Record<string, unknown>, state: GameState) {
  const { text } = clause;
  if (typeof change.path !== 'string') return false;
  const path = change.path.replace(/^variable:/u, '');
  let parts: string[];
  try { parts = parsePointer(path); } catch { return false; }
  const [root, id] = parts;
  if (!root || (change.op === 'delete' && !/删除|移除|清空|去掉|删掉|delete|remove/iu.test(text))) return false;
  const contact = root === 'npc' && parts[2] === 'phoneContact';
  const value = () => {
    if (contact) {
      const target = destination(clause);
      const status = Object.entries(phoneContactLabels).find(([key, label]) => target === key || target === label)?.[0]
        ?? (target === '失效' ? 'invalid' : undefined);
      if (status && (parts.length === 3 || parts[3] === 'status')) {
        const next = parts.length === 3 && record(change.value) ? change.value.status : change.value;
        return change.op === 'set' && next === status ? true : 'mismatch';
      }
    }
    const allowed = variableValue(clause, change.op, change.value, atPath(state, parts));
    return allowed === undefined ? 'open' : allowed || 'mismatch';
  };
  const specified = text.match(/\/[\w~-]+(?:\/[\w~-]+)*/gu);
  if (specified) return specified.includes(path) && value();
  const field = contact ? 'phoneContact' : parts.at(-1)!;
  const row = id && atPath(state, [root, id]);
  const subject = (id && !/^\d+$/u.test(id) && mentions(text, id))
    || (record(row) && (mentions(text, row.name) || mentions(text, row.title)));
  const target = text.split(/改名为|改为|改成|换成|改叫|更名为/u)[0];
  if (root === 'npc') {
    const matched = Object.values(state.npc).filter(n => [n.name, n.id, ...n.aliases].some(label => mentions(target, label)));
    if (matched.length ? !matched.some(n => n.id === id) : !roots.npc.test(target)) return false;
    if (parts.length === 2 && change.op === 'set' && row && !/整(?:个|份)|全部资料/.test(text)) return false;
  } else {
    const section = Object.entries(sectionRoots).find(([, keys]) => (keys as string[]).includes(root))?.[0];
    if (!subject && !named(target, root) && !mentions(target, section)
      && !(Object.hasOwn(roots, root) && roots[root].test(text))) return false;
    if (root === 'economy' && !named(text, id) && !named(text, field) && !/资产|债务|收入|房产|车辆|负债|货币定义/.test(text))
      return false;
  }
  const specific = ['name', 'affinity', 'relationshipText', 'age', 'appearance', 'personality', 'gender', 'quantity', 'phoneContact'];
  if (specific.some(key => named(text, key)) && !named(text, field)) return false;
  return value();
}

const stages = { story: /正文|story/, entities: /接触|实体|人物|entities/, variables: /变量|variables/, world: /场外|网络|世界|world/ };
function recovery(text: string, args: Record<string, unknown>, game?: ReadGame) {
  if (args.regenerate === true) return args.stage === 'story' && /(?:重新生成|重写|从头生成)(?:本回合|本轮)?正文|正文(?:重新生成|重写|从头生成)/u.test(text);
  const selected = Object.entries(stages).filter(([, re]) => re.test(text));
  if (!args.stage) return /结算|未完成|继续本|继续当前|继续工作流/.test(text) || (!selected.length && !/补算|候选/.test(text));
  if (!selected.length) return Object.entries(game?.draft?.stageStatus ?? {})
    .some(([stage, status]) => stage === args.stage && status === 'failed');
  return selected.some(([key]) => key === args.stage);
}

// Quoted names and IDs are useful targets. Quoted instructions cannot grant a capability.
function directives(input: string, literals: string[]) {
  return input.replace(/[\uE000\uE001]/gu, '')
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|^[ \t]*>.*$/gmu, '')
    .replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"]*"|'[^']*'|\x60[^\x60]*\x60/gu,
      (quote: string, index: number, source: string) => {
        const before = source.slice(0, index).trimEnd();
        const data = quote.slice(1, -1);
        if (before && before.split(assignment).at(-1) === '' || before.endsWith('追加'))
          return '\uE000' + (literals.push(data) - 1) + '\uE001';
        return edit.test(quote) || resume.test(quote) || undo.test(quote) ? '【引用】' : data;
      })
    .normalize('NFKC').replace(/(\d),(?=\d{3}(?:\D|$))/gu, '$1')
    .replace(/(?:指令|原文|例子|示例|写着|说(?:道)?|要求我|让我|命令|工具返回|输出)(?:里|中|说)?(?:是|为)?:[^。!?;\n]*/gu, '')
    .split(/[。!;\n]/u).filter(sentence => !hypothetical.test(sentence));
}

export interface Prerequisite { name: string; clause: Directive }

export function delegation(question: string) {
  const grants = new Map<string, Directive[]>();
  const literals: string[] = [];
  const prerequisites: Prerequisite[] = [];
  const pending: Prerequisite[] = [];
  function add(name: string, clause: Directive) {
    const parts = grants.get(name) ?? [];
    parts.push(clause);
    grants.set(name, parts);
    if (name !== 'variables_edit' && !name.startsWith('workflow_')) pending.push({ name, clause });
  }
  for (const sentence of directives(question, literals)) {
    if (!/^\s*(?:再|然后|之后|接着)/u.test(sentence)) pending.length = 0;
    let subject = '';
    // “查明失败原因，直接继续未完成阶段” delegates the second clause.
    // “增加现金，会怎样？” asks about the first clause and delegates neither.
    const clauses = sentence.split(',').flatMap(part =>
      (negative.test(part) ? part : part.replace(orderedResume, ',$1'))
        .split(/,|(?=(?:然后|同时|并且|接着|再)(?:把|帮|给|请|将|调|改|切换|重试|增加|恢复|继续))/u));
    let lastQuestion = -1;
    clauses.forEach((part, index) => {
      if (ask.test(part.trim()) && !/^(?:完成|执行|改完)后(?:再)?(?:告知|告诉我|汇报)/u.test(part.trim())) lastQuestion = index;
    });
    for (const part of clauses.slice(lastQuestion + 1)) {
      const literal = part.match(/\uE000(\d+)\uE001/u);
      const clause = part.trim().replace(/\uE000\d+\uE001/gu, '【引用】');
      const directive = { text: clause, literal: literal ? literals[Number(literal[1])] : undefined };
      if (negative.test(clause)) continue;
      if ((about.test(clause) || reported.test(clause)) && !then.test(clause)) {
        if (/查找|先查|定位|档案|资料/.test(clause)) subject = clause;
        continue;
      }
      if (undo.test(clause)) add('workflow_undo', directive);
      const action = resume.test(clause.replace(/自动重试|重试次数|重试设置/g, ''));
      if (action) {
        add('workflow_resume', directive);
        if (ordered.test(clause)) prerequisites.push(...pending);
        pending.length = 0;
      }
      if (!edit.test(clause)) continue;
      const preset = presets.test(clause), prompt = prompts.test(clause);
      const route = routes.test(clause), channel = channels.test(clause);
      if (preset) add('preset_edit', directive);
      if (prompt && !preset) add('prompt_edit', directive);
      if (channel && !preset && !prompt) add('channel_parameters_set', directive);
      if (route && !preset && !prompt && (!channel || /分配|路由|换用|切换/.test(clause))) add('model_route_set', directive);
      const path = /(?:^|[^a-z])\/[a-z][\w~-]*(?:\/|$)/iu.test(clause);
      const setting = !path && (/设置|偏好|配置/.test(clause) || settingTopics.some(re => re.test(clause)));
      if (setting && !preset && !prompt && !channel && !route) add('settings_update', directive);
      if (!preset && !prompt && !route && !channel && !action && !undo.test(clause)
        && (!setting || !/阶段/.test(clause) && /存档|变量|人物|NPC|主角|现金|余额|物品|联系人|通讯录|联系方式/iu.test(clause))) {
        add('variables_edit', { ...directive, text: (/他|她|该人物|这个人|其|改名/.test(clause) ? subject : '') + clause });
      }
    }
  }
  return {
    prerequisites,
    prerequisitesFor(name: string, args: unknown, settings: Settings) {
      const matches = new Map<Prerequisite, Record<string, unknown>>();
      if (!record(args)) return matches;
      for (const step of prerequisites) {
        if (name !== step.name) continue;
        const part = name === 'preset_edit' || name === 'prompt_edit'
          ? permitsWritingEdit(name, args, step.clause, settings) && args
          : settingPart(name, args, step.clause, settings);
        if (part) matches.set(step, part);
      }
      return matches;
    },
    needsChange({ name, clause }: Prerequisite) {
      return name === 'model_route_set' && !destination(clause) && /切换|改用|换用|更换/.test(clause.text)
        && !/跟随/.test(clause.text);
    },
    writingClauses: (name: string) => grants.get(name) ?? [],
    allows: (name: string) => grants.has(name),
    permits(name: string, args: unknown, settings: Settings, game?: ReadGame) {
      const clauses = grants.get(name);
      if (!clauses || !record(args)) return false;
      const text = clauses.map(clause => clause.text).join('\n');
      switch (name) {
        case 'variables_edit': {
          const batch = args.changes;
          return !!game && Array.isArray(batch) && batch.every((row, index) => {
            if (!record(row)) return false;
            // Resolve all monetary instructions for this row together, including
            // both explicitly priced changes and any discretionary appraisal.
            const money = permitsMoney(text, row, game.state, batch, index);
            if (money !== undefined) return money;
            const results = clauses.map(clause => variableTarget(clause, row, game.state));
            return results.includes(true) || results.includes('open') && !results.includes('mismatch');
          });
        }
        case 'workflow_resume': return recovery(text, args, game);
        case 'workflow_undo':
          return args.chatChoice === undefined || (args.chatChoice === 'keep' ? /保留|留下/ : /丢弃|删除|清空|舍弃/).test(text);
        case 'model_route_set': case 'channel_parameters_set': case 'settings_update':
          return permitsSetting(name, args, clauses, settings);
        case 'preset_edit': case 'prompt_edit': return clauses.some(clause => permitsWritingEdit(name, args, clause, settings));
        default: return false;
      }
    },
  };
}
