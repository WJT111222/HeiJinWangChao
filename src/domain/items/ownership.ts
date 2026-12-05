import type { GameState } from '../state';

export function equippedItemIds({ currentWear: wear }: GameState['protagonist']) {
  return new Set([wear.topItemId, wear.bottomItemId, wear.shoesItemId,
    wear.primaryWeaponItemId, wear.secondaryWeaponItemId, ...wear.accessoryItemIds].filter(Boolean));
}
