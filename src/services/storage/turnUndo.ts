import { MomentPending, type MomentAction } from '../../domain/momentActions';
import { ChatPending, type PhoneOperation } from '../../domain/phoneChat';
import { HistorySummarySchema, historySummary } from './history/model';
import { fingerprint } from '../../domain/commands';
import { TurnDraftSchema } from '../../domain/drafts';
import { retainNpcChoices } from '../../domain/npc/profiles';
import { z } from 'zod';
import { CountSchema, IdSchema, requireData } from '../../domain/common';
import { GameStateSchema } from '../../domain/state';
import { officialEditionSchema } from '../../domain/worldbook/mainWorldbook';
import type { GameState } from '../../domain/state';
import type { TurnDraft } from '../../domain/drafts';
import { legacyBirthdayAnchor, migrateSave } from './migrations';
import { request } from './idb';
import { DiaryTaskSchema, mergeRetainedDiaries, retainedDiarySource } from '../../domain/pureLove/diaryTask';

/** Storage policy, independent of V6 GameState and the snapshot encoding. UTF-8 bytes,
 * not a claim about the browser's physical IndexedDB allocation. */
export const undoPolicy = Object.freeze({ maxTurns: 5, maxBytes: 64 * 1024 * 1024 });
export const timelineStores = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls'];
const DescriptorSchema = z.strictObject({ turnId: IdSchema, beforeTurnId: IdSchema, bytes: CountSchema, summary: HistorySummarySchema.optional() });
const ControlSchema = z.strictObject({
  saveId: IdSchema, epoch: IdSchema,
  records: z.array(DescriptorSchema).max(undoPolicy.maxTurns),
  input: z.string().max(100000), memoryPaused: z.boolean(),
  // An unreadable legacy note is inert and retained through ordinary control writes.
  oracleNote: z.unknown().optional(),
  notice: z.enum(['budget', 'quota', 'legacy_write']).optional(),
  lastNpcManagement: z.strictObject({operationId:IdSchema,request:z.string(),managementRevision:CountSchema}).optional(),
  lastUndo: z.strictObject({ operationId: IdSchema, revision: CountSchema, draftTurnId: IdSchema }).optional(),
  /** 存档实例身份：导入备份或确认历史回溯替换整条时间线时生成；缺省表示原存档。其他写入一律原样保留。 */
  instanceId: IdSchema.optional(),
  // Current preference only. Absence always means V2, including old international saves.
  officialEdition: officialEditionSchema.optional(),
  diaryJobs: z.array(DiaryTaskSchema).optional(),
  // Local to this live timeline. Backups and history nodes carry neither this witness nor its snapshot.
  storyOrigin: z.strictObject({
    owner: IdSchema, generation: z.uuid(), instance: IdSchema.nullable(), sourceHash: z.string().regex(/^[0-9a-f]{64}$/),
    worldviewHash: z.string().regex(/^[0-9a-f]{64}$/),
  }).optional().catch(undefined),
});
export type SaveControl = z.infer<typeof ControlSchema>;
/** 调用方据以操作的实例身份；null 表示从未被替换的原存档。 */
export function controlInstance(control: SaveControl | undefined): string | null {
  return control?.instanceId ?? null;
}
export interface MemoryLineage { saveId: string; epoch: string }
export interface UndoStatus {
  available: number; bytes: number; maxTurns: number; maxBytes: number;
  input: string; memoryPaused: boolean; notice?: SaveControl['notice'];
  unavailable?: 'opening' | 'no_history' | 'chain';
}
export const SnapshotSchema = z.strictObject({
  version: z.literal(1), saveId: IdSchema, turnId: IdSchema, beforeTurnId: IdSchema,
  input: z.string().max(100000), stateJSON: z.string(), phonePending:ChatPending.optional(), momentPending:MomentPending.optional(),
});
export function newSaveControl(saveId: string): SaveControl {
  return { saveId, epoch: `epoch-owner-${crypto.randomUUID()}-${crypto.randomUUID()}`, records: [], input: '', memoryPaused: false };
}

// New epochs carry a stable local ownership prefix without extending the strict
// save-control shape. Memory still observes a fresh opaque epoch after each rotation.
export function inspectionEpochOwner(epoch: string): string | undefined {
  return /^epoch-owner-([0-9a-f-]{36})-[0-9a-f-]{36}$/u.exec(epoch)?.[1];
}

export function advanceSaveEpoch(control: SaveControl) {
  const owner = inspectionEpochOwner(control.epoch);
  control.epoch = `${owner ? `epoch-owner-${owner}-` : 'epoch-'}${crypto.randomUUID()}`;
}
export async function readControl(tx: IDBTransaction, saveId: string): Promise<SaveControl | undefined> {
  const raw: unknown = await request(tx.objectStore('saveControls').get(saveId));
  if (raw === undefined) return undefined;
  const parsed = ControlSchema.parse(raw);
  requireData(parsed.saveId === saveId, 'UNDO_CORRUPT', '撤回索引与存档不一致');
  return parsed;
}
export async function writeControl(tx: IDBTransaction, control: SaveControl) {
  await request(tx.objectStore('saveControls').put(ControlSchema.parse(control)));
}
export async function clearUndoRecords(tx: IDBTransaction, saveId: IDBValidKey) {
  const store = tx.objectStore('turnUndo');
  for (const key of await request(store.index('saveId').getAllKeys(saveId))) await request(store.delete(key));
}
export async function assertMemoryLineage(tx: IDBTransaction, saveId: string, token: MemoryLineage) {
  const control = await readControl(tx, saveId);
  requireData(Boolean(control && token && token.saveId === saveId && token.epoch === control.epoch),
    'MEMORY_TIMELINE_CHANGED', '存档时间线已改变，本次旧总结未保存');
  return control!;
}
export async function inspectUndo(tx: IDBTransaction, state: GameState): Promise<UndoStatus> {
  const control = await readControl(tx, state.saveId);
  const records = control?.records ?? [];
  const keys = await request(tx.objectStore('turnUndo').index('saveId').getAllKeys(state.saveId));
  const valid = records.every((entry, index) =>
    keys.some(key => Array.isArray(key) && key[1] === entry.turnId)
    && (index === 0 || entry.beforeTurnId === records[index - 1].turnId))
    && (!records.length || records.at(-1)!.turnId === state.journal.at(-1)?.turnId);
  return { available: valid ? records.length : 0, bytes: records.reduce((sum, entry) => sum + entry.bytes, 0),
    maxTurns: undoPolicy.maxTurns, maxBytes: undoPolicy.maxBytes, input: control?.input ?? '',
    memoryPaused: control?.memoryPaused ?? false, notice: control?.notice,
    ...(!valid ? { unavailable: 'chain' as const } : !records.length ? { unavailable: state.turnNumber <= 1 ? 'opening' as const : 'no_history' as const } : {}) };
}

/** Runs inside the formal commit transaction, reading the latest (including summaries)
 * pre-turn state. Metadata lists only a contiguous suffix of the active timeline. */
export async function recordUndo(tx: IDBTransaction, state: GameState, draft: TurnDraft, quotaFallback: boolean, control: SaveControl) {
  const previousTurn = state.journal.at(-1)?.turnId;
  if (control.records.length && (await inspectUndo(tx, state)).unavailable === 'chain') {
    await clearUndoRecords(tx, state.saveId); control.records = [];
  }
  control.input = ''; delete control.lastUndo; delete control.notice; delete control.storyOrigin;
  if (quotaFallback || !previousTurn || state.turnNumber === 0 || state.openingTimePending || state.openingInitializationPending) {
    await clearUndoRecords(tx, state.saveId); control.records = [];
    if (quotaFallback) control.notice = 'quota';
    await writeControl(tx, control); return;
  }
  const snapshot = SnapshotSchema.parse({ version: 1, saveId: state.saveId, turnId: draft.turnId,
    beforeTurnId: previousTurn, input: draft.userInput, ...(draft.phonePending?.length ? {phonePending:draft.phonePending} : {}), ...(draft.momentPending?.length ? {momentPending:draft.momentPending} : {}), stateJSON: JSON.stringify(state) });
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
  if (bytes > undoPolicy.maxBytes) {
    await clearUndoRecords(tx, state.saveId); control.records = []; control.notice = 'budget';
  } else {
    let total = control.records.reduce((sum, item) => sum + item.bytes, 0) + bytes;
    const store = tx.objectStore('turnUndo');
    while (control.records.length && (control.records.length >= undoPolicy.maxTurns || total > undoPolicy.maxBytes)) {
      const oldest = control.records.shift()!; total -= oldest.bytes;
      await request(store.delete([state.saveId, oldest.turnId]));
    }
    await request(store.add(snapshot));
    control.records.push({ turnId: draft.turnId, beforeTurnId: previousTurn, bytes, summary: historySummary(state) });
  }
  await writeControl(tx, control);
}
export async function restoreSnapshot(tx: IDBTransaction, state: GameState, control: SaveControl): Promise<{ state: GameState; input: string; phonePending?: PhoneOperation[]; momentPending?: MomentAction[] }> {
  const status = await inspectUndo(tx, state), head = control.records.at(-1);
  requireData(status.available > 0 && head, 'UNDO_UNAVAILABLE', '没有可靠的已提交回合恢复点');
  const record = SnapshotSchema.parse(await request(tx.objectStore('turnUndo').get([state.saveId, head!.turnId])));
  const before = migrateSave(JSON.parse(record.stateJSON), legacyBirthdayAnchor(state));
  requireData(record.saveId === state.saveId && record.turnId === head!.turnId && record.beforeTurnId === head!.beforeTurnId
    && before.saveId === state.saveId && before.createdAt === state.createdAt && before.turnNumber >= 1
    && before.turnNumber === state.turnNumber - 1 && before.revision < state.revision
    && before.journal.at(-1)?.turnId === record.beforeTurnId
    && before.journal.every((entry, index) => entry.turnId === state.journal[index]?.turnId && entry.revision === state.journal[index]?.revision),
  'UNDO_CORRUPT', '恢复点与当前时间线不一致，未修改存档');
  // A previous turn's diary can finish after this snapshot was taken. Preserve only surviving sources.
  if (before.pureLove && state.pureLove) {
    mergeRetainedDiaries(before, state);
    if (state.pureLove.autoDiary !== undefined) before.pureLove.autoDiary = state.pureLove.autoDiary;
    if (control.diaryJobs) control.diaryJobs = control.diaryJobs.filter(job => retainedDiarySource(before, job));
  }
  // Business time can go back; concurrency revision must never do so (ABA protection).
  const restored = GameStateSchema.parse({ ...retainNpcChoices(before,state), openingCityId: state.openingCityId,
    ...(state.openingCityProfile ? { openingCityProfile: state.openingCityProfile } : {}),
    revision: state.revision + 1, updatedAt: new Date().toISOString() });
  await request(tx.objectStore('turnUndo').delete([state.saveId, head!.turnId]));
  control.records.pop();
  delete control.storyOrigin;
  advanceSaveEpoch(control);
  control.memoryPaused = true;
  control.input = record.input;
  delete control.notice;
  return { state: restored, input: record.input, momentPending: record.momentPending, ...(record.phonePending?.length ? {phonePending:record.phonePending} : {}) };
}

// Managed deletions can detach live map and actor links from the journal.
// Keep the snapshot's historical scene identity and text in the comparison.
function journalMatchesComparison(before: GameState, current: GameState) {
  const prefix = current.journal.slice(0, -1);
  if (fingerprint(before.journal) === fingerprint(prefix)) return true;
  if ((current.npcManagementRevision ?? 0) <= (before.npcManagementRevision ?? 0)) return false;
  const projected = before.journal.map((entry, index) => {
    const previous = entry.scene, live = prefix[index]?.scene;
    const former = live?.locationAtTurn;
    const detachedLocation = previous?.locationId && !Object.hasOwn(current.locations, previous.locationId)
      && former?.id === (previous.locationAtTurn?.id ?? previous.locationId)
      && (!previous.locationAtTurn || fingerprint(previous.locationAtTurn) === fingerprint(former))
      && (live?.locationId === undefined || Object.hasOwn(current.locations, live.locationId));
    const scene = detachedLocation && previous ? { ...previous, locationId: live?.locationId, locationAtTurn: former } : previous;
    return { ...entry, scene, relatedActorRefs: entry.relatedActorRefs.filter(ref => ref.kind !== 'npc' || Object.hasOwn(current.npc, ref.id)) };
  });
  return fingerprint(projected) === fingerprint(prefix);
}

/** Read-only UI comparison; never consumes an undo point or repairs storage. */
export type TurnComparison = { available:true;before:GameState } | { available:false;reason:'missing'|'chain'|'corrupt'|'stale' };
export async function readTurnComparison(tx:IDBTransaction,state:GameState):Promise<TurnComparison>{
  const control=await readControl(tx,state.saveId),records=control?.records??[],head=records.at(-1),latest=state.journal.at(-1);
  if(!head||!latest)return {available:false,reason:'missing'};
  const status=await inspectUndo(tx,state),offset=state.journal.length-records.length;
  if(!status.available||offset<1||records.some((r,i)=>r.turnId!==state.journal[offset+i]?.turnId||r.beforeTurnId!==state.journal[offset+i-1]?.turnId))return {available:false,reason:'chain'};
  const raw:unknown=await request(tx.objectStore('turnUndo').get([state.saveId,head.turnId]));
  const record=SnapshotSchema.parse(raw),before=migrateSave(JSON.parse(record.stateJSON),legacyBirthdayAnchor(state));
  const scene=latest.scene;
  if(record.saveId!==state.saveId||record.turnId!==latest.turnId||record.turnId!==head.turnId||record.beforeTurnId!==head.beforeTurnId
    ||head.bytes!==new TextEncoder().encode(JSON.stringify(raw)).byteLength
    ||before.saveId!==state.saveId||before.createdAt!==state.createdAt||before.turnNumber<1||before.turnNumber!==state.turnNumber-1
    ||before.revision+1!==latest.revision||state.revision<latest.revision
    ||before.journal.at(-1)?.turnId!==record.beforeTurnId
    ||!journalMatchesComparison(before,state)
    ||(scene&&(Date.parse(scene.worldClock)!==Date.parse(before.worldClock)||scene.timeZone!==before.timeZone||(scene.locationAtTurn?.id??scene.locationId)!==before.protagonist.locationId)))return {available:false,reason:'corrupt'};
  // Undo deliberately advances concurrency revision without rewriting old journal revisions.
  if(state.revision!==latest.revision){
    const draft=TurnDraftSchema.safeParse(await request(tx.objectStore('drafts').get(state.saveId)));
    if(control?.lastUndo?.revision!==state.revision||!draft.success||draft.data.saveId!==state.saveId
      ||draft.data.turnId!==control.lastUndo.draftTurnId||draft.data.baseSaveRevision!==state.revision)return {available:false,reason:'chain'};
  }
  return {available:true,before};
}
