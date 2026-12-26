import { invalidOpeningValue } from '../../domain/openingTimeDiagnostic';
import { annotateOpeningFailure } from './openingDiagnostic';
import { historicalPerspective } from '../../domain/timePreflight';
import { partialObservation } from './partnerSuggestions';
import { jsonCommandReader } from './commandJson';
import type { JsonRepairOptions } from './jsonSyntax';
import { dollVariableResult, effectiveDollDraft } from '../../domain/systemFlow/dollCommands';
import { InvalidClockCandidate, normalizeClockCandidate } from './clockCandidate';
import { EntityDependencyError } from '../../domain/entityDependencyError';
import { assertWorldEntityDependencies, effectiveEntityCandidate, isolatedEntityReason, projectStoredEntities, rejectedEntityIds } from '../../domain/entityCandidate';
import { z } from 'zod';
import { currentSceneZone, locationZone, normalizeClockInput, readClockInput, stationaryClockValue } from '../../domain/travelTime';
import { isRegisteredPhoneContact, RegisterContactInputSchema } from '../../domain/npc/contacts';
import { PhoneContactSchema } from '../../domain/npc/schema';
import { IdSchema } from '../../domain/common';
import { hasExplicitMoney } from '../../domain/economy/commandContract';
import { assetTables } from '../../domain/economy/schema';
import { allEntityIds, DomainCommandSchema } from '../../domain/commands';
import { isPregnancyChange } from '../../domain/pregnancy';
import { WorldResultSchema } from '../../domain/drafts';
import type { TurnDraft } from '../../domain/drafts';
import type { GameState } from '../../domain/state';
import type { SkippedUpdate } from '../../domain/updateSettlement';
import { clockDestination } from '../../executors/variableText/compile';
import { balancePathAccount, parseBalanceReceipt } from '../../executors/variableText/transactions';
import { haremPath } from '../../executors/variableText/harem';
import { isHaremMembershipEdit } from '../../domain/harem/schema';
import { parseVariablePath, variableTextLimits } from '../../parsers/variableText';
import { variableStatements } from '../../parsers/variableText/isolation';
import type { VariableStatement } from '../../parsers/variableText/isolation';
import { AiError, manualRetryOnly } from '../ai/errors';
import { cityPlanFor, entityEnvelope, validateEntityStatements, revalidateVariables, validateVariableStatements, validateWorldCandidate } from './aiOutputs';
import { worldValidationError } from './worldDiagnostics';
import { diagnoseWorldSchema, missingWorldBlock, readWorldResponse } from './worldResponse';
import type { WorldResponseOptions } from './worldResponse';
import { commandEnvelope } from './commandEnvelope';
import { BatchBasisFailure, isolateUpdates, settlementField, structuredRefs } from './updateIsolation';
import type { UpdateUnit } from './updateIsolation';
import { textUpdateDetails, worldUpdateDetails } from './updateDetails';
import { updateFields } from '../../domain/updateDetails';
import { worldDiscardedWrites } from './worldSceneWrites';

const worldGroups = ['worldCommands', 'taskCommands', 'eventCommands'] as const;
type WorldGroup = typeof worldGroups[number];
const rawWorldSchema = WorldResultSchema.omit({ settlement: true, deferredEvents: true }).extend({
  worldCommands: z.array(z.unknown()), taskCommands: z.array(z.unknown()), eventCommands: z.array(z.unknown()),
});

function workLinks(value: unknown) {
  if (!value || typeof value !== 'object') return [];
  return ['linkedEventId', 'linkedTaskIds', 'predecessorEventIds'].flatMap(key => structuredRefs(Reflect.get(value, key), key));
}

function worldUnit(
  input: unknown, group: WorldGroup, groupIndex: number, commandIndex: number,
  state: GameState, existingLocations: ReadonlySet<string>, secrets: readonly string[],
): UpdateUnit<unknown> {
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const writes: string[] = [];
  for (const key of ['npc', 'organization', 'location', 'event', 'task', 'entry']) {
    const record = value[key];
    if (record && typeof record === 'object' && 'id' in record && typeof record.id === 'string'
      && (key !== 'location' || !existingLocations.has(record.id))) writes.push(record.id);
  }
  if (value.type === 'DeleteEvent' && typeof value.eventId === 'string') writes.push(value.eventId);
  const category = group === 'taskCommands' ? 'task' : group === 'eventCommands' ? 'event'
    : typeof value.type === 'string' && /Npc/u.test(value.type) ? 'person' : 'world';
  const refs = structuredRefs(value);
  const atomicRefs = workLinks(value.task ?? value.event);
  for (const id of writes) {
    if (state.tasks[id]?.linkedEventId) atomicRefs.push(state.tasks[id].linkedEventId);
    if (state.events[id]) atomicRefs.push(...state.events[id].linkedTaskIds);
  }
  const checked = DomainCommandSchema.safeParse(input);
  const field = checked.success ? undefined : settlementField(checked.error.issues.map(issue => issue.path.join('.')));
  const issue = checked.success ? undefined : checked.error.issues[0];
  const detail = worldUpdateDetails(state, input, secrets, issue?.path);
  const explicit = checked.success && hasExplicitMoney(checked.data);
  if (checked.success && !explicit) {
    detail.code = 'schema_fields';
    detail.rule = 'explicit_currency_required';
  }
  if (issue) {
    detail.code = 'schema_fields';
    if (issue.code === 'invalid_type') {
      detail.rule = 'invalid_type';
      detail.expected = issue.expected;
      const actual = issue.path.reduce<unknown>((value, part) => value && typeof value === 'object' ? Reflect.get(value, part) : undefined, input);
      if (actual === undefined) detail.rule = 'required_field';
      else detail.actual = Array.isArray(actual) ? 'array' : actual === null ? 'null' : typeof actual;
    } else if (issue.code === 'invalid_union' && issue.path.at(-1) === 'type') {
      detail.rule = 'unknown_command';
    } else {
      detail.rule = 'value_constraint';
    }
  }
  return { input, writes, refs, atomicRefs, position: { group, commandIndex, groupIndex, category, ...(field ? { field } : {}), detail: { ...detail, partial: false } },
    invalid: explicit ? undefined : 'schema' };
}

export async function parsePartialWorld(text: string, state: GameState, draft: TurnDraft, allowMoments = true, repair?: WorldResponseOptions) {
  draft = effectiveDollDraft(state, draft);
  const response = readWorldResponse(text, repair);
  if (!response) throw missingWorldBlock(new AiError('invalid_output', undefined, { fieldPath: 'worldEnvelope.commandBlock' }), text, repair?.secrets);
  const { raw, formatWarning } = response;
  const parsed = rawWorldSchema.safeParse(raw);
  if (!parsed.success) throw diagnoseWorldSchema(worldValidationError(parsed.error, {}, raw), response, repair?.secrets);
  const existingLocations = new Set(Object.keys(state.locations));
  for (const command of draft.entities?.result.commands ?? [])
    if (command.type === 'CreateLocation') existingLocations.add(command.location.id);
  if (draft.variables?.validation === 'validated') {
    const variables = revalidateVariables(state, draft);
    for (const command of variables.commands)
      if (command.type === 'CreateLocation') existingLocations.add(command.location.id);
  }
  let index = 0;
  const partial: SkippedUpdate[] = [];
  const units = worldGroups.flatMap(group => parsed.data[group].map((input, groupIndex) => {
    const observation = group === 'worldCommands' && partialObservation(input, state, draft);
    const unit = worldUnit(observation ? observation.input : input, group, groupIndex, index++, state, existingLocations, repair?.secrets ?? []);
    if (observation) partial.push({ ...unit.position, reason: observation.reason, detail: {
      ...unit.position.detail, partial: true, path: 'changes', rule: observation.reason === 'time' ? 'after_scene_clock' : 'invalid_type',
    } });
    return unit;
  }));
  if (draft.entities) {
    const effective = effectiveEntityCandidate(state, draft, draft.variables?.result.commands ?? []);
    for (const unit of units) {
      try { assertWorldEntityDependencies(effective, [unit.input], state.tasks); }
      catch (error) {
        if (!(error instanceof EntityDependencyError)) throw error;
        if (!unit.invalid) {
          unit.invalid = 'dependency';
          Object.assign(unit.position.detail!, { code: error.code, rule: error.reason });
        }
      }
    }
  }
  const { result, skipped } = await isolateUpdates(units, selected => {
    const raw = { ...parsed.data };
    for (const group of worldGroups) raw[group] = selected.filter(unit => unit.position.group === group).map(unit => unit.input);
    return validateWorldCandidate(raw, state, draft, true, allowMoments);
  });
  const accepted = worldGroups.reduce((total, group) => total + result[group].length, 0);
  const discarded = worldDiscardedWrites.get(result);
  const rejected = new Set(skipped.map(update => update.commandIndex));
  const report = [...skipped, ...partial.filter(update => !rejected.has(update.commandIndex))];
  if (discarded?.length) {
    const world = units.filter(unit => unit.position.group === 'worldCommands' && !rejected.has(unit.position.commandIndex));
    for (const { index, fields, partial } of discarded) {
      const unit = world[index];
      if (unit) report.push({ ...unit.position, reason: 'conflict', detail: { ...unit.position.detail,
        fields: updateFields(fields), rule: 'scene_write_conflict', normalization: true, partial } });
    }
  }
  if (report.length || formatWarning || result.deferredEvents?.length)
    result.settlement = { skipped: report.sort((a,b) => a.commandIndex - b.commandIndex), accepted, ...(formatWarning ? { formatWarning: true } : {}) };
  if (response.recovered) repair?.onWorldRecovered?.(response.recovered);
  return result;
}

function variablePath(input: VariableStatement) {
  let path = input.ast?.path.nodes;
  if (!path) {
    const pathText = /^\s*[^\s=]+[\t ]+([^=\r\n]+?)[\t ]*(?:=|$)/u.exec(input.text)?.[1];
    const recovered = pathText ? parseVariablePath(pathText) : undefined;
    if (recovered?.ok) path = recovered.value.nodes;
  }
  if (!path) return [];
  return path[0]?.name === 'gameState' ? path.slice(1) : path;
}

/** 房产引用同批新借的房贷时，二者是同一笔按揭：购房失败，房贷也不单独结算。 */
function mortgageLink(name: string | undefined, target: ReturnType<typeof variablePath>[number] | undefined, value: unknown) {
  if (name !== 'economy' || target?.kind !== 'field' || target.name !== 'properties' || !value || typeof value !== 'object') return [];
  const property = Reflect.get(value, 'property') ?? value;
  const debtId = property && typeof property === 'object' ? Reflect.get(property, 'mortgageDebtId') : undefined;
  return typeof debtId === 'string' ? [debtId] : [];
}

function balanceSetKind(input: VariableStatement, state: GameState) {
  const ast = input.ast;
  if (ast?.operation !== 'set') return;
  const account = balancePathAccount(variablePath(input));
  if (!account) return;
  const income = parseBalanceReceipt(ast.value, account);
  if (income?.success && income.matchesAccount) return 'receipt';
  if (income || typeof state.economy.balances[account.currencyId]?.[account.kind] === 'number') return 'assignment';
}

function registersPurchase(path: ReturnType<typeof variablePath>) {
  const [root, target, field, nested, ...rest] = path;
  if (root?.kind !== 'root' && root?.kind !== 'field') return false;
  if (root.name === 'items') return target?.kind === 'id' && (!field || field.kind === 'field' && field.name === 'purchase' && !nested);
  return root.name === 'economy' && target?.kind === 'field' && assetTables.some(table => table === target.name) &&
    field?.kind === 'id' && (!nested || nested.kind === 'field' && nested.name === 'purchase' && !rest.length);
}

function variableUnit(input: VariableStatement, commandIndex: number,
  balanceLinks: { hasLooseBalanceChange: boolean; hasBalanceAssignmentPurchase: boolean },
  state: GameState, secrets: readonly string[]): UpdateUnit<VariableStatement> {
  const { ast } = input;
  const nodes = variablePath(input);
  const [root, target, action, nestedAction] = nodes;
  const name = root?.kind === 'root' || root?.kind === 'field' ? root.name : undefined;
  const id = target?.kind === 'id' ? target.id : undefined;
  const economyId = name === 'economy' && target?.kind === 'field' && action?.kind === 'id' ? action.id : undefined;
  const field = nodes.slice(1).filter(node => node.kind === 'field').at(-1);
  const value = name === 'harem' && target?.kind === 'field' && target.name === 'changes' && Array.isArray(ast?.value)
    ? ast.value.filter(edit => !isPregnancyChange(edit)) : ast?.value;
  // Each partner suggestion is checked against the retained NPCs. Losing one
  // creator must not discard the entire array (including other people's records).
  const refs = name === 'pureLove' && state.relationshipMode === 'pureLove' ? [] : structuredRefs(value, field?.name ?? '');
  // Creators and linked work records bind references. Existing NPC field updates do not
  // force all unrelated changes to the same NPC into one transaction.
  const createsLocation = name === 'locations' && id && !Object.hasOwn(state.locations, id);
  const createsEntity = name === 'locations' ? createsLocation : ast?.operation !== 'delete' && !action;
  const writes = id && (createsEntity || name === 'events' ||
    (name === 'items' && action?.kind === 'field' && action.name === 'purchase')) ? [id] : [];
  if (economyId && target?.kind === 'field' && (
    ['incomes', 'debts', 'properties', 'vehicles', 'otherAssets'].includes(target.name) && !nestedAction
    || ['properties', 'vehicles', 'otherAssets'].includes(target.name) && nestedAction?.kind === 'field' && nestedAction.name === 'purchase'
  )) writes.push(economyId);
  const currencyPath = name === 'economy' && target?.kind === 'field' && ['balances','currencies'].includes(target.name);
  const subject = currencyPath ? undefined : id ?? economyId;
  if (subject && !writes.length) refs.push(subject);
  const atomicRefs = name === 'tasks' || name === 'events'
    ? workLinks(ast?.value) : mortgageLink(name, target, ast?.value);
  const category: SkippedUpdate['category'] = name === 'items' ? 'item' : name === 'economy' ? 'economy'
    : name === 'npc' ? 'person' : name === 'tasks' ? 'task' : name === 'events' ? 'event' : 'state';
  const atomicKeys: string[] = [];
  const inputValue = ast?.value;
  const tradeId = inputValue && typeof inputValue === 'object' && 'tradeId' in inputValue ? inputValue.tradeId : undefined;
  if (typeof tradeId === 'string' && field && ['exchanges', 'purchase'].includes(field.name))
    atomicKeys.push(JSON.stringify(['exchange-purchase', tradeId]));
  if (economyId && target?.kind === 'field' && target.name === 'currencies') {
    writes.push('\0currency:' + economyId);
  } else if (ast) {
    const scan = (value: unknown) => {
      if (Array.isArray(value)) value.forEach(scan);
      else if (value && typeof value === 'object') for (const [key, part] of Object.entries(value)) {
        if (typeof part === 'string' && (key === 'currencyId' || key.endsWith('CurrencyId'))) refs.push('\0currency:' + part);
        else if (part && typeof part === 'object') scan(part);
      }
    };
    scan(ast.value);
    if (currencyPath && target.name === 'balances') {
      const currencyId = economyId ?? balancePathAccount(nodes)?.currencyId;
      if (currencyId) refs.push('\0currency:' + currencyId);
    }
  }
  if (haremPath(nodes)?.kind === 'changes') {
    // A newborn declaration and its actual parentage record settle together.
    for (const edit of Array.isArray(value) ? value : []) {
      if (!edit || typeof edit !== 'object' || Array.isArray(edit)) continue;
      const raw = edit.value;
      const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : undefined;
      for (const personId of edit.op === 'child' ? [value?.childNpcId] : [])
        if (typeof personId === 'string') atomicRefs.push(personId);
    }
  }
  // A failed balance overwrite may stand in for a purchase debit. Keep it with
  // that registration; income receipts stay eligible when the purchase is rejected.
  const balanceSet = balanceSetKind(input, state);
  const linkedPurchase = balanceLinks.hasBalanceAssignmentPurchase && (balanceSet === 'assignment' || registersPurchase(nodes));
  const independentIncome = balanceLinks.hasBalanceAssignmentPurchase && ast?.operation === 'set' && name === 'economy' &&
    target?.kind === 'field' && target.name === 'incomes' && action?.kind === 'id' && !nestedAction;
  if (linkedPurchase || balanceLinks.hasLooseBalanceChange && !balanceSet && !independentIncome &&
    (name === 'economy' || name === 'items' && (!action || action.kind === 'field' && action.name === 'purchase')))
    atomicKeys.push('loose-balance-and-inventory');
  // Index operations or transition commands consume the preceding value at the same path.
  // A whole protagonist update can write these same collections in the source protocol.
  const fields = id ? action?.kind === 'field' ? [action.name] : []
    : target?.kind === 'field' ? [target.name]
      : name === 'protagonist' && ast?.value && typeof ast.value === 'object' && !Array.isArray(ast.value) ? Object.keys(ast.value) : [];
  for (const field of fields) {
    if (['skills', 'currentWear', 'activeGoals', 'affinityChange', 'quantity'].includes(field))
      atomicKeys.push(JSON.stringify([name, id ?? null, field]));
  }
  const detail = textUpdateDetails(state, input, nodes, secrets);
  if (!ast) { detail.code = 'variable_text_syntax'; detail.rule = input.parseError; }
  return { input, writes, refs, atomicRefs, atomicKeys,
    position: { group: 'variables', commandIndex, groupIndex: commandIndex, category, detail: { ...detail, partial: false } },
    invalid: ast ? undefined : 'syntax' };
}

// Try concrete scene counterparts first. The formal projection still decides
// whether the old scene or another accepted move is also sufficient.
function addSceneDependencies(state: GameState, units: UpdateUnit<VariableStatement>[]) {
  type Position = { unit: UpdateUnit<VariableStatement>; value: string | null };
  type Presence = { unit: UpdateUnit<VariableStatement>; value: boolean };
  const people = new Map<string, { location?: Position; presence?: Presence }>();
  let hero: Position | undefined;
  for (const unit of units) {
    const ast = unit.input.ast;
    if (ast?.operation !== 'set') continue;
    const [root, target, field] = variablePath(unit.input);
    if (root?.kind !== 'root' && root?.kind !== 'field') continue;
    if (root.name === 'protagonist') {
      const value = !target && ast.value && typeof ast.value === 'object' && 'locationId' in ast.value
        ? ast.value.locationId : target?.kind === 'field' && target.name === 'locationId' ? ast.value : undefined;
      if (typeof value === 'string') hero = { unit, value };
    }
    if (root.name !== 'npc' || target?.kind !== 'id') continue;
    const person = people.get(target.id) ?? {};
    const object = !field && ast.value && typeof ast.value === 'object' ? ast.value : undefined;
    const location = field?.kind === 'field' && field.name === 'locationId' ? ast.value : object && 'locationId' in object ? object.locationId : undefined;
    const presence = field?.kind === 'field' && field.name === 'onScene' ? ast.value : object && 'onScene' in object ? object.onScene : undefined;
    if (typeof location === 'string' || location === null) person.location = { unit, value: location };
    if (typeof presence === 'boolean') person.presence = { unit, value: presence };
    people.set(target.id, person);
  }
  function tryAfter(unit: UpdateUnit<VariableStatement> | undefined, prerequisite: UpdateUnit<VariableStatement> | undefined) {
    if (unit && prerequisite && unit !== prerequisite)
      unit.verifyAfter = [...(unit.verifyAfter ?? []), prerequisite.position.commandIndex];
  }
  const oldHero = state.protagonist.locationId;
  const destination = hero?.value ?? oldHero;
  for (const [id, { location, presence }] of people) {
    const before = state.npc[id];
    const exact = location ? location.value : before?.locationId;
    if ((presence?.value ?? before?.onScene) && exact && exact === destination) {
      if (destination !== oldHero) {
        // An already-present NPC moving first would violate the old scene.
        if (before?.onScene || location?.unit === presence?.unit) tryAfter(location?.unit, hero?.unit);
        if (presence?.value && before?.locationId !== oldHero) tryAfter(presence.unit, hero?.unit);
      }
      if (presence?.value && before?.locationId !== oldHero && before?.locationId !== destination)
        tryAfter(presence.unit, location?.unit);
    }
    if (presence?.value === false && before?.onScene && location
      && (location.value === null || destination === oldHero && location.value !== destination))
      tryAfter(location.unit, presence.unit);
  }
  return hero;
}

export async function parsePartialEntities(text: string, state: GameState, draft: TurnDraft, repair?: JsonRepairOptions) {
  const { text: body, contactedNpcIds } = entityEnvelope(text, repair);
  const batch = await isolateVariableBatch(body, state, draft, 'entities', contactedNpcIds, repair);
  return { ...batch.result, ...cityPlanFor(state, body), contactedNpcIds: batch.contacts };
}

export async function parsePartialVariables(text: string, state: GameState, draft: TurnDraft, repair?: JsonRepairOptions) {
  return (await isolateVariableBatch(text, state, draft, 'scene', [], repair)).result;
}

export async function parseVariableBatch(text: string, state: GameState, draft: TurnDraft, phase: 'combined' | 'scene' | readonly string[]) {
  const batch = typeof phase === 'string' ? await isolateVariableBatch(text, state, draft, phase, [], undefined, false)
    : await isolateVariableBatch(text, state, draft, 'entities', phase, undefined, false);
  return batch.result;
}

// Recover only an explicit whole-entity set target, even when its value cannot be parsed.
// A field update, a similarly named location, or a reference cannot declare a new NPC.
function creationTarget(input: VariableStatement) {
  const [root, target, ...fields] = variablePath(input);
  const isSet = input.ast ? input.ast.operation === 'set' : /^\s*set\s/u.test(input.text);
  if (isSet && !fields.length && target?.kind === 'id' && IdSchema.safeParse(target.id).success &&
      (root?.kind === 'root' || root?.kind === 'field') && ['npc', 'organizations', 'locations'].includes(root.name))
    return { root: root.name, id: target.id };
}

async function isolateVariableBatch(text: string, state: GameState, draft: TurnDraft,
  phase: 'combined' | 'scene' | 'entities', contacts: readonly string[] = [], repair?: JsonRepairOptions, explicitMoney = true) {
  const envelope = commandEnvelope(text);
  if (!envelope) throw new AiError('variable_text_syntax', undefined, { variableStep: 'envelope', fieldPath: 'text.block_structure' });
  const statements = variableStatements(envelope.text, jsonCommandReader(repair ?? {}));
  if (!statements.ok) {
    const error = new AiError('variable_text_syntax', undefined, { variableStep: 'commands', fieldPath: `text.${statements.error.code}` });
    if (phase !== 'entities' && statements.clockValueError)
      throw annotateOpeningFailure(error, state, draft, {}, { timeRule: 'opening_json' });
    throw error;
  }
  // Opening objects carry a stationary clock. Strip arrival-only fields before
  // collecting references, or an isolated location will reject a valid clock.
  if (phase !== 'entities' && draft.turnKind === 'opening') {
    for (const statement of statements.value) {
      const [root, child] = variablePath(statement);
      if (statement.ast?.operation === 'set' && !child && root && 'name' in root && root.name === 'worldClock')
        statement.ast.value = stationaryClockValue(statement.ast.value);
    }
  }
  const hasLooseBalanceChange = statements.value.some(unit => {
    if (balanceSetKind(unit, state)) return false;
    if (/^\s*[^\s=]+\s+(?:gameState\.)?economy\.(?:(?:balances\[[^\]\s]+\]\.)?(?:cash|onlineBalance))\s*=/iu.test(unit.text)) return true;
    if (!unit.text.includes('=')) return false;
    const nodes = variablePath(unit);
    return nodes[2]?.kind === 'field' && balancePathAccount(nodes) !== undefined;
  });
  const hasBalanceAssignmentPurchase = statements.value.some(unit => balanceSetKind(unit, state) === 'assignment') &&
    statements.value.some(unit => registersPurchase(variablePath(unit)));
  // Independent roster edits may settle separately. Keep mixed household
  // transactions intact so a birth and its other family writes stay atomic.
  const roster = statements.value.flatMap(statement => {
    const ast = statement.ast;
    if (ast?.operation !== 'set' || haremPath(variablePath(statement))?.kind !== 'changes' ||
        !Array.isArray(ast.value) || ast.value.length < 2 || !ast.value.every(isHaremMembershipEdit)) return [statement];
    return ast.value.map(edit => ({ ...statement, ast: { ...ast, value: [edit] } }));
  });
  const units = (roster.length <= variableTextLimits.commandCount ? roster : statements.value)
    .map((statement,index) => variableUnit(statement,index,{hasLooseBalanceChange,hasBalanceAssignmentPurchase},state,repair?.secrets ?? []));
  // An unreadable household operation cannot identify its newborns. Keep same-batch
  // new NPCs with that failed operation instead of persisting an unlinked birth.
  const unknownFamilySources = units.filter(unit => {
    if (haremPath(variablePath(unit.input))?.kind !== 'changes') return false;
    const edits = unit.input.ast?.value;
    return !Array.isArray(edits) || edits.some(edit => {
      if (!edit || typeof edit !== 'object' || Array.isArray(edit) || typeof edit.op !== 'string') return true;
      if (edit.op !== 'child') return false;
      const value = edit.value;
      return !value || typeof value !== 'object' || Array.isArray(value) || typeof value.childNpcId !== 'string';
    });
  });
  if (unknownFamilySources.length) {
    for (const unit of unknownFamilySources) unit.atomicKeys = [...(unit.atomicKeys ?? []), 'harem-transaction'];
    for (const unit of units) {
      const [root, target] = variablePath(unit.input);
      if ((root?.kind === 'root' || root?.kind === 'field') && root.name === 'npc' && target?.kind === 'id' && !Object.hasOwn(state.npc,target.id) && unit.writes.length)
        unit.atomicKeys = [...(unit.atomicKeys ?? []),'harem-transaction'];
    }
  }
  const entityStage = phase === 'entities';
  // The existing read-only time preflight forbids all current entity writes
  // during a retrospective. Do not cache them and block every downstream retry.
  if (entityStage && state.relationshipMode === 'pureLove' && historicalPerspective(state, draft)) {
    for (const unit of units) if (!unit.invalid) {
      unit.invalid = 'permission';
      Object.assign(unit.position.detail!, { rule: 'time_preflight' });
    }
  }
  const creations = new Map<UpdateUnit<VariableStatement>, NonNullable<ReturnType<typeof creationTarget>>>();
  if (entityStage) for (const unit of units) {
    const target = creationTarget(unit.input);
    if (!target) continue;
    creations.set(unit, target);
    const ast = unit.input.ast;
    // An echoed path ID is redundant, only for whole entity declarations. An
    // inconsistent ID stays in the input and is rejected by the strict schema.
    if (ast?.operation === 'set' && ast.value && typeof ast.value === 'object' &&
        !Array.isArray(ast.value) && ast.value.id === target.id) delete ast.value.id;
    // A rejected duplicate creation does not own an already existing person's other changes.
    if (target.root === 'npc' && Object.hasOwn(state.npc, target.id) ||
        target.root === 'organizations' && Object.hasOwn(state.organizations, target.id)) unit.writes = [];
  }
  const newContacts = new Set([...creations.values()].filter(target => target.root === 'npc' && !Object.hasOwn(state.npc, target.id)).map(target => target.id));
  const counts = new Map<string, number>();
  for (const { id } of creations.values()) counts.set(id, (counts.get(id) ?? 0) + 1);
  const declarations = new Set(contacts.filter(id => newContacts.has(id) && counts.get(id) === 1));
  if (entityStage && state.playMode?.kind !== 'adventure') {
    const needsRegistration = new Map<string, number>();
    for (const [unit, target] of creations) {
      const value = unit.input.ast?.value;
      if (target.root === 'npc' && newContacts.has(target.id) && counts.get(target.id) === 1 && !declarations.has(target.id)
          && value && typeof value === 'object' && !Array.isArray(value) && value.onScene === false
          && !isRegisteredPhoneContact(PhoneContactSchema.safeParse(value.phoneContact).data))
        needsRegistration.set(target.id, unit.position.commandIndex);
    }
    // When a new offscreen NPC requires registration, try its creation with
    // the first valid separate registration. Other writes remain independent.
    for (const unit of units) {
      const ast = unit.input.ast;
      if (ast?.operation !== 'set') continue;
      const [root, target, field, ...extra] = variablePath(unit.input);
      if (!root || !('name' in root) || root.name !== 'npc' || target?.kind !== 'id' || field?.kind !== 'field' || extra.length) continue;
      const creator = needsRegistration.get(target.id);
      if (creator === undefined || creator >= unit.position.commandIndex) continue;
      const registers = field.name === 'phoneContact'
        ? isRegisteredPhoneContact(PhoneContactSchema.safeParse(ast.value).data)
        : field.name === 'contact' && RegisterContactInputSchema.safeParse(ast.value).success;
      if (registers) {
        unit.atomicRefs = [...(unit.atomicRefs ?? []), target.id];
        needsRegistration.delete(target.id);
      }
    }
  }
  if (phase === 'scene' && draft.entities) {
    const isolated = rejectedEntityIds(draft.entities.result);
    for (const unit of units) {
      if (!unit.invalid && [...unit.writes, ...unit.refs].some(id => isolated.has(id))) {
        unit.invalid = 'dependency';
        Object.assign(unit.position.detail!, { code: 'ENTITY_DEPENDENCY', rule: 'isolated_reference' });
      }
    }
  }
  const hero = addSceneDependencies(state, units);
  // A world-clock statement is the temporal basis shared by application groups.
  let invalidPathIndex: number | undefined;
  const clocks = entityStage ? [] : units.filter(unit => {
    const path = variablePath(unit.input);
    if (!path.length || !('name' in path[0])) return false;
    if (path[0].name === 'timeZone' || path[0].name === 'worldClock' && path.length !== 1)
      invalidPathIndex ??= unit.position.commandIndex;
    return path[0].name === 'worldClock' && path.length === 1;
  });
  if (invalidPathIndex !== undefined) {
    const error = new AiError('time_data', undefined, { commandIndex: invalidPathIndex,
      fieldPath: 'worldClock', domainRule: 'travel_location' });
    manualRetryOnly.add(error);
    throw annotateOpeningFailure(error, state, draft, { count: clocks.length }, { timeRule: 'opening_unrecognized' });
  }
  const required = new Set(clocks);
  let clockBase = state;
  let geographicBasis: ReturnType<typeof clockDestination> | undefined;
  for (const unit of clocks) {
    const ast = unit.input.ast;
    if (!ast || ast.operation !== 'set') {
      const error = new AiError('variable_text_syntax', undefined, { fieldPath: 'worldClock', commandIndex: unit.position.commandIndex,
        ...(draft.turnKind === 'opening' && { variableStep: 'commands' }) });
      throw annotateOpeningFailure(error, state, draft, { count: clocks.length }, { timeRule: unit.input.parseError === 'json_value' ? 'opening_json' : 'opening_unrecognized' });
    }
    normalizeClockCandidate(ast);
    if (!geographicBasis && draft.turnKind === 'regular' && ast.value && typeof ast.value === 'object') {
      try { clockBase = projectStoredEntities(state, draft); }
      catch { /* The compiler reports an invalid entity candidate in the existing diagnostic path. */ }
      geographicBasis = clockDestination(clockBase, units.flatMap(unit => unit.input.ast ? [unit.input.ast] : []));
    }
    const parsed = readClockInput(ast.value, geographicBasis?.destination === clockBase.protagonist.locationId);
    if (!parsed.success) {
      if (draft.turnKind !== 'opening') throw new InvalidClockCandidate(envelope.text, ast, unit.position.commandIndex, clocks.length === 1);
      // Openings have no single-clock repair. A missing at is a format error, not a travel-zone error.
      const error = new AiError('time_data', undefined, { commandIndex: unit.position.commandIndex, fieldPath: 'worldClock', variableStep: 'mapping' });
      manualRetryOnly.add(error);
      throw annotateOpeningFailure(error, state, draft, { count: clocks.length }, { timeRule: invalidOpeningValue(ast.value) });
    }
    if (typeof parsed.data === 'string' || geographicBasis &&
        typeof normalizeClockInput(clockBase, parsed.data, geographicBasis.destination, geographicBasis.locations) === 'string') continue;
    // Isolation may retry a bare basis before re-adding unrelated updates.
    // Keep the actual move and newly declared destination (including parents)
    // with the arrival clock on every trial, including the final projection.
    if (hero) required.add(hero.unit);
    const needed = new Set([parsed.data.locationId]);
    for (const id of needed) for (const target of units) {
      const declaration = creationTarget(target.input);
      if (declaration?.root !== 'locations' || declaration.id !== id) continue;
      required.add(target);
      const value = target.input.ast?.value;
      if (value && typeof value === 'object' && 'parentId' in value && typeof value.parentId === 'string')
        needed.add(value.parentId);
    }
  }
  if (!entityStage && hero?.value) {
    const destination = locationZone(state, hero.value);
    if (destination && destination !== currentSceneZone(state)) required.add(hero.unit);
  }
  const invalid = [...required].find(unit => unit.invalid || !unit.input.ast);
  if (invalid) {
    const cause = new AiError('time_data', undefined, { domainRule: 'travel_location', commandIndex: invalid.position.commandIndex });
    manualRetryOnly.add(cause);
    throw cause;
  }
  const optional = units.filter(unit => !required.has(unit));
  const { result: verified, skipped } = await isolateUpdates(optional, async selected => {
    const basis = units.filter(unit => required.has(unit) || selected.includes(unit));
    const ast = basis.map(unit => unit.input.ast!);
    const included = new Set(basis.flatMap(unit => {
      const target = creations.get(unit);
      return target?.root === 'npc' ? [target.id] : [];
    }));
    // Unknown declarations with no creator stay in every trial and fail the domain check.
    const declared = contacts.filter(id => !newContacts.has(id) || included.has(id));
    try {
      const result = entityStage ? await validateEntityStatements(ast, state, draft, declared, { declarations }, explicitMoney)
        : await validateVariableStatements(ast, state, draft, envelope.hasDescription, phase === 'scene', explicitMoney);
      return { result, contacts: declared };
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      const offset = error.details?.commandIndex;
      const failed = offset === undefined ? undefined : basis[offset];
      const rule = error.details?.domainRule;
      const travel = rule === 'clock_time_zone' || rule === 'clock_offset' || rule === 'travel_location' || rule === 'travel_duration';
      if (travel || failed && required.has(failed)) {
        const cause = new AiError(error.code, error.status, { ...error.details, commandIndex: failed?.position.commandIndex });
        if (travel || required.size > clocks.length) manualRetryOnly.add(cause);
        throw new BatchBasisFailure(cause);
      }
      const local = failed ? selected.indexOf(failed) : undefined;
      throw new AiError(error.code, error.status, { ...error.details, commandIndex: local });
    }
  }).catch((error: unknown) => {
    const cause = error instanceof BatchBasisFailure ? error.error : error;
    if (entityStage) throw cause;
    const malformedClock = !clocks.length && cause instanceof AiError && cause.details?.timeIssue?.timeRule === 'opening_missing'
      && units.some(unit => /^\s*(?:[a-z]+\s+)?(?:gameState\.)?worldClock\b/iu.test(unit.input.text));
    const index = cause instanceof AiError ? cause.details?.commandIndex : undefined;
    throw annotateOpeningFailure(cause, state, draft, {
      count: clocks.length, first: clocks[0]?.input.ast?.value,
      failedAt: clocks.find(unit => unit.position.commandIndex === index)?.input.ast?.value,
    }, malformedClock ? { timeRule: 'opening_unrecognized' } : undefined);
  });
  const { result } = verified;
  if (skipped.length || envelope.formatWarning)
    result.settlement = { skipped, accepted: result.commands.filter(command => command.commandId.startsWith(entityStage ? 'entity-v1:' : 'text-v1:')).length, ...(envelope.formatWarning ? { formatWarning: true } : {}) };
  if (entityStage && skipped.length) {
    const existing = new Set(allEntityIds(state));
    for (const command of result.commands) {
      if (command.type === 'CreateNpc') existing.add(command.npc.id);
      if (command.type === 'CreateOrganization') existing.add(command.organization.id);
      if (command.type === 'CreateLocation') existing.add(command.location.id);
    }
    for (const update of skipped) {
      update.group = 'entities';
      const target = creations.get(units[update.commandIndex]);
      if (target && !existing.has(target.id)) {
        result.rejectedSuggestions.push({ reason: isolatedEntityReason, reference: target.id });
        existing.add(target.id);
      }
    }
  }
  return entityStage ? { ...verified, result: dollVariableResult(state, result, 'entities', draft.useVariableStage ? null : undefined) } : verified;
}
