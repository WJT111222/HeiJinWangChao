import { phoneContactLabels } from '../domain/npc/contacts';
import { atPath, parsePointer, variableRecord } from '../domain/playerVariables';
import type { GameState } from '../domain/state';
import { labels, sectionRoots } from '../ui/settings/variableSections';
import { assignment, chineseNumber, destination, insertion, removal, variableAssignment, variableValue, type Directive } from './valueScope';

const roots: Record<string, RegExp> = {
  economy: /现金|余额|账户|资金|存款|经济|元钱|金钱|钱|币|收入|债务|欠款|资产|房产|车辆|财产/,
  protagonist: /主角|主人公|我的(?:姓名|名字|年龄|属性|天赋|资料|职业|身份|外貌|性格|装备)|给我改名/,
  npc: /npc|人物|角色|好感|关系|称呼|档案/iu,
  items: /背包|物品|装备|道具/u, pureLove: /伴侣|纯爱|共同经历|纪念物|约定|信物/u,
  organizations: /势力|组织|公司/u, locations: /城市|地点/u,
  phone: /手机|私聊|群聊|朋友圈|小黑书/u, system: /特殊系统|绑定系统/u,
};
const collections: Record<string, RegExp> = {
  '/economy/properties': /房产/u, '/economy/vehicles': /车辆/u, '/economy/incomes': /收入/u, '/economy/debts': /债务|欠款/u,
  '/economy/otherAssets': /其他资产/u,
  '/memories/short': /短期记忆/u, '/memories/medium': /中期记忆/u, '/memories/long': /长期记忆/u,
  '/phone/groups': /群聊/u, '/phone/topics': /小黑书/u, '/phone/moments': /朋友圈/u,
};
const fields: Record<string, RegExp> = {
  name: /改名|更名|叫做|姓名|名字|名称/u, affinity: /好感/u, relationshipText: /关系/u,
  phoneContact: /联系人|通讯录|联系方式/u, aliases: /别名|绰号|外号/u, temperament: /性格|性情/u,
};
const specific = ['name', 'affinity', 'relationshipText', 'age', 'appearance', 'personality', 'temperament', 'gender', 'quantity', 'phoneContact', 'aliases'];
const pointerWords = /\/[\p{L}\p{N}_~.-]+(?:\/[\p{L}\p{N}_~.-]+)*/gu;
const contextualField = /^(?:请|帮我|直接|把|将|给|再|然后|接着|调一下|修改|更改|调整|设置|\s)*(?:他|她|该人物|这个人|其|姓名|名字|年龄|外貌|性格|性别|好感|关系|称呼|联系方式|数量|名称)/u;
const whole = /全部|所有|整(?:个|份)|批量|自行/u;
const scopeOfCollection: { path: RegExp; topic: RegExp }[] = [
  { path: /^\/pureLove\/segments\/[^/]+\/timeline(?:\/|$)/u, topic: /共同经历|共同时间线/u },
  { path: /^\/pureLove\/segments\/[^/]+\/keepsakes(?:\/|$)/u, topic: /纪念物|信物/u },
  { path: /^\/pureLove\/segments\/[^/]+\/promises(?:\/|$)/u, topic: /约定/u },
  { path: /^\/pureLove\/segments\/[^/]+\/jointPlans(?:\/|$)/u, topic: /共同计划/u },
  { path: /^\/pureLove\/children(?:\/|$)/u, topic: /子女关系/u },
];

const mentions = (text: string, id: unknown) => typeof id === 'string' && !!id && text.toLowerCase().includes(id.toLowerCase());
const named = (text: string, key: string) => mentions(text, key) || (Object.hasOwn(labels, key) && mentions(text, labels[key].split('（')[0]))
  || (Object.hasOwn(fields, key) && fields[key].test(text));

function targetText(text: string) {
  const assigned = assignment.exec(text) ?? variableAssignment.exec(text);
  return (assigned ? text.slice(0, assigned.index + assigned[0].length) : text).trim();
}

export const worldbookTarget = (text: string) => /世界书|world\s*book|lore\s*book/iu.test(targetText(text));

export const continuesVariableSubject = (text: string) => contextualField.test(targetText(text));

export function variableTopics(text: string) {
  const target = targetText(text);
  const nested = Object.entries(collections).filter(([, pattern]) => pattern.test(target)).map(([path]) => path);
  const areas = new Set([...nested, ...Object.entries(sectionRoots).flatMap(([section, keys]) => keys.flatMap(key =>
    (named(target, key) || (section === '世界' ? /世界(?:状态|变量|资料)/u.test(target) : mentions(target, section))
      || roots[key]?.test(target))
      && !nested.some(path => path.startsWith('/' + key + '/')) ? ['/' + key] : []))]);
  return { paths: [...areas], disambiguatesSetting: nested.some(path => path.startsWith('/memories/')) && !/设置|配置|偏好/.test(target) };
}

export interface VariableDirective extends Directive { context?: string; npcNames?: string }
type Match = true | false | 'open' | 'operation' | 'value' | 'path';

function rowNames(row: unknown, key?: string) {
  return [key && !/^\d+$/u.test(key) ? key : undefined, ...(variableRecord(row)
    ? [row.name, row.title, row.goal, row.label, ...(Array.isArray(row.aliases) ? row.aliases : [])] : [])]
    .filter((label): label is string => typeof label === 'string' && !!label);
}

function rowSubject(text: string, row: unknown, key?: string) {
  return rowNames(row, key).some(label => mentions(text, label));
}

function recordContainer(state: GameState, parts: string[]) {
  // Use the first named entry on the path, even when a later segment is a field.
  for (let length = 2; length <= parts.length; length++) {
    const key = parts[length - 1];
    const parent = atPath(state, parts.slice(0, length - 1));
    if (!variableRecord(parent) && !Array.isArray(parent)) continue;
    if (Object.values(parent).some(row => rowNames(row).length > 0))
      return { parent, key, length };
  }
}

const collectionNouns = /^(?:npc(?:名单|列表|档案)?|人物(?:档案|名单|列表)?|角色(?:档案|名单|列表)?|组织|势力|地点|城市|事件|任务|背包|物品|道具|房产|车辆|其他资产|收入|债务|群聊)(?:中|里|内|的)?\s*/iu;
export const cleanName = (name: string) => name.normalize('NFKC').trim().toLowerCase();

function requestedSubject(text: string, operation: RegExp) {
  const verb = operation.exec(text);
  if (!verb) return '';
  const before = text.slice(0, verb.index);
  const after = text.slice(verb.index + verb[0].length);
  const prefix = /(?:把|将)\s*(.+)$/u.exec(before)?.[1];
  // “追加 X 进 NPC” and “把 X 追加进 NPC” are equivalent.
  const subject = (prefix?.split(/从(?=\s*(?:npc|人物|角色|背包|物品|组织|任务|房产|车辆))/iu)[0] ?? after.split(/(?:为|进入|进|到|入)(?=\s*(?:npc|人物|角色|组织|背包|物品|道具|房产|车辆|其他资产|地点|城市|事件|任务|收入|债务|群聊))/iu)[0])
    .trim().replace(/^[：:\s]*(?:(?:\d+|[一二两三四五六七八九十百千万]+)(?:个|位|名|条|项)(?:新的?)?\s*)?/u, '')
    .replace(/^(?:普通|重要|特殊)(?=NPC|人物|角色)/iu, '').replace(collectionNouns, '').replace(/^[：:\s]+|(?:的)?(?:资料|档案|npc|人物|角色|物品)$/giu, '')
    .replace(/^(?:名叫|名为|叫做|叫)\s*/u, '').trim();
  if (!subject || /^(?:一个|一些|若干|一条|新的|新)?(?:由你|自行|按需|适当)|^(?:npc|人物|角色|物品|道具|房产|车辆|若干|一些|多名|数位)$/iu.test(subject)) return '';
  return subject;
}

function nameList(subject: string) {
  if (!subject) return [];
  const names: string[] = [];
  let start = 0;
  for (const match of subject.matchAll(/\s*(?:、|以及|和|与|及|跟|\band\b)\s*/giu)) {
    const next = match.index + match[0].length;
    const name = cleanName(subject.slice(start, match.index));
    if (!name || !subject.slice(next).trim()) continue;
    names.push(name);
    start = next;
  }
  return [...names, cleanName(subject.slice(start))];
}

const npcNoun = /(?:\bnpc\b|人物|角色|\/npc\/)/iu;
const nameIntroduction = /(?:名字(?:叫|是|为)|姓名(?:叫|是|为)|名叫|名为|叫做|分别叫)\s*[:：]?\s*(.+)$/u;
export function npcNameContinuation(clause: Directive) {
  const introduced = /^(?:(?:这|其)(?:一|两|二|三)?(?:位|个|名)?(?:NPC|人物|角色)?\s*(?:的)?)?(?:名字(?:叫|是|为)|姓名(?:叫|是|为)|名叫|名为|叫做|分别叫)\s*[:：]?\s*(.+)$/iu.exec(clause.text);
  if (introduced) return clause.literal ?? introduced[1].trim();
}

export function npcInsertion(clause: VariableDirective) {
  if (!insertion.test(clause.text) || !npcNoun.test(clause.text)
    || /别名|绰号|外号|联系人|通讯录|联系方式|记忆/u.test(targetText(clause.text))) return;
  const text = clause.text;
  const count = /(\d+|[一二两三四五六七八九十百千万]+)\s*(?:位|个|名)\s*(?:新的?)?\s*(?:普通|重要|特殊)?(?:NPC|人物|角色)|(?:NPC|人物|角色)\s*(\d+|[一二两三四五六七八九十百千万]+)\s*(?:位|个|名)\s*$/iu.exec(text);
  const rawCount = count?.[1] ?? count?.[2];
  const explicit = rawCount ? Number(/^\d+$/u.test(rawCount) ? rawCount : chineseNumber(rawCount)) : undefined;
  const named = clause.npcNames ?? (nameIntroduction.test(text) ? clause.literal ?? nameIntroduction.exec(text)?.[1] : undefined);
  const subject = named ?? (text.match(pointerWords)?.some(path => path.startsWith('/npc/')) ? ''
    : requestedSubject(text, insertion).replace(/^(?:\d+|[一二两三四五六七八九十百千万]+)\s*(?:位|个|名)$/u, ''));
  const names = new Set(explicit === 1 && named ? [cleanName(named)] : nameList(subject));
  const quantity = explicit ?? (names.size || (/若干|一些|数位|多名|多个|不限/u.test(text) ? Infinity : 1));
  return { names, quantity };
}

function operationMatch(clause: VariableDirective, op: unknown, value: unknown,
  current: unknown, parent: unknown, parts: string[], exactPath: boolean): Match {
  if (removal.test(clause.text)) return op === 'delete' ? true : 'operation';
  if (op === 'delete' && !/清空/u.test(clause.text)) return 'operation';
  if (insertion.test(clause.text)) {
    if (Array.isArray(current)) {
      if (op !== 'push') return 'operation';
      const memory = parts[0] === 'memories' || parts[0] === 'npc' && parts[2] === 'memories';
      const actual = memory && variableRecord(value) ? value.text : value;
      return clause.literal === undefined || clause.literal === actual ? true : 'value';
    }
    if (op !== 'set' || current !== undefined || !variableRecord(parent)) return 'operation';
    if (parts[0] === 'npc' && parts.length === 2 && variableRecord(value)) {
      const scope = npcInsertion(clause);
      if (scope?.names.size && (typeof value.name !== 'string' || !scope.names.has(cleanName(value.name)))) return 'value';
    } else {
      if (clause.literal !== undefined) return clause.literal === value ? true : 'value';
      if (variableRecord(value) && !exactPath) {
        const names = nameList(requestedSubject(clause.text, insertion));
        const label = value.name ?? value.title ?? value.goal ?? value.label;
        if (names.length && (typeof label !== 'string' || !names.includes(cleanName(label)))) return 'value';
      }
    }
    return true;
  }
  const allowed = variableValue(clause, op, value, current);
  return allowed === undefined ? 'open' : allowed || 'value';
}

export function variableTarget(clause: VariableDirective, change: Record<string, unknown>, state: GameState): Match {
  if (typeof change.path !== 'string') return 'path';
  const path = change.path.replace(/^variable:/u, '');
  let parts: string[];
  try { parts = parsePointer(path); } catch { return 'path'; }
  const [root, id] = parts;
  const text = clause.text;
  if (worldbookTarget(text)) return false;
  const target = targetText(text);
  const current = atPath(state, parts);
  const parent = atPath(state, parts.slice(0, -1));
  const op = change.op;
  const specified = target.match(pointerWords);
  if (specified) return specified.includes(path) && operationMatch(clause, op, change.value, current, parent, parts, true);
  const direct = variableTopics(target).paths;
  const inherited = clause.context ? variableTopics(clause.context).paths : [];
  const inArea = (areas: string[]) => areas.some(area => path === area || path.startsWith(area + '/'));
  const area = direct.length ? inArea(direct) : inArea(inherited);
  if (!direct.length && inherited.length && !area) return false;

  if (root === 'pureLove') {
    const matches = scopeOfCollection.filter(scope => scope.topic.test(target));
    if (matches.length && !matches.some(scope => scope.path.test(path))) return false;
  }
  const contact = root === 'npc' && parts[2] === 'phoneContact';
  const field = contact ? 'phoneContact' : parts.at(-1)!;
  const container = recordContainer(state, parts);
  const row = container && atPath(state, parts.slice(0, container.length));
  const rowCandidates = container && Object.entries(container.parent).filter(([key, entry]) => rowSubject(target, entry, key));
  const contextCandidates = !rowCandidates?.length && clause.context && contextualField.test(target) && container
    ? Object.entries(container.parent).filter(([key, entry]) => rowSubject(targetText(clause.context!), entry, key)) : undefined;
  const selected = rowCandidates?.length ? rowCandidates : contextCandidates;
  const subject = !!selected?.some(([key]) => key === container?.key);

  if (root === 'npc') {
    if (!id && area && insertion.test(text)) return 'operation';
    // An explicit reference to another game area cannot borrow an NPC from context.
    if (direct.length && !inArea(direct) && !contact) return false;
    if (selected?.length ? !subject : !area && !contact) return false;
    if (!subject && !insertion.test(text) && !whole.test(target)) return false;
    if (insertion.test(text) && parts.length > 2 && !contact && !named(target, field)) return false;
    if (parts.length < 2 || (parts.length === 2 && op === 'set' && row && !/整(?:个|份)|全部资料/u.test(target))) return false;
  } else {
    if (selected?.length ? !subject : !area) return false;
    if (row && !subject && !whole.test(target) && !insertion.test(text)) return false;
    if (root === 'economy' && !named(target, id) && !named(target, field) && !subject
      && !/资产|债务|收入|房产|车辆|负债|货币定义/u.test(target) && !inherited.some(area => area.startsWith('/economy/'))) return false;
  }
  if (specific.some(key => named(target, key)) && !named(target, field) && !(insertion.test(text) && current === undefined && variableRecord(change.value))) return false;
  if (removal.test(text) && !named(target, field)) {
    if (!subject && !whole.test(target)) return false;
    if (subject && container?.length !== parts.length) return false;
    const names = nameList(requestedSubject(text, removal));
    if (names.length && subject && !whole.test(target) && !rowNames(row, container?.key).some(name => names.includes(cleanName(name)))) return false;
  }

  if (contact && (parts.length === 3 || parts[3] === 'status')) {
    const requested = destination(clause);
    const status = Object.entries(phoneContactLabels).find(([key, label]) => requested === key || requested === label)?.[0]
      ?? (requested === '失效' ? 'invalid' : insertion.test(text) ? 'known' : undefined);
    if (status) {
      const next = parts.length === 3 && variableRecord(change.value) ? change.value.status : change.value;
      return op !== 'set' ? 'operation' : next === status || 'value';
    }
  }
  return operationMatch(clause, op, change.value, current, parent, parts, false);
}
