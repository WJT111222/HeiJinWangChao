import type { GameState } from '../state';
import type { ImportantItem } from './schema';

export function equippedItemIds({ currentWear: wear }: GameState['protagonist']) {
  return new Set([wear.topItemId, wear.bottomItemId, wear.shoesItemId,
    wear.primaryWeaponItemId, wear.secondaryWeaponItemId, ...wear.accessoryItemIds].filter(Boolean));
}

export function releaseItemOwnership(item: ImportantItem) {
  delete item.ownerRef;
}
