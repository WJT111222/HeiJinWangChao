import { observedToolString } from './spreset/toolObservation';

export type LiteraryProgress = (delta: string, replace?: boolean) => void;

/** Preview only. Tool fragments and companion text remain separate from the final delivery. */
export class LiteraryPreview {
  private shown = '';

  constructor(private field: string, private onProgress: LiteraryProgress) {}

  update(text: string, args?: string) {
    const source = (args && observedToolString(args, this.field)) || text;
    const start = source.trimStart();
    let prefix = source;
    if (start.length <= 6 && '<think'.startsWith(start.toLowerCase())) prefix = '';
    else if (/^<think[\s>]/iu.test(start)) {
      const close = /<\/think>\s*/iu.exec(start);
      prefix = close ? start.slice(close.index + close[0].length) : '';
    }
    if (prefix === this.shown) return;
    const replace = !prefix.startsWith(this.shown);
    const delta = replace ? prefix : prefix.slice(this.shown.length);
    this.shown = prefix;
    this.onProgress(delta, replace);
  }
}
