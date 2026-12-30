import { isCorridor } from '../corridor/versions';
import { corridorResponse } from '../corridor/response';

const transforms = new Map<string, (text: string) => string>();

export function setPresetResponseTransform(id: string, transform?: (text: string) => string) {
  if (transform) transforms.set(id, transform);
  else transforms.delete(id);
}

export function presetResponseText(id: string, text: string, actionOptions?: boolean) {
  return transforms.get(id)?.(text) ?? (isCorridor(id) ? corridorResponse(text, actionOptions) : text);
}
