export const memorySseMarkers = {
  key: 'mock-summary-secret',
  signature: 'synthetic-provider-proof',
  signatureDelta: 'synthetic-provider-proof-delta',
  redacted: 'synthetic-encrypted-thought',
  gemini: 'synthetic-gemini-proof',
  other: 'synthetic-hidden-reasoning',
  authorization: 'synthetic-header-value',
  cookie: 'synthetic-cookie-value',
  context: 'synthetic-private-context',
};
export const memorySseText = '合成的公开记忆正文';
export const memorySseThought = '合成的公开思考';
export const memorySseFrame = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n';
const markers = memorySseMarkers;
export const memoryClaudeThinking = memorySseFrame({
  type: 'content_block_start', content_block: {
    type: 'thinking', signature: markers.signature, thinking: memorySseThought,
  },
});
export const memoryClaudeText = memorySseFrame({
  type: 'content_block_delta', delta: { type: 'text_delta', text: memorySseText },
});
export const memoryClaudeStop = memorySseFrame({ type: 'message_stop' });
export const memoryClaudePrivateFrames = memorySseFrame({
  type: 'content_block_delta', delta: { type: 'signature_delta', signature: markers.signatureDelta },
}) + memorySseFrame({
  type: 'content_block_start', content_block: { type: 'redacted_thinking', data: markers.redacted },
}) + memorySseFrame({
  type: 'provider_extension', nested: [{ authorization: markers.authorization, cookie: markers.cookie, privateContext: markers.context }],
  api_key: markers.key,
});
