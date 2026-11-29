import { DataError } from './common';

export const entityDependencyReasons = {
  isolated_reference: '命令引用了已隔离的实体',
  isolated_identity: '命令使用了已隔离实体的 ID',
  isolated_actor_permission: '候选隔离后，原有参与者或任务交接失去权限',
  ambiguous_scene_location: '多条仍有效的人物命令可能造成地点冲突',
  unattributed_scene_location: '地点冲突无法定位到人物候选命令',
} as const;

export type EntityDependencyReason = keyof typeof entityDependencyReasons;

export function isEntityDependencyReason(value: unknown): value is EntityDependencyReason {
  return typeof value === 'string' && Object.hasOwn(entityDependencyReasons, value);
}

export class EntityDependencyError extends DataError {
  constructor(readonly reason: EntityDependencyReason, readonly commandIndex?: number) {
    super('ENTITY_DEPENDENCY', entityDependencyReasons[reason]);
  }
}
