export interface StoryStreamTags {
  planning: readonly string[];
  body: readonly string[];
  /** Tags whose text is part of the live reading, without exposing their markup. */
  inline?: readonly string[];
  /** Preset metadata blocks kept out of the reading preview. */
  hidden?: readonly string[];
  /** Optional formats with untagged prose and their own incremental reader. */
  reader?: () => Pick<StoryStream, 'push' | 'bodyStarted' | 'planning'>;
  reading?: (prose: string) => string;
  continuationPreview?: (partial: string) => { push(delta: string): string };
}

// 临时结构投影，不替代最终严格解析。任何 delta/UTF-8 边界均不公开规划或尾部 JSON。
export class StoryStream {
  private phase: 'planning-open' | 'planning' | 'body-open' | 'body' | 'preamble' | 'closed' = 'planning-open';
  private pending = '';
  private narrative = '';
  private planningTag = 'thinking';
  private bodyTag = '正文';
  private preambleTag = '';
  private afterPreamble: 'planning-open' | 'body-open' | 'body' = 'planning-open';
  private inlineStack: string[] = [];
  planning = '';
  bodyStarted = false;
  private readonly reader?: Pick<StoryStream, 'push' | 'bodyStarted' | 'planning'>;
  constructor(private readonly tags: StoryStreamTags = { planning: ['thinking'], body: ['正文'] }) {
    this.reader = tags.reader?.();
  }

  private inlineTag(): 'consumed' | 'pending' | 'unknown' {
    const candidates = (this.tags.inline ?? []).flatMap(tag => [`<${tag}`, `</${tag}`]);
    const complete = /^<(\/?)(([A-Za-z_][\w-]*))(\s[^<>]*)?>/.exec(this.pending);
    if (complete && this.tags.inline?.includes(complete[2])) {
      const name = complete[2];
      if (complete[1]) {
        if (this.inlineStack.at(-1) !== name) return 'unknown';
        this.inlineStack.pop();
      } else if (!complete[0].endsWith('/>')) this.inlineStack.push(name);
      this.pending = this.pending.slice(complete[0].length);
      return 'consumed';
    }
    if (candidates.some(candidate => candidate.startsWith(this.pending)
      || (this.pending.startsWith(candidate) && /^\s[^<>]*$/.test(this.pending.slice(candidate.length)))))
      return 'pending';
    return 'unknown';
  }

  push(delta: string): string {
    if (this.reader) {
      const value = this.reader.push(delta);
      this.planning = this.reader.planning;
      this.bodyStarted = this.reader.bodyStarted;
      return value;
    }
    if (this.phase === 'closed') return this.narrative;
    this.pending += delta;
    const hidden = (this.tags.hidden ?? []).map(tag => `<${tag}>`);
    while (true) {
      if (this.phase === 'planning-open' || this.phase === 'body-open') {
        this.pending = this.pending.trimStart();
        // Display-only: a direct body or an empty planning block can be previewed;
        // final acceptance still belongs exclusively to parseStoryEnvelope.
        const possible: readonly string[] = this.phase === 'planning-open' ? [...this.tags.planning, ...this.tags.body] : this.tags.body;
        const openings = [...possible.map(tag => `<${tag}>`), ...hidden];
        if (openings.some(opening => this.pending.length < opening.length && opening.startsWith(this.pending))) break;
        const opening = openings.find(opening => this.pending.startsWith(opening));
        if (!opening) { this.phase = 'closed'; break; }
        this.pending = this.pending.slice(opening.length);
        if (hidden.includes(opening)) {
          this.afterPreamble = this.phase;
          this.phase = 'preamble';
          this.preambleTag = opening.slice(1, -1);
          continue;
        }
        this.phase = this.tags.planning.some(tag => opening === `<${tag}>`) ? 'planning' : 'body';
        if (this.phase === 'planning') this.planningTag = opening.slice(1, -1);
        if (this.phase === 'body') {
          this.bodyTag = opening.slice(1, -1);
          this.bodyStarted = true;
        }
      }
      if (this.phase === 'preamble') {
        const closing = `</${this.preambleTag}>`;
        const end = this.pending.indexOf(closing);
        if (end < 0) { this.pending = this.pending.slice(-closing.length); break; }
        this.pending = this.pending.slice(end + closing.length);
        this.phase = this.afterPreamble;
        continue;
      }
      const boundary = this.pending.indexOf('<');
      const text = boundary < 0 ? this.pending : this.pending.slice(0, boundary);
      if (this.phase === 'planning') this.planning += text;
      else this.narrative += text;
      this.pending = boundary < 0 ? '' : this.pending.slice(boundary);
      if (boundary < 0) break;
      if (this.phase === 'body') {
        const closing = `</${this.bodyTag}>`;
        if (closing.startsWith(this.pending)) break;
        if (this.pending.startsWith(closing)) { this.phase = 'closed'; break; }
        if (hidden.some(opening => opening.startsWith(this.pending) && opening !== this.pending)) break;
        const metadata = hidden.find(opening => this.pending.startsWith(opening));
        if (metadata) {
          this.pending = this.pending.slice(metadata.length);
          this.afterPreamble = 'body';
          this.phase = 'preamble';
          this.preambleTag = metadata.slice(1, -1);
          continue;
        }
        const inline = this.inlineTag();
        if (inline === 'pending') break;
        if (inline === 'consumed') continue;
        this.phase = 'closed';
        break;
      }
      const closing = `</${this.planningTag}>`;
      if (closing.startsWith(this.pending)) break;
      if (!this.pending.startsWith(closing)) { this.phase = 'closed'; break; }
      this.pending = this.pending.slice(closing.length);
      this.phase = 'body-open';
    }
    if (this.phase === 'closed') this.pending = '';
    return this.narrative;
  }
}
