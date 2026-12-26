import { z } from 'zod';
import type { AiErrorCode } from './errors';

export const VertexConfigSchema = z.strictObject({
  auth: z.enum(['oauth', 'apiKey']),
  projectId: z.string().trim(),
  location: z.string().trim().toLowerCase(),
});
export type VertexConfig = z.infer<typeof VertexConfigSchema>;
export const defaultVertex: VertexConfig = { auth: 'oauth', projectId: '', location: 'global' };
export const vertexRoot = 'https://aiplatform.googleapis.com/v1';

export function vertexConfigIssue(vertex?: VertexConfig) {
  if (!vertex) return 'vertex_invalid';
  if (vertex.auth === 'apiKey') return;
  if (vertex.auth !== 'oauth') return 'vertex_invalid';
  if (!/^[a-z0-9][a-z0-9.:-]*$/i.test(vertex.projectId.trim())) return 'vertex_project';
  // The location becomes part of the Google hostname. Never accept URL components here.
  if (!/^[a-z0-9-]+$/i.test(vertex.location.trim())) return 'vertex_location';
}

export function vertexConfigValid(vertex?: VertexConfig): vertex is VertexConfig {
  return vertexConfigIssue(vertex) === undefined;
}

// https://github.com/googleapis/js-genai/blob/main/src/_api_client.ts
// Express uses the global host and omits both the project and the location.
export function vertexBaseUrl(vertex?: VertexConfig) {
  if (!vertexConfigValid(vertex) || vertex.auth === 'apiKey') return vertexRoot;
  const location = vertex.location.trim().toLowerCase();
  const host = location === 'global' ? 'aiplatform.googleapis.com'
    : location === 'us' || location === 'eu' ? `aiplatform.${location}.rep.googleapis.com`
    : `${location}-aiplatform.googleapis.com`;
  return `https://${host}/v1/projects/${encodeURIComponent(vertex.projectId.trim())}/locations/${location}`;
}

// Native v1 GenerateContent routes, relative to the configured project and region.
// https://github.com/googleapis/googleapis/blob/master/google/cloud/aiplatform/v1/prediction_service.proto
export function vertexModelPath(model: string, vertex?: VertexConfig) {
  // Google also returns fully qualified resource names. The configured channel owns the scope.
  if (vertex?.auth === 'oauth') {
    const prefix = `projects/${vertex.projectId}/locations/${vertex.location}/`;
    if (model.startsWith(prefix)) model = model.slice(prefix.length);
  }
  const endpoint = /^endpoints\/([^/]+)$/.exec(model);
  if (endpoint) return `endpoints/${encodeURIComponent(endpoint[1])}`;
  const publisher = /^publishers\/([a-zA-Z0-9_-]+)\/models\/([^/]+)$/.exec(model);
  const id = publisher?.[2] ?? model.replace(/^models\//, '');
  return `publishers/${publisher?.[1] ?? 'google'}/models/${encodeURIComponent(id)}`;
}

// A terminal Vertex candidate can report a provider failure even on HTTP 200.
export function vertexFinishFailure(reason: unknown) {
  switch (reason) {
    case 'MODEL_ARMOR':
      return 'content_filter';
    case 'MALFORMED_FUNCTION_CALL':
    case 'UNEXPECTED_TOOL_CALL':
    case 'TOO_MANY_TOOL_CALLS':
    case 'MALFORMED_RESPONSE':
      return 'invalid_output';
  }
}

// REST error envelopes and SSE error events carry the same google.rpc.Status fields.
// Use structured identifiers only. Provider messages can echo user input.
export function vertexErrorCode(payload: unknown): AiErrorCode | undefined {
  if (!payload || typeof payload !== 'object') return;
  const error = 'error' in payload ? payload.error : payload;
  if (!error || typeof error !== 'object') return;
  const status = 'status' in error ? error.status : undefined;
  const code = 'code' in error ? error.code : undefined;
  if (code === 401 || code === 403 || status === 'UNAUTHENTICATED' || status === 'PERMISSION_DENIED') return 'authorization';
  if (code === 404 || status === 'NOT_FOUND') return 'not_found';
  if (code === 429 || status === 'RESOURCE_EXHAUSTED') return 'rate_limit';
  if (code === 408 || code === 504 || status === 'DEADLINE_EXCEEDED') return 'timeout';
  if (status === 'UNAVAILABLE' || status === 'INTERNAL' || (typeof code === 'number' && code >= 500)) return 'server';
  if ('details' in error && Array.isArray(error.details) && error.details.some(detail =>
    typeof detail?.reason === 'string' && detail.reason.startsWith('API_KEY_'))) return 'authorization';
}
