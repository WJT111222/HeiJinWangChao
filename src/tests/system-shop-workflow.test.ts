import { incidentFromLog, previewIncidents } from '../services/feedback/incidents';
import { FeedbackCorrelation } from '../services/feedback/report';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { systemPoints } from '../domain/systemFlow/rules';
import type { SystemProduct } from '../domain/systemFlow/schema';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { stageResponses } from '../services/ai/stageResponses';
import { SaveRepository } from '../services/storage/saveRepository';
import { runtimeLogEvent, runtimeLogResponseId } from '../ui/game/runtimeLog';
import { defaultSettings } from '../ui/settings/model';
import { StageGuard } from '../workflows/stageGuard';
import { composeSystemShop, convertSystemAttention, redeemSystemShop, refreshSystemShop } from '../workflows/systemShop';
import { purchase } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldState } from './fixtures/world';

const item: SystemProduct = {
  id: 'notebook', name: '口袋本', description: '记事用', price: 10,
  delivery: { kind: 'item', name: '口袋本', quantity: 1 },
};
const channel = { ...newChannel(), defaultModel: 'mock' };
const config = defaultAiConfig();
config.channels.push(channel);
config.routes.story = { channelId: channel.id, modelId: 'mock' };
const vault = new CredentialVault({ getItem: () => 'fixture-token', setItem() {}, removeItem() {} },
  { getItem: () => null, setItem() {}, removeItem() {} });
const settings = defaultSettings();
let repo: SaveRepository;
let factory: IDBFactory;

beforeEach(async () => {
  factory = new IDBFactory();
  repo = await SaveRepository.open('system-shop', factory);
  const state = worldState();
  state.system = initializeSystem(createSystemConfig('faction'));
  state.system.shop.products = [item];
  await repo.create(state);
});
afterEach(() => { repo.close(); stageResponses.clear(); vi.unstubAllGlobals(); });

async function input() {
  const live = await repo.loadGame('save-a');
  return { ...live, instance: live.instance ?? null, config, vault, settings };
}
function reply(text: string) {
  return vi.fn<typeof fetch>().mockImplementation(async () =>
    Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }));
}
async function turn(action = '') {
  const live = await input();
  if (live.draft && action) await repo.bindTurnAction(live.draft, action, true, true);
  const draft = await completeDraft(repo, { variables: await elapsedVariables(repo, '过一分钟', 60) });
  return repo.commitTurn(submission(draft, ''));
}

it('shares V2 assembly with the single paid request, keeps usable fenced products and rejects a stale shopping tab before dispatch', async () => {
  const original = await input();
  const product = { ...item, id: 'new', name: '新口袋本' };
  const send = reply('进货清单：\n```json\n' + JSON.stringify({ products: [{ bad: true }, product, product] }) + '\n```\n已备齐。');
  const updated = await refreshSystemShop(repo, new StageGuard(), original, new AiClient(send));
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(send.mock.calls[0][1]?.body)).messages).toEqual((await composeSystemShop(original.state)).messages);
  expect(updated.state.system!.shop).toEqual({ products: [product], lastStockAt: original.state.worldClock });
  expect(updated.state.worldClock).toEqual(original.state.worldClock);
  expect(updated.state.revision).toBe(original.state.revision);
  expect(updated.state.system!.records.map(row => row.kind)).toEqual(['restocked']);
  await expect(refreshSystemShop(repo, new StageGuard(), original, new AiClient(send))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(await composeSystemShop(worldState())).toEqual({ messages: [], modules: [] });
});

it('rejects an existing draft based on an older save revision before charging for refresh', async () => {
  await completeDraft(repo);
  await repo.save('save-a', 0, 'advance-save', [purchase()]);
  const stale = await input();
  expect(stale.state.revision).toBeGreaterThan(stale.draft!.baseSaveRevision);
  const send = reply(JSON.stringify([item]));
  await expect(refreshSystemShop(repo, new StageGuard(), stale, new AiClient(send))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(send).not.toHaveBeenCalled();
  expect((await input()).state.system).toEqual(stale.state.system);
});

it.each([['非 JSON 的真实回包', 'json'], ['{"products":[{"name":"字段不齐"}]}', 'products']])(
  'leaves the shelf untouched and links the original failed reply for %s', async (text, step) => {
    const before = await input();
    const send = reply(text);
    const error = await refreshSystemShop(repo, new StageGuard(), before, new AiClient(send)).catch(e => e);
    expect(error).toMatchObject({ code: 'invalid_output' });
    expect(readFailureDiagnostic(error)).toMatchObject({ systemShopStep: step, parseInputChars: text.length });
    const row = runtimeLogEvent(1, 'system-shop-refresh', 'failed', error, { saveRef: 'save-a', turnRef: 'open' });
    new FeedbackCorrelation().record(row, before.state.saveId, before.draft?.turnId, error);
    expect(previewIncidents([incidentFromLog(row)!]).attachments).toEqual([{ errorRef: 1, content: text }]);
    const raw = stageResponses.getSnapshot().find(record => record.id === runtimeLogResponseId(row));
    expect(raw).toMatchObject({ status: 'failed', text, stage: 'system-shop-refresh', wireState: 'complete' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await repo.loadGame('save-a')).toMatchObject({ state: before.state });
  });

it('does not send a second paid POST after an ambiguous transport failure', async () => {
  const before = await input();
  vi.stubGlobal('localStorage', { getItem: () => null });
  const send = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
  const client = new AiClient(send);
  const generate = client.generate.bind(client);
  vi.spyOn(client, 'generate').mockImplementation((...args) => {
    // The browser's automatic relay would normally replay this ambiguous direct POST.
    vi.stubGlobal('window', { location: new URL('https://preview.example.org/') });
    return generate(...args);
  });
  await expect(refreshSystemShop(repo, new StageGuard(), before, client)).rejects.toMatchObject({ code: 'network' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1]?.method).toBe('POST');
  expect((await input()).state.system).toEqual(before.state.system);
});

it('tags a purchase made after the selected Story so the next generated Story can see it', async () => {
  await turn();
  const live = await input();
  await repo.bindTurnAction(live.draft!, '去街角', true, true);
  const ready = await completeDraft(repo, { variables: await elapsedVariables(repo, '过一分钟', 60) });
  const bought = await redeemSystemShop(repo, new StageGuard(), await input(), item.id);
  const receipt = bought.state.system!.records.at(-1)!;
  expect(receipt).toMatchObject({ kind: 'redeemed', afterStoryTurnId: ready.turnId, afterTurnNumber: live.state.turnNumber });
  const next = await repo.commitTurn(submission(bought.draft!, ''));
  expect(next.state.journal.at(-1)!.turnId).toBe(receipt.afterStoryTurnId);
  expect(next.state.system!.records).toEqual(bought.state.system!.records);
});

it('undo restores the shelf, points and receipts at the preceding turn boundary, including purchases made before that turn', async () => {
  await turn();
  const beforePurchase = await input();
  const first = await redeemSystemShop(repo, new StageGuard(), beforePurchase, item.id);
  expect(systemPoints(first.state.system!).value).toBe(20);
  expect(first.draft?.draftRevision).toBe(beforePurchase.draft!.draftRevision + 1);
  expect(first.state.system!.records).toHaveLength(1);
  expect(Object.values(first.state.items).filter(i => i.name === item.name)).toHaveLength(1);
  await expect(redeemSystemShop(repo, new StageGuard(), beforePurchase, item.id)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await turn('去街口');
  const again = await redeemSystemShop(repo, new StageGuard(), await input(), item.id);
  expect(systemPoints(again.state.system!).value).toBe(10);
  const stocked = await refreshSystemShop(repo, new StageGuard(), await input(), new AiClient(reply(JSON.stringify([{ ...item, id: 'other' }]))));
  repo.close();
  repo = await SaveRepository.open('system-shop', factory);
  expect((await input()).state.system).toEqual(stocked.state.system);
  const undo = await repo.undoTurn({saveId: 'save-a', expectedRevision: stocked.state.revision, expectedDraft: stocked.draft, operationId: 'undo-system'});
  expect(undo.state.system).toEqual(first.state.system);
  expect(undo.state.items).toEqual(first.state.items);
  expect(undo.state.economy).toEqual(first.state.economy);
});

it('exchanges clown attention without a model call and restores the pre-turn balance on undo', async () => {
  const previous = await input();
  const clown = await SaveRepository.open('clown-shop', factory);
  try {
    const state = worldState();
    state.system = initializeSystem(createSystemConfig('clown'));
    state.system.stats.find(stat => stat.id === 'attention')!.value = 82;
    await clown.create(state);
    await clown.commitTurn(submission(await completeDraft(clown), ''));
    const before = await clown.loadGame(state.saveId);
    await clown.bindTurnAction(before.draft!, '在街口等待', true, true);
    const draft = await completeDraft(clown, { variables: await elapsedVariables(clown, '等待', 60) });
    await clown.commitTurn(submission(draft, ''));

    const opening = await clown.loadGame(state.saveId);
    const converted = await convertSystemAttention(clown, new StageGuard(), opening);
    expect(converted.state.system!.stats.find(stat => stat.id === 'attention')!.value).toBe(2);
    expect(systemPoints(converted.state.system!).value).toBe(38);
    expect(converted.state.system!.records).toMatchObject([{ kind: 'stat', source: 'conversion', operationId: expect.any(String) }]);
    expect(converted.state.worldClock).toBe(opening.state.worldClock);
    await expect(convertSystemAttention(clown, new StageGuard(), opening)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    expect((await clown.load(state.saveId)).system).toEqual(converted.state.system);

    const undone = await clown.undoTurn({ saveId: state.saveId, expectedRevision: converted.state.revision,
      expectedDraft: converted.draft, operationId: 'undo-clown-conversion' });
    expect(undone.state.system).toEqual(before.state.system);
    expect((await input()).state).toEqual(previous.state);
  } finally {
    clown.close();
  }
});
