import type { Contribution } from '../../types';

export const undo = {
  id: 'workflow_undo', domain: 'workflow', kind: 'action',
  description: '撤回最近一个已结算回合，恢复该回合前的存档并回填行动。不是撤销单项修改或丢弃草稿。待结算聊天跨时间线时，按玩家意图传 chatChoice=keep 保留或 discard 丢弃。',
  sources: ['src/services/storage/saveRepository.ts#undoTurn', 'src/ui/game/TurnUndoControl.tsx#TurnUndoControl'],
} as const;

export default { capabilities: [undo] } satisfies Contribution;
