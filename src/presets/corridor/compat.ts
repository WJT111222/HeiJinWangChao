import { z } from 'zod';
import { corridorButton, corridorScript } from './config';
import legacy from './manifest.json';

const exportShape = z.looseObject({
  prompts: z.array(z.looseObject({ identifier: z.string() })),
  prompt_order: z.array(z.looseObject({ character_id: z.number(), order: z.array(z.looseObject({ identifier: z.string() })) })),
  extensions: z.looseObject({
    tavern_helper: z.looseObject({
      scripts: z.array(z.looseObject({ id: z.string(), content: z.string() })),
    }),
  }),
});

/** Keep the download intact. The game uses its own implementation of the observed controls. */
export function adaptCorridorPreset(raw: string, presetId: string) {
  const data = exportShape.parse(JSON.parse(raw));
  // 086 的历史注册摘要依赖 order 在 character_id 之前，保留其余扩展字段。
  if (presetId === legacy.id) {
    data.prompt_order = data.prompt_order.map(({ order, ...fields }) => ({ order, ...fields }));
  }
  const { order } = data.prompt_order.find(table => table.character_id === 100001)!;
  const listed = new Set(order.map(row => row.identifier));
  for (const entry of data.prompts) {
    if (!listed.has(entry.identifier)) order.push({ identifier: entry.identifier, enabled: false });
  }
  const script = data.extensions.tavern_helper.scripts.find(item => item.id === corridorScript)!;
  script.content = `eventOn(getButtonEvent(${JSON.stringify(corridorButton)}), () => openCreationCorridor());`;
  return JSON.stringify(data);
}
