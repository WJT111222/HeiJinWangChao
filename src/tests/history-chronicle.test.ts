import { afterEach, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { commitCommands, DomainCommandSchema, fingerprint } from '../domain/commands';
import { validateVariableEdit } from '../domain/playerVariables';
import type { DomainCommand } from '../domain/commands';
import { GameStateSchema } from '../domain/state';
import { TimelineEntrySchema } from '../domain/events/schema';
import type { HistoryPoint, HistoryTime } from '../domain/history/time';
import { historyInstantLabel } from '../domain/history/time';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { projectTurn } from '../domain/turnProjection';
import { parseWorld, parseVariables } from '../services/validation/aiOutputs';
import { SaveRepository } from '../services/storage/saveRepository';
import { chronicle, historyCommand, historyEntry } from './fixtures/historyV2';
import { event, gameTime, task } from './fixtures/game';
import { worldDraft, worldState, worldResult, projectedTime } from './fixtures/world';
import { completeDraft, submission } from './fixtures/turn';

function scenario() {
  const state = worldState(), draft = worldDraft();
  const live = { ...event('investigation'), status: 'active' as const, actorRefs: [{kind:'npc' as const,id:'npc-a'}],
    estimatedEndAt: projectedTime, impact: 'minor' as const };
  state.events[live.id] = live;
  const ended = { ...live, status: 'resolved' as const, resolvedAt: projectedTime, resolutionText: '调查结束，修订了管理制度。', outcome: 'success' as const };
  const archive = historyCommand('investigation-history', { ...chronicle('investigation-concluded'), category:'world',scope:'organization',scopeText:'城市交通集团',
    basis:'event_result',time:{precision:'instant',at:live.startAt},endTime:{precision:'instant',at:projectedTime} });
  archive.entry.eventId = live.id;
  const finish: DomainCommand = {type:'SaveEvent',commandId:'finish',evidence:'调查已经实际结束',event:ended};
  return { state, draft, live, ended, archive, finish };
}
const result = (commands: DomainCommand[], eventCommands: DomainCommand[] = []) => ({...worldResult(commands),eventCommands});

it('同轮先RecordHistory后SaveEvent：最终结案状态支持归档，定位实际开始而非预计/结束时间', () => {
  const a=scenario(), before=structuredClone(a.state);
  const parsed=parseWorld(JSON.stringify(result([a.archive],[a.finish])),a.state,a.draft);
  const next=projectTurn(a.state,a.draft,[...parsed.worldCommands,...parsed.eventCommands]);
  expect(next.timeline[0].chronicle?.time).toEqual({precision:'instant',at:gameTime});
  expect(next.timeline[0].chronicle?.endTime).toEqual({precision:'instant',at:projectedTime});
  expect(next.events.investigation.status).toBe('resolved');
  expect(next.npc).toEqual(before.npc);expect(a.state).toEqual(before);
});
it.each(['scheduled','active','blocked'] as const)('世界%s事件不能提前归档，但普通史料仍可记录', status=>{
  const a=scenario();a.state.events.investigation={...a.live,status,estimatedEndAt:'2026-10-19T08:00:00+08:00'};
  expect(()=>parseWorld(JSON.stringify(result([a.archive])),a.state,a.draft)).toThrow();
  const ordinary={...a.archive,entry:{...a.archive.entry,chronicle:undefined,knowledgeKind:'reported' as const}};
  expect(()=>parseWorld(JSON.stringify(result([ordinary])),a.state,a.draft)).not.toThrow();
});
it('主角决定当时记录，不要求计划目标已完成；正文词语不参与重大性审批',()=>{
  const state=worldState(),draft=worldDraft();const command=historyCommand();
  command.entry.summary='决定创业，尚未成立公司，预计未来可能成功。';
  const output=parseWorld(JSON.stringify(result([command])),state,draft);
  const next=projectTurn(state,draft,output.worldCommands);expect(next.timeline).toHaveLength(1);expect(next.protagonist).toEqual(state.protagonist);
});
it('世界影响范围由模型声明且必填，不使用impact阈值',()=>{
  const a=scenario();expect(a.live.impact).toBe('minor');
  expect(()=>parseWorld(JSON.stringify(result([a.archive],[a.finish])),a.state,a.draft)).not.toThrow();
  const raw=JSON.parse(JSON.stringify(a.archive));delete raw.entry.chronicle.scope;
  expect(DomainCommandSchema.safeParse(raw).success).toBe(false);
});
it('历史旧事无事件实体仍可归档，不造预计时间、任务或实体',()=>{
  const command=historyCommand('old-world',{...chronicle('old-world',{precision:'season',year:2021,season:'winter',text:'2021年冬季'}),category:'world',scope:'country',scopeText:'架空国家',basis:'historical_event',endTime:{precision:'year',year:2021}});
  const state=worldState(),draft=worldDraft(),parsed=parseWorld(JSON.stringify(result([command])),state,draft);
  const next=projectTurn(state,draft,parsed.worldCommands);expect(next.events).toEqual({});expect(next.timeline[0].occurredAt).toBeUndefined();
});
it('未知时间保留待考，时间范围与已知发生时间不能冲突或在未来',()=>{
  const state=worldState(),draft=worldDraft();
  expect(()=>parseWorld(JSON.stringify(result([historyCommand('unknown',chronicle('unknown',{precision:'unknown',text:'青年时期'}))])),state,draft)).not.toThrow();
  for(const time of [
    {precision:'year' as const,year:2030},
    {precision:'range' as const,from:{precision:'day' as const,date:'2021-05-02'},to:{precision:'day' as const,date:'2021-05-01'}},
  ]) expect(()=>parseWorld(JSON.stringify(result([historyCommand('bad',chronicle('bad',time))])),state,draft)).toThrow();
  const conflict=historyCommand('conflict',chronicle('conflict',{precision:'year',year:2021}));conflict.entry.occurredAt=gameTime;
  expect(()=>parseWorld(JSON.stringify(result([conflict])),state,draft)).toThrow();
});
it('仅年/月份与当前季节的显示尾部不会被当成未来发生日期',()=>{
  const state=worldState(),draft=worldDraft();
  for(const time of [{precision:'month' as const,year:2026,month:10},{precision:'year' as const,year:2026},{precision:'season' as const,year:2026,season:'autumn' as const}])
    expect(()=>parseWorld(JSON.stringify(result([historyCommand('partial',chronicle('partial',time))])),state,draft)).not.toThrow();
});

const seasonNames = ['spring', 'summer', 'autumn', 'winter'] as const;
const seasonPoint = (season: typeof seasonNames[number], year = 2021): HistoryPoint => ({ precision: 'season', year, season });
it.each(seasonNames.flatMap((from, i) => seasonNames.map((to, j) => ({ from, to, valid: i <= j }))))(
  '同年季节方向 $from → $to：起止和range均按可确定的先后校验', ({ from, to, valid }) => {
    const state = worldState(), draft = worldDraft(), before = structuredClone(state);
    for (const category of ['world', 'protagonist'] as const) for (const range of [false, true]) {
      const time: HistoryTime = range ? { precision: 'range', from: seasonPoint(from), to: seasonPoint(to) } : seasonPoint(from);
      const base = { ...chronicle('season-check', time), endTime: seasonPoint(to) };
      const command = historyCommand('season-check', category === 'world'
        ? { ...base, category, scope: 'region', scopeText: '合成地区', basis: 'historical_event' } : base);
      const parse = () => parseWorld(JSON.stringify(result([command])), state, draft);
      if (valid) {
        const parsed = parse(), next = projectTurn(state, draft, parsed.worldCommands);
        expect(next.timeline[0].chronicle).toEqual(command.entry.chronicle);
        expect(next.timeline[0].occurredAt).toBeUndefined();
        expect(GameStateSchema.parse(next).timeline).toEqual(next.timeline);
      } else {
        expect(parse).toThrow();
        const checked = GameStateSchema.safeParse({ ...state, timeline: [historyEntry(command.entry.id, command.entry.chronicle!)] });
        expect(checked.success).toBe(false);
        if (!checked.success) expect(checked.error.issues).toEqual(expect.arrayContaining([
          expect.objectContaining({ path: ['timeline', 0, 'chronicle', range ? 'time' : 'endTime'], message: range ? '历史时间范围倒置' : '历史开始晚于结束' }),
        ]));
      }
    }
    expect(state).toEqual(before);
  },
);
it.each([
  ['跨年冬到春', seasonPoint('winter'), seasonPoint('spring', 2022)],
  ['跨年精确时刻', { precision: 'instant', at: '2021-12-31T23:59:59+08:00' }, { precision: 'day', date: '2022-01-01' }],
  ['冬季与十二月重叠', seasonPoint('winter'), { precision: 'month', year: 2021, month: 12 }],
  ['冬季与全年重叠', seasonPoint('winter'), { precision: 'year', year: 2021 }],
  ['全年与春季重叠', { precision: 'year', year: 2021 }, seasonPoint('spring')],
  ['春季与三月重叠', seasonPoint('spring'), { precision: 'month', year: 2021, month: 3 }],
  ['春季与边界时刻重叠', seasonPoint('spring'), { precision: 'instant', at: '2021-03-01T00:00:00+08:00' }],
] satisfies [string, HistoryPoint, HistoryPoint][])('%s不根据显示排序强判倒置', (_, from, to) => {
  for (const time of [from, { precision: 'range', from, to } satisfies HistoryTime]) {
    const command = historyCommand('overlap', { ...chronicle('overlap', time), endTime: to });
    expect(() => parseWorld(JSON.stringify(result([command])), worldState(), worldDraft())).not.toThrow();
  }
});
it('范围重叠保守接受；精确到毫秒的确定倒置、未来季节与跨年倒置拒绝', () => {
  const springToWinter: HistoryTime = { precision: 'range', from: seasonPoint('spring'), to: seasonPoint('winter') };
  const ending: HistoryTime = { precision: 'range', from: { precision: 'year', year: 2020 }, to: seasonPoint('summer') };
  const command = historyCommand('overlap', { ...chronicle('overlap', springToWinter), endTime: ending });
  expect(() => parseWorld(JSON.stringify(result([command])), worldState(), worldDraft())).not.toThrow();
  for (const [from, to] of [
    [seasonPoint('spring'), { precision: 'instant', at: '2021-02-28T23:59:59.999+08:00' }],
    [seasonPoint('winter'), { precision: 'month', year: 2021, month: 11 }],
    [seasonPoint('spring', 2022), seasonPoint('winter')],
  ] satisfies [HistoryPoint, HistoryPoint][]) {
    const bad = historyCommand('bad', { ...chronicle('bad', from), endTime: to });
    expect(() => parseWorld(JSON.stringify(result([bad])), worldState(), worldDraft())).toThrow();
  }
  // 当前世界为2026年10月：全年/秋季有重叠可能；冬季尚未进入其最早可能月份。
  const future = historyCommand('future', chronicle('future', seasonPoint('winter', 2026)));
  expect(() => parseWorld(JSON.stringify(result([future])), worldState(), worldDraft())).toThrow();
});
it('未开始即取消不可假称已发生；撤销决定可独立记录，时间使用撤销时刻',()=>{
  const a=scenario();a.live.startAt='2026-10-20T08:00:00+08:00';a.live.estimatedEndAt='2026-10-20T09:00:00+08:00';a.live.status='active';
  a.state.events.investigation={...a.live,status:'scheduled'};
  const cancelled:DomainCommand={...a.finish,event:{...a.live,status:'cancelled',resolvedAt:projectedTime,resolutionText:'撤销原定计划',outcome:'cancelled'}};
  const c=a.archive.entry.chronicle!;if(c.category!=='world')throw Error();c.time={precision:'instant',at:a.live.startAt};
  expect(()=>parseWorld(JSON.stringify(result([a.archive],[cancelled])),a.state,a.draft)).toThrow();
  c.basis='cancellation_decision';c.time={precision:'instant',at:projectedTime};
  expect(()=>parseWorld(JSON.stringify(result([a.archive],[cancelled])),a.state,a.draft)).not.toThrow();
});
it('Variables已合法完成的现场事件可由World只记录历史，无终态二次写入',()=>{
  const a=scenario();a.state.events.investigation={...a.live,actorRefs:[{kind:'protagonist',id:'hero'}]};
  a.draft.variables!.result.commands.push({...a.finish,event:{...a.ended,actorRefs:[{kind:'protagonist',id:'hero'}]}});
  const parsed=parseWorld(JSON.stringify(result([a.archive])),a.state,a.draft);
  expect(parsed.eventCommands).toEqual([]);expect(projectTurn(a.state,a.draft,parsed.worldCommands).timeline).toHaveLength(1);
  expect(()=>parseVariables(JSON.stringify({commands:[a.archive],rejectedSuggestions:[],unresolved:[]}),a.state,a.draft)).toThrow();
});
it('双视角共享里程碑与时刻，重复同类和时间冲突拒绝',()=>{
  const a=scenario(),hero=historyCommand('hero-history',chronicle('investigation-concluded'));
  a.archive.entry.chronicle!.relations=[{kind:'parallel',entryId:hero.entry.id}];hero.entry.chronicle!.relations=[{kind:'parallel',entryId:a.archive.entry.id}];
  expect(()=>parseWorld(JSON.stringify(result([a.archive,hero],[a.finish])),a.state,a.draft)).not.toThrow();
  expect(()=>parseWorld(JSON.stringify(result([a.archive,hero,historyCommand('duplicate',chronicle('investigation-concluded'))],[a.finish])),a.state,a.draft)).toThrow();
  hero.entry.chronicle!.time={precision:'instant',at:projectedTime};
  expect(()=>parseWorld(JSON.stringify(result([a.archive,hero],[a.finish])),a.state,a.draft)).toThrow();
});
it('更正/新进展追加独立节点；不改旧记录，关系环/自引用/不存在引用拒绝',()=>{
  const state=worldState(),first=historyCommand();const before=commitCommands(state,'first',0,[first]);
  const nextCommand=historyCommand('correction',chronicle('correction'));nextCommand.entry.chronicle!.relations=[{kind:'corrects',entryId:first.entry.id}];
  const next=commitCommands(before,'second',before.revision,[nextCommand]);expect(next.timeline[0]).toEqual(before.timeline[0]);
  expect(commitCommands(next,'second',before.revision,[nextCommand])).toEqual(next);
  for(const id of ['missing','correction']) {const invalid=structuredClone(nextCommand);invalid.entry.chronicle!.relations=[{kind:'follows',entryId:id}];expect(()=>commitCommands(before,'bad',before.revision,[invalid])).toThrow();}
  const second=historyCommand('two',chronicle('two'));first.entry.chronicle!.relations=[{kind:'follows',entryId:'two'}];second.entry.chronicle!.relations=[{kind:'corrects',entryId:first.entry.id}];
  expect(()=>commitCommands(state,'cycle',0,[first,second])).toThrow();
});
it('来源回合、实体和长内容均结构性拒绝，不部分改动',()=>{
  const state=worldState(),draft=worldDraft(),before=structuredClone(state);
  for(const alter of [
    (c:ReturnType<typeof historyCommand>)=>{c.entry.chronicle!.supportingTurnIds=['invented-turn'];},
    (c:ReturnType<typeof historyCommand>)=>{c.entry.actorRefs=[{kind:'npc',id:'missing'}];},
    (c:ReturnType<typeof historyCommand>)=>{c.entry.chronicle!.narrative='甲'.repeat(3001);},
  ]) {const c=historyCommand();alter(c);expect(()=>parseWorld(JSON.stringify(result([c])),state,draft)).toThrow();expect(state).toEqual(before);}
  const c=historyCommand();c.entry.chronicle!.supportingTurnIds=[draft.turnId];expect(()=>parseWorld(JSON.stringify(result([c])),state,draft)).not.toThrow();
});
it('归档后同轮调查后继与任务继续成立，旧史不参与排程或认知广播',()=>{
  const a=scenario();const follow={...a.live,id:'followup',startAt:projectedTime,estimatedEndAt:'2026-10-19T08:00:00+08:00',predecessorEventIds:['investigation']};
  const raw=result([a.archive],[a.finish,{type:'SaveEvent',commandId:'followup',evidence:'后续调查',event:follow}]);
  raw.taskCommands=[{type:'SaveTask',commandId:'job',evidence:'后台职责',task:{...task('followup-task'),actorRef:{kind:'npc',id:'npc-a'},startAt:projectedTime,dueAt:'2026-10-19T08:00:00+08:00',linkedEventId:'followup'}}];
  const parsed=parseWorld(JSON.stringify(raw),a.state,a.draft),next=projectTurn(a.state,a.draft,[...parsed.worldCommands,...parsed.taskCommands,...parsed.eventCommands]);
  expect(next.events.followup.linkedTaskIds).toEqual(['followup-task']);expect(next.events.investigation.status).toBe('resolved');expect(next.npc).toEqual(a.state.npc);
});
it('旧V6/普通历史及旧候选继续合法；旧strict客户端会拒绝新字段而非删字段覆盖',()=>{
  const state=worldState(),old={...historyEntry('old'),chronicle:undefined,knowledgeKind:'reported' as const};state.timeline=[old];
  expect(GameStateSchema.parse(state).timeline[0].chronicle).toBeUndefined();
  const legacy=TimelineEntrySchema.omit({chronicle:true});expect(legacy.safeParse(JSON.parse(JSON.stringify(old))).success).toBe(true);
  const modern=historyEntry('new');expect(legacy.safeParse(modern).success).toBe(false);expect(modern.chronicle).toBeDefined();
});

const repositories:SaveRepository[]=[];afterEach(()=>repositories.splice(0).forEach(repo=>repo.close()));
it('季节纪事正式Commit重验：倒置整批拒绝，合法模糊精度保存重载及撤回不造日期', async () => {
  const factory = new IDBFactory(), repo = await SaveRepository.open('history-seasons', factory); repositories.push(repo);
  await repo.create(worldState());
  const variables = { commands: [], rejectedSuggestions: [], unresolved: [] };
  await repo.commitTurn(submission(await completeDraft(repo, { variables, world: worldResult() }), ''));
  const before = await repo.load('save-a');
  const invalid = historyCommand('invalid-season', { ...chronicle('invalid-season', seasonPoint('winter')), endTime: seasonPoint('spring') });
  const bad = await completeDraft(repo, { variables, world: worldResult([invalid]) });
  await expect(repo.commitTurn(submission(bad, ''))).rejects.toThrow();
  expect(await repo.load('save-a')).toEqual(before);
  expect((await repo.loadDraft('save-a'))?.story).toEqual(bad.story);
  const valid = historyCommand('season-span', { ...chronicle('season-span', seasonPoint('winter')),
    category: 'world', scope: 'country', scopeText: '合成国家', basis: 'historical_event', endTime: seasonPoint('spring', 2022) });
  const parsed = parseWorld(JSON.stringify(worldResult([valid])), before, bad);
  const ready = await completeDraft(repo, { variables, world: parsed });
  const committed = await repo.commitTurn(submission(ready, ''));
  expect(committed.state.worldClock).toBe(before.worldClock);
  expect(committed.state.timeline[0].chronicle).toEqual(valid.entry.chronicle);
  expect(committed.state.timeline[0].occurredAt).toBeUndefined();
  expect((await repo.commitTurn(submission(ready, ''))).replayed).toBe(true);
  const reopened = await SaveRepository.open('history-seasons', factory); repositories.push(reopened);
  expect((await reopened.load('save-a')).timeline).toEqual(committed.state.timeline);
  const restored = await reopened.undoTurn({ saveId: 'save-a', expectedRevision: committed.state.revision,
    expectedDraft: await reopened.loadDraft('save-a'), operationId: 'undo-season' });
  expect(restored.state).toEqual({ ...before, revision: committed.state.revision + 1, updatedAt: restored.state.updatedAt });
  await expect(repo.commitTurn(submission(ready, ''))).rejects.toThrow();
  expect((await repo.load('save-a')).timeline).toEqual(before.timeline);
});
it('真实Repository：开局→普通历史→双节点原子Commit→重载→撤回→重载，无旧历史复活',async()=>{
  const factory=new IDBFactory(),repo=await SaveRepository.open('history-v2',factory);repositories.push(repo);await repo.create(worldState());
  await repo.commitTurn(submission(await completeDraft(repo,{variables:{commands:[],rejectedSuggestions:[],unresolved:[]},world:worldResult()}),''));
  const before=await repo.load('save-a'),draftBefore=await repo.loadDraft('save-a');
  await repo.bindTurnAction(draftBefore!,'决定创办阅览室',true,true);
  const hero=historyCommand(),world=historyCommand('world-pair',{...chronicle('milestone-one'),category:'world',scope:'region',scopeText:'社区',basis:'historical_event',endTime:{precision:'instant',at:gameTime}});
  hero.entry.chronicle!.relations=[{kind:'parallel',entryId:world.entry.id}];
  const candidate=await completeDraft(repo,{variables:{commands:[],rejectedSuggestions:[],unresolved:[]},world:worldResult([world,hero])});
  const committed=await repo.commitTurn(submission(candidate,''));expect(committed.state.timeline).toHaveLength(2);
  expect((await repo.commitTurn(submission(candidate,''))).replayed).toBe(true);
  const loaded=await repo.load('save-a');expect(loaded.timeline).toEqual(committed.state.timeline);
  const restored=await repo.undoTurn({saveId:'save-a',expectedRevision:loaded.revision,expectedDraft:await repo.loadDraft('save-a'),operationId:'undo-history'});
  expect(restored.input).toBe('决定创办阅览室');expect(restored.state).toEqual({...before,revision:loaded.revision+1,updatedAt:restored.state.updatedAt});
  await expect(repo.commitTurn(submission(candidate,''))).rejects.toThrow();
  const reopened=await SaveRepository.open('history-v2',factory);repositories.push(reopened);
  expect((await reopened.load('save-a')).timeline).toEqual(before.timeline);
  expect((await reopened.exportRaw('save-a')).records.turnUndo).toHaveLength(0);
});
it('伪造validated候选仍在正式Commit拒绝，Story/草稿保留，正式存档完全不变',async()=>{
  const repo=await SaveRepository.open('history-invalid',new IDBFactory());repositories.push(repo);await repo.create(worldState());
  const bad=historyCommand();bad.entry.chronicle!.supportingTurnIds=['missing'];
  const candidate=await completeDraft(repo,{world:worldResult([bad])}),before=await repo.load('save-a');
  await expect(repo.commitTurn(submission(candidate,''))).rejects.toThrow();
  expect(await repo.load('save-a')).toEqual(before);expect((await repo.loadDraft('save-a'))?.story).toEqual(candidate.story);
});
it.each([['fact','established'],['statement','reported'],['rumor','suspected'],['inference','suspected']] as const)('纪事区分%s，保留原认知分类兼容，结构冲突明确拒绝',(nature,knowledgeKind)=>{
 const cmd=historyCommand();cmd.entry.chronicle!.nature=nature;cmd.entry.knowledgeKind=knowledgeKind;
 expect(()=>parseWorld(JSON.stringify(result([cmd])),worldState(),worldDraft())).not.toThrow();
 cmd.entry.knowledgeKind=knowledgeKind==='established'?'reported':'established';
 expect(()=>parseWorld(JSON.stringify(result([cmd])),worldState(),worldDraft())).toThrow();
});
it('已知精确occurredAt不能被新纪事模糊time降级或重新定位，相同时刻的时区表示仍兼容',()=>{
 const cmd=historyCommand();cmd.entry.occurredAt=gameTime;cmd.entry.chronicle!.time={precision:'instant',at:'2026-10-18T00:00:00Z'};
 expect(()=>parseWorld(JSON.stringify(result([cmd])),worldState(),worldDraft())).not.toThrow();
 cmd.entry.chronicle!.time={precision:'month',year:2026,month:10};
 expect(()=>parseWorld(JSON.stringify(result([cmd])),worldState(),worldDraft())).toThrow();
 delete cmd.entry.chronicle;
 expect(()=>parseWorld(JSON.stringify(result([cmd])),worldState(),worldDraft())).not.toThrow();
});

it('跨日期变更线不把无时区的日历日期或无半球的季节误判为未来，精确倒置照常拒绝', () => {
  const state = { ...worldState(), worldClock: '2027-01-01T00:15:00+14:00', timeZone: 'Pacific/Kiritimati' };
  const stored = (time: HistoryTime) => GameStateSchema.safeParse({ ...state, timeline: [
    { ...historyEntry('dated', chronicle('dated', time)), recordedAt: state.worldClock },
  ] });
  for (const time of [
    { precision: 'day', date: '2027-01-01' },
    { precision: 'month', year: 2027, month: 1 },
    { precision: 'season', year: 2027, season: 'summer' },
    { precision: 'year', year: 2027 },
    { precision: 'range', from: { precision: 'year', year: 2026 }, to: { precision: 'day', date: '2027-01-01' } },
  ] satisfies HistoryTime[]) {
    const read = stored(time);
    expect(read.success).toBe(true);
    expect(read.data?.timeline[0].chronicle?.time).toEqual(time);
    expect(read.data?.timeline[0]).not.toHaveProperty('occurredAt');
  }
  expect(stored({ precision: 'instant', at: '2026-12-31T02:15:00-08:00' }).success).toBe(true);
  expect(stored({ precision: 'instant', at: '2026-12-31T02:15:00.001-08:00' }).success).toBe(false);
  expect(stored({ precision: 'day', date: '2027-01-03' }).success).toBe(false);
  expect(stored({ precision: 'range', from: { precision: 'day', date: '2026-05-02' },
    to: { precision: 'day', date: '2026-05-01' } }).success).toBe(false);
});

it('旧 Z 旅行后不变，新纪事的 Z 明确保存为零偏移，回执按原命令重放且备份保留两者', async () => {
  const at = '2021-12-31T16:30:00.125Z', utc = '2021-12-31T16:30:00.125+00:00';
  const make = (id: string) => {
    const start = { precision: 'instant', at } as const;
    const cmd = historyCommand(id, { ...chronicle(id, start), endTime: { precision: 'range', from: start, to: start } });
    cmd.entry.occurredAt = at;
    return cmd;
  };
  const state = worldState(), first = make('old'), second = make('new');
  state.worldClock = '2026-10-18T00:00:00Z';
  state.locations.la = { id: 'la', name: '洛杉矶' };
  const old = commitCommands(state, 'first', 0, [first]);
  expect(old.timeline[0]).toMatchObject({ ...first.entry, recordedAt: state.worldClock });
  const receipt = fingerprint(second);
  const next = commitCommands(old, 'travel', 1, [
    { type: 'UpdateProtagonist', protagonistId: 'hero', expectedRevision: 1, commandId: 'move', evidence: '已抵达', changes: { locationId: 'la' } },
    { type: 'SetWorldClock', commandId: 'clock', evidence: '飞行十二小时', worldClock: '2026-10-18T05:00:00-07:00',
      arrival: { locationId: 'la', timeZone: 'America/Los_Angeles', elapsedSeconds: 43_200 } },
  ], undefined, undefined, undefined, [second]);
  expect(next.timeline[0]).toEqual(old.timeline[0]);
  expect(historyInstantLabel(next.timeline[0].recordedAt)).toBe('2026年10月18日 08:00 UTC+08:00');
  expect(next.timeline[1]).toMatchObject({ recordedAt: next.worldClock, occurredAt: utc,
    chronicle: { time: { at: utc }, endTime: { from: { at: utc }, to: { at: utc } } } });
  expect(fingerprint(second)).toBe(receipt);
  expect(next.appliedCommands.at(-1)?.fingerprint).toBe(receipt);
  expect(commitCommands(next, 'travel', 1, [], undefined, undefined, undefined, [second])).toEqual(next);
  const text = await serializeBackup([{ state: next, summary: backupSummary(next) }], 'test');
  const { entries: [restored] } = await parseBackup(text);
  if (!restored.ok) throw new Error(restored.error);
  expect(restored.state).toEqual(next);
});

it('历史编辑按条目 ID 和时间字段保留旧 Z，仅对新增史料和主动改动的端点标注 UTC', () => {
  const at = '2021-12-31T16:30:00Z', point = { precision: 'instant', at } as const;
  const old = { ...historyEntry('old', chronicle('old', { precision: 'range', from: point, to: point })), recordedAt: at };
  const state = GameStateSchema.parse({ ...worldState(), timeZone: 'Asia/Shanghai', timeline: [old] });
  const edit = structuredClone(state);
  edit.timeline[0].title = '修订的标题';
  expect(validateVariableEdit(state, edit).timeline).toEqual(edit.timeline);
  const range = edit.timeline[0].chronicle!.time;
  if (range.precision !== 'range') throw new Error('缺少时间范围');
  range.from = { precision: 'instant', at: '2021-12-31T16:00:00Z' };
  edit.timeline.unshift({ ...historyEntry('added'), sourceTurnId: 'player-edit', chronicle: undefined, recordedAt: at, occurredAt: at });
  const changed = validateVariableEdit(state, edit);
  expect(changed.timeline[0]).toMatchObject({ recordedAt: '2021-12-31T16:30:00+00:00', occurredAt: '2021-12-31T16:30:00+00:00' });
  expect(changed.timeline[1]).toMatchObject({ id: 'old', recordedAt: at,
    chronicle: { time: { from: { at: '2021-12-31T16:00:00+00:00' }, to: point } } });
  expect(state.timeline).toEqual([old]);
});
