import { ContinuationPreview } from '../../domain/storyContinuation';
import type { StoryStreamTags } from '../../workflows/storyStream';
import { manuscript, xiajinReadingText } from './regex';

const planning = ['thinking', 'planning', 'think', '｜begin▁of▁thinking｜'];
const body = ['正文', 'content'];
const hidden = ['suggestions', 'disclaimer', '状态栏', 'script', 'style', 'iframe',
  ...[...'一二三四五六'].map(n => '第' + n + '个选项')];
const structuralNames = new Set([...planning, ...body, ...hidden, 'reader-response']);

// The same '<' can precede a right operand or a tag. A delta ending in
// '<C' is ambiguous until the next character, unlike a finished prose span.
export function isXiajinComparison(left: string, pending: string, complete: boolean) {
  if (/^<[\d\s=]/.test(pending)) return true;
  if (!/\w$/.test(left)) return false;
  const operand = /^<([a-z_]\w*)/i.exec(pending);
  if (!operand || structuralNames.has(operand[1].toLowerCase())) return false;
  const rest = pending.slice(operand[0].length);
  if (!rest) return complete;
  if (!/^\s/.test(rest)) return !/^[:/>-]/.test(rest);

  // A later '>' can belong to the next comparison. Require a left operand
  // there, and do not treat an attribute assignment as a comparison.
  const boundary = rest.search(/[<>]/);
  if (boundary < 0) return complete;
  if (rest[boundary] === '<') return true;
  const clause = rest.slice(0, boundary);
  return !clause.includes('=') && /\w\s*$/.test(clause);
}

// Retain incomplete markup until the next delta. Parse side channels only
// at complete boundaries. Never run an option regex on a partial answer.
class XiajinStream {
  planning = '';
  bodyStarted = false;
  private pending = '';
  private prose = '';
  private skipUntil = '';
  private inPlanning = false;
  private ended = false;
  private reading = '';

  push(delta: string) {
    if (this.ended || !delta) return this.reading;
    const previous = this.prose.length;
    this.pending += delta;
    while (this.pending && !this.ended) {
      if (this.skipUntil) {
        const end = this.pending.toLowerCase().indexOf(this.skipUntil);
        const take = end < 0 ? Math.max(0, this.pending.length - this.skipUntil.length) : end;
        if (this.inPlanning) this.planning += this.pending.slice(0, take);
        this.pending = this.pending.slice(take);
        if (end < 0) break;
        this.pending = this.pending.slice(this.skipUntil.length);
        this.inPlanning = false;
        this.skipUntil = '';
        continue;
      }
      if (!this.bodyStarted) {
        this.pending = this.pending.trimStart();
        if (this.pending.startsWith(manuscript)) {
          this.pending = this.pending.slice(manuscript.length);
          continue;
        }
        if (manuscript.startsWith(this.pending)) break;
        if (this.pending.startsWith('```')) {
          const end = this.pending.indexOf('\n');
          if (end < 0) break;
          this.pending = this.pending.slice(end + 1);
          continue;
        }
        if ('```'.startsWith(this.pending)) break;
        if (/^[{[]/.test(this.pending)) { this.ended = true; break; }
      }
      if (!this.pending.startsWith('<')) {
        const next = this.pending.indexOf('<');
        this.prose += next < 0 ? this.pending : this.pending.slice(0, next);
        this.pending = next < 0 ? '' : this.pending.slice(next);
        this.bodyStarted = true;
        continue;
      }
      if (isXiajinComparison(this.prose, this.pending, false)) {
        this.prose += '<';
        this.pending = this.pending.slice(1);
        continue;
      }
      const token = /^<([^<>]*)([<>])/.exec(this.pending);
      if (!token) break;
      // A broken tag such as </con before the next field is not prose.
      if (token[2] === '<') { this.ended = true; break; }
      const tag = token[1].trim().split(/\s/, 1)[0].toLowerCase();
      this.pending = this.pending.slice(token[0].length);
      if (planning.includes(tag) || hidden.includes(tag)) {
        this.inPlanning = planning.includes(tag);
        this.skipUntil = tag === '｜begin▁of▁thinking｜' ? '<｜end▁of▁thinking｜>' : '</' + tag + '>';
      } else if (body.includes(tag)) this.bodyStarted = true;
      else if (tag !== 'reader-response' && tag !== '/reader-response') this.ended = true;
    }
    // Project the accumulated original each time. A substitution spanning two
    // deltas is equivalent to the final reading, with no feedback into storage.
    if (this.prose.length !== previous) this.reading = xiajinReadingText(this.prose);
    return this.reading;
  }
}

// A continuation can reopen <content> in the middle of an unfinished body.
// Normalize its opening across arbitrary chunk boundaries before passing it
// to the host's single overlap detector. Do not deduplicate ordinary prose.
function continuationPreview(partial: string) {
  const preview = new ContinuationPreview(partial);
  let opening: string | undefined = '';
  return {
    push(delta: string) {
      if (opening === undefined) return preview.push(delta);
      opening += delta;
      const head = opening.trimStart();
      if ('<content>'.startsWith(head.toLowerCase())) return '';
      opening = undefined;
      return preview.push(head.replace(/^<content>/i, '<正文>'));
    },
  };
}

export const xiajinStreamTags: StoryStreamTags = {
  planning, body, hidden, reader: () => new XiajinStream(), reading: xiajinReadingText, continuationPreview,
};
