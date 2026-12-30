import original from './manifest.json';
import latest from './manifest-091-3.json';

export const corridorIds = [original.id, latest.id];
export function isCorridor(id?: string) {
  return id !== undefined && corridorIds.includes(id);
}
