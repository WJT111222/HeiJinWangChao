import { emptyPureLove } from '../../domain/pureLove/schema';
import { GameStateSchema } from '../../domain/state';
import { gameTime } from './game';
import { organizationDomainFixture } from './organizationDomainScenarios';

export function diaryArchive(count = 1000) {
  const { state, draft } = organizationDomainFixture('exploration', count + 1, [], []);
  const npcId = 'npc-a', identityKey = state.npc[npcId].identityKey;
  Object.assign(state.npc[npcId], { gender: 'female', age: 28 });
  state.contactNpcIds.push(npcId);
  const pureLove = emptyPureLove();
  const segmentId = 'PL_ARCHIVE_segment';
  pureLove.activeSegmentId = segmentId;
  pureLove.segments[segmentId] = {
    id: segmentId, npcId, identityKey, origin: 'manual', status: 'unconfirmed',
    history: [{ at: gameTime, turnId: state.journal[0].turnId, status: 'unconfirmed', reason: 'PL_ARCHIVE_history' }],
    timeline: [], keepsakes: [], promises: [], jointPlans: [],
  };
  const before = GameStateSchema.parse({ ...state, relationshipMode: 'pureLove', pureLove });
  const body = '手写纪念'.repeat(200);
  pureLove.diaries = state.journal.slice(1).map(({ turnId }, index) => ({
    id: 'PL_ARCHIVE_entry_' + index, segmentId, npcId, identityKey, turnId,
    at: new Date(Date.parse(gameTime) + (index + 1) * 60000).toISOString(),
    body: 'PL_ARCHIVE_start_' + index + body + 'PL_ARCHIVE_end_' + index,
  }));
  const after = GameStateSchema.parse({ ...state, relationshipMode: 'pureLove', pureLove });
  return { before, after, draft };
}
