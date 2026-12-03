// Phone messages are quoted game data. Escape literal opening braces on the wire so
// native prompt-template validation never mistakes a message for a template variable.
// JSON.parse recovers the exact text, including existing backslashes.
const quoteBraces = (json: string) => json.replaceAll('{{', '\\u007b\\u007b');

const quotedContextFields = new Set([
  'CITY_WORLDVIEW', 'CITY_PLAN', 'PHONE_CHAT', 'PHONE_STORY', 'PHONE_INBOX', 'PHONE_MOMENTS', 'PLAYER_MOMENTS',
]);

function wireJson(context: Record<string, unknown>) {
  const json = JSON.stringify(context);
  if (
    !json.includes('{{') ||
    !Object.keys(context).some(key => quotedContextFields.has(key) || key === 'ENTITY_CANDIDATE')
  )
    return json;

  const fields: string[] = [];
  for (const [key, value] of Object.entries(context)) {
    let field = JSON.stringify(value);
    if (field === undefined) continue;
    if (quotedContextFields.has(key)) {
      field = quoteBraces(field);
    } else if (key === 'ENTITY_CANDIDATE' && Array.isArray(value)) {
      field =
        '[' +
        value
          .map((command) =>
            command?.type === 'RecordPhoneMessage'
              ? quoteBraces(JSON.stringify(command))
              : JSON.stringify(command),
          )
          .join(',') +
        ']';
    }
    fields.push(JSON.stringify(key) + ':' + field);
  }
  return '{' + fields.join(',') + '}';
}

export function contextMessage(context: Record<string, unknown>, tag = 'GAME_CONTEXT') {
  // 容器作为 user 数据，转义尖括号避免角色卡通过闭合标签伪造容器。
  const json = wireJson(context).replace(
    /[<>&]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `<${tag}>\n${json}\n</${tag}>`;
}

export const STABLE_CONTEXT_TAG = 'STABLE_GAME_CONTEXT';
export const isStableContextMessage = (content: string) => content.startsWith('<' + STABLE_CONTEXT_TAG + '>\n');

export function stableContextRange(content: string) {
  const opening = '<' + STABLE_CONTEXT_TAG + '>\n';
  const closing = '\n</' + STABLE_CONTEXT_TAG + '>';
  const start = content.indexOf(opening);
  const end = start < 0 ? -1 : content.indexOf(closing, start + opening.length);
  return end < 0 ? undefined : { start, jsonStart: start + opening.length, jsonEnd: end, end: end + closing.length };
}
