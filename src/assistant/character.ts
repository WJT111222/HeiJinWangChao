/** The identity of a custom character survives edits. A recreated character has a new id. */
export interface CustomAssistant {
  id: string;
  revision: string;
  name: string;
  identity: string;
  persona: string;
  language: string;
  greeting: string;
  avatar?: Blob;
}

export function emptyAssistant(id: string = crypto.randomUUID()): CustomAssistant {
  return { id, revision: crypto.randomUUID(), name: '', identity: '', persona: '', language: '', greeting: '' };
}

export const officialAssistant = { name: '浮生', title: '万界叙事官' };

export function assistantName(custom?: CustomAssistant) {
  return custom ? custom.name.trim() || '自定义助手' : officialAssistant.name;
}
