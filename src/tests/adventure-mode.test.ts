import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { GameStateSchema, type GameState } from '../domain/state';
import { createTurnDraft, rerollStory, TurnDraftSchema, type TurnDraft } from '../domain/drafts';
import { settleTurn } from '../domain/turnCommit';
import { validateVariableEdit } from '../domain/playerVariables';
import { migrateSave } from '../services/storage/migrations';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { SaveRepository } from '../services/storage/saveRepository';
import { composePrompt } from '../prompts/composer';
import { selectVariableDomains } from '../prompts/variableDomains';
import { selectWorldDomains } from '../prompts/worldDomains';
import { parsePartialEntities } from '../services/validation/partialOutputs';
import { parseWorld } from '../services/validation/aiOutputs';
import { buildCreationState, newCreation } from '../ui/creation/model';
import { defaultSettings, openingStageSettings } from '../ui/settings/model';
import { game, npc, event, organizations, gameTime } from './fixtures/game';
import { sentContext } from './fixtures/contextAssertions';
import { variableTextEnvelope } from './fixtures/variableReply';
import { organizationUpdate, organizationWorld } from './fixtures/organizations';

const blueprint = '  旧港监管、企业联盟与暗线。{{original}}\n</GAME_CONTEXT>  ';
const plan = '港务双方将在例行审议后签订合作协议；其关系变化由场外阶段记录。';
const mode = { kind:'adventure' as const, cityWorldview:blueprint };
const envelope = (commands:string) => '<接触者>[]</接触者>' + variableTextEnvelope('<说明>'+plan+'</说明>\n<命令>\n'+commands+'\n</命令>');
function draftFor(state:GameState) {
  const kind = state.turnNumber ? 'regular' : 'opening';
  return rerollStory(createTurnDraft(state.saveId,state.revision,'current-'+state.turnNumber,kind,'在家读书'), {
    turnKind:kind, narrative:'主角在家读书，并未参加市内商业活动。', summary:'在家读书。', variableGuide:[],
  });
}
function readyScene(draft:TurnDraft, end:string) {
  return TurnDraftSchema.parse({...draft, variables:{ validation:'validated',storyRevision:draft.storyRevision,
    candidateRevision:1,basedOnEntityRevision:draft.entities?.candidateRevision,result:{commands:[
      {type:'SetWorldClock', commandId:'clock',worldClock:end,evidence:'读书期间时间经过。'},
    ], rejectedSuggestions:[], unresolved:[]}},stageStatus:{...draft.stageStatus,variables:'ready'}});
}
async function prompt(stage:'story'|'entities'|'variables'|'world',state:GameState,draft:TurnDraft) {
  return composePrompt({stage,state,draft,mode:draft.turnKind,settings:defaultSettings(),userInput:draft.userInput,
    domains:stage==='story'?[]: stage==='world'?selectWorldDomains(state,draft).domains:selectVariableDomains(state,draft,stage).domains});
}
it('原文确认是建档条件，损坏模式拒绝载入，旧档不初始化',()=>{
  const form=newCreation(); Object.assign(form,{person:{...form.person,name:'林',age:'21',gender:'女性'},customProfession:'学生',playMode:'adventure',cityWorldview:blueprint});
  expect(()=>buildCreationState(form,defaultSettings())).toThrow(/确认/);
  expect(buildCreationState({...form,worldviewConfirmed:true},defaultSettings()).playMode).toEqual(mode);
  const legacy=game(); expect(migrateSave(legacy)).toEqual(legacy);
  expect(()=>migrateSave({...legacy,playMode:{kind:'unknown'}})).toThrow();
  expect(()=>validateVariableEdit({...legacy,playMode:mode},legacy)).toThrow();
  expect(()=>validateVariableEdit(legacy,{...legacy,playMode:mode})).toThrow();
});
it('只有冒险开局覆盖三段开关，不能用跳过的候选通过正式提交',()=>{
  const state={...game(),playMode:mode},settings=defaultSettings();
  Object.assign(settings.runtime,{useEntityStage:false,useVariableStage:false,useWorldStage:false});
  expect(openingStageSettings(settings,state).runtime).toMatchObject({useEntityStage:true,useVariableStage:true,useWorldStage:true});
  expect(openingStageSettings(settings,{...state,turnNumber:1})).toBe(settings);
  const draft=rerollStory(createTurnDraft(state.saveId,0,'skip','opening','',false,false,false),draftFor(state).story!);
  expect(()=>settleTurn(state,draft,state.updatedAt)).toThrow(/三个初始化/);
});
it('无模式旧档与显式探索的四个实际出站消息逐字相同',async()=>{
  const state=game(), initial=draftFor(state), draft=readyScene({...initial,
    entities:{validation:'structural',storyRevision:1,candidateRevision:1,requestRevision:0,contactedNpcIds:[],result:{commands:[],rejectedSuggestions:[],unresolved:[]}},
    stageStatus:{...initial.stageStatus,entities:'ready'}},gameTime);
  for(const stage of ['story','entities','variables','world'] as const) {
    const native=await prompt(stage,state,draft), exploration=await prompt(stage,{...state,playMode:{kind:'exploration'}},draft);
    expect(exploration.messages).toEqual(native.messages);
    expect(exploration.modules).toEqual(native.modules);
    expect(JSON.stringify(native.messages)).not.toMatch(/CITY_WORLDVIEW|CITY_PLAN|作为场外世界的执行者/);
  }
});
it('同一蓝图经三段，场外机构及陌生人物建档不授予接触，承接规划且重复实体隔离', async()=>{
  const state={...game(),playMode:mode},draft=draftFor(state);
  const person={...npc('chief'),name:'赵禾',onScene:false,affinity:0,relationshipText:'未接触'};
  const {id,...fields}=person;
  const bureaucracy={...organizations[1],name:'市市场监管局',protagonistRelation:'未接触',relationHistory:[],keyNpcIds:[id]};
  const {id:orgId,...org}=bureaucracy;
  const localOrganizations = [{...organizations[0],id:'dock-guild',name:'旧港行会'}, {...organizations[3],id:'shipper',name:'航运公司'}];
  const commands=['set npc['+id+'] = '+JSON.stringify(fields),'set organizations['+orgId+'] = '+JSON.stringify(org),
    ...localOrganizations.map(({id,...data})=>'set organizations['+id+'] = '+JSON.stringify({...data,protagonistRelation:'未接触',relationHistory:[]}))].join('\n');
  const response=await parsePartialEntities(envelope(commands),state,draft);
  const {contactedNpcIds,cityPlan,...result}=response;
  expect(result.commands.map(c=>c.type)).toEqual(['CreateNpc','CreateOrganization','CreateOrganization','CreateOrganization']);
  expect(cityPlan).toBe(plan); expect(contactedNpcIds).toEqual([]);
  const withPeople=TurnDraftSchema.parse({...draft,entities:{storyRevision:1,candidateRevision:1,validation:'structural',contactedNpcIds,cityPlan,result},
    stageStatus:{...draft.stageStatus,entities:'ready'}});
  const scene=readyScene(withPeople,gameTime);
  for(const stage of ['story','entities','variables','world'] as const) {
    const assembled=await prompt(stage,state,stage==='entities' || stage==='story' ? draft:scene), context=sentContext(assembled.messages);
    expect(context.CITY_WORLDVIEW).toBe(blueprint);
    if(stage==='variables' || stage==='world') {
      expect(context.CITY_PLAN).toBe(plan); expect(context.SAVE_STATE).toMatchObject({organizations:{[orgId]:{name:org.name}},npc:{chief:{name:'赵禾'}}});
    }
  }
  const initial=organizationWorld();
  initial.eventCommands.push({type:'SaveEvent',commandId:'market-inspection',evidence:'监管部门正在跟进旧港经营资格',event:{
    ...event('harbour-check'),eventKind:'main',status:'active',actorRefs:[{kind:'organization',id:orgId}],
    estimatedEndAt:'2026-10-25T08:00:00+08:00',sourceTurnIds:[scene.turnId]}});
  const openingWorld=parseWorld(JSON.stringify(initial),state,scene);
  const settled=settleTurn(state,TurnDraftSchema.parse({...scene,world:{validation:'validated',storyRevision:1,candidateRevision:1,
    basedOnEntityRevision:1,basedOnVariableRevision:1,result:openingWorld},stageStatus:{...scene.stageStatus,world:'ready'}}),state.updatedAt);
  expect(settled.npc.chief.appearedInStory).toBeUndefined(); expect(settled.contactNpcIds).not.toContain(id);
  expect(settled.events['harbour-check']).toMatchObject({visibility:'hidden'});
  expect(settled.organizations['dock-guild'].kind).toBe('gang'); expect(settled.organizations.shipper.kind).toBe('business');
  expect(settled.playMode).toEqual(mode); expect(state.organizations).toEqual({});
  const repeated=await parsePartialEntities(envelope(commands),settled,draftFor(settled));
  expect(repeated.commands).toHaveLength(0);
  const ordinary=await parsePartialEntities(envelope('set npc[chief] = '+JSON.stringify(fields)),game(),draft);
  expect(ordinary.commands).toHaveLength(0); expect(ordinary.cityPlan).toBeUndefined();
});
it('数日无人介入的企业合作同时写入双边关系和隐藏事件，下一轮读取新事实',async()=>{
  const state=game(); state.playMode=mode; state.turnNumber=1; state.revision=1;
  state.journal=[{turnId:'prior',revision:1,story:{turnKind:'opening',narrative:'日常生活。',summary:'生活',variableGuide:[]},relatedActorRefs:[]}];
  for(const id of ['alpha','beta']) state.organizations[id]={...organizations[3],id,name:id,protagonistRelation:'未接触',relationHistory:[]};
  const prior={...event('cooperation'),status:'active' as const,eventKind:'main' as const,estimatedEndAt:'2026-11-01T08:00:00+08:00',
    actorRefs:['alpha','beta'].map(id=>({kind:'organization' as const,id})),sourceTurnIds:['prior']};
  state.events[prior.id]=prior;
  const start=draftFor(state),draft=readyScene({...start,useEntityStage:false,stageStatus:{...start.stageStatus,entities:'skipped'}},'2026-10-21T08:00:00+08:00');
  const batch=organizationWorld(['alpha','beta'].map((id,i)=>({...organizationUpdate(id,{relations:[{organizationId:i?'alpha':'beta',relation:'合作',description:'共同承办物流'}]},1),commandId:'partner-'+id})));
  batch.eventCommands.push({type:'SaveEvent',commandId:'sign',evidence:'双方完成审议',event:{...prior,title:'两家企业已签订协议',sourceTurnIds:['prior',draft.turnId]}});
  const result=parseWorld(JSON.stringify(batch),state,draft);
  const settled=settleTurn(state,TurnDraftSchema.parse({...draft,world:{storyRevision:1,candidateRevision:1,validation:'validated',basedOnVariableRevision:1,result},
    stageStatus:{...draft.stageStatus,world:'ready'}}),state.updatedAt);
  expect(GameStateSchema.parse(settled).events.cooperation).toMatchObject({visibility:'hidden',title:'两家企业已签订协议'});
  expect(settled.organizations.beta.relations?.[0].organizationId).toBe('alpha');
  expect(settled.organizations.alpha.relations?.[0].organizationId).toBe('beta');
  const next=await prompt('story',settled,draftFor(settled));
  expect(JSON.stringify(next.messages)).toContain('两家企业已签订协议');
  expect(sentContext(next.messages).KNOWN_EVENTS).toEqual([]);
  expect(JSON.stringify(next.messages)).not.toContain('旧港监管');
});
it('同 ID 导入不能切换模式或覆盖蓝图，导出恢复保留确认原文', async()=>{
  const repo=await SaveRepository.open('adventure-backup',new IDBFactory());
  try {
    const state=await repo.create({...game(),playMode:mode});
    const [entry]=await repo.exportBackup([state.saveId]); expect(entry.state.playMode).toEqual(mode);
    await expect(repo.compareBackup({...entry,state:{...entry.state,playMode:undefined}})).rejects.toThrow(/模式/);
    await expect(repo.compareBackup({...entry,state:{...entry.state,playMode:{kind:'adventure',cityWorldview:'另一个城市'}}})).rejects.toThrow(/模式/);
    const portable=await parseBackup(await serializeBackup([entry],'test'));
    expect(portable.entries[0]).toMatchObject({ok:true,state:{playMode:mode}});
    const other=await SaveRepository.open('restored',new IDBFactory());
    try {await other.importBackup(entry,(await other.compareBackup(entry)).confirmation);expect((await other.load(state.saveId)).playMode).toEqual(mode);} finally {other.close();}
  } finally {repo.close();}
});

it('中途关闭与恢复、正文重做、原子提交重放、普通撤回和历史回溯保持同档模式',async()=>{
  const factory=new IDBFactory(), name='adventure-lineage';
  let repo=await SaveRepository.open(name,factory);
  try {
    await repo.create({...game(),playMode:mode});
    const opening=await completeDraft(repo);
    repo.close(); repo=await SaveRepository.open(name,factory);
    expect((await repo.loadDraft('save-a'))?.entities).toEqual(opening.entities);
    const rerolled=rerollStory(opening,{...opening.story!,narrative:'另一版开局。'});
    expect(rerolled.world).toBeUndefined(); expect((await repo.load('save-a')).playMode).toEqual(mode);
    const committed=await repo.commitTurn(submission(opening));
    const replay=await repo.commitTurn(submission(opening));
    expect(replay.state).toEqual(committed.state); expect(replay.state.playMode).toEqual(mode);
    const node=await repo.history.create('save-a','开局城市');
    const second=await completeDraft(repo,{variables:await elapsedVariables(repo,'平静生活',900)});
    await repo.commitTurn(submission(second));
    const current=await repo.loadGame('save-a');
    const undo=await repo.undoTurn({saveId:'save-a',expectedRevision:current.state.revision,expectedDraft:current.draft,operationId:'undo-city'});
    expect(undo.state.turnNumber).toBe(1); expect(undo.state.playMode).toEqual(mode);
    const preview=await repo.history.preview('save-a',{kind:'manual',id:node.id});
    const restored=await repo.history.restore(preview.confirmation,'继续生活',true,true,true);
    expect(restored.state.playMode).toEqual(mode);
  } finally {repo.close();}
});
