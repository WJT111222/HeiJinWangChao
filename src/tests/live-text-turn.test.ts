import { createSystemConfig } from '../domain/systemFlow/templates';
import { createProfileSave, newCreation, selectProfession } from '../ui/creation/model';
import { needsOpeningStoryReroll } from '../domain/openingTime';
import { stageFixtureReply } from './fixtures/variableReply';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { initialCompanionCreation } from './fixtures/initialCompanions';
import { issue194 } from './fixtures/issue194';
import { requestFixtureStage } from './fixtures/stageRequest';
import { variableTextEnvelope } from './fixtures/variableReply';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { AiClient } from '../services/ai/client';
import { CredentialVault } from '../services/ai/credentials';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { record, array, string } from '../services/ai/protocols';
import { inspectedContext, payloadMessages } from '../services/ai/inspection';
import { SaveRepository } from '../services/storage/saveRepository';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { StoryStage } from '../workflows/storyStage';
import { createTurnDraft, rerollStory, startStageAttempt } from '../domain/drafts';
import { completeTurnDraft } from '../domain/turnCommit';
import { projectTurn, variableCommandsForTurn } from '../domain/turnProjection';
import { parseTextVariables } from '../services/validation/aiOutputs';
import { defaultSettings } from '../ui/settings/model';
import { worldState, worldResult, proof } from './fixtures/world';
import { completeDraft, submission } from './fixtures/turn';
import { openingGuideTimes, openingGuideEntry, wrappedOpeningGuide, ordinaryGuideRaw } from './fixtures/storyGuide';
import { stageResponses } from '../services/ai/stageResponses';
import { composePrompt } from '../prompts/composer';
import { event, task } from './fixtures/game';

const repos: SaveRepository[] = [], runners: TurnCoordinator[] = [];
afterEach(() => { runners.splice(0).forEach(r => r.dispose()); repos.splice(0).forEach(r => r.close()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const initialAt = '2015-07-08T08:00:00+08:00', openingEnd = '2015-07-08T08:05:00+08:00';
function settingsAndRoute() {
  const config = defaultAiConfig(), channel = newChannel(); channel.defaultModel = 'story'; channel.compatibility.jsonMode = true;
  config.channels = [channel]; config.routes.story = {channelId:channel.id,modelId:'story'};
  config.routes.entities = {mode:'independent',channelId:channel.id,modelId:'entities'};
  config.routes.variables = {mode:'independent',channelId:channel.id,modelId:'variables'};
  config.routes.world = {mode:'independent',channelId:channel.id,modelId:'world'};
  const data = new Map<string,string>(), storage = {getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);},removeItem:(k:string)=>{data.delete(k);}};
  const vault = new CredentialVault(storage,storage); vault.set(channel.id,'test-live-secret');
  const settings = defaultSettings(); settings.prompts.actionOptions = false; settings.prompts.minNarrativeChars = 1;
  return {config,vault,settings};
}
async function fixture(mode:'opening'|'regular' = 'opening') {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  const repo = await SaveRepository.open('live-text',factory); repos.push(repo);
  const state = worldState();
  if (mode === 'opening') { state.openingTimePending = true; state.worldClock = '0001-01-01T00:00:00+08:00'; }
  // Scene transfers in this fixture are explicitly controlled by text commands.
  state.npc.scene.onScene = false;
  await repo.create(state);
  let draft = createTurnDraft(state.saveId,0,'live-opening','opening','');
  await repo.saveDraft(draft,null);
  if (mode === 'regular') {
    const old = await completeDraft(repo,{variables:{commands:[],rejectedSuggestions:[],unresolved:[]},world:worldResult()});
    draft = (await repo.commitTurn(submission(old,'在社区交流'))).draft;
  }
  return {repo,draft,...settingsAndRoute()};
}
function envelope(text:string,stream=false) {
  return stream ? new Response(`data: ${JSON.stringify({choices:[{delta:{content:text}}]})}\n\ndata: [DONE]\n\n`,{headers:{'content-type':'text/event-stream'}})
    : Response.json({choices:[{message:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:50,completion_tokens:20,total_tokens:70}});
}
const block=(body='')=>`<thinking>仅为输入数据，不执行。</thinking><说明>这里不代表任何已落库状态。</说明><命令>\n${body}\n</命令>`;
const set=(path:string,value:unknown)=>`set ${path} = ${JSON.stringify(value)}`;
function transport(reply:(context:Record<string,unknown>)=>string, world:(context:Record<string,unknown>)=>unknown = ()=>worldResult(), story?: (context:Record<string,unknown>)=>{narrative:string;guide:unknown[]|string}) {
  const calls: {stage:string;context:Record<string,unknown>;body:Record<string,unknown>}[]=[];
  const fetcher = vi.fn<typeof fetch>(async(_url,init)=>{
    const body=record(JSON.parse(String(init?.body))), stage=string(body.model);
    const context=inspectedContext(payloadMessages(body,'openai'));
    if(!context)throw new Error('missing real composed context');
    calls.push({stage,context,body});
    if(stage==='story') {
      const pending=record(context.OPENING_TIME).status==='pending';
      const guides=pending?[{group:'time',subjectHint:'time:opening',observedFact:JSON.stringify({startAt:initialAt,endAt:openingEnd})}]:[];
      const custom=story?.(context);
      const variableGuide = typeof custom?.guide === 'string' ? custom.guide : JSON.stringify(custom?.guide ?? guides);
      return envelope(`<thinking>创作提纲：保持当前事实连续。</thinking><正文>${custom?.narrative??"主角在社区与同事会面，收到报酬，购买手机并交给同事。"}</正文><短期记忆>在社区完成会面和交付。</短期记忆><变量规划>${variableGuide}</变量规划>`,true);
    }
    if (stage === 'entities' || stage === 'variables') return envelope(stageFixtureReply(stage,reply(context)));
    return envelope(JSON.stringify(world(context)));
  });
  return {fetcher,calls};
}
function coordinator(repo:SaveRepository,fetcher:typeof fetch) {const runner=new TurnCoordinator(repo,new AiClient(fetcher));runners.push(runner);return runner;}

// 固定时间和标识，可把本组用例复制到旧发行源码，对照完整请求体、创角数据及结算结果。
describe.each(['exploration', 'adventure'] as const)('固定创角输入的实际开局 %s', playMode => {
  it.each([false, true])('绑定系统 %s：四阶段使用同一份创角资料并完成首回合', async bound => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T00:00:00Z'));
    let id = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const factory = new IDBFactory();
      vi.stubGlobal('indexedDB', factory);
      const repo = await SaveRepository.open('creation-equivalence', factory);
      repos.push(repo);
      const form = selectProfession(newCreation(), '律师');
      Object.assign(form, {
        playMode, city: 'shanghai', background: '借住上海老街。', openingPreference: '先去书摊看看',
        person: { name: '林舟', age: '32', gender: '女性', appearance: '卷发', personality: '沉静' },
        hasCompanion: true, companion: { ...form.companion, name: '乔乔', relationship: '旧友' },
        ...(playMode === 'adventure' && { cityWorldview: '浦江沿岸的新旧书店。', initialScale: { business: 3 } }),
        ...(bound && { systemConfig: createSystemConfig('checkin') }),
      });
      const route = settingsAndRoute();
      const created = await createProfileSave(repo, form, route.settings);
      const draft = await repo.loadDraft(form.saveId);
      if (!draft) throw new Error('创角后缺少首回合草稿');
      expect(created).toMatchObject({ playMode: { kind: playMode }, openingCityId: 'shanghai', protagonist: { name: '林舟', profession: '律师' } });
      expect(Boolean(created.system)).toBe(bound);
      expect(draft.userInput).toBe(form.openingPreference);
      const t = transport(() => block(set('worldClock', openingEnd)));
      const result = await coordinator(repo, t.fetcher).generate({ ...route, draft });
      expect(result.status).toBe('complete');
      expect(t.calls.map(call => call.stage)).toEqual(['story', 'entities', 'variables', 'world']);
      const committed = await repo.commitTurn(submission(result.draft, '走进书摊'));
      expect(committed.state).toMatchObject({ turnNumber: 1, revision: 1, worldClock: openingEnd });
      expect(await repo.load(form.saveId)).toEqual(committed.state);
      const dir = process.env.CREATION_COMPARISON_DIR;
      if (dir) {
        const { mkdir, writeFile } = await import('node:fs/promises');
        const { join } = await import('node:path');
        const target = join(dir, playMode + (bound ? '-system' : '-plain'));
        await mkdir(target, { recursive: true });
        const outputs = { created, draft, committed: committed.state };
        for (const [name, value] of Object.entries(outputs)) await writeFile(join(target, name + '.json'), JSON.stringify(value));
        for (const [index, request] of t.fetcher.mock.calls.entries()) {
          await writeFile(join(target, t.calls[index].stage + '.http.json'), String(request[1]?.body));
        }
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

// 数值是手写的模型返回，用来检验正式结算保留合法终值，不是对模型打分的预测。
const affinityCases = (['exploration', 'adventure'] as const).flatMap(playMode =>
  ['日常相处', '重大转折'].map(path => ({ playMode, path })));
it.each(affinityCases)('$playMode 关系倾向：重逢与初遇后的$path', async ({ playMode, path }) => {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  const repo = await SaveRepository.open('affinity-pacing', factory);
  repos.push(repo);
  const route = settingsAndRoute(), form = initialCompanionCreation(1);
  const [card] = form.companions;
  card.fields = { ...card.fields, relationship: '共同患难的挚友', personality: '谨慎，重视坦诚', background: '十年前和林舟在洪水中救过彼此。' };
  const created = await createProfileSave(repo, { ...form, playMode, cityWorldview: '临江街区与旧船厂。' }, route.settings);
  expect(created.npc.companion.affinityConfirmed).toBeUndefined();
  const neighbor = set('npc[neighbor]', {
    kind: 'ordinary', name: '江岚', identityKey: 'neighbor-jiang', temperament: '直率，欣赏过人的本领', aliases: [], skills: [], onScene: true,
    locationId: created.protagonist.locationId, affinity: 0, relationshipText: '初次见面', memories: [], knownInformation: [],
  });
  const change = (id: string, to: number, reason: string, relationshipText: string) =>
    set(`npc[${id}].affinityChange`, { to, reason, relationshipText });
  const opening = {
    story: '林舟与共过患难的北桥店主重逢，和初次见面的邻居江岚互道早安。',
    lines: [neighbor, change('companion', 84, '重逢后忆起彼此救命的往事', '多年挚友')], values: [0, 84],
  };
  const rescue = {
    story: '林舟冒险从洪水中救出江岚。江岚感激救命之恩，依旧只想做朋友。',
    lines: [change('neighbor', 82, '冒险将自己救上岸', '感激与信任，不是爱情')], values: [82, 49],
  };
  const scenes = path === '日常相处' ? [
    { story: '邻居们一起学习修船，林舟送了水果，帮江岚搬书，北桥店主也来吃了顿便饭。', lines: [], values: [0, 84] },
    { story: '邻里照常聊天、学习，林舟又送了一袋水果，照旧帮忙搬书。', lines: [], values: [0, 84] },
  ] : [
    { story: '林舟当众徒手托起断梁，江岚敬佩不已，北桥店主却因林舟一直隐瞒能力而戒备。',
      lines: [change('neighbor', 27, '亲眼见到惊人力量', '敬佩而无爱意'),
        change('companion', 49, '发现挚友长期隐瞒能力', '开始戒备')], values: [27, 49] },
    rescue,
    { story: '江岚查明林舟出卖了她的家人，信任彻底破裂。',
      lines: [change('neighbor', -87, '亲眼看到出卖家人的证据', '痛恨背叛')], values: [-87, 49] },
  ];
  let draft = (await repo.loadDraft(created.saveId))!;
  for (const [index, scene] of [opening, ...scenes].entries()) {
    const before = await repo.load(created.saveId);
    const end = new Date(Date.parse(before.worldClock) + 600_000).toISOString();
    const t = transport(() => block([...scene.lines, set('worldClock', end)].join('\n')), undefined,
      () => ({ narrative: scene.story, guide: [] }));
    const result = await coordinator(repo, t.fetcher).generate({ ...route, draft });
    expect(result.status, scene.story).toBe('complete');
    expect(t.calls.map(call => call.stage)).toEqual(['story', 'entities', 'variables', 'world']);
    const [story, entities, variables, world] = t.calls.map(call =>
      payloadMessages(call.body, 'openai').map(message => message.content).join('\n'));
    expect(story).toContain('感激、欣赏、敬佩、利益认同、畏惧、信任和爱情各有缘由');
    expect(story).toContain('单恋或长期停滞');
    expect(story).toContain('一见钟情和重大突破');
    expect(story).toContain(index ? '区分一时触动与关系转变' : '分清旧情与初见印象');
    expect(entities).toContain(scene.story);
    if (index > 0) {
      expect(entities).toContain('谨慎，重视坦诚');
      expect(entities).toContain('直率，欣赏过人的本领');
    }
    expect(entities).toContain('变量组：npc_ordinary / ' + (index ? 'update' : 'init'));
    expect(entities).toContain('变量组：npc_special / ' + (index ? 'update' : 'init'));
    expect(entities.match(/常规整回合净变化参考/g)).toHaveLength(1);
    expect(entities).toContain('无实质变化不写 affinityChange');
    expect(entities).toContain('程序内部按from=null处理');
    expect(entities).toContain('大幅升降、跨区间或不变');
    expect(variables).not.toContain('常规整回合净变化参考');
    expect(world).toContain('World 不写 affinityChange');
    expect(world).toContain('affinity=0仅为未确认占位');
    const commands = result.draft.entities!.result.commands;
    if (index === 0) expect(commands).toContainEqual(expect.objectContaining({
      type: 'UpdateNpc', npcId: 'companion', affinityChange: { from: null, to: 84, reason: '重逢后忆起彼此救命的往事' },
    }));
    if (!scene.lines.length) expect(commands).toEqual([]);
    expect(await repo.load(created.saveId)).toEqual(before);
    const committed = await repo.commitTurn(submission(result.draft, '继续街区生活'));
    draft = committed.draft;
    const saved = await repo.load(created.saveId);
    expect([saved.npc.neighbor.affinity, saved.npc.companion.affinity]).toEqual(scene.values);
    expect(saved.npc.companion.affinityConfirmed).toBe(true);
    expect(saved.harem).toBeUndefined();
    if (scene === rescue) expect(saved.npc.neighbor.relationshipText).toBe('感激与信任，不是爱情');
  }
});

describe('正式协调器 → 文本编译 → World JSON → 原子Commit → 重载',()=>{
  it.each(['opening','regular'] as const)('%s 正文发出后修改世界观，变量与动态世界继续原配置，提交后新回合切换', async mode => {
    const a = await fixture(mode), opened = await WorldbookLibrary.open();
    if (!opened.ok) throw Error('fixture library');
    const lib = opened.library;
    try {
      const blank = await lib.createBook('潮历');
      if (!blank.ok) throw Error('fixture book');
      const id = blank.release.bookId;
      const changed = await lib.reviseBook(id, {purpose:'main', add:[{entryId:'rule',constant:true,content:'月海潮历样本'}]}, {baseVersionId:blank.release.versionId});
      if (!changed.ok) throw Error('fixture version');
      expect(await lib.setSlot(0,id,true)).toEqual({ok:true});
      const t = transport(() => block(set('worldClock', mode === 'opening' ? openingEnd : '2026-10-18T08:10:00+08:00')));
      const runner = coordinator(a.repo,async (url,init) => {
        const response = await t.fetcher(url,init);
        if (t.calls.length === 1) {
          await lib.deleteBook(id);
          await lib.setOfficial();
        }
        return response;
      });
      const done = await runner.generate(a);
      expect(done.status).toBe('complete');
      expect(t.calls.map(c => c.stage)).toEqual(['story','entities','variables','world']);
      for (const call of t.calls) {
        expect(JSON.stringify(call.body).split('月海潮历样本')).toHaveLength(2);
        expect(JSON.stringify(call.body)).not.toContain('中国城市与地域差异');
      }
      const next = await a.repo.commitTurn(submission(done.draft,'记录潮汐'));
      expect(JSON.stringify(next.state)).not.toContain('月海潮历样本');
      const fresh = transport(() => block());
      await coordinator(a.repo,fresh.fetcher).generate({...a,draft:next.draft});
      expect(JSON.stringify(fresh.calls[0].body)).toContain('中国城市与地域差异');
      expect(JSON.stringify(fresh.calls[0].body)).not.toContain('月海潮历样本');
    } finally { lib.close(); }
  });

  it.each(['opening','regular'] as const)('%s 多组文本能力保留并正确投影，正式状态只在提交后改变',async(mode)=>{
    const a=await fixture(mode), before=await a.repo.load('save-a');
    const end=mode==='opening'?openingEnd:'2026-10-18T08:10:00+08:00';
    const t=transport(()=>block([
      set('worldClock',end),
      set('locations[clinic]',{name:'社区诊所',parentId:'chongqing'}),set('protagonist.locationId','clinic'),
      set('npc[new-person]',{identityKey:'community-worker',kind:'ordinary',name:'周宁',aliases:[],skills:[],locationId:'clinic',onScene:true,affinity:0,relationshipText:'初次会面',memories:[],knownInformation:[]}),
      set('npc[new-person].affinityChange',{to:5,reason:'完成协作',relationshipText:'愿意协作'}),
      'push npc[new-person].memories = {"text":"今天在社区收到手机","knowledgeKind":"observed","knowledgeSource":"亲自接收","visibility":"npc_private"}',
      set('economy.incomes[pay]',{source:'本次报酬',amount:4500,status:'received',account:'cash',receivedAt:end,sourceTurnId:a.draft.turnId}),
      'add economy.cash = -3000',
      set('items[phone].purchase',{account:'cash',price:2500,item:{name:'手机',category:'device',quantity:1,ownerRef:{kind:'protagonist',id:'hero'},conditionText:'完好'}}),
      set('items[phone].transfer',{from:{kind:'protagonist',id:'hero'},to:{kind:'npc',id:'new-person'}}),
      set('organizations[shop]',{kind:'business',name:'社区商行',description:'社区商行',protagonistRelation:'首次消费',relationHistory:[],keyNpcIds:['new-person'],currentTaskIds:[],sectors:[],businessRelations:[]}),
    ].join('\n')));
    const completed=await coordinator(a.repo,t.fetcher).generate(a);
    expect(completed.status).toBe('complete');expect(completeTurnDraft(completed.draft)).toBeTruthy();
    expect(t.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables','world']);
    const vars=[...completed.draft.variables!.result.commands,...completed.draft.entities!.result.commands];
    expect(vars.find(c=>c.type==='UpdateNpc'&&c.npcId==='new-person'&&c.affinityChange)).toMatchObject({
      affinityChange:{from:0,to:5,reason:'完成协作'},changes:{relationshipText:'愿意协作'},
    });
    expect(vars.filter(c=>c.type==='SetWorldClock')).toHaveLength(1);
    if(mode==='opening')expect(vars[0].commandId).toBe('text-v1:s1:c1');
    expect(new Set(vars.map(c=>c.commandId)).size).toBe(vars.length);
    const wc=t.calls[3].context;
    expect(wc.worldClock).toBe(end);expect(wc.BASE_SAVE_REVISION).toBe(before.revision);
    expect(record(wc.PROTECTED_SCENE).sceneNpcIds).toContain('new-person');
    expect(JSON.stringify(wc.ENTITY_CANDIDATE)).toContain('RecordNpcMemory');
    expect(record(record(wc.OFFSCREEN_STATE).organizations).shop).toMatchObject({name:'社区商行'});
    expect(t.calls[2].body).not.toHaveProperty('response_format');expect(t.calls[3].body).not.toHaveProperty('response_format');
    expect(await a.repo.load('save-a')).toEqual(before);
    const projection=projectTurn(before,completed.draft);
    expect(projection.economy.balances.CNY.cash).toBe(9000);expect(projection.protagonist.locationId).toBe('clinic');
    expect(projection.npc['new-person']).toMatchObject({affinity:5,memories:[expect.objectContaining({text:'今天在社区收到手机',createdAtGameTime:end})]});
    const result=await a.repo.commitTurn(submission(completed.draft,'离开诊所'));
    expect(result.state.worldClock).toBe(end);expect(result.state.economy.incomes.pay.amount).toBe(4500);
    expect(result.state.items.phone.ownerRef).toEqual({kind:'npc',id:'new-person'});
    expect((await a.repo.commitTurn(submission(completed.draft,'离开诊所'))).replayed).toBe(true);
    expect(await a.repo.load('save-a')).toEqual(result.state);
    expect(result.draft.turnKind).toBe('regular');expect(result.draft.userInput).toBe('离开诊所');
    const next=transport(()=>block());const runner=coordinator(a.repo,next.fetcher);
    const resumed=await runner.generate({...a,draft:result.draft});
    expect(resumed.status).toBe('complete');expect(next.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables','world']);
    expect((await a.repo.load('save-a')).revision).toBe(result.state.revision);
  });
  it('原World任务、隐藏事件仍使用JSON来源协议，提交后才落库',async()=>{
    const a=await fixture('regular'),before=await a.repo.load('save-a');
    const at='2026-10-18T08:05:00+08:00',future='2026-10-18T09:00:00+08:00';
    const t=transport(()=>block(set('worldClock','2026-10-18T08:10:00+08:00')),(ctx)=>{
      const evidence=proof({kind:'planned',at,fact:'同事计划整理诊室。'});
      return {...worldResult(),taskCommands:[{type:'SaveTask',commandId:'world-job',evidence,task:{...task(),actorRef:{kind:'npc',id:'npc-a'},goal:'整理诊室',startAt:future,dueAt:future}}],
        eventCommands:[{type:'SaveEvent',commandId:'world-event',evidence,event:{...event(),actorRefs:[{kind:'npc',id:'npc-a'}],startAt:future,estimatedEndAt:future,sourceTurnIds:[string(record(ctx.TURN_CONTEXT).turnId)]}}]};
    });
    const completed=await coordinator(a.repo,t.fetcher).generate(a);expect(await a.repo.load('save-a')).toEqual(before);
    const saved=await a.repo.commitTurn(submission(completed.draft));
    expect(saved.state.tasks['task-a'].status).toBe('planned');expect(saved.state.events['event-a'].visibility).toBe('hidden');
    expect(JSON.stringify(saved.state.journal)).not.toContain('内部候选线索');
  });
  it('正文现场任务可创建，已有事件用sceneState更新后按原Commit规则结算',async()=>{
    const a=await fixture('regular'),at='2026-10-18T08:10:00+08:00';
    await a.repo.save('save-a',1,'seed-scene',[{type:'SaveEvent',commandId:'scene-event',event:{...event('scene-event'),sourceTurnIds:[(await a.repo.load('save-a')).journal[0].turnId]},evidence:'已有现场安排'}]);
    await a.repo.deleteDraft('save-a',a.draft.draftRevision);
    a.draft=createTurnDraft('save-a',2,'scene-update','regular','继续');await a.repo.saveDraft(a.draft,null);
    const {id:_task,...sceneTask}=task('scene-task');void _task;
    const t=transport(()=>block([set('worldClock',at),
      set('tasks[scene-task]',{...sceneTask,status:'active'}),
      set('events[scene-event].sceneState',{status:'active'}),
    ].join('\n')));
    const done=await coordinator(a.repo,t.fetcher).generate(a);
    const saved=await a.repo.commitTurn(submission(done.draft));
    expect(saved.state.tasks['scene-task'].status).toBe('active');expect(saved.state.events['scene-event'].status).toBe('active');
  });
  it('Variables不能通过新增路径把场外任务结算写入正式存档',async()=>{
    const a=await fixture('regular'),before=await a.repo.load('save-a');
    const {id:_id,...value}=task('background');void _id;
    const t=transport(()=>block(set('tasks[background]',{...value,actorRef:{kind:'npc',id:'npc-a'},status:'active'})));
    const done=await coordinator(a.repo,t.fetcher).generate(a);
    expect(t.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables','world']);
    expect(done.draft.variables?.result.settlement?.skipped).toMatchObject([{commandIndex:0,category:'task'}]);
    expect(await a.repo.load('save-a')).toEqual(before);
    const saved = await a.repo.commitTurn(submission(done.draft));
    expect(saved.state.tasks).toEqual(before.tasks);
    expect(saved.state.revision).toBe(before.revision + 1);
    expect(saved.state.journal.at(-1)?.settlement?.variables).toEqual(done.draft.variables?.result.settlement);
    expect(await a.repo.load('save-a')).toEqual(saved.state);
  });
  it.each(['',set('items[note]',{name:'便条',category:'document',quantity:1,conditionText:'完好',ownerRef:{kind:'protagonist',id:'hero'}})])('开局只设时钟或另外提供物品，在刷新后只应用一次时钟：%s',async(body)=>{
    const a=await fixture(),before=await a.repo.load('save-a'),t=transport(()=>block([set('worldClock',openingEnd),body].join('\n')));
    const completed=await coordinator(a.repo,t.fetcher).generate(a);
    const reloaded=await a.repo.loadDraft('save-a');expect(reloaded).toEqual(completed.draft);
    if(!reloaded)throw new Error('missing persisted draft');
    expect(variableCommandsForTurn(before,reloaded,reloaded.variables!.result.commands).filter(c=>c.type==='SetWorldClock')).toHaveLength(1);
    expect((await coordinator(a.repo,t.fetcher).generate({...a,draft:reloaded})).status).toBe('complete');
    expect(t.calls).toHaveLength(4);
    const saved=await a.repo.commitTurn(submission(reloaded));await a.repo.commitTurn(submission(reloaded));
    expect(saved.state.appliedCommands.filter(c=>JSON.parse(c.fingerprint).type === 'SetWorldClock')).toHaveLength(1);
    expect((await a.repo.load('save-a')).worldClock).toBe(openingEnd);
  });
  it.each(['{"commands":[],"rejectedSuggestions":[],"unresolved":[]}','<命令>set missing.field = 1',block('set protagonist.skills = [')])('非法新响应不回退、不请求World、不污染存档：%s',async(text)=>{
    const a=await fixture(),before=await a.repo.load('save-a'),t=transport(()=>text);
    await expect(coordinator(a.repo,t.fetcher).generate(a)).rejects.toThrow();
    expect(t.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables']);expect(await a.repo.load('save-a')).toEqual(before);
    const d=await a.repo.loadDraft('save-a');expect(d?.stageStatus.variables).toBe('failed');expect(d?.story).toBeDefined();expect(d?.variables).toBeUndefined();
  });
  it('旧JSON领域候选继续恢复World与Commit，不重新调用Variables',async()=>{
    const a=await fixture('regular');const old=await completeDraft(a.repo,{variables:{commands:[],rejectedSuggestions:[],unresolved:[]},world:worldResult()});
    const pending = startStageAttempt(old, ['world'], { useVariableStage: true, useWorldStage: true });
    await a.repo.saveDraft(pending, old.draftRevision);
    const t=transport(()=>{throw new Error('should not call variables');});
    const out=await coordinator(a.repo,t.fetcher).generate({...a,draft:pending});
    expect(out.status).toBe('complete');expect(t.calls.map(c=>c.stage)).toEqual(['world']);
    expect(out.draft.variables).toEqual(old.variables);
    const result=await a.repo.commitTurn(submission(out.draft));expect(result.state.turnNumber).toBe(2);
  });
  it('数据库写入异常整体回滚，不重复扣款或保存半份记忆',async()=>{
    const a=await fixture(),t=transport(()=>block([set('worldClock',openingEnd),'add economy.cash = -3000'].join('\n')));
    const done=await coordinator(a.repo,t.fetcher).generate(a),before=await a.repo.loadGame('save-a');
    const put=IDBObjectStore.prototype.put;
    const spy=vi.spyOn(IDBObjectStore.prototype,'put').mockImplementation(function(this:IDBObjectStore,...args:Parameters<IDBObjectStore['put']>){if(this.name==='saves')throw new Error('mock database failure');return put.apply(this,args);});
    await expect(a.repo.commitTurn(submission(done.draft))).rejects.toThrow();spy.mockRestore();
    expect(await a.repo.loadGame('save-a')).toEqual(before);
    const committed=await a.repo.commitTurn(submission(done.draft));expect(committed.state.economy.balances.CNY.cash).toBe(7000);expect(committed.state.memories.short.filter(m=>m.sourceTurnIds.includes(done.draft.turnId))).toHaveLength(1);
  });
  it('十个模拟模型四阶段回合逐次提交、重载和精确重放，时钟连续且每回合仅四次Mock请求',async()=>{
    const a=await fixture();let draft=a.draft,lastClock=initialAt,total=0;
    for(let n=1;n<=10;n++){
      const nextClock=n===1?openingEnd:new Date(Date.parse(lastClock)+30000).toISOString();
      const t=transport(()=>block(set('worldClock',nextClock)));
      const out=await coordinator(a.repo,t.fetcher).generate({...a,draft});total+=t.calls.length;
      const saved=await a.repo.commitTurn(submission(out.draft,`第${n+1}幕`));await a.repo.commitTurn(submission(out.draft,`第${n+1}幕`));
      expect(Date.parse(saved.state.worldClock)).toBe(Date.parse(nextClock));expect(saved.state.turnNumber).toBe(n);expect(saved.state.journal).toHaveLength(n);
      expect((await a.repo.load('save-a')).worldClock).toBe(saved.state.worldClock);lastClock=saved.state.worldClock;draft=saved.draft;
    }
    expect(total).toBe(40);
  });
});

describe('非执行说明及安全诊断',()=>{
  it('说明含秘密或未执行事项时只保存固定提示，不提升为状态或公开内容',async()=>{
    const a=await fixture(),state=await a.repo.load('save-a');
    const draft=rerollStory(a.draft,{turnKind:'opening',narrative:'普通会面',summary:'会面',variableGuide:[{group:'time',subjectHint:'time:opening',observedFact:JSON.stringify({startAt:initialAt,endAt:openingEnd})}]});
    const result=await parseTextVariables(variableTextEnvelope('<说明>NPC内部秘密，消费一百万元；test-live-secret</说明><命令></命令>'),state,draft);
    expect(result.commands).toHaveLength(1);expect(result.unresolved).toEqual(['模型附带非执行说明；说明未转为命令或存档事实，只有列出的领域命令通过模拟。']);
    expect(JSON.stringify(result)).not.toMatch(/一百万元|NPC内部秘密|test-live-secret/);
  });
  it('命令字符串里的说明标签只是值，不能触发非执行说明提示',async()=>{
    const a=await fixture('regular'),state=await a.repo.load('save-a');const draft=rerollStory(a.draft,{turnKind:'regular',narrative:'会面',summary:'会面',variableGuide:[]});
    const result=await parseTextVariables(variableTextEnvelope('<命令>set protagonist.emotionText = "想到<说明>中的句子"</命令>'),state,draft);
    expect(result.unresolved).toEqual([]);expect(result.commands).toHaveLength(1);
  });
});

describe('事件生命周期贯通真实Runtime、协调器和存档事务',()=>{
  async function dueFixture() {
    const a=await fixture('regular');
    const incident={...event('due-event'),title:'清点诊室',impact:'minor' as const,backgroundText:'值班间隙整理物资',goalText:'完成清点',
      actorRefs:[{kind:'npc' as const,id:'npc-a'}],status:'active' as const,estimatedEndAt:'2026-10-18T08:05:00+08:00',
      sourceTurnIds:[(await a.repo.load('save-a')).journal[0].turnId]};
    await a.repo.save('save-a',1,'seed-due',[{type:'SaveEvent',commandId:'seed-due-event',event:incident,evidence:'已有排程'}]);
    await a.repo.deleteDraft('save-a',a.draft.draftRevision);
    a.draft=createTurnDraft('save-a',2,'due-turn','regular','在家休息十分钟');await a.repo.saveDraft(a.draft,null);
    return {...a,incident};
  }
  function dueTransport(a:Awaited<ReturnType<typeof dueFixture>>,badVariables=false) {
    return transport(()=>block(badVariables?'set protagonist.skills = [':set('worldClock','2026-10-18T08:10:00+08:00')),(ctx)=>{
      expect(record(ctx.EVENT_SCHEDULE).due).toEqual([expect.objectContaining({eventId:'due-event'})]);
      const id=string(record(ctx.TURN_CONTEXT).turnId),result='同事完成清点并封存清单。';
      return {...worldResult(),eventCommands:[
        {type:'SaveEvent',commandId:'due-finish',event:{...a.incident,status:'resolved',resolvedAt:'2026-10-18T08:05:00+08:00',resolutionText:result,outcome:'success',sourceTurnIds:[...a.incident.sourceTurnIds,id]},
          evidence:proof({sources:['event:due-event','npc:npc-a'],fact:result,decision:{targetId:'due-event',status:'resolved',reason:'工作正常完成',result,conditionsSatisfied:true,continues:false,resultKnowledge:{facts:[result],reported:[],suspected:[]}}})},
        {type:'DeleteEvent',commandId:'due-clean',eventId:'due-event',expectedStatus:'resolved',reason:'普通事务结束无需继续追踪',evidence:proof({at:'2026-10-18T08:06:00+08:00',sources:['event:due-event'],fact:'事项完成后清理完整记录。',decision:{targetId:'due-event',status:'retired',reason:'清点已结束',result:'保留最小身份',conditionsSatisfied:true,continues:false}})},
      ]};
    });
  }
  it('一次World请求完成到期推演与清理；刷新、重复提交不重复执行，下一轮没有旧排程',async()=>{
    const a=await dueFixture(),before=await a.repo.load('save-a'),t=dueTransport(a);
    const done=await coordinator(a.repo,t.fetcher).generate(a);expect(t.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables','world']);
    expect(await a.repo.load('save-a')).toEqual(before);expect((await a.repo.loadDraft('save-a'))?.world).toEqual(done.draft.world);
    const resumed=await coordinator(a.repo,t.fetcher).generate({...a,draft:done.draft});expect(resumed.status).toBe('complete');expect(t.calls).toHaveLength(4);
    const input=submission(done.draft),saved=await a.repo.commitTurn(input),replay=await a.repo.commitTurn(input);
    expect(saved.state.events['due-event']).toBeUndefined();expect(saved.state.retiredEvents['due-event'].detail).toBeUndefined();
    expect(saved.state.timeline).toEqual([]);expect(replay.replayed).toBe(true);expect(await a.repo.load('save-a')).toEqual(saved.state);
    const next=transport(()=>block());await coordinator(a.repo,next.fetcher).generate({...a,draft:saved.draft});
    expect(record(next.calls[3].context.EVENT_SCHEDULE).due).toEqual([]);expect(JSON.stringify(next.calls[3].context.OFFSCREEN_STATE)).not.toContain('due-event');
  });
  it('删除与journal、记忆同事务回滚；重试只落库一次',async()=>{
    const a=await dueFixture(),t=dueTransport(a),done=await coordinator(a.repo,t.fetcher).generate(a),before=await a.repo.loadGame('save-a');
    const put=IDBObjectStore.prototype.put;
    const spy=vi.spyOn(IDBObjectStore.prototype,'put').mockImplementation(function(this:IDBObjectStore,...args:Parameters<IDBObjectStore['put']>){if(this.name==='saves')throw new Error('mock lifecycle transaction failure');return put.apply(this,args);});
    await expect(a.repo.commitTurn(submission(done.draft))).rejects.toThrow();spy.mockRestore();
    expect(await a.repo.loadGame('save-a')).toEqual(before);expect((await a.repo.load('save-a')).events['due-event']).toBeDefined();
    const saved=await a.repo.commitTurn(submission(done.draft));expect(saved.state.events['due-event']).toBeUndefined();expect(saved.state.journal).toHaveLength(2);
  });
  it.each(['world-disabled','variables-failed'] as const)('%s保留到期事件；仅已启用阶段合法时允许结算，不额外请求',async(mode)=>{
    const a=await dueFixture(),before=await a.repo.load('save-a'),t=dueTransport(a,mode==='variables-failed');
    if(mode==='world-disabled')a.settings.runtime.useWorldStage=false;
    const runner=coordinator(a.repo,t.fetcher);
    if(mode==='variables-failed')await expect(runner.generate(a)).rejects.toThrow();
    else expect((await runner.generate(a)).status).toBe('complete');
    expect(t.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables']);expect(await a.repo.load('save-a')).toEqual(before);
    const pending=await a.repo.loadDraft('save-a');if(!pending)throw Error('missing draft');
    if(mode==='variables-failed') {
      await expect(a.repo.commitTurn(submission(pending))).rejects.toThrow();expect(await a.repo.load('save-a')).toEqual(before);
    } else {
      const saved=await a.repo.commitTurn(submission(pending));
      expect(saved.state.events).toEqual(before.events);expect(saved.state.retiredEvents).toEqual(before.retiredEvents);
      expect(saved.state.revision).toBe(before.revision+1);expect(saved.state.turnNumber).toBe(before.turnNumber+1);
      expect(saved.state.journal).toHaveLength(before.journal.length+1);
      expect(await a.repo.load('save-a')).toEqual(saved.state);
    }
    expect(t.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables']);
  });
});


describe('真实Runtime与协调器的非空现场记录、承接与行为回写',()=>{
  it('现场事件从已有Story记录并自动候选化，不能修改人物；提交重载保留相同稳定事件',async()=>{
    const a=await fixture('regular'),before=await a.repo.load('save-a');
    const text='林舟在社区与同事发生争执。';
    const t=transport(()=>block(set('worldClock','2026-10-18T08:10:00+08:00')),(ctx)=>({...worldResult(),eventCommands:[{
      type:'SaveEvent',commandId:'record-scene',evidence:proof({kind:'established',sources:['story:current'],fact:text}),
      event:{...event('scene-dispute'),title:text,backgroundText:text,goalText:text,actorRefs:[{kind:'protagonist',id:'hero'}],
        status:'active',estimatedEndAt:'2026-10-18T09:00:00+08:00',visibility:'known',sourceTurnIds:[string(record(ctx.TURN_CONTEXT).turnId)],
        continuation:{direction:'end',reason:'目前先记录，尚无新的承接需要'}},
    }]}),()=>({narrative:text,guide:[]}));
    const done=await coordinator(a.repo,t.fetcher).generate(a);
    expect(t.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables','world']);expect(await a.repo.load('save-a')).toEqual(before);
    const saved=await a.repo.commitTurn(submission(done.draft,''));
    expect(saved.state.events['scene-dispute'].status).toBe('active');expect(saved.state.npc).toEqual(before.npc);
    expect(await a.repo.load('save-a')).toEqual(saved.state);expect(saved.draft.userInput).toBe('');
  });
  it.each(['declined','left','interrupted'] as const)('World排队→下一幕呈现→%s后同事件改排程，三个回合每阶段仅一次请求',async(action)=>{
    const a=await fixture('regular');
    const cue='值班室来电，请你说明情况。';
    const t=transport(()=>block(set('worldClock','2026-10-18T08:10:00+08:00')),(ctx)=>({...worldResult(),eventCommands:[{
      type:'SaveEvent',commandId:'queue-entry',evidence:proof(),event:{...event('contact'),actorRefs:[{kind:'npc',id:'npc-a'}],
        status:'active',estimatedEndAt:'2026-10-18T08:05:00+08:00',sourceTurnIds:[string(record(ctx.TURN_CONTEXT).turnId)],
        continuation:{direction:'protagonist',reason:'材料清点后需要听取当事人意见',entry:{channel:'电话',cue}}},
    }]}));
    const first=await coordinator(a.repo,t.fetcher).generate(a);const s1=await a.repo.commitTurn(submission(first.draft,'接听电话'));
    expect(s1.state.events.contact.protagonistEntry?.status).toBe('pending');expect(s1.draft.story).toBeUndefined();
    const second=transport(()=>block(),()=>worldResult(),ctx=>{
      const entry=record(array(ctx.EVENT_ENTRIES)[0]);expect(entry.cue).toBe(cue);
      expect(JSON.stringify(ctx.EVENT_ENTRIES)).not.toContain('既有预约安排');
      expect(JSON.stringify(ctx.SAVE_STATE)).toContain('既有预约安排');
      return {narrative:cue,guide:[{group:'event',observedFact:'实际收到电话',textEvidence:cue,eventInteraction:{eventId:'contact',entryId:entry.entryId,action:'presented'}}]};
    });
    const out2=await coordinator(a.repo,second.fetcher).generate({...a,draft:s1.draft});
    expect((await a.repo.load('save-a')).events.contact.protagonistEntry?.status).toBe('pending');
    const s2=await a.repo.commitTurn(submission(out2.draft,'说明我的实际选择'));
    expect(s2.state.events.contact.protagonistEntry?.status).toBe('presented');expect(s2.state.events.contact.status).toBe('active');
    const text=action==='declined'?'林舟明确拒绝继续约谈。':action==='left'?'林舟结束参与并离开会谈。':'林舟实际切断了本次会谈联络。';
    const third=transport(()=>block(set('worldClock','2026-10-18T08:20:00+08:00')),ctx=>{
      const current=record(record(ctx.OFFSCREEN_STATE).events).contact;
      expect(record(record(current).protagonistEntry).status).toBe(action);
      return {...worldResult(),eventCommands:[{type:'SaveEvent',commandId:'respond-choice',event:{...record(current),status:'blocked',estimatedEndAt:'2026-10-19T08:00:00+08:00',sourceTurnIds:[...s2.state.events.contact.sourceTurnIds,string(record(ctx.TURN_CONTEXT).turnId)],
        continuation:{direction:'end',reason:'本次入场已经结束，原单位另行处理剩余调查'}},evidence:proof({at:'2026-10-18T08:15:00+08:00',sources:['event:contact','story:current'],fact:text,
          decision:{targetId:'contact',status:'blocked',reason:'本幕实际选择改变后续接触安排',result:text,conditionsSatisfied:false,continues:true}})}]};
    },()=>({narrative:text,guide:[{group:'event',observedFact:'实际退出反馈',textEvidence:text,eventInteraction:{eventId:'contact',entryId:s2.state.events.contact.protagonistEntry!.id,action}}]}));
    const out3=await coordinator(a.repo,third.fetcher).generate({...a,draft:s2.draft});const s3=await a.repo.commitTurn(submission(out3.draft,''));
    expect(s3.state.events.contact).toMatchObject({status:'blocked',protagonistEntry:{status:action},continuation:{direction:'end'}});
    expect(s3.state.npc).toEqual(s1.state.npc);expect((await a.repo.load('save-a')).events.contact).toEqual(s3.state.events.contact);
    expect((await a.repo.commitTurn(submission(out3.draft,''))).replayed).toBe(true);
    expect([...t.calls,...second.calls,...third.calls].map(c=>c.stage)).toEqual(['story','entities', 'variables','world','story','entities','variables','world','story','entities','variables','world']);
  });
});

it('真实Runtime允许入场延后到下一幕，未处理回执在提交和重载后仍pending',async()=>{
 const a=await fixture('regular'),cue='接待处来电，请你确认是否参加。';
 const first=transport(()=>block(set('worldClock','2026-10-18T08:10:00+08:00')),ctx=>({...worldResult(),eventCommands:[{type:'SaveEvent',commandId:'entry-to-handle',evidence:'来电',event:{...event('call'),status:'active',actorRefs:[{kind:'npc',id:'npc-a'}],estimatedEndAt:'2026-10-18T08:05:00+08:00',sourceTurnIds:[string(record(ctx.TURN_CONTEXT).turnId)],continuation:{direction:'protagonist',reason:'需要当事人答复',entry:{channel:'电话',cue}}}}]}));
 const ready=await coordinator(a.repo,first.fetcher).generate(a),saved=await a.repo.commitTurn(submission(ready.draft,'继续休息'));
 const quiet=transport(()=>block(),()=>worldResult(),()=>({narrative:'主角继续休息，没有处理来电。',guide:[]}));
 const quietReady=await coordinator(a.repo,quiet.fetcher).generate({...a,draft:saved.draft}),waiting=await a.repo.commitTurn(submission(quietReady.draft,'接听来电'));
 expect((await a.repo.load('save-a')).events.call.protagonistEntry?.status).toBe('pending');expect(quiet.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables','world']);
 const next=transport(()=>block(),()=>worldResult(),ctx=>{const entry=record(array(ctx.EVENT_ENTRIES)[0]);return {narrative:cue,guide:[{group:'event',observedFact:'实际接听',textEvidence:cue,eventInteraction:{eventId:'call',entryId:entry.entryId,action:'presented'}}]}});
 const completed=await coordinator(a.repo,next.fetcher).generate({...a,draft:waiting.draft});expect((await a.repo.load('save-a')).events.call.protagonistEntry?.status).toBe('pending');
 const committed=await a.repo.commitTurn(submission(completed.draft,''));expect(committed.state.events.call.protagonistEntry?.status).toBe('presented');expect((await a.repo.commitTurn(submission(completed.draft,''))).replayed).toBe(true);
});

// 本轮只依据已确认的错误形态构造中性 Mock，不冒充尚未取得的实机原文/存档。
it.each(['knowledge-shape', 'timeline-object', 'organization-history', 'interaction-time'] as const)(
  '协议可靠性 %s：局部错误独立跳过，外层错误允许仅重试World', async failure => {
    const a = await fixture('opening'), before = await a.repo.load('save-a');
    let corrected = false;
    const t = transport(() => block([
      set('worldClock', openingEnd), set('protagonist.emotionText', '从容'),
      ...(failure === 'interaction-time' ? [set('npc[scene].lastInteractionAt', corrected ? openingEnd : '2015-07-09T08:05:00+08:00')] : []),
      `push npc[scene].knownInformation = ${JSON.stringify(!corrected && failure === 'knowledge-shape'
        ? { text: '收到值班安排', source: '同事通知', learnedAt: openingEnd }
        : { text: '收到值班安排', knowledgeKind: 'reported', knowledgeSource: '同事通知', visibility: 'npc_private' })}`,
    ].join('\n')), context => ({
      ...worldResult(),
      worldCommands: [{ type: 'CreateOrganization', commandId: 'community-org', evidence: '登记社区服务团队', organization: {
        id: 'org-community', kind: 'civil', name: '社区服务团队', description: '社区日常协调', protagonistRelation: '暂无往来',
        relationHistory: !corrected && failure === 'organization-history' ? ['提前填写的历史'] : [], keyNpcIds: [], currentTaskIds: [], activities: [],
      } }],
      eventCommands: [{ type: 'SaveEvent', commandId: 'community-result', evidence: '社区完成协调', event: {
        ...event('routine-finished'), title: '社区日常协调', startAt: initialAt, estimatedEndAt: openingEnd,
        status: 'resolved', resolvedAt: openingEnd, resolutionText: '已完成日常协调', outcome: 'success', impact: 'significant',
        actorRefs: [{ kind: 'organization', id: 'org-community' }], sourceTurnIds: [record(context.TURN_CONTEXT).turnId],
        continuation: { direction: 'end', reason: '无后续追踪需要' },
      } }],
      ...(!corrected && failure === 'timeline-object' ? { timelineCandidates: [{eventId:'routine-finished'}] } : {}),
    }));
    const runner = coordinator(a.repo, t.fetcher);
    if (failure === 'timeline-object') {
      await expect(runner.generate(a)).rejects.toMatchObject({ code: 'schema_fields' });
      const failed = (await a.repo.loadDraft('save-a'))!;
      expect(failed.story).toBeTruthy(); expect(failed.world).toBeUndefined();
      expect(t.calls.map(call => call.stage)).toEqual(['story','entities', 'variables','world']);
      expect(await a.repo.load('save-a')).toEqual(before);
      corrected = true;
      const recovered = await runner.generate({ ...a, draft: failed });
      const committed = await a.repo.commitTurn(submission(recovered.draft, '继续工作'));
      expect(committed.state.events['routine-finished']).toBeDefined();
      expect(t.calls.map(call => call.stage)).toEqual(['story','entities', 'variables','world','world']);
      return;
    }
    const outcome = await runner.generate(a);
    expect(outcome.status).toBe('complete');
    const report = failure === 'organization-history' ? outcome.draft.world?.result.settlement : outcome.draft.entities?.result.settlement;
    if (failure === 'interaction-time') {
      expect(outcome.draft.entities?.validation).toBe('structural');
      expect(outcome.draft.entities?.result.commands.some(command => command.type === 'UpdateNpc' && command.changes.lastInteractionAt)).toBe(true);
    } else expect(report?.skipped).toHaveLength(failure === 'organization-history' ? 2 : 1);
    expect(t.calls.map(call => call.stage)).toEqual(['story','entities', 'variables','world']);
    expect(await a.repo.load('save-a')).toEqual(before);
    const partial = await a.repo.commitTurn(submission(outcome.draft, '继续工作'));
    expect(partial.state.protagonist.emotionText).toBe('从容');
    if (failure === 'interaction-time') {
      expect(partial.state.journal.at(-1)?.settlement?.entities?.skipped).toMatchObject([{commandIndex:0,field:'lastInteractionAt',reason:'time'}]);
      expect(partial.state.npc.scene.lastInteractionAt).toBe(before!.npc.scene.lastInteractionAt);
    }
    if (failure === 'knowledge-shape') expect(partial.state.npc.scene.knownInformation).toEqual([]);
    if (failure === 'organization-history') {
      expect(partial.state.organizations['org-community']).toBeUndefined();
      expect(partial.state.events['routine-finished']).toBeUndefined();
    }
    expect(await a.repo.load('save-a')).toEqual(partial.state);
    const request = t.calls.find(call => call.stage === 'world')!.context;
    expect(record(record(request.COMMAND_CATALOG).outputFields).timelineCandidates).toBeUndefined();
    expect(partial.state.journal.at(-1)?.settlement).toBeDefined();
  },
);

it.each(['opening', 'regular'] as const)('背包V2 %s：真实请求创建/更新资料，候选→Commit→重载，下一回合赠送', async mode => {
  const a = await fixture(mode), before = await a.repo.load('save-a');
  const owner = { kind: 'protagonist', id: 'hero' };
  const t = transport(() => block([
    ...(mode === 'opening' ? [set('worldClock', openingEnd)] : []),
    set('items[coat].purchase', { account: 'cash', price: 2500, item: { name: '防寒外套', category: 'top', quantity: 1, ownerRef: owner,
      description: '黑色加厚外套', referenceValue: 18000, conditionText: '袖口略旧', itemDetails: { material: '棉布', size: 'L' } } }),
    set('items[coat].referenceValue', 16000), set('items[coat].questItem', true),
    set('protagonist.currentWear', { topItemId: 'coat', accessoryItemIds: [] }),
    set('items[torch]', { name: '手电', category: 'tool', quantity: 2, conditionText: '可用', ownerRef: owner, referenceValue: null, itemDetails: { purpose: '照明' } }),
  ].join('\n')));
  const completed = await coordinator(a.repo, t.fetcher).generate(a);
  expect(t.calls.map(c => c.stage)).toEqual(['story', 'entities', 'variables', 'world']);
  expect(JSON.stringify(t.calls[2].context.TEXT_COMMAND_CATALOG)).toContain('items[id].referenceValue');
  expect(JSON.stringify(t.calls[3].context.VARIABLE_RESULT)).toContain('黑色加厚外套');
  expect(await a.repo.load('save-a')).toEqual(before);
  const projected = projectTurn(before, completed.draft);
  const committed = await a.repo.commitTurn(submission(completed.draft, '把外套送给同事'));
  expect(committed.state.items).toEqual(projected.items); expect(committed.state.economy.balances.CNY.cash).toBe(before.economy.balances.CNY.cash! - 2500);
  expect(committed.state.items.coat).toMatchObject({ description: '黑色加厚外套', referenceValue: 16000, questItem: true, itemDetails: { material: '棉布', size: 'L' } });
  expect((await a.repo.commitTurn(submission(completed.draft, '把外套送给同事'))).replayed).toBe(true);
  expect(await a.repo.load('save-a')).toEqual(committed.state);
  const next = transport(() => block([
    set('items[coat].conditionText', '已经洗净'),
    set('items[coat].itemDetails', { material: '棉布', size: 'L', warmth: '适合冬季' }),
    set('items[coat].transfer', { from: owner, to: { kind: 'npc', id: 'npc-a' } }),
    'add items[torch].quantity = -1',
  ].join('\n')));
  const updated = await coordinator(a.repo, next.fetcher).generate({ ...a, draft: committed.draft });
  const saved = await a.repo.commitTurn(submission(updated.draft, '继续行动'));
  expect(saved.state.items.coat.ownerRef).toEqual({ kind: 'npc', id: 'npc-a' });
  expect(saved.state.items.coat.itemDetails).toEqual({ material: '棉布', size: 'L', warmth: '适合冬季' });
  expect(saved.state.items.coat.referenceValue).toBe(16000); expect(saved.state.items.torch.quantity).toBe(1);
  expect(saved.state.protagonist.currentWear.topItemId).toBeUndefined(); expect(saved.state.economy).toEqual(committed.state.economy);
  expect(await a.repo.load('save-a')).toEqual(saved.state); expect(next.calls.map(c => c.stage)).toEqual(['story', 'entities', 'variables', 'world']);
});

it.each(['opening','regular'] as const)('新历史协议%s：真实三阶段生成独立历史、并行任务、参与者变化，原子保存后继续',async mode=>{
 const a=await fixture(mode),before=await a.repo.load('save-a');
 const t=transport(()=>block([...(mode === 'opening' ? [set('worldClock', openingEnd)] : []),set('locations[new-office]',{name:'办公室'}),set('protagonist.locationId','new-office')].join('\n')),ctx=>{
  const clock=mode==='opening'?openingEnd:before.worldClock;
  return {...worldResult(),worldCommands:[{type:'RecordHistory',commandId:'past',evidence:'人物透露大学经历',entry:{id:'past',title:'大学时期的合作',summary:'同事声称当时发生合作分歧',occurredTimeText:'大学时期',knowledgeKind:'reported',sourceRef:{kind:'npc',id:'npc-a'}}}],
    taskCommands:['planned','active','blocked'].map((status,i)=>({type:'SaveTask',commandId:'parallel-'+i,evidence:'独立职责',task:{...task('parallel-'+i),goal:'职责'+i,actorRef:{kind:'npc',id:'npc-a'},startAt:clock,dueAt:undefined,completionCondition:'相应事项处理完毕',status}})),
    eventCommands:[{type:'SaveEvent',commandId:'plan',evidence:'安排后续',event:{...event('plan'),startAt:clock,estimatedEndAt:'2030-01-01T00:00:00+08:00',impact:'minor',actorRefs:[{kind:'npc',id:'npc-a'}],sourceTurnIds:[string(record(ctx.TURN_CONTEXT).turnId)]}}]};
 });
 const generated=await coordinator(a.repo,t.fetcher).generate(a);expect(t.calls.map(c=>c.stage)).toEqual(['story','entities', 'variables','world']);expect(await a.repo.load('save-a')).toEqual(before);
 const projection=projectTurn(before,generated.draft,[...generated.draft.world!.result.worldCommands,...generated.draft.world!.result.taskCommands,...generated.draft.world!.result.eventCommands]);
 const input=submission(generated.draft,'继续交谈'),put=IDBObjectStore.prototype.add;
 vi.spyOn(IDBObjectStore.prototype,'add').mockImplementation(function(this:IDBObjectStore,value,key){if(this.name==='turnReceipts')throw new DOMException('Mock rollback','QuotaExceededError');return put.call(this,value,key)});
 await expect(a.repo.commitTurn(input)).rejects.toThrow();expect(await a.repo.load('save-a')).toEqual(before);vi.restoreAllMocks();
 const saved=await a.repo.commitTurn(input);expect(saved.state.timeline).toEqual(projection.timeline);expect(saved.state.tasks).toEqual(projection.tasks);expect(saved.state.events).toEqual(projection.events);expect(saved.state.npc).toEqual(before.npc);
 expect((await a.repo.commitTurn(input)).replayed).toBe(true);expect(await a.repo.load('save-a')).toEqual(saved.state);expect(t.calls).toHaveLength(4);
 const later=transport(()=>block(),ctx=>{expect(record(ctx.OFFSCREEN_STATE).history).toEqual(saved.state.timeline);return worldResult();});
 const next=await coordinator(a.repo,later.fetcher).generate({...a,draft:saved.draft});const committed=await a.repo.commitTurn(submission(next.draft,''));expect(committed.state.turnNumber).toBe(saved.state.turnNumber+1);expect(committed.state.timeline).toEqual(saved.state.timeline);expect(later.calls).toHaveLength(4);
});

it('真实错误引号与普通坏项经正式三阶段进入开局，原文只提供给本轮 Variables', async () => {
  stageResponses.clear();
  const a = await fixture(), before = await a.repo.load('save-a');
  const raw = '[' + wrappedOpeningGuide() + ',' + ordinaryGuideRaw + ']';
  const t = transport(() => block([set('worldClock', openingGuideTimes.startAt), set('worldClock', openingGuideTimes.endAt), set('protagonist.emotionText', '踏实')].join('\n')), () => worldResult(), () => ({
    narrative: '主角整理资料，把当天的安排记在纸上，心里踏实了一些。', guide: raw,
  }));
  const completed = await coordinator(a.repo, t.fetcher).generate(a);
  expect(completed.status).toBe('complete');
  expect(t.calls.map(call => call.stage)).toEqual(['story', 'entities', 'variables', 'world']);
  expect(t.calls[2].context.VARIABLE_GUIDE).toEqual([openingGuideEntry(JSON.stringify(openingGuideTimes))]);
  expect(t.calls[2].context.VARIABLE_GUIDE_REFERENCES).toEqual([{ group: 'npc', text: ordinaryGuideRaw }]);
  expect(record(t.calls[2].context.STORY_RESULT)).not.toHaveProperty('variableGuideReferences');
  expect(JSON.stringify(t.calls[3].context)).not.toContain('值班员整理了资料');
  expect(t.calls[3].context.TIME_WINDOW).toEqual({ from: openingGuideTimes.startAt, to: openingGuideTimes.endAt });
  expect(completed.draft.variables?.result.commands.filter(command => command.type === 'SetWorldClock')).toEqual([
    expect.objectContaining({ worldClock: openingGuideTimes.startAt }), expect.objectContaining({ worldClock: openingGuideTimes.endAt }),
  ]);
  expect(stageResponses.getSnapshot().find(entry => entry.stage === 'story')?.notes).toEqual([
    '变量规划：已恢复开局时间对象外多余的引号。', '变量规划：普通条目原文已保留为 Variables 参考。',
  ]);
  expect(await a.repo.load('save-a')).toEqual(before);
  expect((await a.repo.loadDraft('save-a'))?.story).toEqual(completed.draft.story);
  const rejected = transport(() => block(), () => worldResult(), () => ({
    narrative: '主角继续核对资料。',
    guide: '[' + wrappedOpeningGuide() + ',' + ordinaryGuideRaw.replace('值班员整理了资料', 'test-live-secret') + ']',
  }));
  const manual = new StoryStage(a.repo, new AiClient(rejected.fetcher));
  try {
    await expect(manual.generate({ ...a, draft: completed.draft })).rejects.toMatchObject({
      code: 'invalid_output', details: { storyRule: 'credential_output' },
    });
  } finally { manual.dispose(); }
  expect(rejected.calls.map(call => call.stage)).toEqual(['story']);
  expect(await a.repo.loadDraft('save-a')).toEqual(completed.draft);
  expect(await a.repo.load('save-a')).toEqual(before);
  expect(JSON.stringify(stageResponses.getSnapshot())).not.toContain('test-live-secret');
  const saved = await a.repo.commitTurn(submission(completed.draft, '继续核对'));
  const reloaded = await a.repo.load('save-a');
  expect(reloaded).toEqual(saved.state);
  expect(reloaded).toMatchObject({ worldClock: openingGuideTimes.endAt, protagonist: { emotionText: '踏实' } });
  expect(reloaded.journal[0].story.variableGuideReferences).toEqual([{ group: 'npc', text: ordinaryGuideRaw }]);
  expect((await a.repo.commitTurn(submission(completed.draft, '继续核对'))).replayed).toBe(true);
  const next = await composePrompt({ stage: 'story', mode: 'regular', state: reloaded, draft: saved.draft,
    userInput: saved.draft.userInput, settings: a.settings });
  expect(JSON.stringify(next.context)).not.toContain('值班员整理了资料');
  expect(t.calls).toHaveLength(4);
});

it.each([
  ['正文时间倒退', [openingGuideEntry({ startAt: openingEnd, endAt: initialAt })], '结束'],
  ['正文缺少时间', [], '未填写'],
] as const)('%s时保留正文，由变量确立开局时钟', async (_label, guide, reason) => {
  const a = await fixture();
  const t = transport(() => block(set('worldClock', openingEnd)), () => worldResult(),
    () => ({ narrative: '主角核对资料，准备开始一天的工作。', guide: [...guide] }));
  const result = await coordinator(a.repo, t.fetcher).generate(a);
  const record = stageResponses.getSnapshot().find(r => r.stage === 'story');
  expect(record?.notes?.join(' ')).toContain('正文未提供合法开局时间，交由变量阶段确立');
  expect(record?.notes?.join(' ')).toContain(reason);
  expect(result.draft.story?.narrative).toBe('主角核对资料，准备开始一天的工作。');
  const saved = await a.repo.commitTurn(submission(result.draft));
  expect(saved.state.worldClock).toBe(openingEnd);
  expect(saved.state.journal).toHaveLength(1);
  expect(t.calls.map(c => c.stage)).toEqual(['story', 'entities', 'variables', 'world']);
});

it('变量漏写时复用已验证的正文起止，World 与提交使用同一窗口', async () => {
  const a = await fixture();
  const t = transport(() => block(set('protagonist.emotionText', '平静')));
  const { draft } = await coordinator(a.repo, t.fetcher).generate(a);
  const variables = stageResponses.getSnapshot().find(r => r.stage === 'variables');
  expect(variables?.notes).toContain('复用正文开局时间');
  expect(variables?.text).not.toContain('set worldClock');
  expect(t.calls[3].context.TIME_WINDOW).toEqual({ from: initialAt, to: openingEnd });
  expect(draft.variables?.result.commands.filter(c => c.type === 'SetWorldClock').map(c => c.worldClock)).toEqual([initialAt, openingEnd]);
  const saved = await a.repo.commitTurn(submission((await a.repo.loadDraft('save-a'))!));
  expect(saved.state).toMatchObject({ turnNumber: 1, revision: 1, worldClock: openingEnd, protagonist: { emotionText: '平静' } });
  expect(saved.state.journal[0].scene?.worldClock).toBe(initialAt);
  expect((await a.repo.commitTurn(submission(draft))).replayed).toBe(true);
  expect(t.calls.map(c => c.stage)).toEqual(['story', 'entities', 'variables', 'world']);
});

it('变量显式给出倒退的窗口时不以正文掩盖冲突，可保留正文重试变量', async () => {
  const a = await fixture(), state = await a.repo.load('save-a');
  let corrected = false;
  const t = transport(() => block(corrected ? set('worldClock', openingEnd) :
    [set('worldClock', openingEnd), set('worldClock', initialAt)].join('\n')));
  const runner = coordinator(a.repo, t.fetcher);
  await expect(runner.generate(a)).rejects.toMatchObject({ code: 'time_data' });
  const draft = (await a.repo.loadDraft('save-a'))!;
  expect(draft.story).toBeDefined();
  expect(needsOpeningStoryReroll(state, draft)).toBe(false);
  expect(await a.repo.load('save-a')).toEqual(state);
  corrected = true;
  const retry = await runner.generate({ ...a, draft });
  const saved = await a.repo.commitTurn(submission(retry.draft));
  expect(saved.state.worldClock).toBe(openingEnd);
  expect(saved.state.journal[0].story).toEqual(draft.story);
  expect(t.calls.map(c => c.stage)).toEqual(['story', 'entities', 'variables', 'variables', 'world']);
});

it('旧通知恢复保留其他事件裁定，当轮坏项原文只进入 Variables 请求', async () => {
  const { state, draft, source } = issue194();
  const selected = draft.story!;
  const decision = { group: 'event' as const, observedFact: '主角开始核对资料。',
    eventNarration: { eventId: 'main-stage', mode: 'enter' as const, at: state.worldClock } };
  selected.variableGuide.push(decision);
  const references = [{ group: 'npc' as const, text: ordinaryGuideRaw }];
  selected.variableGuideReferences = references;
  draft.stageStatus.world = 'failed';
  draft.failures.push({ stage: 'world', attempt: 1, storyRevision: draft.storyRevision, errorCode: 'invalid_output', retryable: false });
  const repo = await SaveRepository.open('reference-isolation', new IDBFactory());
  repos.push(repo);
  const backup = { state, draft };
  await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
  const current = await repo.loadGame(state.saveId);
  const route = settingsAndRoute();
  const receipt = { group: 'event', observedFact: '主角听完汇报。', textEvidence: '主角听完汇报。',
    eventInteraction: { eventId: source.id, entryId: source.protagonistEntry.id, action: 'acknowledged' } };
  const t = transport(() => block(set('worldClock', source.fixedEndAt)), undefined, () => ({
    narrative: selected.narrative + receipt.textEvidence, guide: [decision, receipt],
  }));
  const client = new AiClient(t.fetcher);
  await requestFixtureStage({ state: current.state, draft: current.draft!, settings: route.settings, stage: 'variables', mode: 'regular', userInput: draft.userInput },
    route.config, route.vault, {}, client);
  expect(t.calls[0].context.VARIABLE_GUIDE_REFERENCES).toEqual(references);
  const stage = new StoryStage(repo, client);
  try {
    const saved = await stage.generate({ ...route, draft: current.draft!,
      legacyNotificationSelection: { eventId: source.id, entryId: source.protagonistEntry.id, notificationOnly: true, finishReading: true } });
    expect(saved.story?.variableGuide).toEqual([decision, receipt]);
    expect(saved.storyRevision).toBe(draft.storyRevision + 1);
    expect(await repo.load(state.saveId)).toEqual(current.state);
    expect(t.calls.map(call => call.stage)).toEqual(['variables', 'story']);
    const recovery = record(t.calls[1].context.LEGACY_NOTIFICATION_RECOVERY);
    expect(recovery.previousStory).toEqual({ turnKind: selected.turnKind, narrative: selected.narrative,
      summary: selected.summary, variableGuide: [decision] });
    const outbound = array(t.calls[1].body.messages).map(message => string(record(message).content)).join('\n');
    expect(outbound).not.toContain('variableGuideReferences');
    expect(outbound).not.toContain('值班员整理了资料');
  } finally { stage.dispose(); }
});

it('双方均无开局时间时保留正文与实体，等待玩家重试变量，合计五次请求', async () => {
  const a = await fixture(), original = await a.repo.load('save-a');
  a.settings.runtime.failureAutoRetry = true;
  a.settings.runtime.maxAutoRetries = 3;
  let clockConfirmed = false;
  const t = transport(() => block(clockConfirmed ? set('worldClock', openingEnd) : ''), undefined,
    () => ({ narrative: '主角站在门口核对行程。', guide: '时间另核。' }));
  const runner = coordinator(a.repo, t.fetcher);
  await expect(runner.generate(a)).rejects.toMatchObject({ code: 'time_data', details: { domainRule: 'opening_time_unavailable' } });
  const saved = (await a.repo.loadGame('save-a')).draft!;
  expect(saved.story).toMatchObject({ narrative: '主角站在门口核对行程。', variableGuideRaw: '时间另核。' });
  expect(saved.failures.at(-1)).toMatchObject({ stage: 'variables', errorCode: 'opening_time_unavailable', retryable: true });
  expect(saved.variables).toBeUndefined();
  expect(saved.world).toBeUndefined();
  expect(await a.repo.load('save-a')).toEqual(original);
  expect(t.calls.map(c => c.stage)).toEqual(['story', 'entities', 'variables']);
  clockConfirmed = true;
  const recovered = await runner.generate({ ...a, draft: saved });
  expect(recovered.draft.story).toEqual(saved.story);
  expect(recovered.draft.entities).toEqual(saved.entities);
  expect(recovered.draft.storyRevision).toBe(saved.storyRevision);
  const committed = await a.repo.commitTurn(submission(recovered.draft));
  expect(committed.state.worldClock).toBe(openingEnd);
  expect(committed.state.journal).toHaveLength(1);
  expect(t.calls.map(c => c.stage)).toEqual(['story', 'entities', 'variables', 'variables', 'world']);
});
