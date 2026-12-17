import { GameStateSchema } from '../../domain/state';
import { diaryArchive } from './diaryArchive';
import { gameTime } from './game';

// Identical business state at every archive size. The current turn stays free for a new diary.
export function longPartnerArchive() {
  const { after: state, draft } = diaryArchive(1000);
  const love = state.pureLove!, segment = love.segments[love.activeSegmentId!];
  const person = state.npc[segment.npcId];
  state.haremGenderPreference = 'any';
  state.locations.hospital = { id: 'hospital', name: '成都医院' };
  Object.assign(person, { locationId: 'hospital', aliases: ['小宁'], identity: '急诊医师' });
  for (const [i, entry] of state.journal.entries()) {
    const at = new Date(Date.parse(gameTime) + i * 86400000).toISOString();
    entry.scene = { worldClock: at, locationId: 'chongqing' };
    entry.playerAction = '按大纲推进一天，安排走访，整理采访档案，再和朋友通信。';
    entry.story.narrative = i % 3 ? `第${i + 1}天，林舟在山城走访老街，记录各家搬迁的去向。`
      : `第${i + 1}天，${i % 2 ? person.name : person.aliases[0]}在成都值班，晚间才给林舟寄出回信。`;
    entry.story.summary = entry.story.narrative;
    state.worldClock = at;
    if (love.diaries[i]) Object.assign(love.diaries[i], { at, turnId: entry.turnId });
    if (i % 3 || i >= 900) continue;
    const n = i / 3 + 1;
    const source = { at, turnId: entry.turnId, reason: '整理来往信件' };
    segment.timeline.push({ ...source, id: 'event-' + n, occurredAt: at, text: `收到第${n}封回信。` });
    segment.keepsakes.push({ ...source, id: 'letter-' + n, name: `第${n}封信`, obtainedAt: at,
      description: '信封上画着柳树。', meaning: '异地时的挂念', status: '存放在书桌里' });
    segment.promises.push({ id: 'promise-' + n, history: [{ ...source, content: `回复第${n}封信`, status: 'fulfilled' }] });
    segment.jointPlans.push({ id: 'plan-' + n, history: [{ ...source, content: `整理第${n}期通讯`, status: 'completed' }] });
  }
  segment.activity = { at: state.worldClock, turnId: state.journal.at(-1)!.turnId, reason: '晚间值班',
    startedAt: state.worldClock, expectedEndAt: state.worldClock, observedLocationId: 'hospital', text: '收拾诊室' };
  return { state: GameStateSchema.parse(state), draft };
}
