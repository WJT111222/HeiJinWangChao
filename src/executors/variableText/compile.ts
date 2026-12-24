import { normalizeClockInput, projectedClock, readClockInput } from '../../domain/travelTime';
import type { ClockInputSchema } from '../../domain/travelTime';
import { z } from 'zod';
import { entityDeclarationOrder } from './declarationOrder';
import { projectStoredEntities } from '../../domain/entityCandidate';
import { haremAlias, haremPath } from './harem';
import { HaremChangesSchema } from '../../domain/harem/schema';
import { isPregnancyChange } from '../../domain/pregnancy';
import { PureLoveChangesSchema } from '../../domain/pureLove/schema';
import { compileSourceOperation, normalizeSourcePath, sourceValues, trackSourceValues } from './sourceSemantics';
import { SceneEventCreationSchema, SceneEventStateSchema } from '../../domain/events/schema';
import { OpeningInitialStateSchema } from '../../domain/openingInitialization';
import { DomainCommandSchema, fingerprint } from '../../domain/commands';
import type { DomainCommand } from '../../domain/commands';
import { hasExplicitMoney } from '../../domain/economy/commandContract';
import { CurrencyIdSchema, MinorUnitsSchema } from '../../domain/economy/money';
import { DataError, IdSchema } from '../../domain/common';
import { aggregateDomainDiagnostic } from './aggregateDiagnostics';
import { LocationChangesSchema, NpcProfileChangesSchema, variableCommandSchemas } from '../../domain/variableCommands';
import { GameStateSchema, LocationSchema, SaveShape } from '../../domain/state';
import type { GameState } from '../../domain/state';
import { openingTimeBase, openingTimeSelection, openingTimeZone, storyOpeningStartId, validStoryOpeningWindow, variablesChooseOpening } from '../../domain/openingTime';
import { variableCommandsForTurn } from '../../domain/turnProjection';
import type { JsonValue, ParsedVariableCommand } from '../../parsers/variableText';
import { balancePathAccount, compileTransaction } from './transactions';
import { compileEntity, linkPureLoveChanges, memoryInputSchema, orgKnowledgeInputSchema, textInputSchema as textValue } from './entities';
import { compileSystemOperation } from './systemFlow';
import { validateAst } from './ast';
import { digest, ExecutionContextSchema, failed } from './model';
import { diagnosticForRule, diagnosticForSchema } from './diagnostics';
import type { CommandOrigin, ExecutionError, ExecutionResult, VariableExecutionContext, VariableExecutionPlan } from './model';

const fields = new Map<string, Mapping>([
  ['protagonist.healthText', { operation: 'set', kind: 'protagonist', field: 'healthText' }],
  ['protagonist.emotionText', { operation: 'set', kind: 'protagonist', field: 'emotionText' }],
  ...['name', 'gender', 'background', 'locationId', 'profession', 'professionDescription', 'professionLongTermImpact', 'publicStatus', 'legalStatus', 'skills', 'appearance', 'personality', 'birthDate'].map((field): [string, Mapping] =>
    [`protagonist.${field}`, { operation: 'set', kind: 'protagonist', field }]),
  ['worldClock', { operation: 'set', kind: 'clock', field: 'worldClock' }],
  ['locations', { operation: 'set', kind: 'location', field: 'location' }],
  ['locations.state', { operation: 'set', kind: 'locationState', field: 'state' }],
  ...Object.keys(NpcProfileChangesSchema.shape).map((field): [string, Mapping] =>
    [`npc.${field}`, { operation: 'set', kind: 'npcProfile', field }]),
  ['npc.relationshipText', { operation: 'set', kind: 'npc', field: 'relationshipText' }],
  ['npc.healthText', { operation: 'set', kind: 'npc', field: 'healthText' }],
  ...['name', 'aliases', 'identity', 'locationId', 'onScene', 'lastInteractionAt', 'gender', 'privateProfile', 'addressing', 'phoneContact', 'appearedInStory', 'usualLocations', 'detailedBackground', 'habits', 'relationshipNetwork'].map((field): [string, Mapping] =>
    [`npc.${field}`, { operation: 'set', kind: 'npc', field }]),
  ['npc.memories', { operation: 'push', kind: 'memory', field: 'memories' }],
  ['npc.longTermMemories', { operation: 'push', kind: 'memory', field: 'longTermMemories' }],
  ['npc.knownInformation', { operation: 'push', kind: 'memory', field: 'knownInformation' }],
  ['items.conditionText', { operation: 'set', kind: 'itemState', field: 'conditionText' }],
  ['items.locationId', { operation: 'set', kind: 'itemState', field: 'locationId' }],
  ...['name', 'description', 'referenceValue', 'itemDetails', 'category', 'questItem'].map((field): [string, Mapping] =>
    [`items.${field}`, { operation: 'set', kind: 'itemState', field }]),
  ['items.quantity', { operation: 'add', kind: 'item', field: 'quantity' }],
  ['economy.cash', { operation: 'add', kind: 'expense', field: 'cash' }],
  ['economy.onlineBalance', { operation: 'add', kind: 'expense', field: 'onlineBalance' }],
] as const);
interface Mapping { operation: 'set' | 'add' | 'push'; kind: 'protagonist' | 'npc' | 'memory' | 'item' | 'itemState' | 'expense' | 'clock' | 'location' | 'locationState' | 'npcProfile'; field: string }
function lookup(command: ParsedVariableCommand): { mapping: Mapping; id?: string } | undefined {
  const [root, middle, last] = command.path.nodes;
  if (command.path.nodes.length === 1 && root.name === 'worldClock') {
    const mapping = fields.get('worldClock');
    return mapping ? { mapping } : undefined;
  }
  if (command.path.nodes.length === 2 && root.name === 'locations' && middle?.kind === 'id' && IdSchema.safeParse(middle.id).success) {
    const mapping = fields.get('locations');
    return mapping ? { mapping, id: middle.id } : undefined;
  }
  if (command.path.nodes.length === 2 && middle?.kind === 'field') {
    const mapping = fields.get(`${root.name}.${middle.name}`);
    if (mapping && ['protagonist', 'expense'].includes(mapping.kind)) return { mapping };
  }
  if (command.path.nodes.length === 3 && middle?.kind === 'id' && last?.kind === 'field') {
    const mapping = fields.get(`${root.name}.${last.name}`);
    if (mapping && ['npc', 'npcProfile', 'locationState', 'memory', 'item', 'itemState'].includes(mapping.kind) && IdSchema.safeParse(middle.id).success) return { mapping, id: middle.id };
  }
}
const locationInput = LocationSchema.omit({ id: true, timeZone: true });

/** Read the same batch's geographic basis without applying any state changes. */
export function clockDestination(base: GameState, ast: readonly ParsedVariableCommand[]) {
  let destination = base.protagonist.locationId;
  const locations = { ...base.locations };
  for (const entry of ast) {
    if (entry.operation !== 'set') continue;
    const command = normalizeSourcePath(entry);
    const [root, field] = command.path.nodes;
    if (root.name === 'protagonist') {
      if (!field || command.path.nodes.length === 2 && field.kind === 'field' && field.name === 'locationId') {
        const changes = variableCommandSchemas[0].shape.changes.safeParse(field ? { locationId: entry.value } : entry.value);
        if (changes.success && changes.data.locationId !== undefined) destination = changes.data.locationId;
      }
    } else if (root.name === 'locations') {
      const target = lookup(command);
      if (!target?.id) continue;
      const { id, mapping } = target;
      if (mapping.kind === 'location' && !Object.hasOwn(locations, id)) {
        const place = locationInput.safeParse(entry.value);
        if (place.success) locations[id] = { ...place.data, id };
      }
      if (mapping.kind === 'locationState' && Object.hasOwn(locations, id)) {
        const changes = LocationChangesSchema.safeParse(entry.value);
        if (changes.success && changes.data.parentId !== undefined)
          locations[id] = { ...locations[id], parentId: changes.data.parentId ?? undefined };
      }
    }
  }
  return { locations, destination };
}

function priorCommand(state: GameState, turnId: string, commandId: string) {
  const record = state.appliedCommands.find((entry) => entry.turnId === turnId && entry.commandId === commandId);
  if (!record) return undefined;
  // 指纹是既有幂等协议中的规范JSON，不把它当成任意代码或自由状态补丁。
  try { const parsed = DomainCommandSchema.safeParse(JSON.parse(record.fingerprint)); return parsed.success ? parsed.data : undefined; }
  catch { return undefined; }
}

// The live Entities parser can inspect the linked batch before admitting individual
// suggestions. Other callers (including strict replay) always compile the whole row.
export type PartnerBatch = {
  index: number; commandId: string; evidence: string; expectedRevision: number; changes: JsonValue[];
};
type EntityPartial = {
  collectPartner: (batch: PartnerBatch) => void;
  rejectHaremPregnancy: () => void;
};

export async function compileVariableCommands(input: readonly ParsedVariableCommand[], state: GameState,
  context: VariableExecutionContext, partial?: EntityPartial): Promise<ExecutionResult<VariableExecutionPlan>> {
  try { return await compileChecked(input, state, context, partial); }
  catch { return failed('transaction_failed'); }
}

async function compileChecked(input: readonly ParsedVariableCommand[], state: GameState,
  inputContext: VariableExecutionContext, partial?: EntityPartial): Promise<ExecutionResult<VariableExecutionPlan>> {
  const checkedAst = validateAst(input);
  if (!checkedAst.ok) return checkedAst;
  const stateCheck = GameStateSchema.safeParse(state), contextCheck = ExecutionContextSchema.safeParse(inputContext);
  if (!stateCheck.success) return failed('domain_validation_failed');
  if (!contextCheck.success) return failed('type_mismatch');
  const current = stateCheck.data, context = contextCheck.data, draft = context.draft, ast = checkedAst.value;
  if (draft.saveId !== current.saveId || draft.baseSaveRevision !== context.expectedRevision
    || current.revision < context.expectedRevision || current.journal.some((entry) => entry.turnId === draft.turnId)) return failed('revision_conflict');
  if (current.revision !== context.expectedRevision && !current.appliedCommands.some((entry) => entry.turnId === draft.turnId)) return failed('revision_conflict');
  if (!draft.story || draft.stageStatus.story !== 'ready' || draft.storyRevision < 1
    || draft.turnKind !== (current.turnNumber === 0 ? 'opening' : 'regular')) return failed('domain_validation_failed');
  let base: GameState, clock: string, systemCommands: DomainCommand[];
  try {
    base = openingTimeBase(current, draft, []);
    if (context.phase !== 'entities' && draft.entities) base = projectStoredEntities(base, draft);
    clock = openingTimeSelection(current, draft, [])?.endAt ?? base.worldClock;
    systemCommands = variableCommandsForTurn(current, draft, []);
    // 开局投影的精确重放：占位标记已在模拟副本清除，但保留原程序时钟幂等凭据。
    // 仅用同一Story重新校验该凭据，不把早于当前时间的startAt应用到已执行副本。
    const priorClock = priorCommand(current, draft.turnId, `opening-clock:${draft.storyRevision}`);
    if (!current.openingTimePending && priorClock?.type === 'SetWorldClock') {
      const replay = variableCommandsForTurn({ ...current, openingTimePending: true }, draft, []);
      if (replay.length !== 1 || fingerprint(replay[0]) !== fingerprint(priorClock)) return failed('duplicate_or_conflicting_command');
      systemCommands = replay;
    }
  } catch (error) {
    if (!(error instanceof DataError || error instanceof z.ZodError)) throw error;
    return failed('domain_validation_failed', null, [], aggregateDomainDiagnostic(error));
  }
  const textClocks = new Map<number, z.output<typeof ClockInputSchema>>();
  let geographicBasis: ReturnType<typeof clockDestination> | undefined;
  const openingClock = systemCommands.find((command) => command.type === 'SetWorldClock');
  for (let i = 0; i < ast.length; i++) {
    const entry = normalizeSourcePath(ast[i]);
    if (lookup(entry)?.mapping.kind !== 'clock') continue;
    const origin = { commandIndex: i + 1, source: entry.source };
    if (entry.operation !== 'set') return failed('unsupported_operation', origin);
    let stationary = false;
    let recordedArrival = false;
    if (draft.turnKind === 'regular' && entry.value && typeof entry.value === 'object') {
      geographicBasis ??= clockDestination(base, ast);
      stationary = geographicBasis.destination === base.protagonist.locationId;
      const prior = priorCommand(current, draft.turnId, `text-v1:s${draft.storyRevision}:c${i + 1}`);
      // A replay starts at the already settled location. Keep the original command fingerprint.
      recordedArrival = prior?.type === 'SetWorldClock' && !!prior.arrival &&
        fingerprint(entry.value) === fingerprint({ at: prior.worldClock, ...prior.arrival });
    }
    const time = readClockInput(entry.value, stationary && !recordedArrival);
    if (!time.success) return failed('type_mismatch', origin, [], diagnosticForSchema(entry, time.error));
    if (draft.turnKind === 'opening' && typeof time.data !== 'string') return failed('domain_validation_failed', origin, [], {
      validationRule: 'domain_schema', domainRule: 'travel_location', valuePath: 'worldClock', commandType: 'SetWorldClock',
    });
    const input = geographicBasis && !recordedArrival
      ? normalizeClockInput(base, time.data, geographicBasis.destination, geographicBasis.locations) : time.data;
    textClocks.set(i, input);
    const at = typeof input === 'string' ? input : input.at;
    // 兼容旧草稿：已有程序开局命令时，等值文本不重复写入。
    if (openingClock && Date.parse(at) !== Date.parse(openingClock.worldClock)) return failed('domain_validation_failed', origin, [], {
      validationRule: 'domain_schema', domainRule: 'opening_clock_conflict', valuePath: 'worldClock', commandType: 'SetWorldClock',
    });
    clock = openingClock?.worldClock ?? projectedClock(at, base.timeZone,
      typeof input === 'string' ? undefined : input);
  }
  // 变量的显式时钟优先。只在整批没有声明时复用已选正文，与其他程序命令一样没有文本行号。
  const startId = storyOpeningStartId(draft.storyRevision);
  if (draft.turnKind === 'opening' && context.phase !== 'entities' && !textClocks.size && variablesChooseOpening(draft)
      && (current.openingTimePending || priorCommand(current, draft.turnId, startId))) {
    const window = validStoryOpeningWindow(draft, openingTimeZone(current));
    if (window) {
      clock = window.endAt;
      systemCommands = [
        { type: 'SetWorldClock', commandId: startId, worldClock: window.startAt, evidence: '复用正文开局时间' },
        { type: 'SetWorldClock', commandId: `story-opening-end:${draft.storyRevision}`, worldClock: window.endAt, evidence: '复用正文开局时间' },
      ];
    }
  }
  const commands: DomainCommand[] = [...systemCommands];
  const origins: Array<CommandOrigin | null> = systemCommands.map(() => null);
  let partnerBatch: { index: number; command: ParsedVariableCommand; origin: CommandOrigin;
    common: { commandId: string; evidence: string }; prior?: DomainCommand } | undefined;
  const quantities = new Map(Object.values(base.items).map((item) => [item.id, item.quantity]));
  const values = sourceValues(base);
  const createdIds = new Set<string>();
  const formalReceipts: { id: string; key: string; replayed: boolean }[] = [];
  const balanceReceipts: { key: string; command: ParsedVariableCommand; origin: CommandOrigin }[] = [];
  const npcIds = new Set(Object.keys(base.npc));
  const npcIdentities = new Map(Object.values(base.npc).map(npc=>[npc.id,npc.identityKey]));
  const sceneEvents = new Map(Object.entries(base.events));
  const order = context.phase === 'entities' && context.adjacentDeclarations?.length ? entityDeclarationOrder(ast, new Set(context.adjacentDeclarations)) : ast.keys();
  for (const i of order) {
    const command = normalizeSourcePath(ast[i]), origin = { commandIndex: i + 1, source: command.source };
    const commandId = `${context.phase === 'entities' ? 'entity-v1' : 'text-v1'}:s${draft.storyRevision}:c${i + 1}`;
    const prior = priorCommand(current, draft.turnId, commandId);
    const common = { commandId, evidence: `文本变量指令第${i + 1}条` };
    let mapped: DomainCommand;
    const [root,node,field]=command.path.nodes;
    function missingNpcDiagnostic(commandType: 'UpdateNpc' | 'RecordNpcMemory') {
      // Only diagnose ordering when a later statement actually maps to a creation
      // of this ID. This does not establish contact or grant permission to execute it.
      const laterCreation = node?.kind === 'id' && ast.slice(i + 1).some(entry => {
        const later = normalizeSourcePath(entry);
        const [target, subject] = later.path.nodes;
        if (target.name !== 'npc' || subject?.kind !== 'id' || subject.id !== node.id || later.path.nodes.length !== 2) return false;
        const mapped = compileEntity(later, common, context.expectedRevision);
        return mapped?.ok && mapped.value.type === 'CreateNpc';
      });
      return { ...diagnosticForRule(command, 'domain_schema'), commandType,
        domainRule: laterCreation ? 'npc_creation_order' as const : 'missing_person' as const };
    }
    const household = haremPath(command.path.nodes);
    const sceneEvent=command.path.nodes.length===3 && root.name==='events' && node?.kind==='id' && field?.kind==='field'&&field.name==='sceneState';
    const orgKnown=command.path.nodes.length===3 && root.name==='organizations' && node?.kind==='id' && field?.kind==='field'&&field.name==='protagonistKnown';
    const transaction = await compileSourceOperation(command, values, base, quantities, prior, common, context.expectedRevision)
      ?? compileSystemOperation(command, common, Boolean(base.system) && context.phase !== 'entities')
      ?? compileTransaction(command, common, context.expectedRevision)
      ?? compileEntity(command, common, context.expectedRevision, node?.kind === 'id' ? npcIdentities.get(node.id) : undefined);
    if (command.path.nodes.length === 2 && root.name === 'opening' && node?.kind === 'field' && node.name === 'initialState') {
      if (command.operation !== 'set') return failed('unsupported_operation', origin);
      if (draft.turnKind !== 'opening') return failed('permission_denied', origin);
      const changes = OpeningInitialStateSchema.safeParse(command.value);
      if (!changes.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, changes.error));
      mapped = { ...common, type: 'InitializeOpeningState', changes: changes.data };
    } else if (command.path.nodes.length === 1 && (root.name === 'weatherText' || root.name === 'environmentText')) {
      if (command.operation !== 'set') return failed('unsupported_operation', origin);
      if (draft.turnKind !== 'regular') return failed('permission_denied', origin);
      const value = SaveShape[root.name].safeParse(command.value);
      if (!value.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, value.error));
      mapped = { ...common, type: 'SetSceneDescription', field: root.name, value: value.data };
    } else if (command.path.nodes.length === 2 && root.name === 'pureLove' && node?.kind === 'field' && node.name === 'changes') {
      if (context.phase !== 'entities' || current.relationshipMode !== 'pureLove') return failed('permission_denied', origin);
      if (command.operation !== 'set') return failed('unsupported_operation', origin);
      if (partnerBatch) return failed('duplicate_or_conflicting_command', origin);
      // 同一批次的 NPC 写入可以在本行之后。待编译完再关联，仍保留原位置及诊断行号。
      partnerBatch = { index: commands.length, command, origin, common, prior };
      continue;
    } else if (household) {
      if (current.relationshipMode === 'pureLove') return failed('permission_denied', origin);
      let value: unknown = command.value;
      if (household.kind === 'changes') {
        if (command.operation !== 'set') return failed('unsupported_operation', origin);
      } else {
        const alias = haremAlias(command, household, base, commands);
        if (!alias.ok) return failed(alias.error.code, origin, [], alias.error.diagnostic);
        value = alias.value;
      }
      if (partial && !prior && Array.isArray(value) && value.length) {
        const retained = value.filter(edit => {
          if (!isPregnancyChange(edit) || HaremChangesSchema.element.safeParse(edit).success) return true;
          partial.rejectHaremPregnancy();
          return false;
        });
        if (!retained.length) continue;
        value = retained;
      }
      const changes = HaremChangesSchema.safeParse(value);
      if (!changes.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, changes.error));
      mapped = {...common,type:'ApplyHaremChanges',expectedRevision:context.expectedRevision,changes:changes.data};
    } else if (root.name === 'events' && node?.kind === 'id' && command.path.nodes.length === 2) {
      if (command.operation !== 'set') return failed('unsupported_operation', origin);
      if (sceneEvents.has(node.id)) return failed('duplicate_or_conflicting_command', origin);
      const event = SceneEventCreationSchema.safeParse(command.value);
      if (!event.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, event.error));
      mapped = { ...common, type: 'SaveEvent', event: { ...event.data, id: node.id, sourceTurnIds: [draft.turnId] } };
      sceneEvents.set(node.id, mapped.event);
    } else if (sceneEvent && node.kind==='id') {
      if(command.operation!=='set')return failed('unsupported_operation',origin);
      const old=sceneEvents.get(node.id),delta=SceneEventStateSchema.safeParse(command.value);
      if(!old)return failed('entity_not_found',origin);
      if(!delta.success)return failed('type_mismatch',origin,[],diagnosticForSchema(command,delta.error));
      mapped={...common,type:'SaveEvent',event:{...old,...delta.data,sourceTurnIds:[...new Set([...old.sourceTurnIds,draft.turnId])]}};
      sceneEvents.set(node.id,mapped.event);
    } else if (orgKnown && node.kind === 'id') {
      if (command.operation !== 'push') return failed('unsupported_operation', origin);
      const entry = orgKnowledgeInputSchema.safeParse(command.value);
      if (!entry.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, entry.error));
      const id = `text-orgknow:${await digest([base.saveId, draft.turnId, draft.storyRevision, i + 1, node.id])}`;
      mapped = { ...common, type: 'RecordOrgKnowledge', organizationId: node.id, entry: { ...entry.data, id, learnedAt: clock } };
    } else if (transaction) {
      if (!transaction.ok) {
        const diagnostic = transaction.error.diagnostic;
        return failed(transaction.error.code, origin, [], diagnostic?.domainRule === 'missing_person'
          ? missingNpcDiagnostic('UpdateNpc') : diagnostic ?? diagnosticForRule(command, 'value_constraint'));
      }
      mapped = transaction.value;
    } else {
      const found = lookup(command);
      if (!found) return failed('unsupported_path', origin);
      const { mapping, id } = found;
      if (mapping.operation !== command.operation) return failed('unsupported_operation', origin);
      if (mapping.kind === 'protagonist' || mapping.kind === 'npc') {
        if (['healthText', 'emotionText', 'relationshipText'].includes(mapping.field)) {
          const text = textValue.safeParse(command.value);
          if (!text.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, text.error));
        }
        if (mapping.kind === 'protagonist') {
          const changes = variableCommandSchemas[0].shape.changes.safeParse({ [mapping.field]: command.value });
          if (!changes.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, changes.error, mapping.field));
          mapped = { ...common, type: 'UpdateProtagonist', expectedRevision: context.expectedRevision,
            protagonistId: base.protagonist.id, changes: changes.data };
        } else {
          if (!id || !npcIds.has(id)) return failed('entity_not_found', origin, [], missingNpcDiagnostic('UpdateNpc'));
          const changes = variableCommandSchemas[1].shape.changes.safeParse({ [mapping.field]: command.value });
          if (!changes.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, changes.error, mapping.field));
          mapped = { ...common, type: 'UpdateNpc', npcId: id, expectedRevision: context.expectedRevision, changes: changes.data };
        }
      } else if (mapping.kind === 'npcProfile') {
        if (!id || !npcIds.has(id)) return failed('entity_not_found', origin, [], missingNpcDiagnostic('UpdateNpc'));
        const changes = NpcProfileChangesSchema.safeParse({ [mapping.field]: command.value });
        if (!changes.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, changes.error, mapping.field));
        mapped = { ...common, type: 'UpdateNpcProfile', npcId: id, expectedRevision: context.expectedRevision, changes: changes.data };
      } else if (mapping.kind === 'locationState') {
        if (!id) return failed('unsupported_path', origin);
        const changes = LocationChangesSchema.safeParse(command.value);
        if (!changes.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, changes.error));
        mapped = { ...common, type: 'UpdateLocation', locationId: id, expectedRevision: context.expectedRevision, changes: changes.data };
      } else if (mapping.kind === 'clock') {
        if (openingClock) continue;
        const input = textClocks.get(i)!;
        if (typeof input === 'string') mapped = { ...common, type: 'SetWorldClock', worldClock: input };
        else {
          const { at, ...arrival } = input;
          mapped = { ...common, type: 'SetWorldClock', worldClock: at, arrival };
        }
      } else if (mapping.kind === 'location') {
        if (!id) return failed('unsupported_path', origin);
        const location = locationInput.safeParse(command.value);
        if (!location.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, location.error));
        mapped = { ...common, type: 'CreateLocation', location: { ...location.data, id } };
      } else if (mapping.kind === 'item' || mapping.kind === 'itemState') {
        if (!id) return failed('unsupported_path', origin);
        // 原始前值来自已有物品、同批创建/更新，或精确重放的既有命令指纹。
        const old = prior?.type === 'UpdateItem' && prior.itemId === id ? prior.expectedQuantity : quantities.get(id);
        if (old === undefined || old === 0) return failed('entity_not_found', origin);
        if (mapping.kind === 'item') {
          if (typeof command.value !== 'number' || !Number.isSafeInteger(command.value) || command.value === 0
            || !Number.isSafeInteger(old + command.value) || old + command.value < 0) return failed('invalid_quantity', origin);
          mapped = { ...common, type: 'UpdateItem', itemId: id, expectedRevision: context.expectedRevision,
            expectedQuantity: old, changes: { quantity: old + command.value }, quantityReason: command.value > 0 ? 'gain' : 'consumption' };
        } else {
          const reference = mapping.field === 'referenceValue' && typeof command.value === 'object' && command.value !== null;
          const valuation = reference ? z.strictObject({ currencyId: CurrencyIdSchema, minor: MinorUnitsSchema.nullable() }).safeParse(command.value) : undefined;
          if (valuation && !valuation.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, valuation.error));
          const changes = variableCommandSchemas[6].shape.changes.safeParse(valuation
            ? { referenceValue: valuation.data.minor, referenceCurrencyId: valuation.data.currencyId } : { [mapping.field]: command.value });
          if (!changes.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, changes.error, mapping.field));
          mapped = {...common,type:'UpdateItem',itemId:id,expectedRevision:context.expectedRevision,expectedQuantity:old,changes:changes.data};
        }
      } else if (mapping.kind === 'expense') {
        const account = mapping.field === 'cash' ? 'cash' : 'onlineBalance';
        if (typeof command.value !== 'number' || !Number.isSafeInteger(command.value) || command.value === 0) return failed('invalid_amount', origin);
        // 正向收入需要完整IncomeRecord；本轮不构造虚假收入。
        if (command.value > 0) return failed('unsupported_operation', origin);
        // 余额按原领域引擎的交易顺序统一检查，不能在这里仅看初始余额。
        mapped = { ...common, type: 'SpendFunds', account, amount: -command.value, purpose: '剧情消费' };
      } else {
        if (!id || !npcIds.has(id)) return failed('entity_not_found', origin, [], missingNpcDiagnostic('RecordNpcMemory'));
        const memory = await mapMemory(command, base, id, clock, context, common, i + 1, mapping.field);
        if (!memory.ok) return failed(memory.error.code, origin, [], memory.error.diagnostic);
        mapped = memory.value;
      }
    }
    const parsed = DomainCommandSchema.safeParse(mapped);
    if (!parsed.success) return failed('domain_validation_failed', origin, [], diagnosticForRule(command, 'domain_schema'));
    if (prior && fingerprint(prior) !== fingerprint(parsed.data)) return failed('duplicate_or_conflicting_command', origin);
    const c = parsed.data;
    if (context.explicitMoney && !prior && !hasExplicitMoney(c))
      return failed('type_mismatch', origin, [], { ...diagnosticForRule(command, 'domain_schema'),
        domainRule: 'explicit_currency_required', commandType: c.type });
    const created = c.type === 'AcquireItem' || c.type === 'PurchaseItem' ? c.item.id
      : c.type === 'PurchaseVehicle' ? c.vehicle.id : c.type === 'PurchaseProperty' ? c.property.id
      : c.type === 'PurchaseOtherAsset' || c.type === 'AcquireAsset' ? c.asset.id : c.type === 'ReceiveIncome' ? c.income.id
      : c.type === 'Borrow' ? c.debt.id : c.type === 'CreateLocation' ? c.location.id
      : c.type === 'CreateNpc' ? c.npc.id : c.type === 'CreateOrganization' ? c.organization.id : undefined;
    if (created !== undefined) {
      if (createdIds.has(created)) return failed('duplicate_or_conflicting_command', origin, [], {
        ...diagnosticForRule(command, 'domain_schema'), domainRule: 'duplicate_entity_id', commandType: c.type,
      });
      createdIds.add(created);
    }
    if (c.type === 'CreateNpc') { npcIds.add(c.npc.id); npcIdentities.set(c.npc.id,c.npc.identityKey); }
    if (c.type === 'ReceiveIncome') {
      const key = fingerprint({ ...c.income, id: undefined });
      if (balancePathAccount(command.path.nodes)) balanceReceipts.push({ key, command, origin });
      else formalReceipts.push({ id: c.income.id, key, replayed: prior !== undefined });
    }
    trackSourceValues(values, c);
    // 这里只计算UpdateItem所需的前值，不执行余额、归属或资产修改。
    if (c.type === 'AcquireItem' || c.type === 'PurchaseItem') quantities.set(c.item.id,c.item.quantity);
    if (c.type === 'UpdateItem') {
      const quantity = c.changes.quantity ?? c.expectedQuantity;
      if (quantity === 0) quantities.delete(c.itemId); else quantities.set(c.itemId,quantity);
    }
    commands.push(c); origins.push(origin);
  }
  // A fully matching formal record takes precedence over the balance-path fallback.
  // Defer the conflict until the formal candidate passes simulation, so an
  // independent fallback can still settle if the formal candidate is isolated.
  const ignoredIncomeOrigins = new Set<CommandOrigin>();
  let incomeOverlap: ExecutionError | undefined;
  if (balanceReceipts.length && formalReceipts.length) {
    const formalKeys = new Set(formalReceipts.map(receipt => receipt.key));
    const postedKeys = new Set(formalReceipts.filter(({ id, key, replayed }) => !replayed && Object.hasOwn(base.economy.incomes, id) &&
      fingerprint({ ...base.economy.incomes[id], id: undefined }) === key).map(receipt => receipt.key));
    for (const receipt of balanceReceipts) {
      if (!formalKeys.has(receipt.key)) continue;
      const conflict = failed('duplicate_or_conflicting_command', receipt.origin, [], {
        ...diagnosticForRule(receipt.command, 'domain_schema'), domainRule: 'income_receipt_shadowed', commandType: 'ReceiveIncome',
      });
      if (postedKeys.has(receipt.key)) return conflict;
      incomeOverlap ??= conflict.error;
      ignoredIncomeOrigins.add(receipt.origin);
    }
  }
  if (partnerBatch) {
    const { index, command, origin, common, prior } = partnerBatch;
    const linked = linkPureLoveChanges(command.value, commands);
    if (partial && !prior && Array.isArray(linked) && linked.length) {
      partial.collectPartner({ ...common, index: index - systemCommands.length, expectedRevision: context.expectedRevision, changes: linked });
    } else {
      const changes = PureLoveChangesSchema.safeParse(linked);
      if (!changes.success) return failed('type_mismatch', origin, [], diagnosticForSchema(command, changes.error));
      const batch: DomainCommand = { ...common, type: 'ApplyPureLoveChanges', expectedRevision: context.expectedRevision, changes: changes.data };
      if (prior && fingerprint(prior) !== fingerprint(batch)) return failed('duplicate_or_conflicting_command', origin);
      commands.splice(index, 0, batch);
      origins.splice(index, 0, origin);
    }
  }
  // 时间先应用，之后的互动/记忆统一使用本批最终时钟；其他指令保持文本顺序。
  // 不逐条提交或增加中间revision，倒退仍由原领域命令在整批模拟中拒绝。
  const entries = commands.map((command, index) => ({ command, origin: origins[index] }))
    .filter(({ origin }) => !origin || !ignoredIncomeOrigins.has(origin));
  const ordered = [...entries.filter((entry) => entry.command.type === 'SetWorldClock'),
    ...entries.filter((entry) => entry.command.type !== 'SetWorldClock')];
  const orderedCommands = ordered.map((entry) => entry.command);
  const priorTurn = current.appliedCommands.filter((entry) => entry.turnId === draft.turnId);
  const exactReplay = orderedCommands.length > 0 && orderedCommands.every((c) => priorTurn.some((old) => old.commandId === c.commandId && old.fingerprint === fingerprint(c)));
  if (priorTurn.length && (!exactReplay || priorTurn.length !== orderedCommands.length)) return failed('duplicate_or_conflicting_command');
  if (current.revision !== context.expectedRevision && !exactReplay) return failed('revision_conflict');
  return { ok: true, value: { version: 1, stateDigest: await digest(fingerprint(current)), contextDigest: await digest(fingerprint(context)),
    ast, commands: orderedCommands, origins: ordered.map((entry) => entry.origin), ...(incomeOverlap ? { incomeOverlap } : {}) } };
}

async function mapMemory(command: ParsedVariableCommand, state: GameState, npcId: string,
  clock: string, context: VariableExecutionContext, common: { commandId: string; evidence: string }, index: number,
  field: string): Promise<ExecutionResult<DomainCommand>> {
  const value = memoryInputSchema.safeParse(command.value);
  if (!value.success) return failed('type_mismatch', null, [], diagnosticForSchema(command, value.error));
  const memory = value.data;
  const prefix = memory.knowledgeKind === 'reported' ? '[转述]' : memory.knowledgeKind === 'suspected' ? '[推测]' : '';
  const text = prefix && !memory.text.startsWith(prefix) ? `${prefix}${memory.text}` : memory.text;
  const memoryId = `text-memory:${await digest([state.saveId, context.draft.turnId, context.draft.storyRevision, index, npcId])}`;
  return { ok: true, value: { ...common, type: 'RecordNpcMemory', npcId, expectedRevision: context.expectedRevision,
    knowledgeKind: memory.knowledgeKind, layer: field === 'longTermMemories' ? 'longTerm' : 'personal', addToKnownInformation: field === 'knownInformation',
    memory: { id: memoryId, text, knowledgeKind: memory.knowledgeKind, knowledgeSource: memory.knowledgeSource,
      visibility: memory.visibility, sourceTurnIds: [context.draft.turnId], affectedEntityRefs: [{ kind: 'npc', id: npcId }], createdAtGameTime: clock } } };
}
