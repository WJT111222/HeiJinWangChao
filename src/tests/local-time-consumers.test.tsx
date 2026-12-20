import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { daysUntilBirthday, personAge, refreshBirthday } from '../domain/birthdays';
import { bookCity } from '../domain/blackbook';
import { pendingOpeningClock } from '../domain/openingTime';
import { applySystemDelivery, commitCommands, type DomainCommand } from '../domain/commands';
import { worldEventSchedule } from '../domain/events/schedule';
import { npcSummaryCandidates } from '../domain/memories/npcMemory';
import { deliverPhone, schedulePhone } from '../domain/phone';
import { pregnancyIssue } from '../domain/pregnancy';
import { diaryPage } from '../domain/pureLove/diaryPage';
import { lastDiaryAt } from '../domain/pureLove/diaryRequest';
import { makeDiaryTask, retainedDiarySource } from '../domain/pureLove/diaryTask';
import { pureLoveContext } from '../domain/pureLove/projection';
import { GameStateSchema, type GameState } from '../domain/state';
import { settleSystemSources } from '../domain/systemFlow/autonomous';
import { settleSystemTasks, systemFlags, systemPoints } from '../domain/systemFlow/rules';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { systemTaskVisits } from '../domain/systemFlow/visits';
import { parseWorld } from '../services/validation/aiOutputs';
import { deriveAtmosphere, timeOfDayLabel } from '../ui/game/atmosphere';
import { CityBar, CityChapter } from '../ui/game/CityNight';
import { MobileStatus } from '../ui/game/MobileCity';
import { diffTurn } from '../ui/game/turnChanges';
import { dateTime, playerView } from '../ui/panels/playerView';
import { contactBirthdayReminders, phoneDateTime, upcomingLoans } from '../ui/phone/phoneView';
import { event, game, npc, story, task } from './fixtures/game';
import { householdFixture } from './fixtures/harem';
import { partnerAlbum } from './fixtures/partnerAlbum';
import { phoneGame } from './fixtures/phone';
import { proof, worldDraft, worldResult, worldState } from './fixtures/world';

const start = '2026-12-20T14:00:00+08:00';
const end = '2026-12-20T10:00:00-08:00';
const zone = 'America/Los_Angeles';

function inBeijing(state = game()) {
  state.worldClock = start;
  state.timeZone = 'Asia/Shanghai';
  state.openingCityId = 'beijing';
  state.locations.la = { id: 'la', name: '洛杉矶' };
  state.locations.beijing = { id: 'beijing', name: '北京' };
  state.protagonist.locationId = 'beijing';
  for (const actor of Object.values(state.npc)) if (actor.onScene) actor.locationId = 'beijing';
  return state;
}

function arrive(state: GameState, placeFirst = false, worldClock = end): DomainCommand[] {
  return [
    { type: 'SetWorldClock', commandId: placeFirst ? 'text-v1:s0:c2' : 'text-v1:s0:c1',
      worldClock, evidence: '抵达洛杉矶', arrival: { locationId: 'la', timeZone: zone, elapsedSeconds: 43200 } },
    { type: 'UpdateProtagonist', commandId: placeFirst ? 'text-v1:s0:c1' : 'text-v1:s0:c2',
      protagonistId: state.protagonist.id, changes: { locationId: 'la' }, expectedRevision: state.revision, evidence: '抵达洛杉矶' },
  ];
}

describe('所在地与原始记录', () => {
  it('北京飞洛杉矶后双端显示当地时间，旧章节保留原日期，伤势不因钟面切换被改写', () => {
    const state = inBeijing();
    state.protagonist.healthText = '足踝扭伤，休息观察';
    const next = commitCommands(state, 'arrival', state.revision, arrive(state));
    const desktop = renderToStaticMarkup(<CityBar state={next} />);
    const mobile = renderToStaticMarkup(<MobileStatus state={next} equipment={[]} onProfile={() => {}} onEconomy={() => {}} />);
    for (const html of [desktop, mobile]) {
      expect(html).toContain('2026/12/20 星期日');
      expect(html).toContain('10:00');
      expect(html).toContain('上午');
      expect(html).toContain('UTC-08:00');
      expect(html).toContain('洛杉矶');
    }
    expect(deriveAtmosphere(next)).toMatchObject({ hour: 10, time: 'day' });
    expect(next.protagonist.healthText).toBe(state.protagonist.healthText);
    expect(diffTurn(state, next).flatMap(g => g.rows).find(row => row.key === 'clock')).toMatchObject({
      oldValue: '2026/12/20 14:00', newValue: '2026/12/20 10:00 UTC-08:00', detail: '经过 12小时',
    });
    const scene = { worldClock: start, locationId: 'beijing', timeZone: 'Asia/Shanghai' };
    const chapter = renderToStaticMarkup(<CityChapter state={next} number={1} scene={scene} desktop={false} />);
    expect(chapter).toContain('2026/12/20 · 星期日 · 14:00');
    expect(chapter).toContain('北京');
    expect(next.openingCityId).toBe('beijing');
    expect(bookCity(next)).toBe('洛杉矶');
    next.locations.hotel = { id: 'hotel', name: '旅馆', parentId: 'la' };
    next.protagonist.locationId = 'hotel';
    expect(bookCity(next)).toBe('洛杉矶');
  });

  it('新 UTC 和旧 Z、尼泊尔及纽约重复小时均按保存时钟显示', () => {
    expect(dateTime('2026-12-20T20:00:00Z')).toBe('2026/12/21 04:00');
    expect(dateTime('2026-12-20T20:00:00+00:00')).toBe('2026/12/20 20:00 UTC+00:00');
    expect(timeOfDayLabel({ worldClock: '2026-12-20T20:00:00Z', timeZone: 'UTC' })).toBe('夜晚');
    expect(phoneDateTime('2026-12-20T23:30:00+05:45')).toBe('12月20日 23:30 UTC+05:45');
    expect(dateTime('2026-11-01T01:30:00-04:00')).toBe('2026/11/01 01:30 UTC-04:00');
    expect(dateTime('2026-11-01T01:30:00-05:00')).toBe('2026/11/01 01:30 UTC-05:00');
    expect(deriveAtmosphere({ worldClock: '2026-12-21T01:00:00+11:00', timeZone: 'Australia/Sydney',
      weatherText: '夏季阵雨' })).toMatchObject({ time: 'late', weather: 'rain' });
  });

  it('贷款倒数按当地日期跨过夏令时，跨区展示不改到期时刻与已读身份', () => {
    const state = phoneGame(), due = '2026-03-09T00:00:00-04:00';
    state.economy.debts.mortgage.dueAt = due;
    state.worldClock = '2026-03-08T00:00:00-05:00';
    state.timeZone = 'America/New_York';
    const before = upcomingLoans(state)[0];
    expect(Date.parse(due) - Date.parse(state.worldClock)).toBe(23 * 3600_000);
    expect(before).toMatchObject({ days: 1, deadline: '1 天后到期' });
    state.worldClock = '2026-03-08T12:00:00-07:00';
    state.timeZone = zone;
    expect(upcomingLoans(state)[0]).toMatchObject({ key: before.key, dueAt: due,
      localDue: '2026-03-08T21:00:00-07:00', days: 0, deadline: '今日到期' });
    expect(state.economy.debts.mortgage.dueAt).toBe(due);
    state.timeZone = 'Bad/Unknown';
    expect(upcomingLoans(state)[0]).toMatchObject({ deadline: '当地到期日待确认', days: undefined });
  });
});

describe('生日与关系', () => {
  it('跨年后飞回前一天，主角、联系人、新生儿年龄不倒退或重过生日', () => {
    const state = inBeijing();
    state.worldClock = '2027-01-01T00:05:00+08:00';
    const birthDate = { year: 1997, month: 1, day: 1 };
    state.protagonist.birthDate = birthDate;
    state.npc.friend = { ...npc('friend'), locationId: 'beijing', phoneContact: { status: 'known' }, birthDate, age: 30 };
    state.npc.baby = { ...npc('baby'), locationId: 'beijing', age: 0, birthDate: { ...birthDate, year: 2027 } };
    const arrival = '2026-12-31T20:05:00-08:00';
    const today = contactBirthdayReminders(state);
    const west = commitCommands(state, 'west', 0, arrive(state, false, arrival));
    west.turnNumber = 1;
    west.journal.push({ turnId: 'west', revision: west.revision, story, relatedActorRefs: [],
      scene: { worldClock: state.worldClock, locationId: 'beijing' } });
    expect(contactBirthdayReminders(west)).toEqual([]);
    expect(personAge(west.protagonist, west.worldClock, west)).toBe(30);
    expect(playerView(west).npc.map(n => n.age)).toEqual([30, 0]);
    const again = commitCommands(west, 'again', west.revision, [{ type: 'SetWorldClock', commandId: 'clock',
      worldClock: '2027-01-01T00:05:00-08:00', evidence: '当地午夜' }]);
    expect(contactBirthdayReminders(again)).toEqual(today);
    expect(again.protagonist.age).toBe(30);
    expect(again.npc.friend.age).toBe(30);
    expect(again.npc.baby.age).toBe(0);
  });

  it('年不详的闰日生日在平年按 3 月 1 日计一次，重进前一天不推算虚假出生年', () => {
    const before = '2026-02-28T23:58:00+14:00', birthday = '2026-03-01T00:10:00+14:00';
    const west = '2026-02-28T08:10:00-10:00', again = '2026-03-01T00:00:00-10:00';
    const person = { birthDate: { month: 2, day: 29 }, age: 30 };
    expect(daysUntilBirthday(person.birthDate, before)).toBe(1);
    refreshBirthday(person, birthday, before);
    refreshBirthday(person, west, birthday);
    expect(person.age).toBe(31);
    const history = game();
    history.journal.push({ turnId: 'west', revision: 1, story, relatedActorRefs: [],
      scene: { worldClock: birthday, locationId: 'chongqing' } });
    refreshBirthday(person, again, west, history);
    expect(person).toEqual({ birthDate: { month: 2, day: 29 }, age: 31 });
    refreshBirthday(person, '2027-03-01T00:00:00-10:00', again, history);
    expect(person.age).toBe(32);
  });

  it('普通 UTC 输入以纽约的正式日期为准，不会从收据提前计算生日', () => {
    const state = game();
    state.timeZone = 'America/New_York';
    state.worldClock = '2027-02-28T17:00:00-05:00';
    state.protagonist.birthDate = { month: 2, day: 29 };
    state.protagonist.age = 27;
    const before = commitCommands(state, 'evening', state.revision, [
      { type: 'SetWorldClock', commandId: 'later', worldClock: '2027-03-01T00:00:00Z', evidence: '纽约晚饭时' },
    ]);
    expect(before.worldClock).toBe('2027-02-28T19:00:00-05:00');
    expect(daysUntilBirthday(before.protagonist.birthDate!, before.worldClock, before)).toBe(1);
    const birthday = commitCommands(before, 'midnight', before.revision, [
      { type: 'SetWorldClock', commandId: 'next', worldClock: '2027-03-01T00:00:00-05:00', evidence: '纽约过零点' },
    ]);
    expect(birthday.protagonist.age).toBe(28);
  });

  it('已满周岁的伴侣在落地投影中保留年龄，普通档案仍按完整出生日期校验', () => {
    const state = inBeijing(partnerAlbum({ diaryCount: 1 }));
    state.worldClock = '2027-01-01T00:05:00+08:00';
    state.npc.partner.age = 30;
    state.npc.partner.birthDate = { year: 1997, month: 1, day: 1 };
    const west = commitCommands(state, 'west', state.revision, arrive(state, false, '2026-12-31T20:05:00-08:00'));
    expect(playerView(west).pureLove?.active?.person.age).toBe(30);
    const ordinary = inBeijing(partnerAlbum({ diaryCount: 1 }));
    ordinary.npc.partner.age = 18;
    ordinary.npc.partner.birthDate = { year: 2008, month: 12, day: 21 };
    expect(personAge(ordinary.npc.partner, ordinary.worldClock, ordinary)).toBe(17);
    expect(GameStateSchema.safeParse(ordinary).success).toBe(false);
  });

  it.each(['2026-03-01T00:10:00+08:00', '2026-02-28T16:10:00Z'])(
    '同一批在出发地过生日 %s 又飞回前日，再次过零点不重复增龄', midnight => {
    const state = inBeijing();
    state.worldClock = '2026-02-28T23:30:00+08:00';
    state.protagonist.birthDate = { month: 2, day: 29 };
    const commands = arrive(state, false, '2026-02-28T19:30:00-08:00');
    const west = commitCommands(state, 'west', 0, [
      { type: 'SetWorldClock', commandId: 'midnight', worldClock: midnight, evidence: '北京起飞' },
      ...commands,
    ]);
    west.turnNumber++;
    west.journal.push({ turnId: 'west', revision: west.revision, story, relatedActorRefs: [],
      scene: { worldClock: state.worldClock, timeZone: state.timeZone, locationId: 'beijing' } });
    expect(west.protagonist.age).toBe(31);
    expect(daysUntilBirthday(west.protagonist.birthDate!, west.worldClock, west)).toBeGreaterThan(360);
    const next = commitCommands(west, 'next', west.revision, [
      { type: 'SetWorldClock', commandId: 'again', worldClock: '2026-03-01T00:05:00-08:00', evidence: '抵达后过零点' },
    ]);
    expect(next.protagonist.age).toBe(31);
    expect(next.protagonist.birthDate).toEqual({ month: 2, day: 29 });
  });

  it('旧非东八偏移档在跨区前过生日，落地后的中间回执仍依据出发地旧日历', () => {
    const state = inBeijing();
    delete state.timeZone;
    state.worldClock = '2026-12-31T10:00:00-05:00';
    state.protagonist.birthDate = { year: 1996, month: 1, day: 1 };
    state.protagonist.age = 30;
    const west = commitCommands(state, 'west', 0, [
      { type: 'SetWorldClock', commandId: 'midnight', worldClock: '2026-12-31T11:30:00-05:00', evidence: '起飞' },
      ...arrive(state, false, '2026-12-31T19:00:00-08:00'),
    ]);
    west.turnNumber++;
    west.journal.push({ turnId: 'west', revision: west.revision, story, relatedActorRefs: [],
      scene: { worldClock: state.worldClock, locationId: 'beijing' } });
    expect(west.protagonist.age).toBe(31);
    expect(personAge(west.protagonist, west.worldClock, west)).toBe(31);
    expect(daysUntilBirthday(west.protagonist.birthDate!, west.worldClock, west)).toBeGreaterThan(360);
  });

  it('妊娠、子女及伴侣日记沿用绝对时刻与原来源，后写入的早期日记不覆盖最新日记', () => {
    const state = inBeijing(partnerAlbum({ diaryCount: 2 }));
    const love = state.pureLove!, segment = love.segments.reunion;
    const pregnancy = { status: 'confirmed' as const, startedAt: '2026-10-31T19:00:00+08:00', confirmedAt: start,
      estimatedDueAt: '2027-07-24T09:00:00+08:00', at: start, turnId: state.journal.at(-1)!.turnId,
      visibility: 'player_known' as const, reason: '就医确认' };
    segment.pregnancy = pregnancy;
    const target = { segmentId: segment.id, npcId: segment.npcId, identityKey: segment.identityKey, reason: '记录旅途' };
    const job = makeDiaryTask(state, null, [], target, false)!;
    const next = commitCommands(state, 'west', state.revision, arrive(state));
    expect(retainedDiarySource(next, job)).toBe(true);
    expect(makeDiaryTask(next, null, [job], target, false)).toBeUndefined();
    expect(next.pureLove?.segments.reunion.pregnancy).toEqual(pregnancy);
    expect(next.pureLove?.children).toEqual(love.children);
    expect(pureLoveContext(next, 'story', new Set())?.active?.pregnancy?.status).toBe('confirmed');
    const rows = next.pureLove!.diaries;
    rows.at(-2)!.at = end;
    rows.at(-1)!.at = start;
    expect(lastDiaryAt(next, target)).toBe(end);
    expect(diaryPage(next, {}).rows.slice(0, 2).map(row => row.at)).toEqual([end, start]);
    expect(GameStateSchema.safeParse(next).success).toBe(true);
    expect(pregnancyIssue({ ...pregnancy, startedAt: end }, Date.parse(end))).toBeDefined();
    const household = inBeijing(householdFixture(1));
    household.harem!.members['family-0'].pregnancy = pregnancy;
    const after = commitCommands(household, 'west', household.revision, arrive(household));
    expect(after.harem!.members['family-0'].pregnancy).toEqual(pregnancy);
    expect(after.harem!.children).toEqual(household.harem!.children);
  });
});

describe('回执和定时机制', () => {
  it.each([true, false])('先写地点为 %s 时只在实际抵达时签到，不把旅途算作两地停留', placeFirst => {
    const state = inBeijing();
    const system = state.system = initializeSystem(createSystemConfig('checkin'));
    const task = { kind: 'checkin' as const, goal: '到场签到', condition: '按时到场', status: 'active' as const,
      issuedAt: start, startsAt: '2026-12-20T08:00:00-08:00', deadline: '2026-12-20T09:00:00-08:00',
      reward: { points: 7, deliveries: [{ kind: 'money' as const, amount: 50, account: 'cash' as const }] } };
    system.tasks = [
      { ...task, id: 'origin', locationId: 'beijing' }, { ...task, id: 'early', locationId: 'la' },
      { ...task, id: 'on-time', locationId: 'la', deadline: end },
    ];
    const commands = arrive(state, placeFirst);
    const next = commitCommands(state, 'west', state.revision, commands);
    const route = systemTaskVisits(state, next, commands);
    expect(route).toEqual([{ locationId: 'beijing', from: start, until: start }, { locationId: 'la', from: end, until: end }]);
    for (const turnId of ['west', 'next']) settleSystemTasks(next, turnId, applySystemDelivery, route);
    expect(next.system!.tasks.map(t => t.status)).toEqual(['failed', 'failed', 'completed']);
    expect(next.system!.records.filter(row => row.kind === 'completed')).toHaveLength(1);
    expect(Object.values(next.economy.incomes)).toMatchObject([{ amount: 50, receivedAt: end }]);
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash! + 50);
  });

  it('定时积分、商城与关注度保留原 24 小时周期，同日及重复投影不重发', () => {
    const state = inBeijing();
    const system = state.system = initializeSystem(createSystemConfig('clown'));
    system.shop.lastStockAt = start;
    system.stats.find(stat => stat.id === 'attention')!.value = 50;
    system.pointSources = [{ kind: 'periodic', intervalHours: 24, points: 4 }];
    const points = systemPoints(system).value;
    expect(systemFlags(system, pendingOpeningClock).needsStock).toBe(false);
    const next = commitCommands(state, 'west', state.revision, arrive(state));
    settleSystemSources(next, state, 'west');
    expect(systemPoints(next.system!).value).toBe(points);
    expect(systemFlags(next.system!, end).needsStock).toBe(false);
    const later = { ...structuredClone(next), worldClock: '2026-12-20T22:30:00-08:00' };
    for (const turnId of ['evening', 'repeat']) settleSystemSources(later, next, turnId);
    expect(systemPoints(later.system!).value).toBe(points + 4);
    expect(later.system!.stats.find(stat => stat.id === 'attention')!.value).toBe(40);
    expect(later.system!.sourceProgress).toMatchObject({
      decayAt: '2026-12-20T22:00:00-08:00', periodic: { 0: '2026-12-20T22:00:00-08:00' },
    });
    expect(later.system!.records.filter(row => row.source === 'periodic')).toHaveLength(1);
    expect(systemFlags(later.system!, later.worldClock).needsStock).toBe(true);
  });

  it('动态世界按实际到期顺序推进，终态回执采用等值写法时不覆盖原当地表示', () => {
    const before = inBeijing();
    const actorRefs = [{ kind: 'npc' as const, id: 'worker' }];
    before.npc.worker = { ...npc('worker'), onScene: false };
    before.events.first = { ...event('first'), actorRefs, startAt: start, estimatedEndAt: '2026-12-20T20:00:00+08:00' };
    before.events.second = { ...event('second'), actorRefs, startAt: start, estimatedEndAt: '2026-12-20T08:00:00-08:00' };
    before.events.done = { ...event('done'), actorRefs, status: 'resolved', resolvedAt: start, resolutionText: '已交付' };
    const next = commitCommands(before, 'west', 0, arrive(before));
    expect(worldEventSchedule(before, next).due.map(row => row.eventId)).toEqual(['first', 'second']);
    const old = next.events.done;
    const equivalent = { ...old, startAt: '2026-10-17T17:00:00-07:00', resolvedAt: '2026-12-19T22:00:00-08:00' };
    const command = { type: 'SaveEvent' as const, commandId: 'already', evidence: '重述已经交付的事实', event: equivalent };
    const saved = commitCommands(next, 'quote', next.revision, [command]);
    expect(saved.events.done).toEqual(old);
    expect(command.event.startAt).toBe(equivalent.startAt);
    expect(() => commitCommands(next, 'bad', next.revision, [{ ...command, event: { ...equivalent, status: 'active' } }]))
      .toThrow(expect.objectContaining({ code: 'TERMINAL_EVENT' }));
    const formal = worldState();
    formal.events.done = { ...event('done'), status: 'resolved', resolvedAt: formal.worldClock, resolutionText: '交付' };
    const result = worldResult();
    result.eventCommands = [{ ...command, evidence: proof(), event: { ...formal.events.done,
      startAt: equivalent.startAt, resolvedAt: equivalent.startAt } }];
    expect(parseWorld(JSON.stringify(result), formal, worldDraft()).eventCommands).toEqual([]);
  });

  it('同一任务的起点和截止时刻保留原偏移，真实起点变化仍由原身份规则处理', () => {
    const state = game();
    const old = state.tasks.work = task('work');
    const at = '2026-10-17T17:00:00-07:00';
    const command = { type: 'SaveTask' as const, commandId: 'work', evidence: '继续办理',
      task: { ...old, startAt: at, dueAt: at, status: 'active' as const } };
    expect(commitCommands(state, 'turn', 0, [command]).tasks.work).toEqual({ ...old, status: 'active' });
    expect(() => commitCommands(state, 'turn', 0, [{ ...command, task: { ...command.task, startAt: '2026-10-17T16:00:00-07:00' } }]))
      .toThrow(expect.objectContaining({ code: 'TASK_ACTOR' }));
  });

  it('联系人的定时短信只送一次，旧偏移的记忆按真实时刻排序并排除未来内容', () => {
    const state = inBeijing();
    state.npc.friend = { ...npc('friend'), phoneContact: { status: 'known' }, onScene: false };
    const message = { messageId: 'arrival-note', npcId: 'friend', dueAt: '2026-12-21T01:00:00+08:00', text: '到后报平安' };
    schedulePhone(state, message, 'from');
    deliverPhone(state, 'before');
    expect(state.phone.scheduled).toHaveLength(1);
    const next = commitCommands(state, 'west', 0, arrive(state));
    deliverPhone(next, 'west');
    schedulePhone(next, { ...message, dueAt: '2026-12-20T09:00:00-08:00' }, 'repeat');
    deliverPhone(next, 'again');
    expect(next.phone.threads.friend.messages).toMatchObject([{ at: message.dueAt, id: message.messageId }]);
    expect(next.phone.scheduled).toHaveLength(0);
    const memory = (id: string, createdAtGameTime: string) => ({ id, text: id, createdAtGameTime, sourceTurnIds: ['west'],
      affectedEntityRefs: [{ kind: 'npc' as const, id: 'friend' }], visibility: 'npc_private' as const, knowledgeSource: '亲历' });
    next.npc.friend.memories = [memory('arrival', end), memory('later', '2026-12-20T10:30:00-08:00'), memory('first', start)];
    expect(npcSummaryCandidates(next, 'friend').map(row => row.id)).toEqual(['first', 'arrival']);
  });
});
