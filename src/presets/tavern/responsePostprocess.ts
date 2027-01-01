import { isCorridor } from '../corridor/versions';
import { corridorResponse } from '../corridor/response';
import { xiajinId } from '../xiajinLiangyuan/config';
import { xiajinResponse } from '../xiajinLiangyuan/response';

const transforms = new Map<string, (text: string) => string>();

export function setPresetResponseTransform(id: string, transform?: (text: string) => string) {
  if (transform) transforms.set(id, transform);
  else transforms.delete(id);
}

export function presetResponseText(id: string, text: string, actionOptions?: boolean) {
  const transformed = transforms.get(id)?.(text);
  if (transformed !== undefined) return transformed;
  if (id === xiajinId) return xiajinResponse(text, actionOptions);
  return isCorridor(id) ? corridorResponse(text, actionOptions) : text;
}
