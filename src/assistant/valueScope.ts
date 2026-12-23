/** Only the player's own text. Quoted replacement data never participates in intent discovery. */
export interface Directive { text: string; literal?: string }

export const assignment = /(?:修?改|设(?:置|定)?|调[整高低大小]?|延长|缩短|替?换|切换|移动?|写|覆盖|变更|升|降|增(?:加)?|减(?:少)?)(?:为|成|到|至)|(?:改名|更名|命名)(?:为|成)|改叫|改用|切到|模型[到至]|内容[是为]|=/u;

export function destination({ text, literal }: Directive) {
  const match = assignment.exec(text);
  if (!match) return;
  return literal ?? text.slice(match.index + match[0].length).trim();
}

const digits = '零一二三四五六七八九';
export const places: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000, 亿: 100000000 };
export function chineseNumber(text: string) {
  const [whole, decimal] = text.replaceAll('两', '二').replaceAll('〇', '零').split('点');
  let total = 0, group = 0, digit = 0;
  for (const ch of whole) {
    const place = places[ch];
    if (!place) digit = digit * 10 + digits.indexOf(ch);
    else {
      if (place < 10000) group += (digit || 1) * place;
      else { total += (group + digit) * place; group = 0; }
      digit = 0;
    }
  }
  return String(total + group + digit) + (decimal ? '.' + Array.from(decimal, ch => digits.indexOf(ch)).join('') : '');
}

const enabled = /启用|打开|开启|激活|勾选|开起来|^(?:开|是|true|on)$/iu;
const disabled = /禁用|关闭|关掉|关上|停用|取消勾选|^(?:关|否|false|off)$/iu;
const increase = /增加|提高|调高|调大|加上|加(?=\s*\d)|上调|增大|提升|\+/u;
const decrease = /减少|降低|调低|调小|减掉|减去|减(?=\s*\d)|下调|扣除/u;
function quantity(text: string) {
  if (/^一(?:些|点(?![零〇一二三四五六七八九])|下)/u.test(text)) return;
  const match = /^(?:第\s*)?([+-]?(?:\d+(?:\.\d+)?|\.\d+)|[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二三四五六七八九]+)?)/u.exec(text);
  if (!match) return;
  const parsed = Number(match[1]);
  const amount = Number.isNaN(parsed) ? Number(chineseNumber(match[1])) : parsed;
  const unit = text.slice(match[0].length).trim();
  return unit.startsWith('分钟') ? amount * 60 : unit.startsWith('小时') ? amount * 3600 : amount;
}

/** undefined means the player left the choice open. Compare against the actual leaf,
 * not other numbers in the subject (model names, IDs or the old value). */
export function matchesValue(clause: Directive, value: unknown, current?: unknown, op = 'set'): boolean | undefined {
  const target = destination(clause);
  const text = target ?? clause.text;
  if (typeof current === 'boolean' || typeof value === 'boolean') {
    if (disabled.test(text)) return op === 'set' && value === false;
    if (enabled.test(text)) return op === 'set' && value === true;
  }
  if (typeof current === 'number' || typeof value === 'number' || value === null) {
    if (target !== undefined) {
      const requested = quantity(target);
      if (requested !== undefined) return op === 'set' && value === requested;
      if (op !== 'set') return false;
    }
    if (/清零|归零/.test(text)) return op === 'set' && value === 0;
    const down = decrease.exec(text), change = down ?? increase.exec(text);
    if (change) {
      const delta = quantity(text.slice(change.index + change[0].length).trim());
      const sign = down ? -1 : 1;
      if (typeof value !== 'number') return false;
      if (op === 'add') return delta !== undefined ? value === sign * delta : sign * value > 0;
      if (op !== 'set') return false;
      if (typeof current !== 'number') return;
      return delta !== undefined ? Math.abs((value - current) - sign * delta) < 1e-10 : (value - current) * sign > 0;
    }
  }
  if (target && (typeof current === 'string' || typeof value === 'string'))
    return op === 'set' && value === target;
  return undefined;
}

export const insertion = /追加|补录|登记|新增加?|添加|创建|加(?:入|进)|\b(?:append|insert|create|register)\b/iu;
export const removal = /删除|移除|去掉|删掉|\b(?:delete|remove)\b/iu;

const arrayDestination = '(?:(?:短期|中期|长期|人物|NPC)?记忆|别名|绰号|外号|'
  + '/memories/(?:short|medium|long)|/npc/[^/\\s,，。]+/(?:aliases|memories))';
const append = '(?:' + insertion.source + ')';
const entry = '(?:\\s*(?:一(?:条|段|则|个)(?:新)?|原文|内容))*\\s*';
const trailingValue = new RegExp('((?:' + arrayDestination + '(?:中|里|内)?\\s*' + append + entry + '|'
  + append + entry + arrayDestination + entry + ')(?:内容\\s*)?(?:为|是|叫)?\\s*[:：]?\\s*)([^\\s。！？!?；;\\n].*)', 'iu');
const leadingValue = new RegExp('((?:把|将)\\s*)([^,，]+?)(\\s*(?:' + append + '\\s*(?:进|到|入|为)|加[进入])\\s*(?:[^,，。]{1,16}的)?'
  + arrayDestination + '(?:中|里|内)?)', 'iu');

export function appendQuoteContext(before: string, after: string) {
  return trailingValue.exec(before + '【值】')?.[2] === '【值】'
    || leadingValue.exec(before + '【值】' + after)?.[2]?.trim() === '【值】';
}

/** Keep an explicit list value separate from the operation, including unquoted words. */
export function protectAppendedText(
  text: string,
  literal: (value: string) => string,
  isQuestion: (text: string) => boolean,
) {
  return text.replace(/[^。！？!?；;\n]+/gu, sentence => {
    if (isQuestion(sentence.trim())) return sentence;
    let remaining = sentence.split(/([,，])/u).map(clause =>
      clause.replace(leadingValue, (match: string, prefix: string, value: string, suffix: string) => {
        const content = value.trim();
        return !content || content.includes('\uE000') ? match : prefix + literal(content) + suffix;
      })).join('');
    let result = '';
    for (;;) {
      const match = trailingValue.exec(remaining);
      if (!match) return result + remaining;
      const [, prefix, tail] = match;
      const alias = /别名|绰号|外号|\/aliases/u.test(prefix);
      const introduced = /[:：]\s*$|内容\s*(?:为|是)\s*$/u.test(prefix);
      // Commas inside a note remain part of its content. A named transition
      // can start another clause, while “内容：…” introduces a complete note.
      const boundary = alias ? tail.search(/[,，]/u)
        : introduced ? -1 : tail.search(/[,，]\s*(?:然后|再|同时|随后|接着|并且|最后)\s*(?=\S)/u);
      const segment = boundary < 0 ? tail : tail.slice(0, boundary);
      const content = segment.trim();
      const open = !content || !introduced && /^(?:一条|一段|一则|一个|这条|这段|记忆|别名|内容)$/u.test(content);
      result += remaining.slice(0, match.index) + prefix;
      result += open || content.includes('\uE000') ? segment : literal(content);
      remaining = boundary < 0 ? '' : tail.slice(boundary);
    }
  });
}

// Spoken assignments can put the field between the verb and “为”.
export const variableAssignment = /(?:修改|更改|设置|设定)(?:.{1,32}?(?:姓名|名字|名称|外貌|性格|性情|身份|性别|地点|健康状态|关系描述)\s*(?:为|成)|.{1,32}?(?:为|成)(?=\s*(?:[+-]?\d|[零〇一二两三四五六七八九十百千万亿]|【引用】)))/u;

export function variableValue(clause: Directive, op: unknown, value: unknown, current: unknown) {
  if (removal.test(clause.text)) return op === 'delete';
  if (op === 'delete') return /清空/.test(clause.text);
  const spoken = variableAssignment.exec(clause.text);
  if (spoken && !assignment.test(clause.text))
    clause = { ...clause, text: '改为' + clause.text.slice(spoken.index + spoken[0].length) };
  if (assignment.test(clause.text) && op !== 'set') return false;
  if (typeof current === 'number' || typeof value === 'number') {
    if (!assignment.test(clause.text) && /(?:增加|减少|加上|减掉|减去|扣除|加|减)\s*[+-]?\d/.test(clause.text) && op !== 'add') return false;
  }
  return matchesValue(clause, value, current, String(op));
}
