import { isSystemCommandType, systemFlowCommandTypes } from './systemFlow/protocol';
import type { RelationshipMode } from './pureLove/schema';
import type { DomainCommand } from './commands';

import { momentCommandTypes } from './phoneMoments';

type CommandType = DomainCommand['type'];

export const offscreenGroups = {
  worldCommands: [
    'CreateNpc', 'UpdateNpc', 'RecordNpcMemory', 'CreateLocation', 'CreateOrganization',
    'UpdateOrganization', 'RecordOrgRelation', 'RecordHistory', 'SchedulePhoneMessage', 'SeedTopic', 'ApplyHaremBackground', 'ApplyPureLoveBackground',
    ...momentCommandTypes,
  ],
  taskCommands: ['SaveTask'],
  eventCommands: ['SaveEvent', 'DeleteEvent'],
} as const satisfies Record<string, readonly CommandType[]>;

export const stageCommands = {
  entities: [
    'CreateNpc', 'UpdateNpc', 'RecordNpcMemory', 'PromoteNpc', 'RegisterContact', 'RecordPhoneMessage',
    'CreateOrganization', 'CreateLocation', 'ApplyHaremChanges', 'ApplyPureLoveChanges',
  ],
  scene: [
    'UpdateProtagonist', 'UpdateNpcProfile', 'UpdateLocation', 'SetEquipment', 'RegisterCurrency', 'ExchangeFunds', 'EstablishBalance', 'SpendFunds', 'TransferFunds', 'ReceiveIncome',
    'Borrow', 'RepayDebt', 'IncreaseDebt', 'UpdateDebtTerms', 'SetExpectedIncome', 'PurchaseItem', 'PurchaseVehicle', 'PurchaseProperty', 'PurchaseOtherAsset', 'AcquireAsset', 'UpdateAssetValuation', 'UpdateAssetDetails', 'DisposeAsset', 'ReacquireAsset', 'AcquireItem', 'UpdateItem',
    'LoseItem', 'TransferItem', 'SetWorldClock', 'SetSceneDescription', 'InitializeOpeningState',
    'UpdateOrganization', 'RecordOrgRelation', 'RecordOrgKnowledge', 'SaveEvent', 'SaveTask', 'ApplyHaremChanges', ...systemFlowCommandTypes,
  ],
  offscreen: Object.values(offscreenGroups).flat(),
} as const satisfies Record<string, readonly CommandType[]>;

export function allowedOffscreenCommand(group: keyof typeof offscreenGroups, type: CommandType, mode:'opening'|'regular') {
  const allowed: readonly CommandType[] = offscreenGroups[group];
  return allowed.includes(type) && (!['SchedulePhoneMessage','SeedTopic'].includes(type) || mode === 'regular');
}

export type VariablePhase = keyof typeof stageCommands;

export function commandsForPhase(phase: VariablePhase, mode: 'opening' | 'regular', historical = false, systemBound = false, relationship: RelationshipMode = 'harem') {
  const registered: readonly CommandType[] = stageCommands[phase];
  return registered.filter(type =>
    (relationship === 'pureLove' ? type !== 'ApplyHaremChanges' && type !== 'ApplyHaremBackground' : type !== 'ApplyPureLoveChanges' && type !== 'ApplyPureLoveBackground') &&
    (systemBound || !isSystemCommandType(type)) &&
    (!['SchedulePhoneMessage','SeedTopic'].includes(type) || mode === 'regular') &&
    (type !== 'InitializeOpeningState' || mode === 'opening') &&
    (type !== 'RecordHistory' || historical));
}
