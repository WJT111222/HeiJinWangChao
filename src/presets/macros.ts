const maxDepth = 64;
type MacroName = 'addvar' | 'newline' | 'setvar' | 'getvar' | 'random' | 'user' | 'char' | 'trim' | 'lastusermessage';
type Template = Array<string | { name: MacroName; args: Template[] }>;
const arity = { addvar: 2, newline: 0, setvar: 2, getvar: 1, random: undefined, user: 0, char: 0, trim: 0, lastusermessage: 0 };

/** Static template shared by the writing witness and the renderer. Values from the game are never reparsed. */
export function parsePresetTemplate(source: string, unknown?: Set<string>, mj = false): Template {
  let pos = 0;
  function read(stopAtArgument: boolean, depth: number): Template {
    if (depth > maxDepth) throw new Error('预设宏嵌套过深');
    const parts: Template = [];
    let literal = '';
    while (pos < source.length) {
      if (stopAtArgument && (source.startsWith('::', pos) || source.startsWith('}}', pos))) break;
      if (source[pos] === '\\' && '{}:\\'.includes(source[pos + 1] ?? ' ')) {
        literal += source[pos + 1];
        pos += 2;
        continue;
      }
      if (!source.startsWith('{{', pos)) {
        literal += source[pos++];
        continue;
      }
      const start = pos;
      const head = /^\{\{\s*(\/\/|[\w-]+)\s*/.exec(source.slice(pos));
      const key = head?.[1].toLowerCase();
      if (!head || !key || !Object.hasOwn(arity, key) || (!mj && (key === 'addvar' || key === 'newline'))) {
        const comment = key === '//';
        let level = 1;
        pos += 2;
        while (level && pos < source.length) {
          if (source[pos] === '\\') pos += 2;
          else if (source.startsWith('{{', pos)) {
            level++;
            if (comment && depth + level - 1 > maxDepth) throw new Error('预设宏嵌套过深');
            pos += 2;
          } else if (source.startsWith('}}', pos)) {
            level--;
            pos += 2;
          } else pos++;
        }
        if (comment) {
          if (level) throw new Error('预设宏未闭合或参数无效：//');
        } else {
          unknown?.add(head?.[1] ?? '(未知语法)');
          const example = source.slice(start, pos);
          // A format example may itself contain a character or player placeholder.
          // Keep its braces and prose, without evaluating other directives inside it.
          let offset = 0;
          if (mj) for (const match of example.matchAll(/\{\{\s*(char|user)\s*\}\}/gi)) {
            literal += example.slice(offset, match.index);
            if (literal) parts.push(literal);
            literal = '';
            parts.push({ name: match[1].toLowerCase() as 'char' | 'user', args: [] });
            offset = match.index + match[0].length;
          }
          literal += example.slice(offset);
        }
        continue;
      }
      const name = key as MacroName;
      pos += head[0].length;
      const args: Template[] = [];
      if (name === 'random' && !source.startsWith('::', pos) && !source.startsWith('}}', pos)) {
        if (source[pos] === ':') pos++;
        args.push(read(true, depth + 1));
      }
      while (source.startsWith('::', pos)) {
        pos += 2;
        args.push(read(true, depth + 1));
      }
      if (!source.startsWith('}}', pos)) throw new Error('预设宏未闭合或参数无效：' + name);
      pos += 2;
      if (arity[name] !== undefined && args.length !== arity[name]) throw new Error('预设宏参数无效：' + name);
      if (mj && name === 'trim') {
        // Trim only adjacent source line breaks. Player and variable values are opaque.
        literal = literal.replace(/[\r\n]+$/, '');
        while (source[pos] === '\r' || source[pos] === '\n') pos++;
      }
      if (literal) parts.push(literal);
      literal = '';
      parts.push({ name, args });
    }
    if (literal) parts.push(literal);
    return parts;
  }
  return read(false, 0);
}

function randomChoices(text: string) {
  const choices: string[] = [];
  let start = 0;
  for (const comma of text.matchAll(/,/g)) {
    if (text[comma.index - 1] === '\\') continue;
    choices.push(text.slice(start, comma.index).replace(/\\,/g, ','));
    start = comma.index + 1;
  }
  choices.push(text.slice(start).replace(/\\,/g, ','));
  return choices;
}

/** Each assembly owns its variable table and evaluates random choices exactly once in source order. */
export function presetMacros(user: string, char: string, random: () => number = Math.random, lastUserMessage = '', mj = false) {
  const vars = new Map<string, string>(), unknown = new Set<string>();
  function render(parts: Template): string {
    return parts.map(part => {
      if (typeof part === 'string') return part;
      const args = part.args.map(render);
      switch (part.name) {
        case 'newline': return '\n';
        case 'addvar': {
          const key = args[0].trim();
          vars.set(key, (vars.get(key) ?? '') + args[1]);
          return '';
        }
        case 'setvar': vars.set(args[0].trim(), args[1]); return '';
        case 'getvar': return vars.get(args[0].trim()) ?? '';
        case 'user': return user;
        case 'char': return char;
        case 'trim': return '';
        case 'lastusermessage': return lastUserMessage;
        case 'random': {
          const values = args.length === 1 ? randomChoices(args[0]) : args;
          return values.length ? values[Math.floor(random() * values.length)].trim() : '';
        }
      }
    }).join('');
  }
  return { expand: (source: string) => render(parsePresetTemplate(source, unknown, mj)), unknown };
}
