import { requireData } from '../common';
import type { GameState } from '../state';
import { FormalStatusSchema, type PartnerSegment, type PartnerTransition } from './schema';
import { canEnd, relationshipIssue } from './validation';

function correctionSource(state: GameState) {
  const turn = state.journal.at(-1);
  requireData(turn, 'PARTNER_REFERENCE', '请先结算开局，再登记关系变更。');
  return { at: state.worldClock, turnId: turn.turnId, reason: '玩家修正关系' };
}

// Correct an existing episode on the private editor candidate. Binding another
// person remains a separate operation and never follows from this correction.
export function correctPartnerStatus(state: GameState, segmentId: string, status: PartnerSegment['status'],
  endedBy?: PartnerTransition['endedBy']): void {
  const love = state.pureLove;
  requireData(state.relationshipMode === 'pureLove' && love && !state.harem,
    'RELATIONSHIP_MODE_CONFLICT', '只有纯爱存档可以修正伴侣关系');
  const segment = love.segments[segmentId];
  requireData(segment?.id === segmentId && state.npc[segment.npcId]?.identityKey === segment.identityKey,
    'PARTNER_REFERENCE', '伴侣段落或稳定身份不符');
  const last = segment.history.at(-1)!;
  if (status === segment.status && endedBy === last.endedBy) return;
  const closed = segment.status === 'ended';
  const history = closed ? segment.history.slice(0, -1) : [...segment.history];
  const prior = history.at(-1)!;
  if (status === 'ended') {
    requireData(endedBy && endedBy !== 'replaced' && canEnd(prior.status, endedBy), 'PARTNER_CONFLICT', '请选择与原关系相符的结束类型。');
    const source = closed ? { ...last, reason: '玩家修正结束类型' } : correctionSource(state);
    history.push({ ...source, status, endedBy });
    if (!closed) delete love.activeSegmentId;
    Object.assign(segment, { history, status });
    return;
  }

  requireData(!love.activeSegmentId || love.activeSegmentId === segmentId,
    'PARTNER_CONFLICT', '已有现役伴侣，不能同时恢复另一段关系。');
  requireData(!endedBy && (status === 'unconfirmed' || FormalStatusSchema.safeParse(status).success),
    'PARTNER_CONFLICT', '请选择有效的正式关系。');
  let origin = segment.origin;
  if (prior.status !== status) {
    if (status === 'unconfirmed') {
      // An unconfirmed episode starts at the original binding. Retain that
      // boundary for every diary and shared record, removing false transitions.
      if (origin === 'story') origin = 'manual';
      history.length = 1;
      if (history[0].status !== status)
        history[0] = { ...history[0], status, reason: '玩家修正为尚未确立' };
    } else if (prior.status === 'unconfirmed' && (origin !== 'opening' || state.journal.length)) {
      history.push({ ...correctionSource(state), status });
    } else if (history.at(-2)?.status === status) {
      history.pop();
    } else {
      history[history.length - 1] = { ...prior, status, reason: '玩家修正关系' };
    }
  }

  if (closed) {
    // Reopening extends the original interval. Reuse the save's overlap rules.
    const restored = { ...segment, origin, history, status };
    const issue = relationshipIssue({ ...state, pureLove: { ...love, activeSegmentId: segmentId,
      segments: { ...love.segments, [segmentId]: restored } } });
    requireData(!issue, 'PARTNER_CONFLICT', issue ?? '');
  }
  Object.assign(segment, { origin, history, status });
  love.activeSegmentId = segmentId;
}
