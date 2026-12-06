import { AiClient } from '../../services/ai/client';
import { readAiConfig, modelIdSchema } from '../../services/ai/configuration';
import { CredentialVault } from '../../services/ai/credentials';
import { cappedSnapshot, channelSnapshot, resolveModelRoute } from '../../services/ai/snapshot';
import type { AiMessage } from '../../services/ai/protocols';

/** The preset's same-source secondary call uses the game's selected channel and credential vault. */
export async function huluSecondaryRequest(
  target: { model?: unknown; channelId?: unknown }, messages: unknown, options: { maxTokens?: unknown }, signal?: AbortSignal,
): Promise<Response> {
  try {
    const config = readAiConfig(localStorage);
    const vault = new CredentialVault(sessionStorage, localStorage);
    const route = resolveModelRoute(config, 'story');
    const channel = typeof target.channelId === 'string'
      ? config.channels.find(item => item.id === target.channelId) : route.channel;
    if (!channel) throw new Error('副请求渠道不存在');
    const model = modelIdSchema.parse(target.model || route.model);
    const list = Array.isArray(messages) ? messages : [];
    const input: AiMessage[] = list.map(item => {
      if (!item || typeof item !== 'object') throw new Error('副请求消息无效');
      const row = item as Record<string, unknown>;
      if (!['system', 'user', 'assistant'].includes(String(row.role)) || typeof row.content !== 'string')
        throw new Error('副请求消息无效');
      return { role: row.role as AiMessage['role'], content: row.content };
    });
    const initial = channelSnapshot(channel, vault, model, 'story');
    const max = Number(options.maxTokens);
    const snapshot = Number.isSafeInteger(max) && max > 0 && initial.channel.compatibility.maxOutputTokens
      ? cappedSnapshot(initial, max) : initial;
    const result = await new AiClient().generate(snapshot, input, {
      signal, stream: false, singleTransport: true, recordInspection: false,
    });
    return Response.json({ choices: [{ message: { role: 'assistant', content: result.text }, finish_reason: 'stop' }] });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.name : 'Error' }, { status: 502 });
  }
}
