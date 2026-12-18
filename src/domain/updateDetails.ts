import { protagonistKnownEvent } from './events/knowledge';
import { isProtagonistOnly } from './systemFlow/publicity';
import { IdSchema } from './common';
import type { DomainCommand } from './commands';
import type { GameState } from './state';
import type { UpdateDetail } from './updateSettlement';

type Target = NonNullable<UpdateDetail['target']>;
const namedFields = new Set(('name aliases identity identityKey age gender birthDate appearance personality temperament description parentId healthText emotionText profession professionDescription professionLongTermImpact publicStatus legalStatus locationId onScene lastInteractionAt skills relationshipText affinityChange activeGoals affinity affinityConfirmed operatingStatus ownershipText recalls privateProfile addressing phoneContact phoneMessages usualLocations detailedBackground habits relationshipNetwork appearedInStory specialProfile contact memories longTermMemories knownInformation protagonistRelation protagonistKnown leadership funds assetsEstimate liquidityEstimate relations financialBasis kind status goal goalText title completionCondition startAt endAt dueAt estimatedEndAt resolvedAt fixedEndAt actorRefs actorRef linkedEventId linkedTaskIds predecessorEventIds protagonistEntry entryIntent resolutionText result ownerRef quantity conditionText itemDetails referenceValue category questItem purchase transfer loss currentWear cash onlineBalance transfers balances currencies exchanges currencyId fromCurrencyId toCurrencyId minor sourceMinor targetMinor fee quote rate precision amount price account receivedAt expectedAt scheduleText source outstanding principal collateralAssetIds mortgageDebtId createdAtGameTime worldClock weatherText environmentText visibility text knowledgeKind knowledgeSource at deadline repaymentTerms changes state sceneState').split(' '));

export const knownUpdateField = (key: string) => namedFields.has(key);

export const updateFields = (names: readonly string[]) => [...new Set(names.filter(name => namedFields.has(name)))].slice(0, 12);

export function updateTarget(state: GameState, kind: Target['kind'], key?: unknown): Target {
  const id = IdSchema.safeParse(key);
  if (kind === 'protagonist') return { kind, id: state.protagonist.id, name: state.protagonist.name.slice(0, 80) };
  if (!id.success) return { kind };
  const keyId = id.data;
  const tables = {
    npc: state.npc, location: state.locations, organization: state.organizations, item: state.items,
    task: state.tasks, event: state.events, income: state.economy.incomes, debt: state.economy.debts,
  };
  const own = <T>(table: Record<string, T>) => Object.hasOwn(table, keyId) ? table[keyId] : undefined;
  const entry = Object.hasOwn(tables, kind) ? own(tables[kind as keyof typeof tables] as Record<string, object>)
    : kind === 'asset' ? own(state.economy.properties) ?? own(state.economy.vehicles) ?? own(state.economy.otherAssets)
      : kind === 'system' ? state.system?.tasks.find(task => task.id === keyId) : undefined;
  const npc = kind === 'npc' ? own(state.npc) : undefined;
  const event = kind === 'event' ? own(state.events) : undefined;
  const knownEvent = event && protagonistKnownEvent(event);
  const internal = kind === 'npc' && (!npc || isProtagonistOnly(npc) ||
    !(npc.onScene || npc.appearedInStory || state.contactNpcIds.includes(keyId)))
    || kind === 'event' && !knownEvent;
  const name = knownEvent?.title ?? (entry && ('name' in entry ? entry.name : 'title' in entry ? entry.title : 'goal' in entry ? entry.goal
    : 'source' in entry ? entry.source : undefined));
  return { kind, id: keyId, ...(internal ? { internal: true } : {}), ...(typeof name === 'string' ? { name: name.slice(0, 80) } : {}) };
}

/** Only named data used for display. Do not store a copy of a compiled command. */
export function describeDomainUpdate(
  state: GameState, value: unknown, command: DomainCommand['type'] | undefined,
): UpdateDetail {
  const row = object(value);
  const shapes = [
    ['npc', 'npc', 'npcId'], ['location', 'location', 'locationId'], ['organization', 'organization', 'organizationId'],
    ['item', 'item', 'itemId'], ['property', 'asset', 'assetId'], ['vehicle', 'asset', 'assetId'], ['asset', 'asset', 'assetId'],
    ['task', 'task', 'taskId'], ['event', 'event', 'eventId'], ['income', 'income', 'incomeId'], ['debt', 'debt', 'debtId'],
    ['entry', 'history', 'entryId'],
  ] as const;
  let target: Target | undefined;
  let record: Record<string, unknown> = {};
  for (const [field, kind, key] of shapes) {
    if (!Object.hasOwn(row, field) && !Object.hasOwn(row, key)) continue;
    // A referenced location in another command is not that command's subject.
    if (key === 'locationId' && !Object.hasOwn(row, field) && command !== 'UpdateLocation') continue;
    record = object(row[field]);
    target = updateTarget(state, command === 'ProposeSystemTask' || command === 'ResolveSystemTask' || command === 'UpdateSystemTask' ? 'system' : kind, row[key] ?? record.id);
    const name = record.name ?? record.title ?? record.goal;
    if (!target.name && kind !== 'npc' && kind !== 'event' && typeof name === 'string') target.name = name.slice(0, 80);
    if (kind === 'event' && record.visibility === 'hidden') target.internal = true;
    break;
  }
  if (!target && command) {
    if (command === 'UpdateProtagonist' || command === 'SetEquipment') target = updateTarget(state, 'protagonist');
    else if (command === 'SetWorldClock' || command === 'SetSceneDescription' || command === 'InitializeOpeningState') target = { kind: 'scene' };
    else if (/System/.test(command)) target = { kind: 'system' };
    else if (command === 'EstablishBalance' || command === 'RegisterCurrency' || /Funds/.test(command)) target = { kind: 'economy' };
    else if (/Moment|Topic|Phone/.test(command)) target = { kind: 'phone' };
  }
  const workId = target?.id;
  const action = command && (/^(Delete|Lose|Dispose)/.test(command) ? 'delete'
    : /^(Create|Acquire|Purchase|Borrow|Propose)/.test(command) ? 'create'
      : /^Record|^Register|^Schedule|^Seed/.test(command) ? 'append'
        : command === 'SaveTask' || command === 'SaveEvent' ? workId
          ? Object.hasOwn(command === 'SaveTask' ? state.tasks : state.events, workId) ? 'edit' : 'create'
          : undefined : 'edit');
  const fields = updateFields([...Object.keys(object(row.changes)), ...Object.keys(record), ...Object.keys(row)]);
  return { partial: false, ...(action ? { action } : {}), ...(target ? { target } : {}), ...(command ? { command } : {}),
    ...(fields.length ? { fields } : {}) };
}

export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
