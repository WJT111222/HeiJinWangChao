import { systemFlags } from './rules';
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

/** Keep the saved model candidate intact. Manual stock that already filled this turn's shelf
 * supersedes only an earlier automatic restock when replaying that candidate.
 */
export function effectiveShopDraft(state: GameState, draft: TurnDraft): TurnDraft {
  const variables = draft.variables;
  const system = state.system;
  if (!system || !variables?.result.commands.some(command => command.type === 'RestockSystemShop')
    || systemFlags(system, state.worldClock).needsStock || !system.records.some(record =>
      record.kind === 'restocked' && record.operationId && record.afterTurnNumber === state.turnNumber && record.at === system.shop.lastStockAt)) return draft;
  const result = variables.result;
  const previous = result.settlement?.skipped ?? [];
  const skipped = [...previous];
  const commands = result.commands.filter((command, index) => {
    if (command.type !== 'RestockSystemShop') return true;
    const source = /^text-v1:s\d+:c(\d+)$/.exec(command.commandId);
    let original = source ? Number(source[1]) - 1 : index;
    for (const prior of previous) if (prior.commandIndex <= original) original++;
    skipped.push({ commandIndex: original, groupIndex: original, group: 'variables', category: 'state', reason: 'manual_restock' });
    return false;
  });
  const settlement = { ...result.settlement, accepted: commands.filter(command => command.commandId.startsWith('text-v1:')).length,
    skipped: skipped.sort((a, b) => a.commandIndex - b.commandIndex) };
  return { ...draft, variables: { ...variables, result: { ...result, commands, settlement } } };
}
