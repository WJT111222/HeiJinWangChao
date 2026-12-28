import { editOpeningTimeZone, openingTimeZoneEditKind, requireOpeningZone, resetOpeningScene } from '../../domain/openingTimeZoneEdit';
import { validStoryOpeningWindow } from '../../domain/openingTime';
import { parseStoryGuide } from '../validation/storyGuide';
import { withoutDiaryData } from '../../domain/pureLove/diaryTask';
import { inspectionTransaction, persistDraft, workflowInspectionStore } from './updateInspection';
import { canRemoveListEntry, listRemoval, listRemovalBusyMessage, removeListEntry, type ListRemoval } from '../../domain/listRemoval';
import { convertAttention, redeemSystemProduct, restockSystemShop } from '../../domain/systemFlow/rules';
import { checkShopView, type SystemShopBasis, type SystemShopAction } from '../../domain/systemFlow/shop';
import { applySystemDelivery, fingerprint } from '../../domain/commands';
import { validatePendingChat } from '../../domain/phone';
import { storySourceHash } from '../worldbook/mainWorldview';
import { setNpcImportance } from '../../domain/npc/profiles';
import { HaremGenderPreferenceSchema } from '../../domain/harem/schema';
import { reconcilePendingHaremJoins } from '../../domain/harem/apply';
import { changeManualPartner } from '../../domain/pureLove/apply';
import { reconcilePendingPureLove } from '../../domain/pureLove/pending';
import type { PartnerRef } from '../../domain/pureLove/schema';
import { advanceSaveEpoch, newSaveControl, readControl, writeControl, controlInstance } from './turnUndo';
import { request, transaction } from './idb';
import { CountSchema, IdSchema, requireData } from '../../domain/common';
import { z } from 'zod';
import type { KnownChild } from '../../domain/pureLove/playerEdits';
import { preparePlayerVariableSave, variableRecord } from '../../domain/playerVariables';
import { GameStateSchema } from '../../domain/state';
import type { GameState } from '../../domain/state';
import { TurnDraftSchema } from '../../domain/drafts';
import type { TurnDraft } from '../../domain/drafts';
import { awaitingPlayerAction } from '../../domain/turnCommit';
import { reserveStageSession, withBrowserLock } from '../../workflows/stageGuard';
import { readState, workflowTimelineStores } from './saveReadOperations';
import { notifyImages, imageTimelineChange } from '../images/library';
import { readStoredState, replacedMessage } from './saveLifecycle';
import { sameValue } from './snapshotComparison';

export interface VariableSnapshot {
  state: GameState;
  draft?: TurnDraft;
  instance?: string;
  epoch?: string;
}

// Diary appends and automatic-writing preferences are independent of the editor's
// business state. Keep the whole draft, instance and timeline in the comparison.
function variableBasis(snapshot: VariableSnapshot) {
  return fingerprint({ ...snapshot, state: withoutDiaryData(snapshot.state) });
}

async function variableSnapshot(tx: IDBTransaction, saveId: string): Promise<VariableSnapshot> {
  const state = readState(await request(tx.objectStore('saves').get(saveId)), saveId);
  const raw: unknown = await request(tx.objectStore('drafts').get(saveId));
  const draft = raw === undefined ? undefined : TurnDraftSchema.parse(raw);
  requireData(!draft || (draft.saveId === saveId && draft.baseSaveRevision === state.revision),
    'DRAFT_CONFLICT', '当前草稿与正式存档版本不符，请先恢复草稿。');
  const control = await readControl(tx, saveId);
  return { state, draft, instance: control?.instanceId, epoch: control?.epoch };
}

// An object-form opening hint rejected for the old offset leaves only its raw source.
// Re-parse the complete original note under the new zone, never a partial or inferred clock.
async function recoverOpeningGuide(draft: TurnDraft, timeZone: string) {
  const story = draft.story;
  if (!story?.variableGuideRaw || story.variableGuideRawTruncated || story.variableGuide.length) return;
  const { guide } = parseStoryGuide(story.variableGuideRaw, timeZone);
  const updated = { ...story, ...guide };
  if (!validStoryOpeningWindow({ ...draft, story: updated }, timeZone)) return;
  const before = await storySourceHash(draft);
  draft.story = updated;
  return { before, after: await storySourceHash(draft) };
}

export function loadVariableSnapshot(database: IDBDatabase, saveId: string): Promise<VariableSnapshot> {
  IdSchema.parse(saveId);
  return transaction(database, ['saves','drafts','saveControls'], 'readwrite', async tx => {
    const snapshot = await variableSnapshot(tx, saveId);
    // Before Story, switching editions or toggling diary writing may initialize
    // the control record. Capture its epoch now and keep the full CAS check.
    if (!snapshot.epoch) {
      const control = newSaveControl(saveId);
      await writeControl(tx, control);
      snapshot.epoch = control.epoch;
    }
    return snapshot;
  });
}

export async function savePlayerVariables(database: IDBDatabase, expected: VariableSnapshot, edited: unknown, known?: KnownChild, signal?: AbortSignal): Promise<VariableSnapshot> {
  const saveId = IdSchema.parse(expected.state.saveId);
  // Capture caller-owned editor data before the first asynchronous boundary.
  const basedOn = variableBasis(expected);
  const candidate = structuredClone(edited);
  const disclosure = known && { ...known };
  const original = expected.state.pureLove;
  const love = variableRecord(candidate) && variableRecord(candidate.pureLove) ? candidate.pureLove : undefined;
  if (original && love && (love.autoDiary !== original.autoDiary || !sameValue(love.diaries, original.diaries)))
    throw new Error('日记原文及自动写作开关在变量管理中只读。');
  const npcIds = Object.keys(expected.state.npc), locationIds = Object.keys(expected.state.locations);
  const session = reserveStageSession(saveId);
  try {
    const result = await withBrowserLock(saveId, () => inspectionTransaction(database, ['saves','drafts','saveControls', workflowInspectionStore], 'readwrite', async tx => {
      signal?.throwIfAborted();
      session.check();
      const current = await variableSnapshot(tx, saveId);
      requireData(variableBasis(current) === basedOn, 'REVISION_CONFLICT', '存档、时间线或草稿已变化。请先保留修改，再重新读取。');
      // Validate the player's changes against the latest committed diary, not
      // the copy held by the editor when it opened.
      if (love && current.state.pureLove) {
        love.diaries = current.state.pureLove.diaries;
        if (current.state.pureLove.autoDiary === undefined) delete love.autoDiary;
        else love.autoDiary = current.state.pureLove.autoDiary;
      }
      const { state: next, draft, changed, keepStoryOrigin } = preparePlayerVariableSave(current.state, candidate, current.draft, disclosure);
      if (!changed) return current;
      if (fingerprint(current.state.phone.moments) !== fingerprint(next.phone.moments))
        next.phone.momentEditVersion = crypto.randomUUID();
      next.npcManagementRevision = (current.state.npcManagementRevision ?? 0) + 1;
      next.updatedAt = new Date().toISOString();
      const state = GameStateSchema.parse(next);
      const control = await readControl(tx,saveId) ?? newSaveControl(saveId);
      if (!keepStoryOrigin) delete control.storyOrigin;
      advanceSaveEpoch(control);
      delete control.lastUndo;
      delete control.lastNpcManagement;
      await request(tx.objectStore('saves').put(state));
      if (draft) await persistDraft(tx, draft);
      await writeControl(tx,control);
      return {state, draft, instance:control.instanceId, epoch:control.epoch};
    }, signal), {required:true});
    if (npcIds.some(id => !Object.hasOwn(result.state.npc, id))
      || locationIds.some(id => !Object.hasOwn(result.state.locations, id))) notifyImages(imageTimelineChange);
    return result;
  } finally {
    session.release();
  }
}

export function updateSystemShop(database: IDBDatabase, basis: SystemShopBasis, action: SystemShopAction, operationId: string) {
  IdSchema.parse(operationId);
  return inspectionTransaction(database, ['saves', 'drafts', 'saveControls', workflowInspectionStore], 'readwrite', async tx => {
    const live = await variableSnapshot(tx, basis.saveId);
    checkShopView(live, basis);
    const state = live.state;
    if (action.kind === 'redeem') redeemSystemProduct(state, action.productId, operationId, applySystemDelivery);
    else if (action.kind === 'restock') restockSystemShop(state, action.products, operationId);
    else convertAttention(state, operationId);
    // The selected Story already went out. The next Story on this timeline still needs this receipt.
    const receipt = state.system!.records.at(-1);
    if (live.draft?.story && receipt?.operationId === operationId) receipt.afterStoryTurnId = live.draft.turnId;
    state.npcManagementRevision = (state.npcManagementRevision ?? 0) + 1;
    state.updatedAt = new Date().toISOString();
    const next = GameStateSchema.parse(state);
    const draft = live.draft && TurnDraftSchema.parse({ ...live.draft, draftRevision: live.draft.draftRevision + 1 });
    const control = await readControl(tx, basis.saveId) ?? newSaveControl(basis.saveId);
    control.epoch = 'epoch-' + crypto.randomUUID();
    delete control.lastUndo;
    delete control.lastNpcManagement;
    await request(tx.objectStore('saves').put(next));
    if (draft) await persistDraft(tx, draft);
    await writeControl(tx, control);
    return { state: next, draft, instance: control.instanceId };
  });
}

export async function removeSaveListEntry(database: IDBDatabase, expected: Pick<VariableSnapshot, 'state' | 'draft' | 'instance'>, target: ListRemoval) {
  const action = listRemoval.parse(target);
  const { saveId, revision, npcManagementRevision } = expected.state;
  IdSchema.parse(saveId);
  const instance = expected.instance;
  const draftBasis = fingerprint(expected.draft);
  const session = reserveStageSession(saveId);
  try {
    const result = await withBrowserLock(saveId, () => inspectionTransaction(database, ['saves', 'drafts', 'saveControls', workflowInspectionStore], 'readwrite', async tx => {
      session.check();
      const live = await variableSnapshot(tx, saveId);
      requireData(live.instance === instance, 'REVISION_CONFLICT', replacedMessage);
      requireData(live.state.revision === revision && (live.state.npcManagementRevision ?? 0) === (npcManagementRevision ?? 0),
        'REVISION_CONFLICT', '存档已变化，请重新确认删除');
      requireData(fingerprint(live.draft) === draftBasis, 'DRAFT_CONFLICT', '草稿已变化，请重新确认删除');
      // Recheck protection against the live state inside the same transaction as the write.
      const state = removeListEntry(live.state, action, live.draft);
      requireData(canRemoveListEntry(live.state, live.draft), 'STORY_BUSY', listRemovalBusyMessage);
      state.npcManagementRevision = (state.npcManagementRevision ?? 0) + 1;
      state.updatedAt = new Date().toISOString();
      const draft = live.draft && TurnDraftSchema.parse({ ...live.draft, draftRevision: live.draft.draftRevision + 1 });
      validatePendingChat(state, draft);
      const control = await readControl(tx, saveId) ?? newSaveControl(saveId);
      advanceSaveEpoch(control);
      delete control.lastUndo;
      delete control.lastNpcManagement;
      await request(tx.objectStore('saves').put(GameStateSchema.parse(state)));
      if (draft) await persistDraft(tx, draft);
      await writeControl(tx, control);
      return { state, draft, instance: control.instanceId };
    }), { required: true });
    if (action.kind === 'npc' || action.kind === 'location') notifyImages(imageTimelineChange);
    return result;
  } finally {
    session.release();
  }
}

export async function setSaveNpcImportance(database: IDBDatabase, input: {saveId:string;expectedRevision:number;expectedManagementRevision:number;
    expectedDraftRevision?:number;expectedTurnId?:string;npcId:string;identityKey:string;choice:'ordinary'|'special';operationId:string;
    expectedInstance?:string|null}) {
  const checked = z.strictObject({saveId:IdSchema,expectedRevision:CountSchema,expectedManagementRevision:CountSchema,
    expectedDraftRevision:CountSchema.optional(),expectedTurnId:IdSchema.optional(),npcId:IdSchema,identityKey:z.string().min(1),
    choice:z.enum(['ordinary','special']),operationId:IdSchema,expectedInstance:IdSchema.nullable().optional()}).parse(input);
  const session = reserveStageSession(checked.saveId);
  try { return await withBrowserLock(checked.saveId,()=>inspectionTransaction(database,workflowTimelineStores,'readwrite',async tx=>{
    session.check();
    const state=await readStoredState(tx, checked.saveId);
    const raw=await request(tx.objectStore('drafts').get(checked.saveId));
    const draft=raw===undefined?undefined:TurnDraftSchema.parse(raw);
    const stored=await readControl(tx,state.saveId);
    requireData(controlInstance(stored)===(checked.expectedInstance??null),'REVISION_CONFLICT',replacedMessage);
    const control=stored??newSaveControl(state.saveId), signature=fingerprint(checked);
    const instance=control.instanceId?{instance:control.instanceId}:{};
    if(control.lastNpcManagement?.operationId===checked.operationId) {
      requireData(control.lastNpcManagement.request===signature && control.lastNpcManagement.managementRevision===(state.npcManagementRevision??0)
        && state.npc[checked.npcId]?.identityKey===checked.identityKey && state.npc[checked.npcId]?.importancePreference===checked.choice,
        'NPC_MANAGEMENT_CONFLICT','人物管理回执已被后续操作取代');
      return {state,draft,replayed:true,...instance};
    }
    requireData(state.revision===checked.expectedRevision && (state.npcManagementRevision??0)===checked.expectedManagementRevision,
      'REVISION_CONFLICT','存档或人物管理版本已改变');
    requireData(draft?.draftRevision===checked.expectedDraftRevision && draft?.turnId===checked.expectedTurnId,
      'DRAFT_CONFLICT','草稿已改变，请重新读取后管理人物');
    const next=setNpcImportance(state,checked.npcId,checked.identityKey,checked.choice);
    next.npcManagementRevision=(state.npcManagementRevision??0)+1;
    const nextDraft=draft?TurnDraftSchema.parse({...draft,draftRevision:draft.draftRevision+1}):undefined;
    validatePendingChat(next, nextDraft);
    advanceSaveEpoch(control);delete control.lastUndo;
    control.lastNpcManagement={operationId:checked.operationId,request:signature,managementRevision:next.npcManagementRevision};
    await request(tx.objectStore('saves').put(GameStateSchema.parse(next)));
    if (nextDraft) await persistDraft(tx, nextDraft);
    await writeControl(tx,control);
    return {state:next,draft:nextDraft,replayed:false,...instance};
  })); } finally {session.release();}
}

export async function setOpeningTimeZone(database: IDBDatabase, expected: VariableSnapshot, timeZone: string): Promise<VariableSnapshot> {
  const saveId = IdSchema.parse(expected.state.saveId);
  requireOpeningZone(timeZone);
  const draft = expected.draft && structuredClone(expected.draft);
  const stateBasis = fingerprint(expected.state), draftBasis = fingerprint(draft);
  const changesZone = openingTimeZoneEditKind(expected.state, timeZone) === 'change';
  const { instance, epoch } = expected;
  const session = reserveStageSession(saveId);
  try {
    return await withBrowserLock(saveId, async () => {
      // Compute any new Story witness before opening IDB. The transaction checks the entire basis again.
      const witness = changesZone && draft && await recoverOpeningGuide(draft, timeZone);
      return inspectionTransaction(database, workflowTimelineStores, 'readwrite', async tx => {
        session.check();
        const live = await variableSnapshot(tx, saveId);
        requireData(live.instance === instance && (!epoch || live.epoch === epoch) && fingerprint(live.state) === stateBasis,
          'REVISION_CONFLICT', '存档已变化，请重新读取。');
        requireData(fingerprint(live.draft) === draftBasis, 'DRAFT_CONFLICT', '草稿已变化，请重新读取。');
        requireData(!await request(tx.objectStore('turnReceipts').index('saveId').count(saveId)),
          'OPENING_TIME', '此存档已有正式回合回执。');
        const kind = editOpeningTimeZone(live.state, live.draft, timeZone);
        if (kind === 'none') return live;
        const state = GameStateSchema.parse({ ...live.state, updatedAt: new Date().toISOString() });
        const control = await readControl(tx, saveId) ?? newSaveControl(saveId);
        const origin = control.storyOrigin;
        if (witness && origin?.sourceHash === witness.before) origin.sourceHash = witness.after;
        advanceSaveEpoch(control);
        await request(tx.objectStore('saves').put(state));
        const saved = kind === 'change' && draft ? await persistDraft(tx, resetOpeningScene(draft)) : live.draft;
        await writeControl(tx, control);
        return { state, draft: saved, instance, epoch: control.epoch };
      });
    }, { required: true });
  } finally { session.release(); }
}

export async function setManualPartner(database: IDBDatabase, expected: Pick<VariableSnapshot, 'state' | 'draft' | 'instance'>, target: PartnerRef | null) {
  const { saveId, revision, npcManagementRevision, createdAt } = expected.state;
  IdSchema.parse(saveId);
  const selection = z.strictObject({ npcId: IdSchema, identityKey: z.string().min(1) }).nullable().parse(target);
  const instance = expected.instance, draftBasis = fingerprint(expected.draft);
  const session = reserveStageSession(saveId);
  try {
    return await withBrowserLock(saveId, () => inspectionTransaction(database,
      ['saves', 'drafts', 'saveControls', workflowInspectionStore], 'readwrite', async tx => {
        session.check();
        const live = await variableSnapshot(tx, saveId);
        const { state, draft } = live;
        requireData(live.instance === instance && state.createdAt === createdAt, 'REVISION_CONFLICT', replacedMessage);
        requireData(state.revision === revision && (state.npcManagementRevision ?? 0) === (npcManagementRevision ?? 0),
          'REVISION_CONFLICT', '存档已变化，请重新选择伴侣。');
        requireData(fingerprint(draft) === draftBasis, 'DRAFT_CONFLICT', '草稿已变化，请重新读取。');
        requireData(state.turnNumber > 0 && (!draft || (awaitingPlayerAction(state, draft) && !draft.storyPartial)),
          'STORY_BUSY', '请在回合结算后、下一次行动开始前更换伴侣档案。');
        const previous = state.pureLove?.activeSegmentId;
        changeManualPartner(state, selection);
        if (previous === state.pureLove?.activeSegmentId) return { state, draft, instance };
        state.npcManagementRevision = (state.npcManagementRevision ?? 0) + 1;
        state.updatedAt = new Date().toISOString();
        const next = GameStateSchema.parse(state);
        const control = await readControl(tx, saveId) ?? newSaveControl(saveId);
        advanceSaveEpoch(control);
        delete control.lastUndo;
        delete control.lastNpcManagement;
        await request(tx.objectStore('saves').put(next));
        const nextDraft = draft && await persistDraft(tx, TurnDraftSchema.parse({ ...draft, draftRevision: draft.draftRevision + 1 }));
        await writeControl(tx, control);
        return { state: next, draft: nextDraft, instance: control.instanceId };
      }), { required: true });
  } finally { session.release(); }
}

export async function setHaremGenderPreference(database: IDBDatabase, input: { saveId: string; expectedRevision: number; expectedDraftRevision?: number; expectedTurnId?: string; preference: 'female' | 'male' | 'any'; expectedInstance?: string | null }) {
  const checked = z.strictObject({
    saveId: IdSchema, expectedRevision: CountSchema, expectedDraftRevision: CountSchema.optional(),
    expectedTurnId: IdSchema.optional(), preference: HaremGenderPreferenceSchema,
    expectedInstance: IdSchema.nullable().optional(),
  }).parse(input);
  const session = reserveStageSession(checked.saveId);
  try {
    return await withBrowserLock(checked.saveId, () => inspectionTransaction(database, workflowTimelineStores, 'readwrite', async tx => {
      session.check();
      const state = await readStoredState(tx, checked.saveId);
      const raw = await request(tx.objectStore('drafts').get(checked.saveId));
      const draft = raw === undefined ? undefined : TurnDraftSchema.parse(raw);
      const stored = await readControl(tx, state.saveId);
      requireData(controlInstance(stored) === (checked.expectedInstance ?? null), 'REVISION_CONFLICT', replacedMessage);
      requireData(state.revision === checked.expectedRevision, 'REVISION_CONFLICT', '存档版本已改变');
      requireData(draft?.draftRevision === checked.expectedDraftRevision && draft?.turnId === checked.expectedTurnId, 'DRAFT_CONFLICT', '草稿已改变，请重新读取后再修改私密偏好');
      const next = GameStateSchema.parse({ ...state, haremGenderPreference: checked.preference, updatedAt: new Date().toISOString() });
      const reconcile = next.relationshipMode === 'pureLove' ? reconcilePendingPureLove : reconcilePendingHaremJoins;
      const reconciled = draft && reconcile(next, draft);
      const nextDraft = reconciled ? TurnDraftSchema.parse({ ...reconciled, draftRevision: draft!.draftRevision + 1 }) : undefined;
      const control = stored ?? newSaveControl(state.saveId);
      advanceSaveEpoch(control);
      delete control.lastUndo;
      await request(tx.objectStore('saves').put(next));
      if (nextDraft) await persistDraft(tx, nextDraft);
      await writeControl(tx, control);
      return { state: next, draft: nextDraft, instance: control.instanceId };
    }), { required: true });
  } finally { session.release(); }
}
