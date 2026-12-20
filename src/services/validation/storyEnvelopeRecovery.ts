import type { EnvelopeTreatment } from '../../domain/envelopeDiagnostics';
import type { StoryDiagnostic, StoryTag } from '../../domain/storyDiagnostics';
import { envelopeScanner, insertEnvelopeOpen, splitTopLevelBlocks, tagMarkup } from './topLevelEnvelope';
import type { Scanned, Tag } from './topLevelEnvelope';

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

const order: readonly StoryTag[] = ['thinking', '正文', '短期记忆', '变量规划', '行动选项'];
const scanStory = envelopeScanner<StoryTag>([...order, 'think', 'judge'], { reserved: ['think', 'judge'], opaque: 'thinking' });
const rules = { nested: 'tag_nested', unexpected: 'tag_unexpected', order: 'tag_order' } as const;
type Envelope = { blocks: Partial<Record<StoryTag, string>>; storyEnvelope: EnvelopeTreatment[]; tailUnclosed: boolean };
type EnvelopeResult = { envelope?: Envelope; diagnostic?: StoryDiagnostic };

function leadingThinkingEnd(input: string, tags: Iterable<Tag<StoryTag>>): number | undefined {
  type Close = { tag: Tag<StoryTag>; nested: boolean; separate: boolean };
  let previous: Tag<StoryTag> | undefined;
  let firstThinking: Tag<StoryTag> | undefined;
  let innerOpenings = 0;
  let separateDepth = -1;
  let close: Close | undefined;
  let body: { boundary: Close; openedAt?: number; closed: boolean; empty: boolean; insideBody: boolean } | undefined;
  let selected: number | undefined;
  let sawBodyEnd = false;
  const fallback = () => selected ?? (firstThinking?.close ? firstThinking.start : undefined);

  for (const tag of tags) {
    const before = previous;
    previous = tag;
    const gap = before ? input.slice(before.end, tag.start).trim() : '';
    if (tag.name === 'thinking') {
      firstThinking ??= tag;
      if (tag.close) {
        close = { tag, nested: innerOpenings > 0, separate: innerOpenings === separateDepth };
        if (close.separate) separateDepth = -1;
        innerOpenings = Math.max(0, innerOpenings - 1);
      } else {
        // A new suite after the already delimited body is outside this search.
        if (sawBodyEnd && before?.name !== 'thinking' && (!gap || (body?.closed && !body.empty))) return fallback();
        if (!body && close && before === close.tag && !close.nested) separateDepth = innerOpenings + 1;
        innerOpenings++;
        close = undefined;
      }
      continue;
    }

    const narrative = tag.name === '正文';
    const startsBody = close && before === close.tag && (
      narrative ? (tag.close ? Boolean(gap) && !tagMarkup.test(gap) : !gap)
        : order.indexOf(tag.name) > 0 && !gap
    );
    if (startsBody && close) {
      const openedAt = narrative && !tag.close ? tag.end : undefined;
      if (!body || body.closed) {
        body = { boundary: close, openedAt, closed: false, empty: false, insideBody: false };
        if (!close.separate) selected = close.tag.start;
      } else if (narrative && !tag.close && close.nested) {
        // An explicit body inside a paired example can follow a literal
        // <正文> reference. Keep the prior boundary unless we find its outer close.
        body = { boundary: close, openedAt, closed: false, empty: false, insideBody: true };
      }
    } else if (body?.closed && narrative && !tag.close) return fallback();
    close = undefined;

    if (narrative && tag.close) sawBodyEnd = true;
    if (body && (tag.close || !narrative)) {
      if (narrative && !body.closed && body.openedAt !== undefined)
        body.empty = !input.slice(body.openedAt, tag.start).trim();
      body.closed = true;
      // Commit an unpaired close at the body's own boundary. Later fields
      // cannot move it, even if the regular Story parser rejects the suite.
      // A second body opened inside that body can only disambiguate the
      // literal-opening case when it is a structurally empty template.
      if (!body.boundary.nested || (body.insideBody && !body.empty)) return fallback();
    }
  }
  return fallback();
}

export function splitStoryEnvelope(
  text: string, actions: boolean, completeTransport?: boolean, normalFinish = completeTransport === true,
  interrupted = false,
): EnvelopeResult {
  const read = (scan: Scanned<StoryTag>) => readStoryBlocks(scan, actions, completeTransport, normalFinish, interrupted);
  let checkpoint: { position: number; end: number; scan: Scanned<StoryTag> } | undefined;
  const lastAllowed = order.indexOf(actions ? '行动选项' : '变量规划');
  const { scan, issue } = scanStory(text, completeTransport === true, {
    leadingOpaqueEnd: leadingThinkingEnd,
    afterTag(scanned) {
      checkpoint = undefined;
      const last = scanned.tags.at(-1)!;
      const position = order.indexOf(last.name);
      if (!last.close || position < order.indexOf('短期记忆')) return false;
      const prefix = { ...scanned, input: scanned.input.slice(0, last.end), tags: [...scanned.tags],
        treatments: new Set(scanned.treatments) };
      const { envelope } = read(prefix);
      if (!envelope) return false;
      checkpoint = { position, end: last.end, scan: scanned };
      return position === lastAllowed && !envelope.storyEnvelope.includes('unclosed_blocks');
    },
    beforeTag(next) {
      if (!checkpoint) return false;
      if (!next) return true;
      // Only an unused later slot can still belong to this Story. A closing
      // tag may finish a missing opener, using the same recovery as before.
      const position = order.indexOf(next.name);
      // A real close for an inferred boundary still belongs to the first
      // envelope. Let the existing parser handle that boundary.
      if (next.close && position <= checkpoint.position
        && checkpoint.scan.tags.some((tag, i, tags) => !tag.close && tag.name === next.name
          && !(tags[i + 1]?.close && tags[i + 1]?.name === tag.name))) return false;
      if (position <= checkpoint.position || position > lastAllowed) return true;
      const gap = checkpoint.scan.input.slice(checkpoint.end, next.start).trim();
      return next.close ? !gap : Boolean(gap);
    },
  });
  return scan ? read(scan) : issue ? { diagnostic: { storyRule: rules[issue.rule], storyTag: issue.tag } } : {};
}

function readStoryBlocks(scan: Scanned<StoryTag>, actions: boolean, completeTransport: boolean | undefined,
  normalFinish: boolean, interrupted: boolean): { envelope?: Envelope; diagnostic?: StoryDiagnostic } {
  const { input, tags, treatments } = scan;

  if (completeTransport !== false || interrupted) {
    // The start of the response bounds a leading thinking block. Subsequent
    // missing openings need two actual closing tags in Story order.
    const first = tags[0];
    if (first?.close && first.name === 'thinking' && input.slice(0, first.start).trim()) {
      if (tagMarkup.test(input.slice(0, first.start))) return {};
      insertEnvelopeOpen(scan, 0, 0);
    }
    for (let i = 1; i < tags.length; i++) {
      const previous = tags[i - 1], current = tags[i];
      if (!previous.close || !current.close || order.indexOf(previous.name) >= order.indexOf(current.name)) continue;
      const gap = input.slice(previous.end, current.start);
      // A foreign tag in the gap may be an explicit but malformed opener.
      if (!gap.trim() || tagMarkup.test(gap)) continue;
      insertEnvelopeOpen(scan, i, previous.end);
      i++;
    }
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

      insertEnvelopeOpen(scan, bodyIndex, start, start + (recovered?.start ?? 0));
      hasBody = true;
      if (recovered?.hasPreface) treatments.add('untagged_preface');
    }
  }

  const prefix = input.slice(0, tags[0]?.start).trim();
  let implicitBody = prefix;
  if (hasBody && prefix) {
    if (tagMarkup.test(prefix)) return {};
    treatments.add('untagged_preface');
  }

  const split = splitTopLevelBlocks(scan, {
    order, required: ['短期记忆'], disabled: actions ? undefined : '行动选项',
    allowUnclosed: (name, atEnd) => !interrupted && completeTransport !== false
      && (!atEnd || ((completeTransport || normalFinish) && (!actions || name === '行动选项'))),
    allowGap: (name, gap) => {
      if (name !== 'thinking' || hasBody || prefix) return false;
      implicitBody = gap;
      return true;
    },
    sameContent: (a, b) => a.trim() === b.trim(),
  });
  if (split.issue) return { diagnostic: { storyRule: rules[split.issue.rule], storyTag: split.issue.tag } };
  const { blocks, tailUnclosed = false } = split;
  if (!blocks) return {};
  if (!hasBody) {
    if (interrupted || completeTransport === false || blocks['变量规划'] === undefined ||
        (blocks.thinking !== undefined && (prefix || !tags[1]?.close))) return {};
    const recovered = untaggedNarrative(implicitBody, blocks.thinking !== undefined);
    if (!recovered) return {};
    blocks['正文'] = recovered.narrative;
    treatments.add('missing_body_delimiters');
    if (recovered.hasPreface) treatments.add('untagged_preface');
  }
  if (completeTransport === false && treatments.size && !interrupted) return {};
  return { envelope: { blocks, storyEnvelope: [...treatments], tailUnclosed } };
}
