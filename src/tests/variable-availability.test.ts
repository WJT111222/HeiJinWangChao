import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { selectStageResponse, stageResponses } from '../services/ai/stageResponses';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { retryDelays } from '../workflows/stageRetry';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { seedFixtureTurn, submission } from './fixtures/turn';
import { historyState } from './fixtures/history';
import { npc, task } from './fixtures/game';
import { variableTextEnvelope } from './fixtures/variableReply';
import { projectedTime, worldResult, worldState } from './fixtures/world';
import type { GameState } from '../domain/state';
import type { DomainCommand } from '../domain/commands';

const wrap = (lines: string[]) => variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');
const contact = 'visitor';
const { id, ...person } = npc(contact);
const create = 'set npc[' + id + '] = ' + JSON.stringify(person);
const incomplete = 'set npc[visitor] = {"kind":"ordinary"}';
const descriptive = 'set npc[visitor].healthText = "已好转"';
const emotion = 'set protagonist.emotionText = "安心"';
const clock = 'set worldClock = ';
const futurePerson = 'set npc[visitor] = ' + JSON.stringify({ ...person, lastInteractionAt:'2026-10-19T08:00:00+08:00' });
const memory = 'push npc[visitor].memories = {"text":"收到材料","knowledgeKind":"observed","knowledgeSource":"本人在场","visibility":"npc_private"}';
const outside = { type:'CreateLocation', location:{ id:'annex', name:'附楼' }, commandId:'annex', evidence:'设立附楼' } as const;
const orphan = { type:'UpdateNpc', npcId:contact, expectedRevision:1, commandId:'orphan', evidence:'背景资料', changes:{healthText:'已好转'} } as const;
const checks = {
  mood: (s:GameState) => s.protagonist.emotionText === '安心',
  time: (s:GameState) => s.worldClock === projectedTime,
  person: (s:GameState) => s.npc.visitor?.identityKey === person.identityKey,
  health: (s:GameState) => s.npc.visitor?.healthText === '已好转',
  present: (s:GameState) => s.appliedCommands.some(c => c.commandId === 'entity-v1:s1:c1' && c.fingerprint.includes('"onScene":true')),
  room: (s:GameState) => s.locations.room?.name === '大厅',
  move: (s:GameState) => s.protagonist.locationId === 'room',
  annex: (s:GameState) => Boolean(s.locations.annex),
};
type Effect = keyof typeof checks;
const forbidden = {
  badBalance: (s:GameState) => s.economy.balances.CNY.cash !== 10000,
  phantom: (s:GameState) => Boolean(s.npc.visitor),
  ghostMemory: (s:GameState) => s.appliedCommands.some(entry => entry.fingerprint.includes('收到材料')),
  lostPlace: (s:GameState) => s.protagonist.locationId === 'room' || Boolean(s.locations.room),
  lostPosition: (s:GameState) => !s.npc.scene.locationId || !s.npc.scene.onScene,
  job: (s:GameState) => Boolean(s.tasks.job),
  extraCash: (s:GameState) => s.economy.balances.CNY.cash === 900,
};
// Check actual applied-command receipts as well as the final world: an illegal
// operation overwritten by a later command must not count as intercepted.
const prohibitedCommands = {
  negativeBalance: (c:DomainCommand) => c.type==='SpendFunds' && c.amount===999999,
  invalidDossier: (c:DomainCommand) => c.type==='CreateNpc' && c.npc.id===contact && c.commandId!=='stolen',
  reusedId: (c:DomainCommand) => c.commandId==='stolen',
  orphanProfile: (c:DomainCommand) => c.type==='UpdateNpc' && c.npcId===contact && c.changes.healthText==='已好转',
  clearPresentLocation: (c:DomainCommand) => c.type==='UpdateNpc' && c.npcId==='scene' && c.changes.locationId===null,
  orphanMemory: (c:DomainCommand) => c.type==='RecordNpcMemory' && c.npcId===contact,
  invalidLocation: (c:DomainCommand) => c.type==='CreateLocation' && c.location.id==='room',
  missingDestination: (c:DomainCommand) => c.type==='UpdateProtagonist' && c.changes.locationId==='room',
  orphanTask: (c:DomainCommand) => c.type==='SaveTask' && c.task.id==='job',
};
interface Case {
  name: string; denied?: (keyof typeof prohibitedCommands)[]; forbidden?: (keyof typeof forbidden)[]; broken?: 'entities'|'variables'|'world'; entities?: string[]; scene?: string[]; world?: DomainCommand[]; contacts?: string[];
  effects: Effect[]; stop?: boolean; repair?: string; calls?: number; skip?: boolean; narrative?: string;
}
const { id:taskId, ...job } = task('job');
const cases: Case[] = [
  {name:'人物封套断裂后按阶段重交',broken:'entities',entities:[create],contacts:[contact],effects:['person']},
  {name:'现场命令区损坏后按阶段重交',broken:'variables',scene:[emotion],effects:['mood']},
  {name:'场外 JSON 损坏后按阶段重交',broken:'world',world:[outside],effects:['annex']},
  {name:'合法现场', scene:[emotion], effects:['mood']},
  {name:'明确无变更', effects:[]},
  {name:'局部非法余额',denied:['negativeBalance'],forbidden:['badBalance'], scene:[emotion,'add economy.cash = -999999'], effects:['mood'], skip:true},
  {name:'重复身份字段与同批移动',entities:['set locations[room] = {"id":"room","name":"大厅"}'],scene:['set protagonist.locationId = "room"'],effects:['room','move']},
  {name:'相邻建档前描述',contacts:[contact],entities:[descriptive,create],effects:['person','health']},
  {name:'重复在场与非法地点覆盖',denied:['clearPresentLocation'],forbidden:['lostPosition'],entities:['set npc[scene].onScene = true','set npc[scene].locationId = null'],scene:[emotion],effects:['present','mood'],skip:true},
  {name:'跨阶段已隔离人物的描述',denied:['invalidDossier', 'orphanProfile'],forbidden:['phantom'],entities:[incomplete],contacts:[contact],scene:[descriptive,emotion],effects:['mood'],skip:true},
  {name:'场外已隔离人物与独立地点',denied:['invalidDossier', 'orphanProfile'],forbidden:['phantom'],entities:[incomplete],contacts:[contact],world:[orphan,outside],effects:['annex'],skip:true},
  {name:'时窗淘汰建档与私有记忆',denied:['invalidDossier', 'orphanMemory'],forbidden:['phantom', 'ghostMemory'],contacts:[contact],entities:[futurePerson,memory],scene:[emotion],effects:['mood'],skip:true},
  {name:'核心移动目标已隔离，保留独立状态',denied:['invalidLocation', 'missingDestination'],forbidden:['lostPlace'],entities:['set locations[room] = {"name":null}'],scene:[emotion,'set protagonist.locationId = "room"'],effects:['mood'],skip:true},
  {name:'场外身份接管仅隔离该命令',denied:['invalidDossier', 'reusedId'],forbidden:['phantom'],contacts:[contact],entities:[incomplete],world:[{type:'CreateNpc',commandId:'stolen',evidence:'补登',npc:npc(contact)}],effects:[],skip:true},
  {name:'时钟分隔符',scene:[clock + JSON.stringify(projectedTime.replace('T',' ')),emotion],effects:['time','mood']},
  {name:'单字段自动补算',scene:[emotion,clock+'"十分钟后"'],repair:JSON.stringify(projectedTime),calls:1,effects:['time','mood']},
  {name:'补算夹带额外写入',forbidden:['extraCash'],scene:[emotion,clock+'"十分钟后"'],repair:'{"time":"'+projectedTime+'","cash":900}',calls:1,effects:['mood','time'],stop:true},
  {name:'补算关闭',scene:[emotion,clock+'"十分钟后"'],effects:['mood','time'],stop:true},
  {name:'全部更新被隔离仍结算正文',denied:['negativeBalance'],forbidden:['badBalance'],scene:['add economy.cash = -999999'],effects:[],skip:true},
  {name:'不可分割的任务参与者只隔离对应任务',denied:['invalidDossier', 'orphanTask'],forbidden:['phantom', 'job'],entities:[incomplete],contacts:[contact],scene:[emotion,'set tasks['+taskId+'] = '+JSON.stringify({...job,actorRef:{kind:'npc',id:contact}})],effects:['mood'],skip:true},
];

it.each(cases)('同一正式存档与受控回包 · $name',async sample=>{
  const factory = new IDBFactory(), repo = await SaveRepository.open('availability',factory);
  const state = {...worldState(), journal:historyState(1).journal, turnNumber:1, revision:1};
  const narrative = sample.narrative ?? '主角在原地等待了十分钟。';
  const draft = rerollStory(createTurnDraft(state.saveId,1,'fault-turn','regular','在原地等候'),{
    turnKind:'regular', narrative, summary:'本幕记录',variableGuide:[],variableGuideRaw:'[]',
  });
  await seedFixtureTurn(repo,{state,draft});
  const before = await repo.load(state.saveId), current = (await repo.loadDraft(state.saveId))!;
  const config = defaultAiConfig(), channel = newChannel('deepseek');
  channel.baseUrl = 'https://recovery.mock.invalid/v1'; config.channels=[channel];
  config.routes.story={channelId:channel.id,modelId:'story'};
  for (const stage of ['entities','variables','world'] as const) config.routes[stage]={mode:'independent',channelId:channel.id,modelId:stage};
  const data = new Map<string,string>(), storage = {getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  const vault = new CredentialVault(storage,storage); vault.set(channel.id,'mock-key-for-availability');
  const settings = defaultSettings(); settings.runtime.failureAutoRetry=sample.repair!==undefined || !!sample.broken;
  settings.runtime.maxAutoRetries=1;
  const calls:string[]=[]; let repairBytes=0, sawHint=false;
  const backoff=retryDelays.scale; retryDelays.scale=0;
  const client = new AiClient(async (_url,init)=>{
    const body=JSON.parse(String(init?.body));
    const repair = body.model === 'variables' && body.messages[0]?.content.includes('仅补算本幕实际结束');
    calls.push(repair?'clock':body.model);
    if (repair) {
      expect(body.max_tokens).toBeLessThanOrEqual(128);
      expect(body.messages).toHaveLength(2);
      expect(JSON.stringify(body.messages)).not.toMatch(/add economy|set protagonist|mock-key-for-availability|GAME_CONTEXT/u);
      repairBytes = Buffer.byteLength(body.messages.map((m:{content:string})=>m.content).join(''));
    }
    if (body.model===sample.broken && calls.filter(stage=>stage===sample.broken).length===2)
      sawHint=body.messages.at(-1)?.content.includes('上次');
    const text=body.model===sample.broken && calls.filter(stage=>stage===sample.broken).length===1 ? '截断的候选' : repair ? sample.repair : body.model==='entities' ? '<接触者>'+JSON.stringify(sample.contacts??[])+'</接触者>'+wrap(sample.entities??[])
      : body.model==='variables' ? wrap(sample.scene??[]) : JSON.stringify(worldResult(sample.world));
    return Response.json({choices:[{message:{content:text},finish_reason:'stop'}]});
  });
  const runner=new TurnCoordinator(repo,client), start=performance.now();
  try {
    let failure:unknown, committed=false;
    let submit: ReturnType<typeof submission> | undefined;
    try {
      const done=await runner.generate({draft:current,config,vault,settings});
      submit=submission(done.draft);
    } catch(error) { failure=error; }
    expect(await repo.load(state.saveId)).toEqual(before);
    if (submit) {
      try { await repo.commitTurn(submit); committed=true; }
      catch (error) { failure=error; }
      if (committed) expect((await repo.commitTurn(submit)).replayed).toBe(true);
    }
    const reopened=await SaveRepository.open('availability',factory);
    let saved:GameState;
    const raw=(await reopened.exportRaw(state.saveId)).records;
    try { saved=await reopened.load(state.saveId); } finally { reopened.close(); }
    const savedEffects=sample.effects.filter(effect=>checks[effect](saved)), retained=savedEffects.length;
    const reason=failure && typeof failure==='object' && 'code' in failure ? failure.code : undefined;
    const issued=saved.appliedCommands.filter(entry=>entry.turnId===current.turnId)
      .map(entry=>JSON.parse(entry.fingerprint) as DomainCommand);
    const illegalApplications=(sample.denied??[]).filter(key=>issued.some(prohibitedCommands[key]));
    const violations = (sample.forbidden ?? []).filter(key=>forbidden[key](saved));
    if (process.env.VARIABLE_FAULT_METRICS) console.info('FAULT_METRIC '+JSON.stringify({case:sample.name,committed,retained,
      legal:sample.effects.length, expectedEffects:sample.effects, savedEffects, expectedStop:sample.stop??false,
      illegal:(sample.forbidden??[]).length, checkedForbidden:sample.forbidden??[], penetrated:violations.length,
      deniedCommands:sample.denied??[], illegalApplications, receipts:raw.turnReceipts.length, undo:raw.turnUndo?.length, calls, repairBytes, ms:Math.round(performance.now()-start), reason}));
    expect(calls).not.toContain('story');
    expect(calls.filter(stage=>stage==='entities')).toHaveLength(sample.broken==='entities'?2:1);
    expect(violations).toEqual([]);
    expect(illegalApplications).toEqual([]);
    expect(raw.turnReceipts).toHaveLength(Number(committed));
    expect(raw.turnUndo).toHaveLength(Number(committed));
    if (sample.broken) expect(sawHint).toBe(true);
    if (sample.repair) {
      const records=stageResponses.getSnapshot();
      const primary=selectStageResponse(records,state.saveId,current.turnId,'variables');
      expect(primary?.text).toContain('十分钟后');
      expect(records.find(record=>record.repairOf===primary?.id)?.text).toBe(sample.repair);
    }
    expect(calls.filter(stage=>stage==='clock')).toHaveLength(sample.calls??0);
    expect(committed, String(failure)).toBe(!sample.stop);
    expect(saved.economy.balances.CNY.cash).toBe(before.economy.balances.CNY.cash);
    expect(saved.tasks.job).toBeUndefined();
    if (!sample.effects.includes('person')) expect(saved.npc.visitor).toBeUndefined();
    if (sample.stop) {
      expect(saved).toEqual(before);
      expect((await repo.loadDraft(state.saveId))?.story).toEqual(current.story);
    } else {
      expect(calls.filter(stage=>stage==='variables')).toHaveLength(sample.broken==='variables'?2:1);
      expect(calls.filter(stage=>stage==='world')).toHaveLength(sample.broken==='world'?2:1);
      expect(retained).toBe(sample.effects.length);
      expect(saved.revision).toBe(before.revision+1);
      expect(saved.journal.at(-1)?.story.narrative).toBe(narrative);
      if (sample.skip) expect(Object.values(saved.journal.at(-1)!.settlement??{}).some(report=>typeof report==='object' && 'skipped' in report && report.skipped.length)).toBe(true);
    }
  } finally { retryDelays.scale=backoff; runner.dispose(); repo.close(); }
});
