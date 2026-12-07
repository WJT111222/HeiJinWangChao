import type { StoryDiagnostic, StoryEnvelopeTreatment, StoryTag } from '../../domain/storyDiagnostics';
import { unwrapCodeFence } from './codeFence';

const stepHeadings = (value: string) => [...value.matchAll(/(?:^|\r?\n)[ \t]*(?:(?:#{1,6}|[-*+])[ \t]+)?(?:\*\*|__)?Step[ \t]+\d+/giu)];
function completeStepPrefix(value: string) {
  const steps = [...value.matchAll(/(?:^|\r?\n)[ \t]*(?:(?:#{1,6}|[-*+])[ \t]+)?(?:\*\*|__)?Step[ \t]+(\d{1,2})[ \t]*[｜|:：]/giu)];
  return steps.length === 16 && stepHeadings(value).length === 16 && steps[0].index === 0
    && steps.every((step, i) => Number(step[1]) === i);
}

/** undefined: no inline body; false: an inline hint exists but is ambiguous.
 * Only the reviewed instruction clauses and a full stop are admitted here.
 * A label quoted by the instruction is not a candidate body boundary. */
function inlineBodyStart(value: string): number | false | undefined {
  const transitions = [...value.matchAll(/(?:^|\r?\n)([ \t]*现在按照这些规划写正文[^\r\n]*)/gu)];
  const reference = '段落以【旁白】和【角色名】标签呈现';
  if (!transitions.some(match => match[1].replaceAll(reference, '').includes('【旁白】'))) return undefined;
  if (transitions.length !== 1) return false;
  const transition = transitions[0], line = transition[1];
  const boundaries = [...line.matchAll(/[。.][ \t]*(?=【旁白】)/gu)];
  if (boundaries.length !== 1) return false;
  const lineStart = transition.index + transition[0].length - line.length;
  if (!completeStepPrefix(value.slice(0, lineStart).trim())) return false;
  const boundary = boundaries[0], end = boundary.index + boundary[0].length;
  const instruction = line.slice(0, end).trim();
  if (!/^现在按照这些规划写正文(?:[，,]保证层次完整)?(?:[，,]段落以【旁白】和【角色名】标签呈现)?(?:[，,]并控制字数不低于[1-9]\d{0,5})?[。.]$/u.test(instruction)) return false;
  return lineStart + end;
}

function untaggedNarrative(beforeBody: string, wrappedPlanning: boolean) {
  // Preserve the standalone-line route. An inline hint must not fall back to a
  // later paragraph if it fails: doing that could silently discard real prose.
  const inline = inlineBodyStart(beforeBody);
  if (inline === false || (inline !== undefined && wrappedPlanning)) return undefined;
  const marker = inline === undefined ? /(?:^|\r?\n)[ \t]*【旁白】/u.exec(beforeBody) : undefined;
  const start = inline ?? marker?.index;
  if (start === undefined) return undefined;
  const preface = beforeBody.slice(0, start).trim();
  const narrative = beforeBody.slice(start).trim();
  // Recognizable planning headings cannot become prose or disappear merely
  // because their casing, Markdown decoration or delimiter differs.
  if (!narrative.startsWith('【旁白】') || stepHeadings(narrative).length)
    return undefined;
  if (inline !== undefined && (!narrative.slice('【旁白】'.length).trim()
    || narrative.includes('现在按照这些规划写正文') || narrative.includes('段落以【旁白】和【角色名】标签呈现')))
    return undefined;

  if (preface) {
    // A numbered preface plus an already wrapped planning block would be
    // ambiguous; do not guess which text belongs to which section.
    if (wrappedPlanning) return undefined;
    if (!completeStepPrefix(preface)) return undefined;
    const finalLine = preface.split(/\r?\n/u).filter(Boolean).at(-1)?.trim() ?? '';
    if (!/^现在按照这些规划写正文(?:[，,:：。.\s]|$)/u.test(finalLine))
      return undefined;
  }

  return { narrative, start, hasPreface: Boolean(preface) };
}

const order = ['thinking', '正文', '短期记忆', '变量规划', '行动选项'] as const;
type BlockName = typeof order[number];
type StoryBlocks = Partial<Record<BlockName, string>>;

/** Probe malformed spellings too, so a damaged reserved tag cannot disappear into prose. */
const tagProbe = /[<＜][^<>＜＞\p{L}\p{N}]*(thinking|think|judge|正文|短期记忆|变量规划|行动选项)/giu;
const tagShape = /^([<＜])(\s*)([/／]?)(\s*)(thinking|think|judge|正文|短期记忆|变量规划|行动选项)(\s*)([>＞])/iu;
const quotedBy: Record<string, string> = { '“': '”', '‘': '’', '「': '」', '『': '』', '"': '"', "'": "'", '`': '`' };
const markup = /[<＜][\s/／]*[\p{L}_][^<>＜＞]*[>＞]/u;
type Envelope = { blocks: StoryBlocks; storyEnvelope: StoryEnvelopeTreatment[]; tailUnclosed: boolean };

export function splitStoryEnvelope(
  text: string, actions: boolean, completeTransport?: boolean, normalFinish = completeTransport === true,
): { envelope?: Envelope; diagnostic?: StoryDiagnostic } {
  const treatments = new Set<StoryEnvelopeTreatment>();
  const source = unwrapCodeFence(text);
  if (source !== text) treatments.add('code_fence');
  else if (/^\s*(?:`{3,}|~{3,})/u.test(text)) return {};

  const end = source.trimEnd();
  const partial = /<\/[^<>\r\n]*$/u.exec(end);
  if (partial && (completeTransport !== true || partial[0].length <= 2)) return {};
  const input = partial ? end.slice(0, partial.index) : source;
  const tags: { name: BlockName; close: boolean; start: number; end: number }[] = [];
  for (const probe of input.matchAll(tagProbe)) {
    const start = probe.index;
    const tag = tagShape.exec(input.slice(start));
    if (!tag) return {};
    const [spelling, left, beforeSlash, slash, afterSlash, rawName, beforeEnd, right] = tag;
    const name = rawName.toLowerCase() as StoryTag;
    const end = start + spelling.length;
    const quoted = input[end] !== undefined && quotedBy[input[start - 1]] === input[end];
    if (name === 'think' || name === 'judge' || quoted)
      return { diagnostic: { storyRule: 'tag_nested', storyTag: name } };
    if (left === '＜' || right === '＞' || slash === '／') treatments.add('fullwidth_brackets');
    if (beforeSlash || afterSlash || beforeEnd) treatments.add('tag_whitespace');
    if (name !== rawName) treatments.add('thinking_case');
    tags.push({ name, close: Boolean(slash), start, end });
  }

  let hasBody = tags.some(tag => tag.name === '正文' && !tag.close);
  if (!hasBody) {
    const endings = tags.filter(tag => tag.name === '正文' && tag.close);
    if (endings.length) {
      const wrappedPlanning = tags[0]?.name === 'thinking' && !tags[0].close
        && tags[1]?.name === 'thinking' && tags[1].close && !input.slice(0, tags[0].start).trim();
      const bodyIndex = wrappedPlanning ? 2 : 0;
      if (!normalFinish || completeTransport === false || endings.length !== 1 || tags[bodyIndex] !== endings[0]) return {};

      const start = wrappedPlanning ? tags[1].end : 0;
      const content = input.slice(start, endings[0].start);
      const recovered = untaggedNarrative(content, wrappedPlanning);
      if (!recovered && (stepHeadings(content).length || inlineBodyStart(content) === false)) return {};

      // Insert a boundary for the existing splitter without modifying the raw reply.
      tags.splice(bodyIndex, 0, { name: '正文', close: false, start, end: start + (recovered?.start ?? 0) });
      hasBody = true;
      treatments.add('missing_open_tag');
      if (recovered?.hasPreface) treatments.add('untagged_preface');
    }
  }

  const blocks: StoryBlocks = {};
  const prefix = input.slice(0, tags[0]?.start).trim();
  let implicitBody = prefix;
  if (hasBody && prefix) {
    if (markup.test(prefix)) return {};
    treatments.add('untagged_preface');
  }

  let previous = -1, tailUnclosed = false;
  for (let i = 0; i < tags.length; i++) {
    const open = tags[i];
    const position = order.indexOf(open.name);
    if (open.close) return {};
    if (open.name === '行动选项' && !actions)
      return { diagnostic: { storyRule: 'tag_unexpected', storyTag: open.name } };
    if (position < previous) return { diagnostic: { storyRule: 'tag_order', storyTag: order[previous] } };
    const candidate = tags[i + 1];
    if (candidate?.close && candidate.name !== open.name) return {};
    const close = candidate?.close ? tags[++i] : undefined;
    const next = tags[i + 1];
    const content = input.slice(open.end, close?.start ?? next?.start);
    if (close) {
      const gap = input.slice(close.end, next?.start).trim();
      if (gap) {
        if (open.name !== 'thinking' || hasBody || prefix) return {};
        implicitBody = gap;
      }
    } else {
      if (completeTransport === false) return {};
      if (!next) {
        if (!(completeTransport || normalFinish) || (actions && open.name !== '行动选项')) return {};
        if (partial && !`</${open.name}>`.startsWith(partial[0])) return {};
        tailUnclosed = true;
      }
      treatments.add('unclosed_blocks');
    }
    const existing = blocks[open.name];
    if (existing !== undefined) {
      if (existing.trim() !== content.trim()) return { diagnostic: { storyRule: 'tag_nested', storyTag: open.name } };
      treatments.add('identical_blocks');
    } else blocks[open.name] = content;
    previous = position;
  }

  if (partial) {
    if (!tailUnclosed) return {};
    treatments.add('partial_closing_tag');
  }
  if (blocks['短期记忆'] === undefined) return {};
  if (!hasBody) {
    if (completeTransport === false || blocks['变量规划'] === undefined ||
        (blocks.thinking !== undefined && (prefix || !tags[1]?.close))) return {};
    const recovered = untaggedNarrative(implicitBody, blocks.thinking !== undefined);
    if (!recovered) return {};
    blocks['正文'] = recovered.narrative;
    treatments.add('missing_body_delimiters');
    if (recovered.hasPreface) treatments.add('untagged_preface');
  }
  if (completeTransport === false && treatments.size) return {};
  return { envelope: { blocks, storyEnvelope: [...treatments], tailUnclosed } };
}
