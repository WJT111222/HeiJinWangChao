import { explicitSystemDelivery } from '../domain/economy/commandContract';
import { economyForModel } from '../prompts/economyContext';
import { sha256Hex } from '../domain/worldbook/canonical';
import type { ModuleRecord } from '../prompts/composer';
import { promptManifest } from '../prompts/manifest';
import { promptOverride, promptOverrides } from '../prompts/overrides';
import { estimateTokens } from '../prompts/statistics';
import type { GameState } from '../domain/state';
import { readEffectivePrompt } from '../prompts/loader';
import type { AiMessage } from '../services/ai/protocols';
import { systemPriceRanges, SystemProductSchema, type SystemProduct } from '../domain/systemFlow/schema';
import { checkShopView, systemShopBasis, type ShopView } from '../domain/systemFlow/shop';
import { AiClient } from '../services/ai/client';
import { AiError } from '../services/ai/errors';
import type { FailureDiagnostic } from '../services/ai/failureDiagnostic';
import type { SaveRepository } from '../services/storage/saveRepository';
import { embeddedJson } from '../services/validation/embeddedJson';
import { AuxiliaryModelResponse, type AuxiliaryModelInput } from './auxiliaryModelResponse';
import type { StageGuard } from './stageGuard';

export { auxiliaryFailureResponse as systemShopFailureResponse } from './auxiliaryModelResponse';

/** Shared by the paid refresh and the read-only V2 assembly preview. */
export async function composeSystemShop(state: GameState): Promise<{ messages: AiMessage[]; modules: ModuleRecord[] }> {
  const system = state.system;
  if (!system) return { messages: [], modules: [] };
  const id = 'system_flow.shop_refresh';
  const resource = promptManifest.modules.find(module => module.id === id)!;
  const overrides = promptOverrides();
  const content = await readEffectivePrompt(id, overrides);
  const custom = promptOverride(id, overrides) !== undefined;
  const modules: ModuleRecord[] = [{
    id, version: resource.version, role: 'system', order: resource.defaultOrder,
    contentSha256: custom ? await sha256Hex(content) : resource.contentSha256,
    characters: Array.from(content).length, estimatedTokens: estimateTokens(content).estimatedTokens,
    ...(custom ? { customized: true } : {}),
  }];
  return { modules, messages: [
    { role: 'system', content },
    { role: 'user', content: JSON.stringify({
      name: system.name, personality: system.personality, restrictions: system.restrictions,
      at: state.openingTimePending ? null : state.worldClock,
      points: system.stats.find(stat => stat.id === 'points'), suggestedPrices: systemPriceRanges[system.templateId],
      rewardCaps: system.rewardCaps, currencies: economyForModel(state).currencies, currentProducts: system.shop.products.map(product => product.name),
      locationId: state.protagonist.locationId,
    }) },
  ] };
}

export function redeemSystemShop(repository: SaveRepository, guard: StageGuard, input: AuxiliaryModelInput, productId: string) {
  const basis = systemShopBasis(input);
  return guard.run(basis.saveId, async attempt => {
    attempt.saving();
    return repository.updateSystemShop(basis, { kind: 'redeem', productId }, crypto.randomUUID());
  });
}

export function convertSystemAttention(repository: SaveRepository, guard: StageGuard, input: ShopView) {
  const basis = systemShopBasis(input);
  return guard.run(basis.saveId, async attempt => {
    attempt.saving();
    return repository.updateSystemShop(basis, { kind: 'convertAttention' }, crypto.randomUUID());
  });
}

export async function refreshSystemShop(repository: SaveRepository, guard: StageGuard, input: AuxiliaryModelInput, client = new AiClient()) {
  const basis = systemShopBasis(input);
  const capture = new AuxiliaryModelResponse(input, 'system-shop-refresh');
  let step: FailureDiagnostic['systemShopStep'] = 'preparation';
  try {
    const updated = await guard.run(basis.saveId, async attempt => {
      const live = await repository.loadVariableSnapshot(basis.saveId);
      checkShopView(live, basis);
      attempt.check();
      const { messages, modules } = await composeSystemShop(live.state);
      attempt.check();
      step = 'request';
      const text = await capture.generate(client, messages, attempt.signal, modules);
      step = 'json';
      const products: SystemProduct[] = [];
      for (const value of embeddedJson(text, capture.jsonOptions())) {
        step = 'products';
        const rows = Array.isArray(value) ? value : 'products' in value && Array.isArray(value.products) ? value.products : [value];
        const ids = new Set<string>();
        for (const row of rows) {
          const product = SystemProductSchema.safeParse(row);
          if (product.success && explicitSystemDelivery(product.data.delivery) &&
            (product.data.delivery.kind === 'item' || Object.hasOwn(live.state.economy.currencies, product.data.delivery.currencyId!)) &&
            !ids.has(product.data.id)) {
            products.push(product.data);
            ids.add(product.data.id);
          }
        }
        if (products.length) break;
      }
      if (!products.length) throw new AiError('invalid_output');
      attempt.saving();
      step = 'save';
      return repository.updateSystemShop(basis, { kind: 'restock', products }, crypto.randomUUID());
    });
    capture.complete();
    return updated;
  } catch (error) {
    const failure = error instanceof Error ? error : new Error('系统商城刷新失败');
    capture.fail(failure, { systemShopStep: step }, ['json', 'products'].includes(step));
    throw failure;
  }
}
