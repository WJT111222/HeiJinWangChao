const transforms = new Map<string, (text: string) => string>();

export function setPresetResponseTransform(id: string, transform?: (text: string) => string) {
  if (transform) transforms.set(id, transform);
  else transforms.delete(id);
}

export function presetResponseText(id: string, text: string) {
  return transforms.get(id)?.(text) ?? text;
}
