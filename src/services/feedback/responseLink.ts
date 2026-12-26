// Object identity only. Neither local request IDs nor the source text belong in logs or error details.
const links = new WeakMap<object, string>();
export function linkFailureResponse(failure: unknown, id: string) {
  if (failure && typeof failure === 'object' && !links.has(failure)) links.set(failure, id);
}

export function failureResponseId(failure: unknown) {
  if (failure && typeof failure === 'object') return links.get(failure);
}
