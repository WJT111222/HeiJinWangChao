import type { SystemConfig } from './schema';

export const customStatIds = ['custom-1', 'custom-2'] as const;
export function newCustomStat(id: typeof customStatIds[number]): SystemConfig['stats'][number] {
  return { id, name: '自定义数值 ' + (customStatIds.indexOf(id) + 1), min: 0, max: 100, value: 0 };
}
