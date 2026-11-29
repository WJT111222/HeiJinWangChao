import { blueprintScaleConflict, openingPopulation, OpeningScaleSchema, scaleDifferences } from '../domain/openingScale';
import { historyState } from './fixtures/history';
import { adventureTextContracts } from '../prompts/adventureText';
import { missingCityFramework } from '../domain/adventureCity';
import { expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { GameStateSchema, type GameState } from '../domain/state';
import { configureTurnStages, createTurnDraft, startStageAttempt, rerollStory, TurnDraftSchema, type TurnDraft } from '../domain/drafts';
import { settleTurn } from '../domain/turnCommit';
import { validateVariableEdit } from '../domain/playerVariables';
import { migrateSave } from '../services/storage/migrations';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { SaveRepository } from '../services/storage/saveRepository';
import { composePrompt } from '../prompts/composer';
import { selectVariableDomains } from '../prompts/variableDomains';
import { selectWorldDomains } from '../prompts/worldDomains';
import { parsePartialEntities, parsePartialVariables } from '../services/validation/partialOutputs';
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
it.each([false,true])('同一蓝图经三段，按实际实体和事件结算，手动规模 %s', async manual=>{
  const scale = {government:1, business:1, gang:1, civil:0, coreNpc:1, worldEvent:1};
  const state={...game(),playMode:manual ? {...mode,initialScale:scale} : mode},draft=draftFor(state);
  const person={...npc('chief'), ...(manual ? {kind:'special',detailedBackground:'本地港务',activeGoals:[],habits:[],longTermMemories:[],offscreenTaskIds:[]} : {}),name:'赵禾',onScene:false,affinity:0,relationshipText:'未接触'};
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
    if (stage === 'story') {
      expect(context.CITY_WORLDVIEW).toBeUndefined();
      expect(JSON.stringify(assembled.messages)).not.toContain('旧港监管');
    }
    else expect(context.CITY_WORLDVIEW).toBe(blueprint);
    if (!manual || stage === 'story') expect(context.CITY_INITIAL_SCALE).toBeUndefined();
    else expect(context.CITY_INITIAL_SCALE).toMatchObject({targets:scale,current:{coreNpc:stage === 'entities' ? 0 : 1,worldEvent:0}});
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
  if (manual) expect(openingPopulation(settled)).toEqual(scale);
  expect(settled.events['harbour-check']).toMatchObject({visibility:'hidden'});
  expect(settled.organizations['dock-guild'].kind).toBe('gang'); expect(settled.organizations.shipper.kind).toBe('business');
  expect(settled.playMode).toEqual(state.playMode); expect(state.organizations).toEqual({});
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
  const mode = { kind: 'adventure' as const, cityWorldview: blueprint, initialScale: { government: 1, gang: 0 } };
  const repo=await SaveRepository.open('adventure-backup',new IDBFactory());
  try {
    const state=await repo.create({...game(),playMode:mode});
    const [entry]=await repo.exportBackup([state.saveId]); expect(entry.state.playMode).toEqual(mode);
    await expect(repo.compareBackup({...entry,state:{...entry.state,playMode:undefined}})).rejects.toThrow(/模式/);
    await expect(repo.compareBackup({...entry,state:{...entry.state,playMode:{kind:'adventure',cityWorldview:'另一个城市'}}})).rejects.toThrow(/模式/);
    const altered = { ...entry.state, playMode: { ...mode, initialScale:{ government:2, gang:0 } } };
    await expect(repo.compareBackup({...entry,state:altered})).rejects.toThrow(/初始规模/);
    expect(() => validateVariableEdit(state,altered)).toThrow(/只读/);
    const portable=await parseBackup(await serializeBackup([entry],'test'));
    expect(portable.entries[0]).toMatchObject({ok:true,state:{playMode:mode}});
    const other=await SaveRepository.open('restored',new IDBFactory());
    try {await other.importBackup(entry,(await other.compareBackup(entry)).confirmation);expect((await other.load(state.saveId)).playMode).toEqual(mode);} finally {other.close();}
  } finally {repo.close();}
});

it('中途关闭与恢复、正文重做、原子提交重放、普通撤回和历史回溯保持同档模式',async()=>{
  const mode = { kind: 'adventure' as const, cityWorldview: blueprint, initialScale: { government: 1, gang: 0 } };
  const factory=new IDBFactory(), name='adventure-lineage';
  let repo=await SaveRepository.open(name,factory);
  try {
    await repo.create({...game(),playMode:mode,organizations:{port:{...organizations[1],id:'port',kind:'government',lawfulPowers:['港务管理'],cases:[],administrativeAffairs:['港口检修']}}});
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

it.each([
  {affinity:85}, {affinityConfirmed:true}, {relationshipText:'互相信赖的密友'}, {lastInteractionAt:gameTime},
  {addressing:{npcToPlayer:'老友'}}, {knownInformation:[{text:'秘密',source:'主角',learnedAt:gameTime}]},
  {memories:[{id:'secret',text:'主角透露了秘密',knowledgeKind:'observed',knowledgeSource:'现场',visibility:'npc_private',
    createdAtGameTime:gameTime,sourceTurnIds:['current-0'],affectedEntityRefs:[{kind:'npc',id:'unknown'}]}]},
  {kind:'special',detailedBackground:'在港务局任职',habits:[],activeGoals:[],offscreenTaskIds:[],longTermMemories:[
    {id:'private',text:'隐含的互动记录',knowledgeKind:'observed',knowledgeSource:'当面',visibility:'npc_private',
      sourceTurnIds:['current-0'],createdAtGameTime:gameTime,affectedEntityRefs:[{kind:'npc',id:'unknown'}]}]},
])('客观建档隔离未经接触授权的字段 %o，保留同批合法人物',async patch=>{
  const state={...game(),playMode:mode},draft=draftFor(state);
  const command=(id:string,fields:object)=>{const {id:key,...profile}=npc(id);return 'set npc['+key+'] = '+JSON.stringify({
    ...profile,name:id,onScene:false,affinity:0,relationshipText:'未接触',...fields});};
  const parsed=await parsePartialEntities(envelope([command('unknown',patch),command('keeper',{})].join('\n')),state,draft);
  expect(parsed.commands.map(c=>c.type==='CreateNpc' && c.npc.id)).toEqual(['keeper']);
  expect(parsed.settlement?.skipped).toHaveLength(1);
  expect(state.npc.unknown).toBeUndefined();
  const {cityPlan,contactedNpcIds,...result}=parsed;
  const next=TurnDraftSchema.parse({...draft,entities:{validation:'structural',storyRevision:1,candidateRevision:1,cityPlan,contactedNpcIds,result},stageStatus:{...draft.stageStatus,entities:'ready'}});
  for(const stage of ['variables','world'] as const){
    const context=sentContext((await prompt(stage,state,readyScene(next,gameTime))).messages);
    expect(context.CITY_PLAN).toBeUndefined();
    expect(context.ENTITY_CANDIDATE).toMatchObject([{npc:{id:'keeper'}}]);
  }
});

it('初始设定中的亲属或旧识原文可以保留，不能借关系开通互动权限',async()=>{
  for(const [setting,relation] of [['沈宁是主角的姐姐。','沈宁是主角的姐姐'],['沈宁：旧同事','旧同事']]){
    const state={...game(),playMode:{kind:'adventure' as const,cityWorldview:setting}},draft=draftFor(state);
    const {id,...profile}=npc('sen');
    const cmd=(fields:object)=>'set npc['+id+'] = '+JSON.stringify({...profile,name:'沈宁',onScene:false,affinity:0,relationshipText:relation,...fields});
    const parsed=await parsePartialEntities(envelope(cmd({})),state,draft);
    expect(parsed.commands).toMatchObject([{npc:{relationshipText:relation,affinity:0,onScene:false}}]);
    expect(parsed.contactedNpcIds).toEqual([]);
    const world=organizationWorld();
    world.worldCommands=parsed.commands;
    expect(parseWorld(JSON.stringify(world),state,readyScene(configureTurnStages(draft,{useEntityStage:false}),gameTime)).worldCommands).toHaveLength(1);
    const later = {...historyState(1), playMode:state.playMode};
    expect((await parsePartialEntities(envelope(cmd({})),later,draftFor(later))).commands).toHaveLength(0);
    later.protagonist.background = setting;
    expect((await parsePartialEntities(envelope(cmd({})),later,draftFor(later))).commands).toHaveLength(1);
    for(const fields of [{name:'陈林'},{relationshipText:'深交多年的朋友'},{affinity:1}]){
      expect((await parsePartialEntities(envelope(cmd(fields)),state,draft)).commands).toHaveLength(0);
      const original=parsed.commands[0];
      if(original.type!=='CreateNpc') throw Error('fixture');
      world.worldCommands=[{...original,npc:{...original.npc,...fields}}];
      expect(()=>parseWorld(JSON.stringify(world),state,readyScene(configureTurnStages(draft,{useEntityStage:false}),gameTime))).toThrow();
    }
  }
});

it('重新打开不完整的就绪草稿也不能绕过正式结算，原候选与正式档保留',async()=>{
  const repo=await SaveRepository.open('stale-city',new IDBFactory());
  try {
    const state={...game(),playMode:mode};
    await repo.create(state);
    const draft=await completeDraft(repo);
    await expect(repo.commitTurn(submission(draft))).rejects.toThrow(/缺少/);
    expect((await repo.load(state.saveId)).journal).toEqual([]);
    expect(await repo.loadDraft(state.saveId)).toEqual(draft);
  }finally{repo.close();}
});

it('CITY_PLAN 服从候选版本、预览和最终时钟隔离，不作为世界事实提交',async()=>{
  const state={...game(),playMode:mode};
  const start=draftFor(state);
  const {id,...profile}=npc('arrived');
  const command='set npc['+id+'] = '+JSON.stringify({...profile,lastInteractionAt:'2026-10-18T15:00:00+08:00'});
  const parsed=await parsePartialEntities(envelope(command).replace('[]</接触者>','["arrived"]</接触者>'),state,start);
  const {cityPlan,contactedNpcIds,...result}=parsed;
  expect(result.commands).toHaveLength(1);
  const entities=TurnDraftSchema.parse({...start,entities:{storyRevision:1,candidateRevision:1,validation:'structural',cityPlan,contactedNpcIds,result},stageStatus:{...start.stageStatus,entities:'ready'}});
  const scene=readyScene(entities,gameTime);
  const read=async(stage:'variables'|'world',d:TurnDraft)=>sentContext((await prompt(stage,state,d)).messages);
  expect((await read('variables',entities)).CITY_PLAN_BASIS).toMatchObject({status:'structural',entityRevision:1});
  expect((await read('world',entities)).CITY_PLAN).toBeUndefined();
  const world=await read('world',scene);
  expect(world.CITY_PLAN_BASIS).toMatchObject({status:'withheld'});
  expect(world.CITY_PLAN).toBeUndefined();
  expect(world.ENTITY_CANDIDATE).toEqual([]);
  expect(world.SAVE_STATE).not.toHaveProperty('npc.arrived');
  const disabled=configureTurnStages(scene,{useEntityStage:false});
  expect((await read('variables',disabled)).CITY_PLAN).toBeUndefined();
  const restored=configureTurnStages(disabled,{useEntityStage:true});
  expect((await read('variables',restored)).CITY_PLAN).toBe(plan);
  const redone=startStageAttempt(restored,['entities']);
  expect((await read('variables',redone)).CITY_PLAN).toBeUndefined();
  expect((await read('variables',JSON.parse(JSON.stringify(redone)))).ENTITY_CANDIDATE).toBeUndefined();
  expect(state.npc).not.toHaveProperty('arrived');
});

it('冒险和探索最终四段消息按模板和阶段分流',async()=>{
  for(const turn of [0,1]){
    const state=turn?historyState(turn):game();
    const draft=draftFor(state),scene=readyScene(configureTurnStages(draft,{useEntityStage:false}),gameTime);
    for(const stage of ['story','entities','variables','world'] as const){
      const input=stage==='entities'?draft:scene;
      const legacy=(await prompt(stage,state,input)).messages.map(m=>m.content).join('\n');
      const adventure=(await prompt(stage,{...state,playMode:mode},input)).messages.map(m=>m.content).join('\n');
      for(const {from,to} of adventureTextContracts){
        if(legacy.includes(from)){expect(adventure).toContain(to);expect(adventure).not.toContain(from);}
      }
    }
  }
});

it('诊断分别报告缺失的职责与城市运作，隔离的官方机构不能充数',async()=>{
  const state={...game(),playMode:mode},draft=draftFor(state);
  const {id,...org}=organizations[1];
  const response=await parsePartialEntities(envelope('set organizations['+id+'] = '+JSON.stringify({
    ...org,keyNpcIds:['missing-person'],lawfulPowers:['港务管理']})),state,draft);
  expect(response.commands).toHaveLength(0);
  expect(response.settlement?.skipped).toHaveLength(1);
  const {cityPlan,contactedNpcIds,...result}=response;
  const scene=readyScene({...draft,entities:{validation:'structural',storyRevision:1,candidateRevision:1,requestRevision:0,cityPlan,contactedNpcIds,result},
    stageStatus:{...draft.stageStatus,entities:'ready'}},gameTime);
  expect(sentContext((await prompt('world',state,scene)).messages).CITY_FRAMEWORK).toEqual({missing:'both'});
  const office={...org,kind:'government' as const,id,lawfulPowers:['检验货单'],cases:[],administrativeAffairs:[]};
  state.organizations[id]=office;
  expect(missingCityFramework(state)).toBe('activity');
  state.organizations[id]={...office,lawfulPowers:[],administrativeAffairs:['登记货船']};
  expect(missingCityFramework(state)).toBe('government');
  state.organizations[id]={...office,administrativeAffairs:['登记货船']};
  expect(missingCityFramework(state)).toBeUndefined();
});

it('只写在规划中的组织没有正式 ID；依赖未建档组织的场外命令不能执行',async()=>{
  const state=historyState(1);
  state.playMode=mode;
  const draft=draftFor(state);
  const {cityPlan,contactedNpcIds,...result}=await parsePartialEntities(envelope('').replace(plan,'拟建北港公司（org-north）。'),state,draft);
  const scene=readyScene({...draft,entities:{storyRevision:1,candidateRevision:1,requestRevision:0,validation:'structural',cityPlan,contactedNpcIds,result},
    stageStatus:{...draft.stageStatus,entities:'ready'}},state.worldClock);
  const context=sentContext((await prompt('world',state,scene)).messages);
  expect(context.CITY_PLAN).toContain('org-north');
  expect(context.SAVE_STATE).not.toHaveProperty('organizations.org-north');
  expect(()=>parseWorld(JSON.stringify(organizationWorld([organizationUpdate('org-north',{operatingStatus:'投入运营'},state.revision)])),state,scene)).toThrow();
  const world=parseWorld(JSON.stringify(organizationWorld()),state,scene);
  const settled=settleTurn(state,TurnDraftSchema.parse({...scene,world:{storyRevision:1,candidateRevision:1,basedOnEntityRevision:1,
    basedOnVariableRevision:1,validation:'validated',result:world},stageStatus:{...scene.stageStatus,world:'ready'}}),state.updatedAt);
  expect(settled.organizations).toEqual(state.organizations);
  expect(JSON.stringify(settled)).not.toContain('org-north');
});

it('规模只统计正式城市实体及主事件，空缺自主，零与边界有效', () => {
  const state = game();
  const specialist = { ...npc('chief'), kind:'special' as const, detailedBackground:'任职', activeGoals:[], habits:[], longTermMemories:[], offscreenTaskIds:[] };
  state.npc = {chief:specialist, friend:{...specialist,id:'friend',identityKey:'family'}, clerk:npc('clerk')};
  state.initialCompanionId = 'friend';
  for (const org of organizations) state.organizations[org.kind] = {...org,id:org.kind};
  const main = { ...event('harbour'), eventKind:'main' as const, actorRefs:[{kind:'organization' as const,id:'government'}] };
  state.events = {harbour:main, branch:{...main,id:'branch',eventKind:'sub',parentEventId:'harbour'},
    legacy:{...main,id:'legacy',eventKind:undefined}, personal:{...event('personal'),eventKind:'main'}};
  expect(openingPopulation(state)).toEqual({government:1,business:1,civil:1,gang:1,coreNpc:1,worldEvent:1});
  expect(scaleDifferences({}, state)).toEqual([]);
  expect(scaleDifferences({gang:0,coreNpc:2,worldEvent:1},state)).toEqual([
    {key:'gang',expected:0,actual:1},{key:'coreNpc',expected:2,actual:1}]);
  expect(OpeningScaleSchema.safeParse({government:0}).success).toBe(false);
  expect(OpeningScaleSchema.safeParse({government:32,coreNpc:64,worldEvent:24,gang:0}).success).toBe(true);
  for (const scale of [{civil:33},{worldEvent:-1},{business:0.5}]) expect(OpeningScaleSchema.safeParse(scale).success).toBe(false);
});

it('原稿明确总数与生成阶段报告的冲突可恢复，自主项及普通回合不触发', async () => {
  const scale = {business:0};
  expect(blueprintScaleConflict('商业势力数量：3家。',scale)).toBe('business');
  expect(blueprintScaleConflict('商业势力数量：0家。',scale)).toBeUndefined();
  expect(blueprintScaleConflict('该行业将来可能有3家企业。',scale)).toBeUndefined();
  const state = {...game(),playMode:{...mode,initialScale:scale}};
  const reply = envelope('').replace(plan,'CITY_SCALE_CONFLICT business\n保留原稿');
  await expect(parsePartialEntities(reply,state,draftFor(state))).rejects.toMatchObject({code:'city_scale_blueprint',details:{cityScale:{blueprintConflict:'business'}}});
  await expect(parsePartialVariables(reply.replace('<接触者>[]</接触者>',''),state,draftFor(state))).rejects.toMatchObject({code:'city_scale_blueprint'});
  expect((await parsePartialEntities(envelope(''),state,draftFor(state))).cityPlan).toBe(plan);
  expect((await parsePartialEntities(reply,{...state,playMode:mode},draftFor(state))).cityPlan).toContain('CITY_SCALE_CONFLICT');
  const regular = {...historyState(1),playMode:state.playMode};
  const draft = draftFor(regular);
  const withEntities = TurnDraftSchema.parse({...draft,entities:{validation:'structural',storyRevision:1,candidateRevision:1,
    contactedNpcIds:[],result:{commands:[],rejectedSuggestions:[],unresolved:[]}},stageStatus:{...draft.stageStatus,entities:'ready'}});
  const scene = readyScene(withEntities,regular.worldClock);
  for (const stage of ['story','entities','variables','world'] as const) {
    const wire = JSON.stringify((await prompt(stage,regular,scene)).messages);
    expect(wire).not.toContain('CITY_INITIAL_SCALE');
    expect(wire).not.toContain('旧港监管');
  }
});

it('被隔离和仅在规划中的企业不能补足开局规模，复验拒绝已保存的就绪候选', async () => {
  const state = {...game(),playMode:{...mode,initialScale:{business:1}},
    organizations:{port:{ ...organizations[1],id:'port',kind:'government' as const,lawfulPowers:['港务管理'],cases:[],administrativeAffairs:['修缮'] }}};
  const repo = await SaveRepository.open('scale-quarantine',new IDBFactory());
  try {
    await repo.create(state);
    const original = await completeDraft(repo);
    const conflicting = TurnDraftSchema.parse({...original,world:{...original.world,result:{...original.world!.result,unresolved:['CITY_SCALE_CONFLICT business']}}});
    expect(()=>settleTurn(state,conflicting,state.updatedAt)).toThrow(/商业势力的指定数量与城市原稿冲突/);
    const invalid = 'set organizations[ghost] = '+JSON.stringify({...organizations[3],keyNpcIds:['unknown']});
    const { contactedNpcIds, cityPlan, ...rejected } = await parsePartialEntities(envelope(invalid),state,original);
    expect(rejected.commands).toEqual([]);
    expect(rejected.settlement?.skipped.length).toBeGreaterThan(0);
    const draft = TurnDraftSchema.parse({...original,entities:{...original.entities,contactedNpcIds,result:rejected,cityPlan:cityPlan+'，计划建立一家企业'}});
    expect(()=>settleTurn(state,draft,state.updatedAt)).toThrow(/商业势力要求 1，有效 0/);
    await expect(repo.commitTurn(submission(original))).rejects.toThrow(/商业势力要求 1，有效 0/);
    expect((await repo.loadGame(state.saveId)).state.journal).toEqual([]);
  } finally {repo.close();}
});

it('普通回合可按既有清理命令减少开局指定的主事件，历史身份保留', async () => {
  const repo = await SaveRepository.open('scale-after-opening',new IDBFactory());
  try {
    const state = historyState(1);
    state.playMode = {...mode,initialScale:{worldEvent:1}};
    state.organizations.port = {...organizations[1], id:'port'};
    state.events.closed = {...event('closed'),eventKind:'main',status:'resolved',actorRefs:[{kind:'organization',id:'port'}],
      startAt:gameTime,resolvedAt:gameTime,estimatedEndAt:gameTime,resolutionText:'港口检修已验收',outcome:'success',sourceTurnIds:['history-1']};
    const entry = {state};
    await repo.importBackup(entry,(await repo.compareBackup(entry)).confirmation);
    const world = organizationWorld();
    world.eventCommands.push({type:'DeleteEvent',commandId:'archive',eventId:'closed',expectedStatus:'resolved',reason:'检修完成',evidence:'已验收'});
    const draft = await completeDraft(repo,{world,variables:await elapsedVariables(repo,'日常整理',600)});
    const committed = await repo.commitTurn(submission(draft));
    expect(openingPopulation(committed.state).worldEvent).toBe(0);
    expect(committed.state.retiredEvents.closed.status).toBe('resolved');
    expect(committed.state.playMode).toEqual(state.playMode);
  } finally {repo.close();}
});
