import { expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore as FakeStore } from 'fake-indexeddb';
import { SaveRepository } from '../services/storage/saveRepository';
import { DomainCommandSchema } from '../domain/commands';
import { configureTurnStages, createTurnDraft, rerollStory } from '../domain/drafts';
import { parseTextVariables, parseWorld } from '../services/validation/aiOutputs';
import { composePrompt } from '../prompts/composer';
import { defaultSettings } from '../ui/settings/model';
import { migrateSave } from '../services/storage/migrations';
import { haremDependentIsolationReason, haremPreferenceConflictReason, reconcilePendingHaremJoins } from '../domain/harem/apply';
import { setNpcImportance } from '../domain/npc/profiles';
import { planNpcSummary, parseNpcSummary } from '../domain/memories/npcMemory';
import { unifiedNpcMemories, fullPrivateProfile } from './fixtures/npcUnified';
import { npcSummaryOutput } from './fixtures/npcMemory';
import { npcV2State } from './fixtures/npcV2';
import { worldState, worldDraft, worldResult } from './fixtures/world';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { validateTurnCandidates } from '../services/validation/turnCommit';

const profile={detailedBackground:'从小在海边成长，后来进入设计行业。',activeGoals:['完成工作室筹备'],habits:['记录每日见闻'],offscreenTaskIds:[],relationshipNetwork:[]};
const response=(commands:string)=>`<thinking>根据所选正文及已有状态维护人物。</thinking><说明></说明><命令>\n${commands}\n</命令>`;
const line=(path:string,value:unknown)=>`set npc[scene].${path} = ${JSON.stringify(value)}`;
const input=(state:ReturnType<typeof worldState>)=>rerollStory(createTurnDraft(state.saveId,state.revision,'npc-upgrade',state.turnNumber?'regular':'opening','交谈'),
  {turnKind:state.turnNumber?'regular':'opening',narrative:'【旁白】林澄谈起自己的成长经历、工作室筹备和生活习惯，并留下了可用的电话联系方式。',summary:'与林澄深入交谈。',variableGuide:[]});
async function manage(repo:SaveRepository,npcId:string,choice:'ordinary'|'special',operationId=crypto.randomUUID()){
  const {state,draft}=await repo.loadGame('save-a');
  return repo.setNpcImportance({saveId:state.saveId,expectedRevision:state.revision,expectedManagementRevision:state.npcManagementRevision??0,
    expectedDraftRevision:draft?.draftRevision,expectedTurnId:draft?.turnId,npcId,identityKey:state.npc[npcId].identityKey,choice,operationId});
}

it('真实三标签文本→编译→模拟→候选→World→Commit升级，保留稳定身份和全部统一记忆',async()=>{
  const state=worldState(),before=structuredClone(state),draft=input(state);
  const variables=await parseTextVariables(response(line('specialProfile',profile)+'\n'+line('phoneContact',{status:'known',note:'本人给出的可用电话'})+'\n'+line('usualLocations',[{locationId:'chongqing',role:'work',knownToProtagonist:true}])+'\n'+line('relationshipNetwork',[{name:'未建档的姐姐',relationship:'家人',description:'保持联系',affinity:null}])),state,draft);
  expect(state).toEqual(before);
  const repo=await SaveRepository.open('npc-upgrade',new IDBFactory());
  try{await repo.create(state);const ready=await completeDraft(repo,{narrative:draft.story!.narrative,variables,world:worldResult()});
    parseWorld(JSON.stringify(ready.world!.result),state,ready);
    const committed=await repo.commitTurn(submission(ready,''));
    expect(committed.state.npc.scene).toMatchObject({kind:'special',identityKey:state.npc.scene.identityKey,detailedBackground:profile.detailedBackground,phoneContact:{status:'known'},usualLocations:[{role:'work'}]});
    expect(committed.state.npc.scene.memories).toEqual(state.npc.scene.memories);expect(committed.state.npc['npc-a']).toEqual(state.npc['npc-a']);
    expect(committed.state.npc.scene).not.toHaveProperty('profilePending');expect(await repo.load('save-a')).toEqual(committed.state);
    expect((await repo.commitTurn(submission(ready,''))).replayed).toBe(true);
  }finally{repo.close();}
});

it('AI没有降级命令，玩家取消后升级被拒绝，非特殊人物不等于拒绝自动升级',async()=>{
  const state=worldState();await expect(parseTextVariables(response(line('kind','ordinary')),state,input(state))).rejects.toThrow();
  const cancelled=setNpcImportance(state,'scene',state.npc.scene.identityKey,'ordinary');
  await expect(parseTextVariables(response(line('specialProfile',profile)),cancelled,input(cancelled))).rejects.toThrow();
  expect(state.npc.scene.importancePreference).toBeUndefined();
  expect(DomainCommandSchema.safeParse({type:'DemoteNpc',npcId:'scene'}).success).toBe(false);
});

it('首升待完善不编造资料，后续正常Variables补齐，不重置基础关系或认知',async()=>{
  const state=worldState(),repo=await SaveRepository.open('pending-profile',new IDBFactory());
  try{await repo.create(state);const selected=await manage(repo,'scene','special');
    expect(selected.state.npc.scene).toMatchObject({kind:'special',profilePending:true,detailedBackground:'',activeGoals:[],habits:[]});
    expect(selected.state.worldClock).toBe(state.worldClock);expect(selected.state.revision).toBe(state.revision);expect(selected.state.turnNumber).toBe(0);
    const draft=input(selected.state),result=await parseTextVariables(response(line('specialProfile',profile)),selected.state,draft);
    const ready=await completeDraft(repo,{variables:result,world:worldResult()});const saved=await repo.commitTurn(submission(ready,''));
    expect(saved.state.npc.scene).toMatchObject({kind:'special',importancePreference:'special',affinity:state.npc.scene.affinity});
    expect(saved.state.npc.scene).not.toHaveProperty('profilePending');
  }finally{repo.close();}
});

it.each(['special','initialCompanion'] as const)('%s玩家取消与恢复：七字段、原始设定、记忆及总结逐字保留',async kind=>{
  const state=unifiedNpcMemories();if(kind==='initialCompanion')state.initialCompanionId='npc-a';
  const repo=await SaveRepository.open('roundtrip-'+kind,new IDBFactory());
  // Legacy fixture is a committed save; seed using a real IndexedDB record.
  repo.close();const factory=new IDBFactory(),name='roundtrip-record-'+kind;let store=await SaveRepository.open(name,factory);
  try{await put(factory,name,'saves',state);const before=await store.load('save-a');
    await manage(store,'npc-a','ordinary');store.close();store=await SaveRepository.open(name,factory);
    const sleeping=await store.load('save-a');expect(sleeping.npc['npc-a'].kind).toBe('ordinary');
    expect(sleeping.dormantNpcProfiles!['npc-a'].profile.privateProfile).toEqual(fullPrivateProfile);
    expect(sleeping.memories).toEqual(before.memories);expect(sleeping.npc['npc-a'].memories).toEqual(before.npc['npc-a'].memories);
    expect(sleeping.initialCompanionId).toBe(before.initialCompanionId);
    await manage(store,'npc-a','special');const restored=await store.load('save-a');
    expect(restored.npc['npc-a']).toEqual({...before.npc['npc-a'],importancePreference:'special'});expect(restored.memories).toEqual(before.memories);
    expect(restored.npc['npc-a']).toMatchObject({privateProfile:fullPrivateProfile});
  }finally{store.close();}
});

async function put(factory:IDBFactory,name:string,table:string,value:unknown){
  await new Promise<void>((resolve,reject)=>{const open=factory.open(name);open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction(table,'readwrite');tx.objectStore(table).put(value);tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error);};};});
}

it('管理操作保留已生成Story及候选，旧请求CAS失败；合法新基线重验仍能结算',async()=>{
  const repo=await SaveRepository.open('management-draft',new IDBFactory());
  try{await repo.create(worldState());const ready=await completeDraft(repo,{variables:{commands:[],rejectedSuggestions:[],unresolved:[]},world:worldResult()});
    const next=await manage(repo,'scene','special');expect(next.draft).toEqual({...ready,draftRevision:ready.draftRevision+1});
    await expect(repo.commitTurn(submission(ready,''))).rejects.toThrow();
    await expect(repo.saveDraft({...ready,draftRevision:ready.draftRevision+1},ready.draftRevision)).rejects.toThrow();
    expect((await repo.commitTurn(submission(next.draft!,''))).state.npc.scene).toMatchObject({kind:'special',profilePending:true});
    await manage(repo,'scene','ordinary');const replay=await repo.commitTurn(submission(next.draft!,''));
    expect(replay.replayed).toBe(true);expect(replay.state.npc.scene.importancePreference).toBe('ordinary');
  }finally{repo.close();}
});

it('跨标签玩家操作有独立CAS，重复回执不增加计数，非法身份失败原子保留全部存储',async()=>{
  const factory=new IDBFactory(),repo=await SaveRepository.open('management-cas',factory),other=await SaveRepository.open('management-cas',factory);
  try{await repo.create(worldState());const state=await repo.load('save-a');
    const request={saveId:'save-a',expectedRevision:0,expectedManagementRevision:0,npcId:'scene',identityKey:state.npc.scene.identityKey,choice:'special' as const,operationId:'once'};
    await repo.setNpcImportance(request);expect((await other.setNpcImportance(request)).replayed).toBe(true);
    await expect(other.setNpcImportance({...request,operationId:'race'})).rejects.toThrow();
    const before=await repo.exportRaw('save-a');await expect(repo.setNpcImportance({...request,expectedManagementRevision:1,identityKey:'wrong',operationId:'bad'})).rejects.toThrow();
    expect(await repo.exportRaw('save-a')).toEqual(before);expect((await repo.load('save-a')).npcManagementRevision).toBe(1);
  }finally{repo.close();other.close();}
});

it('管理后迟到NPC总结受epoch拒绝，玩家原记忆不变，未清除费用尝试记录',async()=>{
  const factory=new IDBFactory(),repo=await SaveRepository.open('management-summary',factory);
  try{await put(factory,'management-summary','saves',unifiedNpcMemories(false));
    const context=await repo.loadMemoryContext('save-a'),batch=planNpcSummary(context.state,'npc-a')!;
    const result=parseNpcSummary(JSON.stringify(npcSummaryOutput(batch)),batch,'late');
    await manage(repo,'npc-a','ordinary');const before=await repo.load('save-a');
    await expect(repo.saveNpcSummary(batch,result,context.lineage)).rejects.toThrow(/时间线已改变/);expect(await repo.load('save-a')).toEqual(before);
  }finally{repo.close();}
});

it('管理不清除撤回链，撤回保留当前玩家选择，只使用恢复点的专属资料',async()=>{
  const repo=await SaveRepository.open('management-undo',new IDBFactory());
  try{await repo.create(worldState());await repo.commitTurn(submission(await completeDraft(repo,{variables:await elapsedVariables(repo,'第一轮',60),world:worldResult()}),''));
    const committed=await repo.commitTurn(submission(await completeDraft(repo,{variables:await elapsedVariables(repo,'第二轮',60),world:worldResult()}),''));
    const next=await manage(repo,'npc-a','ordinary');expect((await repo.undoStatus('save-a')).available).toBe(1);
    const undone=await repo.undoTurn({saveId:'save-a',expectedRevision:committed.state.revision,expectedDraft:next.draft,operationId:'undo'});
    expect(undone.state.npc['npc-a'].kind).toBe('ordinary');expect(undone.state.npc['npc-a'].importancePreference).toBe('ordinary');expect(undone.state.npcManagementRevision).toBe(1);
    expect((await repo.undoStatus('save-a')).available).toBe(0);
  }finally{repo.close();}
});

it('Variables新增电话、地点、专属属性及关系网；无效引用/越界数值整批拒绝',async()=>{
  const state=worldState(),draft=input(state);
  for(const [path,value] of [['usualLocations',[{locationId:'missing',role:'home',knownToProtagonist:false}]],['phoneContact',{status:'guessed'}],['relationshipNetwork',[{name:'朋友',relationship:'友人',description:'旧识',npcId:'missing'}]],['relationshipNetwork',[{name:'朋友',relationship:'友人',description:'旧识',affinity:101}]]] as const)
    await expect(parseTextVariables(response(line('specialProfile',profile)+'\n'+line(path,value)),state,draft)).rejects.toThrow();
  const result=await parseTextVariables(response(line('specialProfile',profile)+'\n'+line('habits',['观察晨间人流'])+'\n'+line('detailedBackground','经历补充')+'\n'+line('usualLocations',[{locationId:'chongqing',role:'home',knownToProtagonist:false}])),state,draft);
  expect(result.commands.some(c=>c.type==='UpdateNpc'&&c.changes.usualLocations?.[0].knownToProtagonist===false)).toBe(true);
  expect(state.npc.scene.phoneContact).toBeUndefined();
});

it('新能力不扩大World权限，不允许World升级或填写新的Variables字段',()=>{
  const state=worldState(),draft=worldDraft();
  for(const c of [{type:'PromoteNpc',commandId:'p',evidence:'无',npcId:'npc-a',identityKey:state.npc['npc-a'].identityKey,expectedRevision:0,profile},
    {type:'UpdateNpc',commandId:'u',evidence:'无',npcId:'npc-a',expectedRevision:0,changes:{phoneContact:{status:'known'}}}])
    expect(()=>parseWorld(JSON.stringify(worldResult([c as never])),state,draft)).toThrow();
});

it('V10存档保留身份/原始记忆/初始同伴，读取不自动声明玩家选择',()=>{
  const raw=unifiedNpcMemories();
  const before=structuredClone(raw),state=migrateSave(raw);expect(state.schemaVersion).toBe(16);expect(raw).toEqual(before);
  expect(state.npc['npc-a'].memories).toHaveLength(21);expect(state.npc['npc-a'].importancePreference).toBeUndefined();
});

it('真实Composer三阶段隔离休眠七字段，Variables接收玩家选择与待完善标记',async()=>{
  const state=npcV2State();state.npc.special={...state.npc.special,kind:'special',detailedBackground:'隐藏背景',activeGoals:[],habits:[],longTermMemories:[],offscreenTaskIds:[],privateProfile:fullPrivateProfile};
  const sleeping=setNpcImportance(state,'special',state.npc.special.identityKey,'ordinary');const pending=setNpcImportance(sleeping,'person',state.npc.person.identityKey,'special');
  const draft=rerollStory(createTurnDraft(state.saveId,state.revision,'read','opening','继续'),{turnKind:'opening',narrative:'【旁白】继续交谈。',summary:'交谈',variableGuide:[]});
  for(const stage of ['story','variables','world'] as const){const request=await composePrompt({stage,mode:'opening',state:pending,draft,settings:defaultSettings(),userInput:'继续'}),text=JSON.stringify(request.messages);
    for(const value of Object.values(fullPrivateProfile))if(typeof value==='string')expect(text).not.toContain(value.trim());expect(text).not.toContain('隐藏背景');
    if(stage==='variables')expect(request.context.NPC_IMPORTANCE).toEqual(expect.arrayContaining([expect.objectContaining({npcId:'person',playerPreference:'special',profilePending:true}),expect.objectContaining({npcId:'special',playerPreference:'ordinary',canRestoreProfile:true})]));
  }
});

it('正常AI首次普通/特殊建档、稳定ID重复拒绝，同批新建可升级',async()=>{
  const state=worldState(),draft=input(state),base={...state.npc.scene,id:undefined,name:'沈岚',identityKey:'new-shen',onScene:true};delete base.id;
  for(const kind of ['ordinary','special'] as const){const value={...base,kind,...(kind==='special'?{detailedBackground:profile.detailedBackground,activeGoals:profile.activeGoals,habits:profile.habits,offscreenTaskIds:[]}:{})};
    const result=await parseTextVariables(response('set npc[new-shen] = '+JSON.stringify(value)),state,draft);expect(result.commands[0].type).toBe('CreateNpc');
    await expect(parseTextVariables(response('set npc[duplicate] = '+JSON.stringify({...value,identityKey:state.npc.scene.identityKey})),state,draft)).rejects.toThrow();
  }
  const result=await parseTextVariables(response('set npc[new-shen] = '+JSON.stringify(base)+'\nset npc[new-shen].specialProfile = '+JSON.stringify(profile)),state,draft);
  expect(result.commands.at(-1)?.type).toBe('PromoteNpc');
});


it('故障注入：管理写control失败，正式档案、草稿、epoch和撤回链全部原子回滚',async()=>{
 const factory=new IDBFactory(),repo=await SaveRepository.open('management-abort',factory);
 try{await repo.create(worldState());await completeDraft(repo);const before=await repo.exportRaw('save-a');
  const original=FakeStore.prototype.put;
  vi.spyOn(FakeStore.prototype,'put').mockImplementation(function(this:InstanceType<typeof FakeStore>,...args:Parameters<typeof original>){
    if(this.name==='saveControls')throw new DOMException('mock quota','QuotaExceededError');return original.apply(this,args);
  });
  await expect(manage(repo,'scene','special')).rejects.toThrow();vi.restoreAllMocks();expect(await repo.exportRaw('save-a')).toEqual(before);
 }finally{vi.restoreAllMocks();repo.close();}
});

it('升级后香闺七字段经原Variables路径提交，已有初次经历不可覆盖',async()=>{
 const repo=await SaveRepository.open('promote-private',new IDBFactory());
 try{const state=worldState();await repo.create(state);
  const variables=await parseTextVariables(response(line('specialProfile',profile)+'\n'+line('gender','female')+'\n'+line('privateProfile',fullPrivateProfile)+'\n'+line('privateProfile',{firstExperienceTarget:'不能覆盖',firstExperienceTime:'不能覆盖',firstExperienceText:'不能覆盖'})),state,input(state));
  const saved=await repo.commitTurn(submission(await completeDraft(repo,{variables,world:worldResult()}),''));
  expect(saved.state.npc.scene).toMatchObject({privateProfile:fullPrivateProfile});
  const slept=await manage(repo,'scene','ordinary');expect(slept.state.dormantNpcProfiles!.scene.profile.privateProfile).toEqual(fullPrivateProfile);
  const restored=await manage(repo,'scene','special');expect(restored.state.npc.scene).toMatchObject({privateProfile:fullPrivateProfile});
 }finally{repo.close();}
});

it.each(['没有姓名的过路人递来纸巾。','店员完成一次结账，随后主角离开。'])('临时互动Mock不建档，仍可记录主角已发生变化：%s',async narrative=>{
 const state=worldState(),draft=input(state);draft.story!.narrative='【旁白】'+narrative;
 const result=await parseTextVariables(response('set protagonist.emotionText = "感谢对方的帮助"'),state,draft);
 expect(result.commands).toHaveLength(1);expect(result.commands[0].type).toBe('UpdateProtagonist');expect(Object.keys(state.npc)).toEqual(Object.keys(worldState().npc));
 const request=await composePrompt({stage:'entities',mode:'opening',state,draft,settings:defaultSettings(),userInput:'继续'}),text=request.messages.map(m=>m.content).join('\n');
 expect(text).toContain('不编造无名路人姓名');expect(text).toContain('事件追踪价值');
});

it.each([false,true])('玩家管理不受在场/好感/电话条件限制，在场=%s',async onScene=>{
 const repo=await SaveRepository.open('manual-no-threshold-'+onScene,new IDBFactory());
 try{const state=worldState();state.npc.scene.onScene=onScene;state.npc.scene.affinity=-100;state.npc.scene.phoneContact={status:'unknown'};await repo.create(state);
  const next=await manage(repo,'scene','special');expect(next.state.npc.scene).toMatchObject({kind:'special',affinity:-100,phoneContact:{status:'unknown'},onScene});
 }finally{repo.close();}
});


it('已保存的AI升级候选不能越过玩家取消，失败Commit不改变任何正式数据',async()=>{
 const repo=await SaveRepository.open('blocked-old-promotion',new IDBFactory());
 try{const state=worldState();await repo.create(state);const vars=await parseTextVariables(response(line('specialProfile',profile)),state,input(state));
  await completeDraft(repo,{variables:vars,world:worldResult()});const managed=await manage(repo,'scene','ordinary'),before=await repo.exportRaw('save-a');
  await expect(repo.commitTurn(submission(managed.draft!,''))).rejects.toThrow();expect(await repo.exportRaw('save-a')).toEqual(before);
  expect((await repo.loadDraft('save-a'))!.story).toEqual(managed.draft!.story);
 }finally{repo.close();}
});

it('V8旧完整快照不再迁移：撤回被拒绝，正式状态和撤回链都不改',async()=>{
 const factory=new IDBFactory(),name='v8-undo',repo=await SaveRepository.open(name,factory);
 try{await repo.create(worldState());
  await repo.commitTurn(submission(await completeDraft(repo,{variables:await elapsedVariables(repo,'一',60),world:worldResult()}),''));
  const latest=await repo.commitTurn(submission(await completeDraft(repo,{variables:await elapsedVariables(repo,'二',60),world:worldResult()}),''));
  const exported=await repo.exportRaw('save-a'),record=exported.records.turnUndo![0].value as {stateJSON:string};
  const old=JSON.parse(record.stateJSON);old.schemaVersion=8;record.stateJSON=JSON.stringify(old);await put(factory,name,'turnUndo',record);
  expect((await repo.undoStatus('save-a')).available).toBe(1);
  await expect(repo.undoTurn({saveId:'save-a',expectedRevision:latest.state.revision,expectedDraft:latest.draft,operationId:'v8-undo'})).rejects.toThrow();
  expect(await repo.load('save-a')).toEqual(latest.state);expect((await repo.undoStatus('save-a')).available).toBe(1);
 }finally{repo.close();}
});

it('后宫性别偏好只改本存档字段，不推进正式版本，并保留已有正文与候选', async () => {
  const repo = await SaveRepository.open('harem-preference', new IDBFactory());
  try {
    await repo.create(worldState());
    const ready = await completeDraft(repo, { variables: { commands: [], rejectedSuggestions: [], unresolved: [] }, world: worldResult() });
    const { state, draft } = await repo.loadGame('save-a');
    const saved = await repo.setHaremGenderPreference({
      saveId: state.saveId, expectedRevision: state.revision,
      expectedDraftRevision: draft?.draftRevision, expectedTurnId: draft?.turnId, preference: 'male',
    });
    expect(saved.state.haremGenderPreference).toBe('male');
    expect(saved.state.revision).toBe(state.revision);
    expect(saved.draft).toEqual({ ...ready, draftRevision: ready.draftRevision + 1 });
    expect(await repo.load('save-a')).toMatchObject({ haremGenderPreference: 'male', revision: state.revision });
    await expect(repo.setHaremGenderPreference({
      saveId: state.saveId, expectedRevision: state.revision,
      expectedDraftRevision: draft?.draftRevision, expectedTurnId: draft?.turnId, preference: 'any',
    })).rejects.toThrow(/草稿已改变/);
  } finally { repo.close(); }
});

it('切换后宫偏好只拒绝冲突的待结算加入，保留正文、已有成员和其他候选', async () => {
  const repo = await SaveRepository.open('harem-preference-conflict', new IDBFactory());
  try {
    const state = worldState();
    state.npc['npc-a'].gender = 'female';
    state.npc['npc-a'].age = 28;
    state.npc.scene.gender = 'male';
    state.npc.scene.age = 30;
    state.harem = {
      members: {
        scene: {
          id: 'scene', identityKey: state.npc.scene.identityKey,
          changes: [{ turnId: 'past', at: state.worldClock, from: null, to: 100, reason: '已在册' }],
        },
      },
      pairs: [], children: [],
    };
    await repo.create(state);
    const ready = await completeDraft(repo, {
      variables: {
        commands: [
          { type: 'SetWorldClock', commandId: 'clock', worldClock: '2026-10-18T08:10:00+08:00', evidence: '经过十分钟。' },
          {
            type: 'ApplyHaremChanges', commandId: 'family', evidence: '本回合家庭变化', expectedRevision: state.revision,
            changes: [
              { op: 'join', npcId: 'npc-a', identityKey: state.npc['npc-a'].identityKey, to: 80, reason: '女方加入' },
              { op: 'join', npcId: 'scene', identityKey: state.npc.scene.identityKey, to: 50, reason: '男方加入' },
              { op: 'overview', reason: '局势', value: { harmony: 40, competition: null, summary: '暂时平稳' } },
            ],
          },
        ],
        rejectedSuggestions: [], unresolved: [],
      },
    });
    const narrative = ready.story?.narrative;
    const saved = await repo.setHaremGenderPreference({
      saveId: state.saveId, expectedRevision: state.revision,
      expectedDraftRevision: ready.draftRevision, expectedTurnId: ready.turnId, preference: 'male',
    });
    expect(saved.state.haremGenderPreference).toBe('male');
    expect(saved.state.revision).toBe(state.revision);
    expect(saved.state.harem?.members.scene.changes.at(-1)?.to).toBe(100);
    expect(saved.draft?.story?.narrative).toBe(narrative);
    expect(saved.draft?.variables?.result.commands.map(command => command.type)).toEqual(['SetWorldClock']);
    const family = saved.draft?.entities?.result.commands.find(command => command.type === 'ApplyHaremChanges');
    expect(family?.type).toBe('ApplyHaremChanges');
    if (family?.type === 'ApplyHaremChanges') {
      expect(family.changes.map(change => change.op)).toEqual(['join', 'overview']);
      expect(family.changes[0]).toMatchObject({ op: 'join', npcId: 'scene' });
    }
    expect(saved.draft?.entities?.result.rejectedSuggestions).toEqual([
      { reason: '后宫加入与当前性别偏好冲突', reference: 'npc-a' },
    ]);
    const reloaded = await repo.loadGame('save-a');
    expect(reloaded.state.haremGenderPreference).toBe('male');
    expect(reloaded.state.harem?.members.scene.changes).toHaveLength(1);
    expect(reloaded.draft?.story?.narrative).toBe(narrative);
    expect(reloaded.draft?.entities?.result.rejectedSuggestions).toEqual(saved.draft?.entities?.result.rejectedSuggestions);
    expect(reloaded.draft?.variables?.result.commands.map(command => command.type)).toEqual(['SetWorldClock']);
  } finally { repo.close(); }
});

it('未提交建档、身份不符和未知性别不会被偏好对账误伤', () => {
  const state = worldState();
  state.npc['npc-a'].gender = 'female';
  state.npc['npc-a'].age = 28;
  state.npc.scene.gender = 'female';
  state.npc.scene.age = 30;
  state.npc['npc-u'] = { ...state.npc.scene, id: 'npc-u', identityKey: 'identity-npc-u', name: '未知', gender: 'unknown' };
  state.haremGenderPreference = 'male';
  state.harem = {
    members: {
      scene: {
        id: 'scene', identityKey: state.npc.scene.identityKey,
        changes: [{ turnId: 'past', at: state.worldClock, from: null, to: 100, reason: '已在册' }],
      },
    },
    pairs: [], children: [],
  };
  const plan = (npcId: string, action: string) => ({ op: 'plan', npcId, reason: action, value: { action, status: 'planned', visibility: 'internal' } });
  const draft = {
    inactiveCandidates: {
      entities: { result: {
        commands: [
          { type: 'CreateNpc', npc: { id: 'new-f', identityKey: 'identity-new-f', gender: 'female' } },
          { type: 'CreateNpc', npc: { id: 'new-m', identityKey: 'identity-new-m', gender: 'male' } },
          { type: 'CreateNpc', npc: { id: 'new-u', identityKey: 'identity-new-u', gender: 'unknown' } },
          { type: 'CreateNpc', npc: { id: 'npc-a', identityKey: state.npc['npc-a'].identityKey, gender: 'male' } },
          { type: 'CreateNpc', npc: { id: 'split', identityKey: 'identity-split', gender: 'female' } },
          { type: 'CreateNpc', npc: { id: 'split', identityKey: 'identity-split', gender: 'male' } },
          { type: 'ApplyHaremChanges', changes: [
            { op: 'join', npcId: 'new-f', identityKey: 'identity-new-f', to: 70, reason: '新女' },
            { op: 'join', npcId: 'new-m', identityKey: 'identity-new-m', to: 60, reason: '新男' },
            { op: 'join', npcId: 'new-u', identityKey: 'identity-new-u', to: 50, reason: '未知新建' },
            { op: 'join', npcId: 'npc-u', identityKey: 'identity-npc-u', to: 40, reason: '未知档案' },
            { op: 'join', npcId: 'npc-a', identityKey: state.npc['npc-a'].identityKey, to: 80, reason: '正式档案为女' },
            { op: 'join', npcId: 'npc-a', identityKey: 'not-the-key', to: 20, reason: '身份不符' },
            { op: 'join', npcId: 'ghost', identityKey: 'identity-ghost', to: 10, reason: '没有人物' },
            { op: 'join', npcId: 'split', identityKey: 'identity-split', to: 10, reason: '建档冲突' },
            { op: 'join', npcId: 'scene', identityKey: state.npc.scene.identityKey, to: 100, reason: '已在册女性' },
            plan('new-f', '不应留下'),
            plan('new-m', '可以留下'),
            plan('scene', '现役成员仍可安排'),
            { op: 'pair', reason: '依赖', value: { leftNpcId: 'new-f', rightNpcId: 'new-m', relationship: '未成立', cooperation: false, conflict: true, visibility: 'internal' } },
            { op: 'pair', reason: '现役', value: { leftNpcId: 'new-m', rightNpcId: 'scene', relationship: '原有', cooperation: true, conflict: false, visibility: 'player_known' } },
            { op: 'child', reason: '依赖', value: { childNpcId: 'kid', parentNpcId: 'new-f', protagonistParentage: 'confirmed', kinship: 'biological', visibility: 'internal' } },
            { op: 'overview', reason: '局势', value: { harmony: 40, competition: null, summary: '保留' } },
          ] },
        ],
        rejectedSuggestions: [],
      } },
      world: { result: {
        worldCommands: [{ type: 'ApplyHaremBackground', changes: [plan('new-f', '场外也不留下'), plan('scene', '现役场外安排')] }],
      } },
    },
  };
  const next = reconcilePendingHaremJoins(state, draft);
  const family = next.inactiveCandidates?.entities?.result.commands.find(command => command.type === 'ApplyHaremChanges');
  const label = (change: { op: string; npcId?: string; value?: object }) => {
    const value = change.value as { leftNpcId?: string; parentNpcId?: string } | undefined;
    if (change.op === 'join' || change.op === 'plan') return change.op + ':' + change.npcId;
    if (change.op === 'pair') return 'pair:' + value?.leftNpcId;
    if (change.op === 'child') return 'child:' + value?.parentNpcId;
    return change.op;
  };
  expect(family?.changes?.map(label)).toEqual([
    'join:new-m', 'join:new-u', 'join:npc-u', 'join:npc-a', 'join:ghost', 'join:split', 'plan:new-m', 'plan:scene', 'pair:new-m', 'overview',
  ]);
  expect(next.inactiveCandidates?.world?.result.worldCommands?.[0]?.changes?.map(change => change.npcId)).toEqual(['scene']);
  expect(next.inactiveCandidates?.entities?.result.rejectedSuggestions).toEqual([
    { reason: haremPreferenceConflictReason, reference: 'new-f' },
    { reason: haremPreferenceConflictReason, reference: 'npc-a' },
    { reason: haremPreferenceConflictReason, reference: 'scene' },
    { reason: haremDependentIsolationReason, reference: 'new-f' },
    { reason: haremDependentIsolationReason, reference: 'new-f' },
    { reason: haremDependentIsolationReason, reference: 'new-f' },
    { reason: haremDependentIsolationReason, reference: 'new-f' },
  ]);
  expect(draft.inactiveCandidates.entities.result.commands).toHaveLength(7);
});

it('切换偏好后仍可完整结算：新建人物、缓存加入和失效依赖都被处理', async () => {
  const repo = await SaveRepository.open('harem-preference-commit', new IDBFactory());
  try {
    const state = worldState();
    state.npc['npc-a'].gender = 'female';
    state.npc['npc-a'].age = 28;
    state.npc.scene.gender = 'male';
    state.npc.scene.age = 30;
    state.npc['npc-b'] = { ...state.npc.scene, id: 'npc-b', identityKey: 'identity-npc-b', name: '离场成员', onScene: false, age: 31 };
    state.harem = {
      members: {
        scene: { id: 'scene', identityKey: state.npc.scene.identityKey, changes: [{ turnId: 'past', at: state.worldClock, from: null, to: 100, reason: '已在册' }] },
        'npc-b': { id: 'npc-b', identityKey: 'identity-npc-b', changes: [{ turnId: 'past', at: state.worldClock, from: null, to: 40, reason: '已在册' }] },
      },
      pairs: [], children: [],
    };
    const created = await repo.create(state);
    const person = (id: string, gender: 'female' | 'male' | 'unknown', age: number, onScene = true) => ({
      ...created.npc.scene, id, identityKey: 'identity-' + id, name: id, gender, age, onScene,
    });
    const plan = (npcId: string, action: string) => ({ op: 'plan' as const, npcId, reason: action, value: { action, status: 'active' as const, visibility: 'player_known' as const } });
    const pair = (left: string, right: string) => {
      const [leftNpcId, rightNpcId] = [left, right].sort();
      return { op: 'pair' as const, reason: '相处', value: { leftNpcId, rightNpcId, relationship: '同伴', cooperation: true, conflict: false, visibility: 'player_known' as const } };
    };
    const child = (childNpcId: string, parentNpcId: string, reason: string) => ({
      op: 'child' as const, reason, value: { childNpcId, parentNpcId, protagonistParentage: 'confirmed' as const, kinship: 'biological' as const, visibility: 'player_known' as const },
    });
    const ready = await completeDraft(repo, {
      narrative: '本回合有人加入家庭，也有人被拦在门外。',
      variables: {
        commands: [
          { type: 'SetWorldClock', commandId: 'clock', worldClock: '2026-10-18T08:10:00+08:00', evidence: '经过十分钟。' },
          { type: 'UpdateNpc', commandId: 'note', npcId: 'npc-a', expectedRevision: created.revision, changes: { healthText: '安然' }, evidence: '她仍在诊室。' },
          { type: 'CreateNpc', commandId: 'create-new-f', evidence: '新女在本回合出现', npc: person('new-f', 'female', 22) },
          { type: 'CreateNpc', commandId: 'create-new-m', evidence: '新男在本回合出现', npc: person('new-m', 'male', 26) },
          { type: 'CreateNpc', commandId: 'create-kid-rejected', evidence: '未被接纳的孩子出现', npc: person('kid-rejected', 'unknown', 1, false) },
          { type: 'CreateNpc', commandId: 'create-kid-kept', evidence: '被登记的孩子出现', npc: person('kid-kept', 'unknown', 2, false) },
          {
            type: 'ApplyHaremChanges', commandId: 'family', evidence: '本回合家庭变化', expectedRevision: created.revision,
            changes: [
              { op: 'join', npcId: 'npc-a', identityKey: created.npc['npc-a'].identityKey, to: 80, reason: '女方加入' },
              { op: 'join', npcId: 'new-f', identityKey: 'identity-new-f', to: 70, reason: '新女加入' },
              { op: 'join', npcId: 'new-m', identityKey: 'identity-new-m', to: 60, reason: '新男加入' },
              { op: 'overview', reason: '局势', value: { harmony: 40, competition: null, summary: '暂时平稳' } },
              plan('new-f', '不会执行的安排'),
              plan('scene', '陪主角用餐'),
              { op: 'score', npcId: 'new-f', from: 70, to: 75, reason: '不应结算' },
              { op: 'leave', npcId: 'new-f', from: 70, reason: '不应离册' },
              pair('new-f', 'new-m'),
              pair('new-m', 'scene'),
              child('kid-rejected', 'new-f', '不应登记'),
              child('kid-kept', 'scene', '登记子女'),
            ],
          },
        ],
        rejectedSuggestions: [], unresolved: [],
      },
      world: worldResult([{
        type: 'ApplyHaremBackground', commandId: 'bg', evidence: '场外推进',
        changes: [plan('new-f', '场外不会发生'), plan('npc-b', '整理旧居')],
      }]),
    });
    const narrative = ready.story?.narrative;
    const cached = await repo.saveDraft(configureTurnStages(ready, { useEntityStage: false }), ready.draftRevision);
    expect(cached.entities).toBeUndefined();
    expect(cached.inactiveCandidates?.entities?.result.commands.some(command => command.type === 'ApplyHaremChanges')).toBe(true);
    const saved = await repo.setHaremGenderPreference({
      saveId: created.saveId, expectedRevision: created.revision,
      expectedDraftRevision: cached.draftRevision, expectedTurnId: cached.turnId, preference: 'male',
    });
    expect(saved.state.haremGenderPreference).toBe('male');
    expect(saved.state.revision).toBe(created.revision);
    expect(saved.state.harem?.members.scene.changes.at(-1)?.to).toBe(100);
    expect(saved.draft?.story?.narrative).toBe(narrative);
    expect(saved.draft?.entities).toBeUndefined();
    const commands = saved.draft?.inactiveCandidates?.entities?.result.commands ?? [];
    expect(commands.map(command => command.type)).toEqual(['UpdateNpc', 'CreateNpc', 'CreateNpc', 'CreateNpc', 'CreateNpc', 'ApplyHaremChanges']);
    const family = commands.find(command => command.type === 'ApplyHaremChanges');
    expect(family?.type).toBe('ApplyHaremChanges');
    if (family?.type === 'ApplyHaremChanges') {
      expect(family.changes.map(change => change.op === 'join' || change.op === 'plan' || change.op === 'score' || change.op === 'leave' ? change.op + ':' + change.npcId : change.op === 'pair' ? 'pair:' + change.value.leftNpcId + '/' + change.value.rightNpcId : change.op === 'child' ? 'child:' + change.value.parentNpcId : change.op)).toEqual([
        'join:new-m', 'overview', 'plan:scene', 'pair:new-m/scene', 'child:scene',
      ]);
    }
    expect(saved.draft?.inactiveCandidates?.entities?.result.rejectedSuggestions).toEqual([
      { reason: haremPreferenceConflictReason, reference: 'npc-a' },
      { reason: haremPreferenceConflictReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
    ]);
    const background = saved.draft?.inactiveCandidates?.world?.result.worldCommands.find(command => command.type === 'ApplyHaremBackground');
    expect(background?.type).toBe('ApplyHaremBackground');
    if (background?.type === 'ApplyHaremBackground') expect(background.changes.map(change => change.op === 'plan' ? change.npcId : change.op)).toEqual(['npc-b']);
    expect(saved.draft?.inactiveCandidates?.variables?.result.commands.map(command => command.type)).toEqual(['SetWorldClock']);
    const restored = await repo.saveDraft(configureTurnStages(saved.draft!, { useEntityStage: true }), saved.draft!.draftRevision);
    const committed = await repo.commitTurn(submission(restored, '继续'));
    expect(committed.state.haremGenderPreference).toBe('male');
    expect(committed.state.revision).toBe(created.revision + 1);
    expect(committed.state.worldClock).toBe('2026-10-18T08:10:00+08:00');
    expect(committed.state.journal.at(-1)?.story.narrative).toBe(narrative);
    expect(committed.state.npc['new-f']).toMatchObject({ gender: 'female', age: 22 });
    expect(committed.state.npc['new-m']).toMatchObject({ gender: 'male', age: 26 });
    expect(committed.state.npc['kid-rejected']?.age).toBe(1);
    expect(committed.state.npc['kid-kept']?.age).toBe(2);
    expect(committed.state.npc['npc-a'].healthText).toBe('安然');
    expect(committed.state.harem?.members['new-f']).toBeUndefined();
    expect(committed.state.harem?.members['new-m']?.changes.at(-1)?.to).toBe(60);
    expect(committed.state.harem?.members.scene.changes.at(-1)?.to).toBe(100);
    expect(committed.state.harem?.members['npc-b']?.changes.at(-1)?.to).toBe(40);
    expect(committed.state.harem?.members.scene.plan).toMatchObject({ action: '陪主角用餐' });
    expect(committed.state.harem?.members['npc-b']?.plan).toMatchObject({ action: '整理旧居' });
    expect(committed.state.harem?.members['new-f']?.plan).toBeUndefined();
    expect(committed.state.harem?.pairs.map(item => item.leftNpcId + '/' + item.rightNpcId)).toEqual(['new-m/scene']);
    expect(committed.state.harem?.children.map(item => item.parentNpcId + ':' + item.childNpcId)).toEqual(['scene:kid-kept']);
  } finally { repo.close(); }
});

const priorSkip = (group: 'entities' | 'variables' | 'worldCommands', commandIndex: number, reason: 'reference' | 'constraint' | 'dependency') => ({
  commandIndex, group, groupIndex: commandIndex, category: group === 'entities' ? 'person' as const : group === 'variables' ? 'state' as const : 'world' as const, reason,
});

it('整条场外家庭指令被隔离后仍保持结算计数，切换前可校验、切换后可提交', async () => {
  const repo = await SaveRepository.open('harem-preference-settlement', new IDBFactory());
  try {
    const state = worldState();
    state.npc['npc-a'].gender = 'female';
    state.npc['npc-a'].age = 28;
    state.npc.scene.gender = 'male';
    state.npc.scene.age = 30;
    state.npc.outsider = { ...state.npc.scene, id: 'outsider', identityKey: 'identity-outsider', name: '场外新人', onScene: false, gender: 'female', age: 24 };
    state.harem = {
      members: {
        scene: { id: 'scene', identityKey: state.npc.scene.identityKey, changes: [{ turnId: 'past', at: state.worldClock, from: null, to: 100, reason: '已在册' }] },
      },
      pairs: [], children: [],
    };
    const created = await repo.create(state);
    const plan = (npcId: string, action: string) => ({ op: 'plan' as const, npcId, reason: action, value: { action, status: 'active' as const, visibility: 'player_known' as const } });
    const entitySkip = priorSkip('entities', 0, 'reference');
    const variableSkip = priorSkip('variables', 2, 'constraint');
    const worldSkip = priorSkip('worldCommands', 4, 'dependency');
    const ready = await completeDraft(repo, {
      narrative: '场外安排在偏好改变后不再成立。',
      entitiesSettlement: { accepted: 2, skipped: [entitySkip] },
      variables: {
        commands: [
          { type: 'SetWorldClock', commandId: 'clock', worldClock: '2026-10-18T08:10:00+08:00', evidence: '经过十分钟。' },
          { type: 'UpdateNpc', commandId: 'note', npcId: 'npc-a', expectedRevision: created.revision, changes: { healthText: '安然' }, evidence: '她仍在诊室。' },
          {
            type: 'ApplyHaremChanges', commandId: 'family', evidence: '本回合家庭变化', expectedRevision: created.revision,
            changes: [
              { op: 'join', npcId: 'outsider', identityKey: 'identity-outsider', to: 60, reason: '女方加入' },
            ],
          },
        ],
        rejectedSuggestions: [], unresolved: [],
        settlement: { accepted: 0, skipped: [variableSkip] },
      },
      world: {
        ...worldResult([{
          type: 'ApplyHaremBackground', commandId: 'bg', evidence: '场外推进',
          changes: [plan('outsider', '不会留下的安排')],
        }]),
        settlement: { accepted: 1, skipped: [worldSkip] },
      },
    });
    validateTurnCandidates(created, ready);
    expect(ready.world?.result.worldCommands).toHaveLength(1);
    expect(ready.world?.result.settlement).toEqual({ accepted: 1, skipped: [worldSkip] });
    const cached = await repo.saveDraft(configureTurnStages(ready, { useEntityStage: false }), ready.draftRevision);
    const saved = await repo.setHaremGenderPreference({
      saveId: created.saveId, expectedRevision: created.revision,
      expectedDraftRevision: cached.draftRevision, expectedTurnId: cached.turnId, preference: 'male',
    });
    expect(saved.draft?.inactiveCandidates?.world?.result.worldCommands).toEqual([]);
    expect(saved.draft?.inactiveCandidates?.world?.result.settlement).toEqual({ accepted: 0, skipped: [worldSkip] });
    expect(saved.draft?.inactiveCandidates?.entities?.result.settlement).toEqual({ accepted: 1, skipped: [entitySkip] });
    expect(saved.draft?.inactiveCandidates?.entities?.result.commands.map(command => command.type)).toEqual(['UpdateNpc']);
    expect(saved.draft?.inactiveCandidates?.variables?.result.settlement).toEqual({ accepted: 0, skipped: [variableSkip] });
    expect(saved.draft?.inactiveCandidates?.variables?.result.commands.map(command => command.type)).toEqual(['SetWorldClock']);
    expect(saved.draft?.inactiveCandidates?.entities?.result.rejectedSuggestions).toEqual([
      { reason: haremPreferenceConflictReason, reference: 'outsider' },
      { reason: haremDependentIsolationReason, reference: 'outsider' },
    ]);
    const restored = await repo.saveDraft(configureTurnStages(saved.draft!, { useEntityStage: true }), saved.draft!.draftRevision);
    validateTurnCandidates(saved.state, restored);
    const committed = await repo.commitTurn(submission(restored, '继续'));
    expect(committed.state.haremGenderPreference).toBe('male');
    expect(committed.state.worldClock).toBe('2026-10-18T08:10:00+08:00');
    expect(committed.state.npc['npc-a'].healthText).toBe('安然');
    expect(committed.state.harem?.members.outsider).toBeUndefined();
    expect(committed.state.harem?.members.scene.changes.at(-1)?.to).toBe(100);
    expect(committed.state.harem?.members.outsider?.plan).toBeUndefined();
    expect(committed.state.journal.at(-1)?.settlement?.world).toEqual({ accepted: 0, skipped: [worldSkip] });
    expect(committed.state.journal.at(-1)?.settlement?.entities).toEqual({ accepted: 1, skipped: [entitySkip] });
    expect(committed.state.journal.at(-1)?.settlement?.variables).toEqual({ accepted: 0, skipped: [variableSkip] });
  } finally { repo.close(); }
});

it('同回合子女登记被拒绝后，依赖它的知情一并隔离，既有亲子关系仍可提交', async () => {
  const repo = await SaveRepository.open('harem-preference-child', new IDBFactory());
  try {
    const state = worldState();
    state.npc.scene.gender = 'male';
    state.npc.scene.age = 30;
    state.npc['kid-old'] = { ...state.npc.scene, id: 'kid-old', identityKey: 'identity-kid-old', name: '原有子女', onScene: false, gender: 'unknown', age: 4 };
    state.harem = {
      members: {
        scene: { id: 'scene', identityKey: state.npc.scene.identityKey, changes: [{ turnId: 'past', at: state.worldClock, from: null, to: 100, reason: '已在册' }] },
      },
      pairs: [],
      children: [{
        childNpcId: 'kid-old', parentNpcId: 'scene', protagonistParentage: 'confirmed', kinship: 'biological', visibility: 'internal',
        turnId: 'past', at: state.worldClock, reason: '早已登记',
      }],
    };
    const created = await repo.create(state);
    const person = (id: string, gender: 'female' | 'unknown', age: number) => ({
      ...created.npc.scene, id, identityKey: 'identity-' + id, name: id, gender, age, onScene: false,
    });
    const plan = (npcId: string, action: string) => ({ op: 'plan' as const, npcId, reason: action, value: { action, status: 'active' as const, visibility: 'player_known' as const } });
    const child = (childNpcId: string, parentNpcId: string, reason: string) => ({
      op: 'child' as const, reason, value: { childNpcId, parentNpcId, protagonistParentage: 'confirmed' as const, kinship: 'biological' as const, visibility: 'internal' as const },
    });
    const disclose = (childNpcId: string, reason: string) => ({ op: 'discloseChild' as const, childNpcId, reason });
    const pair = (left: string, right: string) => {
      const [leftNpcId, rightNpcId] = [left, right].sort();
      return { op: 'pair' as const, reason: '相处', value: { leftNpcId, rightNpcId, relationship: '同伴', cooperation: true, conflict: false, visibility: 'player_known' as const } };
    };
    const ready = await completeDraft(repo, {
      narrative: '新的亲子登记没有成立，原有子女仍然在册。',
      variables: {
        commands: [
          { type: 'SetWorldClock', commandId: 'clock', worldClock: '2026-10-18T08:10:00+08:00', evidence: '经过十分钟。' },
          { type: 'CreateNpc', commandId: 'create-new-f', evidence: '新女在本回合出现', npc: person('new-f', 'female', 22) },
          { type: 'CreateNpc', commandId: 'create-kid-new', evidence: '未成立的孩子出现', npc: person('kid-new', 'unknown', 1) },
          { type: 'CreateNpc', commandId: 'create-kid-kept', evidence: '被登记的孩子出现', npc: person('kid-kept', 'unknown', 2) },
          {
            type: 'ApplyHaremChanges', commandId: 'family', evidence: '本回合家庭变化', expectedRevision: created.revision,
            changes: [
              { op: 'join', npcId: 'new-f', identityKey: 'identity-new-f', to: 70, reason: '新女加入' },
              child('kid-new', 'new-f', '依赖被拒绝的加入'),
              disclose('kid-new', '依赖本回合登记'),
              { op: 'removeChild', childNpcId: 'kid-new', reason: '登记没有留下' },
              child('kid-old', 'new-f', '不得改写既有亲子'),
              child('kid-kept', 'scene', '现役成员的子女'),
              disclose('kid-kept', '本回合可以知情'),
              disclose('kid-old', '原有关系可以知情'),
              plan('new-f', '不会执行'),
              plan('scene', '陪主角用餐'),
              pair('new-f', 'scene'),
              { op: 'overview', reason: '局势', value: { harmony: 40, competition: null, summary: '暂时平稳' } },
            ],
          },
        ],
        rejectedSuggestions: [], unresolved: [],
      },
    });
    validateTurnCandidates(created, ready);
    const saved = await repo.setHaremGenderPreference({
      saveId: created.saveId, expectedRevision: created.revision,
      expectedDraftRevision: ready.draftRevision, expectedTurnId: ready.turnId, preference: 'male',
    });
    const family = saved.draft?.entities?.result.commands.find(command => command.type === 'ApplyHaremChanges');
    expect(family?.type).toBe('ApplyHaremChanges');
    if (family?.type === 'ApplyHaremChanges') {
      expect(family.changes.map(change => change.op === 'child' ? 'child:' + change.value.parentNpcId + ':' + change.value.childNpcId : change.op === 'discloseChild' ? 'disclose:' + change.childNpcId : change.op === 'plan' ? 'plan:' + change.npcId : change.op)).toEqual([
        'child:scene:kid-kept', 'disclose:kid-kept', 'disclose:kid-old', 'plan:scene', 'overview',
      ]);
    }
    expect(saved.draft?.entities?.result.rejectedSuggestions).toEqual([
      { reason: haremPreferenceConflictReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
      { reason: haremDependentIsolationReason, reference: 'new-f' },
    ]);
    validateTurnCandidates(saved.state, saved.draft!);
    const committed = await repo.commitTurn(submission(saved.draft!, '继续'));
    expect(committed.state.harem?.members['new-f']).toBeUndefined();
    expect(committed.state.harem?.members.scene.changes.at(-1)?.to).toBe(100);
    expect(committed.state.harem?.members.scene.plan).toMatchObject({ action: '陪主角用餐' });
    expect(committed.state.harem?.pairs).toEqual([]);
    expect(committed.state.harem?.children.map(item => item.parentNpcId + ':' + item.childNpcId + ':' + item.visibility)).toEqual([
      'scene:kid-old:player_known', 'scene:kid-kept:player_known',
    ]);
    expect(committed.state.harem?.children.find(item => item.childNpcId === 'kid-old')).toMatchObject({
      parentNpcId: 'scene', turnId: 'past', disclosure: { reason: '原有关系可以知情' },
    });
    expect(committed.state.npc['kid-new']).toMatchObject({ age: 1 });
    expect(committed.state.npc['new-f']).toMatchObject({ gender: 'female' });
  } finally { repo.close(); }
});

