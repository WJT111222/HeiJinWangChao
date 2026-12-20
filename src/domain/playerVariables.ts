import { confirmSceneZone } from './travelTime';
import { setNewHistoryOffsets } from './history/recording';
import { GameStateFieldsSchema, GameStateSchema, type GameState } from './state';
import { hash53 } from './worldbook/triggerSupport';
import { createTurnDraft, TurnDraftSchema, type TurnDraft } from './drafts';
import { DataError } from './common';
import { fingerprint } from './commands';
import { editedMomentConflicts } from './momentActions';
import { validatePendingChat } from './phone';
import { systemDollId } from './systemFlow/doll';
import { editablePartnerPath, editObservation, partnerEndingPath, settlePartnerEdits, type KnownChild } from './pureLove/playerEdits';
import { preparePregnancyEdit } from './pregnancy';
import { relationshipMode } from './pureLove/schema';
import { pregnancyEditSource, partnerEditBasis } from './pureLove/playerRecords';
import { reconcilePendingPureLove } from './pureLove/pending';
import { applyPlayerVariableChanges, preparePlayerNpcEdits } from './playerVariableEffects';

type Path = readonly string[];
export const pointer = (path: Path) =>
  path.map((key) => '/' + key.replaceAll('~', '~0').replaceAll('/', '~1')).join('');
export function parsePointer(text: string): string[] {
  if (!text.startsWith('/') || /~(?![01])/.test(text))
    throw new Error('请输入有效的 JSON Pointer，例如 /protagonist/age。');
  const parts = text
    .slice(1)
    .split('/')
    .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (parts.some((key) => ['', '__proto__', 'constructor', 'prototype'].includes(key)))
    throw new Error('路径包含不可使用的键。');
  return parts;
}
export const variableRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export function atPath(root: unknown, parts: Path): unknown {
  let value = root;
  for (const key of parts) {
    if ((!variableRecord(value) && !Array.isArray(value)) || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}
export function editAtPath<T extends object>(state: T, path: string, value: unknown): T {
  const parts = parsePointer(path);
  const key = parts.pop()!;
  const next = structuredClone(state);
  const parent = atPath(next, parts);
  if (Array.isArray(parent)) {
    if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= parent.length)
      throw new Error('数组下标不存在。新增或删除元素请编辑整个数组。');
    parent[Number(key)] = value;
  } else if (variableRecord(parent)) {
    parent[key] = value;
  } else throw new Error('父路径不存在。可在上一级编辑完整对象。');
  return next;
}
export interface VariableChange {
  path: string[];
  before: unknown;
  after: unknown;
}
export function changesBetween(before: unknown, after: unknown, path: string[] = []): VariableChange[] {
  if (Object.is(before, after)) return [];
  if (variableRecord(before) && variableRecord(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return Array.from(keys).flatMap((key) =>
      changesBetween(
        Object.hasOwn(before, key) ? before[key] : undefined,
        Object.hasOwn(after, key) ? after[key] : undefined,
        [...path, key],
      ),
    );
  }
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    return before.flatMap((item, index) => changesBetween(item, after[index], [...path, String(index)]));
  }
  return [{ path, before, after }];
}

const protectedRoots = new Set([
  'schemaVersion', 'saveId', 'createdAt', 'updatedAt', 'revision', 'turnNumber',
  'relationshipMode', 'timeZone',
  'npcManagementRevision', 'openingTimePending', 'openingInitializationPending',
  'initialCompanionId', 'initialCompanionProfiles', 'legacyBirthdayBaseline', 'nearbyAssessment', 'appliedCommands',
]);

const protectedPaths = [
  /^\/locations\/[^/]+\/timeZone$/,
  /^\/journal\/[^/]+\/scene\/timeZone$/,
  /^\/protagonist\/id$/,
  /^\/npc\/[^/]+\/(identityKey|longTermMemories)(\/|$)/,
  /^\/dormantNpcProfiles\/[^/]+\/(identityKey|profile\/longTermMemories)(\/|$)/,
  /^\/playMode\/kind$/,
  /^\/journal\/[^/]+\/(turnId|revision|settlement|storyPresetId|story\/(turnKind|variableGuide|variableGuideRaw|variableGuideRawTruncated|variableGuideReferences)|scene\/locationAtTurn)(\/|$)/,
  /^\/system\/(templateId|sourceProgress|conversionRemainders|specialFeatures\/doll\/npcId)(\/|$)/,
  /^\/system\/records\/[^/]+\/(?!text$|reason$).+/,
  /^\/phone\/(version|momentEditVersion)(\/|$)/,
  /^\/phone\/groups\/[^/]+\/(members|playerLeft|history\/[^/]+\/(groupId|baseTurnId|audience|detached))(\/|$)/,
  /^\/phone\/threads\/[^/]+\/npcId$/,
  /^\/phone\/topics\/[^/]+\/eventVersion$/,
  /^\/economy\/currencies(\/|$)/,
  /^\/economy\/incomes\/[^/]+\/sourceTurnId$/,
  /^\/items\/[^/]+\/createdByTurnId$/,
  /^\/(?:events|retiredEvents)\/[^/]+\/(?:sourceTurnIds|(?:detail\/)?protagonistKnowledge\/worldUpdateTurnId|protagonistEntry\/(id|sourceTurnId|handledTurnId|recoverySource|status|queuedAt))(\/|$)/,
  /^\/tasks\/[^/]+\/resolution\/sourceTurnId$/,
  /^\/timeline\/[^/]+\/(sourceTurnId|chronicle\/(milestoneId|supportingTurnIds))(\/|$)/,
  /^\/harem\/members\/[^/]+\/identityKey$/,
  /^\/harem\/.+\/turnId$/,
  /^\/(?:phone|memories|npc\/[^/]+\/memories)\/.+\/(?:sourceTurnIds?|deliveredTurnId|createdTurnId|npcProvenance)(\/|$)/,
  /^\/(?:phone\/(?:topics|groups)|memories\/formerNpcMemories)\/.+\/turnId$/,
];
const identityRows = /^\/(?:npc|items|locations|organizations|events|retiredEvents|tasks|dormantNpcProfiles|economy\/(?:incomes|debts|properties|vehicles|otherAssets)|harem\/members)\/[^/]+$/;
const arrayIdentity = /^\/(?:timeline|npc\/[^/]+\/memories|memories\/(?:short|medium|long|npcSummaries\/[^/]+|formerNpcMemories\/[^/]+\/(?:memories|summaries))|organizations\/[^/]+\/(?:departments|protagonistKnown)|system\/(?:stats|tasks|shop\/products)|phone\/(?:threads\/[^/]+\/messages|formerDirectThreads\/[^/]+\/messages|topics|scheduled|moments(?:\/[^/]+\/playerComments)?|groups\/[^/]+\/history))$/;

const identityPath = (path: Path, name = pointer(path)) =>
  (path.at(-1) === 'id' && (identityRows.test(name.slice(0, -3))
    || arrayIdentity.test(pointer(path.slice(0, -2))) || /^\/phone\/groups\/[^/]+\/id$/.test(name)))
  || /^\/phone\/scheduled\/[^/]+\/messageId$/.test(name);

export function editableVariablePath(path: Path, state?: GameState): boolean {
  const [root, key, field] = path;
  if (root === 'harem' && key === 'members' && path[3] === 'pregnancy' && state)
    return relationshipMode(state) === 'harem' && state.npc[field]?.gender === 'female' &&
      !!state.harem?.members[field] && !['at', 'reason', 'turnId'].includes(path[4]);
  if (!root || !Object.hasOwn(GameStateFieldsSchema.shape, root) || protectedRoots.has(root)) return false;
  if (root === 'pureLove') return editablePartnerPath(path, state);
  if (root === 'harem' && state && relationshipMode(state) === 'pureLove') return false;
  // 已选天赋永久只读。旧档无天赋时保留原有的手动补录官方 ID 流程。
  if (root === 'protagonist' && (key === 'customTalent' ||
    (key === 'talentId' && (state?.protagonist.talentId || state?.protagonist.customTalent)))) return false;
  if (root === 'npc' && key && state && key === systemDollId(state)
    && ['locationId', 'onScene', 'protagonistOnly'].includes(field)) return false;
  const name = pointer(path);
  return !identityPath(path, name) && !protectedPaths.some(rule => rule.test(name));
}

export const playerEditSource = 'player-edit';

function fixedRows(path: string) {
  return path === '/journal' || path === '/system/records';
}

function optionalRow(path: string) {
  return identityRows.test(path)
    || /^\/phone\/(?:threads|groups)\/[^/]+$/.test(path)
    || /^\/(?:memories|phone|timeline|harem)\/.+\/\d+$/.test(path);
}

function newRowDefaults(path: string, row?: Record<string, unknown>): Record<string, unknown> {
  const group = path.match(/^\/phone\/groups\/([^/]+)(?:\/history\/[^/]+)?$/);
  if (group) return path.includes('/history/')
    ? { groupId: group[1], baseTurnId: playerEditSource, turnId: playerEditSource, audience: [] }
    : { members: [], playerLeft: false };
  if (/^\/phone\/topics\/[^/]+$/.test(path))
    return { turnId: playerEditSource + '-' + hash53(String(row?.id)).toString(36) };
  if (/^\/tasks\/[^/]+\/resolution$/.test(path)) return { sourceTurnId: playerEditSource };
  if (/^\/events\/[^/]+$/.test(path)) return { sourceTurnIds: [] };
  if (/^\/retiredEvents\/[^/]+$/.test(path)) return { sourceTurnIds: [] };
  if (/^\/(?:timeline|phone\/(?:scheduled|threads\/[^/]+\/messages|formerDirectThreads\/[^/]+\/messages))\/[^/]+$/.test(path))
    return { sourceTurnId: playerEditSource, ...(/\/messages\//.test(path) ? { deliveredTurnId: playerEditSource } : {}) };
  if (/^\/(?:memories\/(?:short|medium|long|npcSummaries\/[^/]+|formerNpcMemories\/[^/]+\/(?:memories|summaries))|npc\/[^/]+\/memories)\/[^/]+$/.test(path))
    return { sourceTurnIds: [] };
  const directThread = path.match(/^\/phone\/threads\/([^/]+)$/);
  if (directThread) return { npcId: directThread[1], createdTurnId: playerEditSource };
  if (/^\/phone\/formerDirectThreads\/[^/]+$/.test(path)) return { createdTurnId: playerEditSource };
  if (/^\/(?:memories\/formerNpcMemories\/[^/]+\/relationshipNotes\/[^/]+|harem\/(?:overview|pairs\/[^/]+|children\/[^/]+(?:\/disclosure|\/corrections\/[^/]+)?|members\/[^/]+\/(?:changes\/[^/]+|plan)))$/.test(path))
    return { turnId: playerEditSource };
  return {};
}

function rowIdentity(row: unknown) {
  if (!variableRecord(row)) return undefined;
  for (const key of ['id', 'messageId', 'childNpcId', 'turnId'])
    if (typeof row[key] === 'string') return row[key];
  if (typeof row.leftNpcId === 'string' && typeof row.rightNpcId === 'string')
    return JSON.stringify([row.leftNpcId, row.rightNpcId]);
}

function checkPermissions(original: GameState, before: unknown, after: unknown, path: string[] = [], defaults?: Record<string, unknown>) {
  if (Object.is(before, after)) return;
  const name = pointer(path);
  if (path.length === 1 && path[0] === 'pureLove' && original.pureLove) {
    const basis = partnerEditBasis(original, after);
    const candidate = after as GameState['pureLove'];
    for (const segment of Object.values(original.pureLove.segments)) {
      const row = candidate?.segments?.[segment.id];
      if (!row || !changesBetween(segment.pregnancy, row.pregnancy).length) continue;
      if (original.npc[segment.npcId]?.gender !== 'female') throw new Error('只有女性伴侣可以修正妊娠记录。');
      row.pregnancy = row.pregnancy == null ? undefined
        : preparePregnancyEdit(segment.pregnancy, row.pregnancy, pregnancyEditSource(original, segment));
    }
    for (const change of changesBetween(basis.pureLove, after, path)) {
      if (change.path[1] === 'segments' && change.path[3] === 'pregnancy' &&
        editablePartnerPath(change.path.slice(0, 4), basis)) continue;
      if (editablePartnerPath(change.path, basis) || partnerEndingPath(change.path, original.pureLove)) continue;
      if (editObservation(original, change.path, change.before, change.after)) continue;
      throw new Error(`只读或由专用事务维护的字段：${pointer(change.path)}。`);
    }
    return;
  }
  if (path[0] === 'harem' && path[1] === 'members' && path[3] === 'pregnancy' && path.length === 4) {
    if (!changesBetween(before, after).length) return;
    if (!editableVariablePath(path, original)) throw new Error('只有女性成员可以修正妊娠记录。');
    return;
  }
  if (after === undefined && optionalRow(name)) {
    if (path[0] === 'npc' && path[1] === systemDollId(original)) throw new Error('系统绑定人物不可删除。');
    return;
  }
  if (path.length && !editableVariablePath(path, original)) {
    const key = path.at(-1)!;
    if (defaults && (identityPath(path, name) || (Object.hasOwn(defaults, key) && !changesBetween(defaults[key], after).length))) return;
    if (key === 'longTermMemories' && [before, after].every(value => value === undefined || (Array.isArray(value) && value.length === 0))) return;
    if (!changesBetween(before, after).length) return;
    if (path[0] === 'npc' && path[1] === systemDollId(original))
      throw new Error('灵偶始终跟随主角，请修改主角的位置。');
    throw new Error(`只读或由专用事务维护的字段：${name}。`);
  }
  if (Array.isArray(before) || Array.isArray(after)) {
    const old = Array.isArray(before) ? before : [];
    const next = Array.isArray(after) ? after : [];
    if (fixedRows(name) && old.length !== next.length)
      throw new Error(`只读的事务记录结构：${name}，可在原有条目中修订内容。`);
    const oldKeys = old.map(rowIdentity), keys = next.map(rowIdentity);
    const keyed = !fixedRows(name) && keys.length > 0 && [...oldKeys, ...keys].every(key => key !== undefined)
      && new Set(oldKeys).size === oldKeys.length && new Set(keys).size === keys.length;
    const previous = keyed ? new Map(oldKeys.map((key, index) => [key, old[index]])) : undefined;
    next.forEach((row, index) => {
      const prior = previous ? previous.get(keys[index]) : old[index];
      checkPermissions(original, prior, row, [...path, String(index)]);
    });
    return;
  }
  if (!variableRecord(before) && !variableRecord(after)) return;
  const old = variableRecord(before) ? before : {};
  const next = variableRecord(after) ? after : {};
  const generated = before === undefined ? newRowDefaults(name, next) : undefined;
  if (generated) {
    if (identityRows.test(name)) generated.id = path.at(-1);
    if (name.startsWith('/npc/') && path.length === 2) generated.identityKey = 'player:' + path[1];
    for (const [key, value] of Object.entries(generated))
      if (!Object.hasOwn(next, key)) next[key] = value;
  }
  for (const key of new Set([...Object.keys(old), ...Object.keys(next)]))
    checkPermissions(original, old[key], next[key], [...path, key], generated);
}

function parseState<T>(schema: { safeParse(input: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  throw new Error(`存档校验失败（${pointer(issue.path.map(String))}）：${issue.message}`);
}

export function validateVariableEdit(original: GameState, input: unknown, draft?: TurnDraft, known?: KnownChild): GameState {
  const candidate = structuredClone(input);
  checkPermissions(original, original, candidate);
  preparePlayerNpcEdits(original, candidate);
  if (variableRecord(candidate) && variableRecord(candidate.harem) && variableRecord(candidate.harem.members)) {
    for (const [id, previous] of Object.entries(original.harem?.members ?? {})) {
      const row = candidate.harem.members?.[id];
      if (!variableRecord(row) || !changesBetween(previous.pregnancy, row.pregnancy).length) continue;
      if (row.pregnancy != null && atPath(candidate, ['npc', id, 'gender']) !== 'female')
        throw new Error('只有女性成员可以修正妊娠记录。');
      row.pregnancy = preparePregnancyEdit(previous.pregnancy, row.pregnancy, {
        at: original.worldClock, turnId: playerEditSource, reason: '玩家修正档案',
      });
    }
  }
  const state = applyPlayerVariableChanges(original, parseState(GameStateFieldsSchema, candidate), draft);
  if (state.timeZone && state.timeline.length) {
    const previous = new Map(original.timeline.map(entry => [entry.id, entry]));
    for (const entry of state.timeline) setNewHistoryOffsets(entry, previous.get(entry.id));
  }
  if (state.protagonist.locationId !== original.protagonist.locationId)
    confirmSceneZone(original, state, []);
  settlePartnerEdits(original, state, (before, after) => changesBetween(before, after).length > 0, known);
  const edited = parseState(GameStateSchema, state);
  const conflicts = editedMomentConflicts(original, edited, draft?.momentPending ?? []);
  try {
    validatePendingChat(edited, draft);
  } catch (error) {
    if (!(error instanceof DataError)) throw error;
    const remedy = error.code === 'PHONE_TIMELINE'
      ? '请保留原游戏时间，或先完成待结算聊天，再修改时钟。'
      : '请调整冲突的联系人、会话或消息 ID，或先完成待结算聊天。';
    conflicts.unshift(new DataError(error.code, error.message + '。' + remedy));
  }
  if (conflicts.length) throw new DataError(conflicts[0].code, conflicts.map(error => error.message).join('\n'));
  return edited;
}

/** The editor preview and the locked write use the same validated projection. */
export function preparePlayerVariableSave(original: GameState, input: unknown, old?: TurnDraft, known?: KnownChild) {
  const state = validateVariableEdit(original, input, old, known);
  const previous = fingerprint(original);
  const changed = previous !== fingerprint(state);
  // Pure-love corrections supersede only competing partner writes. Other save edits still invalidate the draft.
  if (old && changed && relationshipMode(state) === 'pureLove'
    && fingerprint({ ...state, pureLove: original.pureLove, haremGenderPreference: original.haremGenderPreference }) === previous) {
    const draft = TurnDraftSchema.parse({ ...reconcilePendingPureLove(state, old, original.pureLove), draftRevision: old.draftRevision + 1 });
    return { state, draft, changed, keepStoryOrigin: true };
  }
  const draft = old && changed ? TurnDraftSchema.parse({
    ...createTurnDraft(state.saveId, state.revision, old.turnId, old.turnKind, old.userInput,
      old.useVariableStage, old.useWorldStage, old.useEntityStage),
    momentPending: old.momentPending,
    phonePending: old.phonePending,
    phoneFreeze: old.phoneFreeze,
    draftRevision: old.draftRevision + 1,
  }) : old;
  return { state, draft, changed };
}

/** Different layers can keep independent accounts of the same turn. Show their actual source links. */
export function relatedVariableHistory(before: GameState, after: GameState) {
  const journalById = new Map(before.journal.map(entry => [entry.turnId, entry]));
  const turns = new Set(after.journal.filter(entry => {
    const previous = journalById.get(entry.turnId);
    return previous && changesBetween(previous.story, entry.story).length;
  }).map(entry => entry.turnId));
  const memoryRows = (['short', 'medium', 'long'] as const).flatMap(layer => {
    const previous = new Map(before.memories[layer].map(entry => [entry.id, entry]));
    return after.memories[layer].map((entry, index) => ({ entry, layer, index, old: previous.get(entry.id) }));
  });
  for (const { entry, old } of memoryRows)
    if (old && old.text !== entry.text) entry.sourceTurnIds.forEach(id => turns.add(id));
  const links = memoryRows.filter(({ entry, old }) => old?.text === entry.text && entry.sourceTurnIds.some(id => turns.has(id)))
    .map(({ layer, index }) => pointer(['memories', layer, String(index), 'text']));
  after.timeline.forEach((entry, index) => {
    if (turns.has(entry.sourceTurnId) || entry.chronicle?.supportingTurnIds?.some(id => turns.has(id)))
      links.push(pointer(['timeline', String(index)]));
  });
  after.journal.forEach((entry, index) => {
    if (turns.has(entry.turnId) && !changesBetween(journalById.get(entry.turnId)?.story, entry.story).length)
      links.push(pointer(['journal', String(index), 'story']));
  });
  for (const [id, person] of Object.entries(after.npc)) {
    const previous = new Map(before.npc[id]?.memories.map(entry => [entry.id, entry.text]));
    const changed = new Set(person.memories.filter(entry => previous.get(entry.id) !== entry.text).map(entry => entry.id));
    after.memories.npcSummaries[id]?.forEach((entry, index) => {
      if (entry.npcProvenance?.sourceMemoryIds.some(source => changed.has(source)))
        links.push(pointer(['memories', 'npcSummaries', id, String(index), 'text']));
    });
  }
  return links;
}
