// Escape literal opening braces in player-authored data so native
// prompt-template validation never mistakes text for a template variable.
// JSON.parse recovers the exact text, including existing backslashes.
const quoteBraces = (json: string) => json.replaceAll('{{', '\\u007b\\u007b');

const quotedContextFields = new Set([
  'PURE_LOVE_CONTEXT', 'PROTAGONIST_TALENT', 'CITY_WORLDVIEW', 'CITY_PLAN', 'PHONE_CHAT', 'PHONE_STORY', 'PHONE_INBOX', 'PHONE_MOMENTS', 'PLAYER_MOMENTS',
]);

function wireJson(context: Record<string, unknown>, actionMarkers?: RegExp) {
  const json = JSON.stringify(context);
  if (
    !json.includes('{{') ||
    (!actionMarkers && !Object.keys(context).some(key => quotedContextFields.has(key) || key === 'ENTITY_CANDIDATE'))
  )
    return json;

  const fields: string[] = [];
  for (const [key, value] of Object.entries(context)) {
    let field = JSON.stringify(value);
    if (field === undefined) continue;
    if (key === 'PLAYER_ACTION' && actionMarkers && typeof value === 'string') {
      // Match before JSON encoding, so tabs and line breaks still count as whitespace.
      for (const marker of new Set(value.match(actionMarkers))) {
        const encoded = JSON.stringify(marker).slice(1, -1);
        field = field.replaceAll(encoded, () => quoteBraces(encoded));
      }
    } else if (quotedContextFields.has(key)) {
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

export function contextMessage(context: Record<string, unknown>, tag = 'GAME_CONTEXT', actionMarkers?: RegExp) {
  // 容器作为 user 数据，转义尖括号避免角色卡通过闭合标签伪造容器。
  const json = wireJson(context, actionMarkers).replace(
    /[<>&]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `<${tag}>\n${json}\n</${tag}>`;
}

export const STABLE_CONTEXT_TAG = 'STABLE_GAME_CONTEXT';
const stableOpening = '<' + STABLE_CONTEXT_TAG + '>\n';
const stableClosing = '\n</' + STABLE_CONTEXT_TAG + '>';
export const isStableContextMessage = (content: string) => content.startsWith(stableOpening) && content.endsWith(stableClosing);

export function stableContextRange(content: string) {
  return isStableContextMessage(content)
    ? { jsonStart: stableOpening.length, jsonEnd: content.length - stableClosing.length }
    : undefined;
}
