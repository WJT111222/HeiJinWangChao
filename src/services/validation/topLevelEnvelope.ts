import type { EnvelopeTreatment } from '../../domain/envelopeDiagnostics';
import { unwrapCodeFence } from './codeFence';

type Tag<Name> = { name: Name; close: boolean; start: number; end: number };
type Issue<Name> = { rule: 'nested' | 'unexpected' | 'order'; tag: Name };
type Scanned<Name> = {
  input: string;
  tags: Tag<Name>[];
  treatments: Set<EnvelopeTreatment>;
  partial: string | undefined;
};

const quotedBy: Record<string, string> = { '“': '”', '‘': '’', '「': '」', '『': '』', '"': '"', "'": "'", '`': '`' };
export const tagMarkup = /[<＜][\s/／]*[\p{L}_][^<>＜＞]*[>＞]/u;

export function envelopeScanner<Name extends string>(names: readonly Name[], options: {
  reserved?: readonly Name[];
  jsonStrings?: readonly Name[];
} = {}) {
  const alternatives = names.join('|');
  // Probe damaged spellings as well so reserved tags cannot disappear into prose.
  const probe = new RegExp(`[<＜][^<>＜＞\\p{L}\\p{N}]*(${alternatives})`, 'giu');
  const shape = new RegExp(`^([<＜])(\\s*)([/／]?)(\\s*)(${alternatives})(\\s*)([>＞])`, 'iu');
  return (text: string, allowPartialClose = false): { scan?: Scanned<Name>; issue?: Issue<Name> } => {
    const treatments = new Set<EnvelopeTreatment>();
    const source = unwrapCodeFence(text);
    if (source !== text) treatments.add('code_fence');
    else if (/^\s*(?:`{3,}|~{3,})/u.test(text)) return {};

    const end = source.trimEnd();
    const partial = /<\/[^<>\r\n]*$/u.exec(end);
    if (partial && (!allowPartialClose || partial[0].length <= 2)) return {};
    const input = partial ? end.slice(0, partial.index) : source;
    const tags: Tag<Name>[] = [];
    let strings: RegExpStringIterator<RegExpMatchArray> | undefined;
    let literal: RegExpMatchArray | undefined;
    for (const match of input.matchAll(probe)) {
      const start = match.index;
      while (literal && literal.index! + literal[0].length <= start) literal = strings?.next().value;
      if (literal && literal.index! < start) continue;

      const tag = shape.exec(input.slice(start));
      if (!tag) return {};
      const [spelling, left, beforeSlash, slash, afterSlash, rawName, beforeEnd, right] = tag;
      const name = rawName.toLowerCase() as Name;
      const end = start + spelling.length;
      const quoted = input[end] !== undefined && quotedBy[input[start - 1]] === input[end];
      if (options.reserved?.includes(name) || quoted) return { issue: { rule: 'nested', tag: name } };
      if (left === '＜' || right === '＞' || slash === '／') treatments.add('fullwidth_brackets');
      if (beforeSlash || afterSlash || beforeEnd) treatments.add('tag_whitespace');
      if (name !== rawName) treatments.add('thinking_case');
      tags.push({ name, close: Boolean(slash), start, end });

      strings = undefined;
      if (!slash && options.jsonStrings?.includes(name)) {
        const pattern = /"(?:[^"\\\r\n]|\\[^\r\n])*"/gu;
        pattern.lastIndex = end;
        strings = input.matchAll(pattern);
      }
      literal = strings?.next().value;
    }
    return { scan: { input, tags, treatments, partial: partial?.[0] } };
  };
}

const scanThinking = envelopeScanner(['thinking'] as const);

/** Use the same tag spelling and code fence rules as envelope recovery before legacy command extraction. */
export function hasUnclosedThinkingBeforeCommand(text: string) {
  const source = unwrapCodeFence(text);
  const firstCommand = source.indexOf('<命令>');
  if (firstCommand < 0) return false;
  const { scan } = scanThinking(source.slice(0, firstCommand));
  if (!scan) return false;
  let depth = 0;
  for (const tag of scan.tags) {
    if (tag.close) depth = Math.max(0, depth - 1);
    else depth += 1;
  }
  return depth > 0;
}

/** A virtual opening boundary leaves the original response and block bytes intact. */
export function insertEnvelopeOpen<Name>(scan: Scanned<Name>, index: number, start: number, end = start) {
  scan.tags.splice(index, 0, { name: scan.tags[index].name, close: false, start, end });
  scan.treatments.add('missing_open_tag');
}

export function splitTopLevelBlocks<Name extends string>(scan: Scanned<Name>, options: {
  order: readonly Name[];
  required: readonly Name[];
  disabled?: Name;
  allowUnclosed: (name: Name, atEnd: boolean) => boolean;
  allowGap?: (name: Name, gap: string) => boolean;
  sameContent?: (first: string, second: string) => boolean;
}): { blocks?: Partial<Record<Name, string>>; tailUnclosed?: boolean; issue?: Issue<Name> } {
  const { input, tags, treatments, partial } = scan;
  const { order, required, disabled, allowUnclosed, allowGap, sameContent = (a, b) => a === b } = options;
  const blocks: Partial<Record<Name, string>> = {};
  let previous = -1, tailUnclosed = false;
  for (let i = 0; i < tags.length; i++) {
    const open = tags[i];
    const position = order.indexOf(open.name);
    if (open.close) return {};
    if (open.name === disabled) return { issue: { rule: 'unexpected', tag: open.name } };
    if (position < previous) return { issue: { rule: 'order', tag: order[previous] } };
    const candidate = tags[i + 1];
    if (candidate?.close && candidate.name !== open.name) return {};
    const close = candidate?.close ? tags[++i] : undefined;
    const next = tags[i + 1];
    const content = input.slice(open.end, close?.start ?? next?.start);
    if (close) {
      const gap = input.slice(close.end, next?.start).trim();
      if (gap && !allowGap?.(open.name, gap)) return {};
    } else {
      if (!allowUnclosed(open.name, !next)) return {};
      if (!next) {
        if (partial && !`</${open.name}>`.startsWith(partial)) return {};
        tailUnclosed = true;
      }
      treatments.add('unclosed_blocks');
    }
    const existing = blocks[open.name];
    if (existing !== undefined) {
      if (!sameContent(existing, content)) return { issue: { rule: 'nested', tag: open.name } };
      treatments.add('identical_blocks');
    } else blocks[open.name] = content;
    previous = position;
  }
  if (partial) {
    if (!tailUnclosed) return {};
    treatments.add('partial_closing_tag');
  }
  if (required.some(name => blocks[name] === undefined)) return {};
  return { blocks, tailUnclosed };
}
