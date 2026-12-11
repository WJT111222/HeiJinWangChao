// The optional scene protocol is shared by the text compiler and stage permissions.
export const systemFlowTextOperations = {
  proposeTask: 'ProposeSystemTask',
  resolveTask: 'ResolveSystemTask',
  updateTask: 'UpdateSystemTask',
  adjustStat: 'AdjustSystemStat',
  restockShop: 'RestockSystemShop',
} as const;

export const systemFlowCommandTypes = Object.values(systemFlowTextOperations);
const systemTypes = new Set<string>(systemFlowCommandTypes);
export const isSystemCommandType = (type: string) => systemTypes.has(type);
