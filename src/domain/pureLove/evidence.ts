import { requireData } from '../common';
import type { PureLoveCommand } from './schema';

type Fact = PureLoveCommand['changes'][number];
type Formal = Extract<Fact, { op: 'establish' }>['status'];

// Only check an explicitly submitted fact. Never scan a story to create a command.
const declarations = {
  dating: /恋人|情侣|男女朋友|男朋友|女朋友|交往|相恋|恋爱|(?:决定|正式|同意)在一起|成为一对|确认关系|确定关系|复合/,
  engaged: /订婚|定婚|婚约|未婚[夫妻]|求婚成功|答应.{0,6}求婚/,
  married: /结婚|领证|成婚|夫妻|配偶|已婚|结为夫妇|登记婚姻|婚姻登记|(?:^|的)(?:丈夫|妻子)$/,
};
const endings = {
  breakup: /分手|分了手|正式分开|退婚|解除婚约|结束.{0,6}(?:恋情|关系|交往|感情)|不再交往/,
  divorce: /离婚|离了婚|解除婚姻|结束.{0,6}婚姻|不再是夫妻/,
  bereavement: /去世|离世|身故|病故|死亡|逝世|过世|牺牲|遇难|丧生|亡故|丧偶|与世长辞/,
};
const contradictions = [
  /(?:没有|并未|尚未|未曾|不会|并非|不曾|未|不想|拒绝)(?:正式|决定|同意|成为|确立|答应|接受|再)?(?:成为|恋人|情侣|交往|相恋|恋爱|表白|确立|答应|订婚|结婚|分手|离婚|去世|离世|解除婚约)/,
  /拒绝了?.{0,6}(?:表白|求婚)|(?:只是|仅是|还是)(?:普通)?(?:朋友|同事|同学)|单方(?:面)?(?:表白|喜欢|暗恋)|单相思/,
  /(?:猜测|误以为|假装|假如|或许|也许|可能会|打算|考虑|计划).{0,10}(?:恋人|交往|情侣|订婚|结婚|分手|离婚)/,
];
const denies = (clause: string) => contradictions.some(rule => rule.test(clause.replaceAll('不再只是', '')));

function supports(text: string, signal: RegExp) {
  // A later explicit decision can follow an earlier crush or rejection.
  for (const clause of text.split(/[，。！？,；\n]/).reverse()) {
    if (denies(clause)) return false;
    if (signal.test(clause)) return true;
  }
  return false;
}

export function formalDescription(text: string) {
  if (/^(?:已故|前|已解除|解除|已结束|结束|不再是)/.test(text)) return undefined;
  return (Object.keys(declarations) as Formal[]).find(status => supports(text, declarations[status]));
}

export function checkDeclaration(status: Formal, description: string, opening = false) {
  const known = formalDescription(description);
  const incompatible = /^(?:朋友|同事|同学|陌生人|普通朋友|前任|前夫|前妻)$/.test(description) ||
    !known && (denies(description) || /暗恋|暧昧/.test(description));
  requireData(!incompatible && (known ? known === status : !opening), 'PARTNER_EVIDENCE', '正式关系与已有关系描述冲突');
}

export function checkStoryFact(narrative: string | undefined, change: Fact) {
  const text = narrative ?? '';
  const index = text.indexOf(change.quote);
  requireData(index >= 0, 'PARTNER_EVIDENCE', '关系变更需要本轮正文原文');
  // Look at the surrounding clause too. A quote of “分手” inside “并没有分手” is not evidence.
  const before = text.slice(0, index).split(/[，。！？,；\n]/).at(-1) ?? '';
  const after = text.slice(index + change.quote.length).split(/[，。！？,；\n]/)[0];
  const clause = before + change.quote + (/[，。！？,；\n]$/.test(change.quote) ? '' : after);
  const signal = change.op === 'end' ? endings[change.reason] : declarations[change.status];
  requireData(signal.test(change.quote) && supports(clause, signal), 'PARTNER_EVIDENCE', '引文无法佐证本次关系变更');
}
