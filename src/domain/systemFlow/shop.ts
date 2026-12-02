import { requireData } from '../common';
import type { GameState } from '../state';
import type { TurnDraft } from '../drafts';
import type { SystemProduct } from './schema';

export interface ShopView { state: GameState; draft?: TurnDraft; instance?: string | null }
export function systemShopBasis({ state, draft, instance }: ShopView) {
  return { saveId: state.saveId, revision: state.revision, management: state.npcManagementRevision ?? 0,
    instance: instance ?? null, turnId: draft?.turnId, draftRevision: draft?.draftRevision };
}
export type SystemShopBasis = ReturnType<typeof systemShopBasis>;
export type SystemShopAction =
  | { kind: 'redeem'; productId: string }
  | { kind: 'restock'; products: SystemProduct[] }
  | { kind: 'convertAttention' };

export function checkShopView(live: ShopView, basedOn: SystemShopBasis) {
  const current = systemShopBasis(live);
  requireData(current.instance === basedOn.instance && current.revision === basedOn.revision && current.management === basedOn.management
    && current.turnId === basedOn.turnId && current.draftRevision === basedOn.draftRevision,
  'DRAFT_CONFLICT', '商城或当前回合已变化，请重新打开系统面板。');
  requireData(live.state.system, 'SYSTEM_UNBOUND', '当前存档未绑定系统。');
  return live.state.system;
}
