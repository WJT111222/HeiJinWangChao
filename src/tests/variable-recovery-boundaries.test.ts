import { expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { parseSceneWithClockRepair } from '../services/ai/clockRepair';
import { newChannel, type Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiError, manualRetryOnly } from '../services/ai/errors';
import { channelSnapshot } from '../services/ai/snapshot';
import { stageResponses } from '../services/ai/stageResponses';
import { CommandDataError, DataError } from '../domain/common';
import { parsePartialEntities, parsePartialWorld } from '../services/validation/partialOutputs';
import { isolateUpdates } from '../services/validation/updateIsolation';
import { worldValidationError } from '../services/validation/worldDiagnostics';
import { worldProjectionError } from '../services/validation/worldProjectionDiagnostics';
import { defaultSettings } from '../ui/settings/model';
import { worldDraft, worldResult, worldState, projectedTime } from './fixtures/world';
import { historyState } from './fixtures/history';
import { npc } from './fixtures/game';

const section = (body: string) => '<命令>\n' + body + '\n</命令>';
const invalid = 'set worldClock = "十分钟后"';
function context() {
  const state = { ...worldState(), revision:1, turnNumber:1, journal:historyState(1).journal };
  const draft = {...worldDraft(false),baseSaveRevision:1};
  return {state,draft};
}
function repair(protocol:Protocol, fetcher:typeof fetch, input = section(invalid), options: {
  timeZone?: string; aborted?: boolean; budget?: boolean; canCap?: boolean; story?: string; fixed?: 'pause' | 'past';
} = {}) {
  const {state,draft}=context(), settings=defaultSettings();
  if (options.timeZone) state.timeZone = options.timeZone;
  if (options.story) draft.story!.narrative=options.story;
  if (options.fixed === 'pause') draft.story!.variableGuide=[{group:'time',subjectHint:'time:pause',observedFact:projectedTime,textEvidence:'停下'}];
  if (options.fixed === 'past') {
    draft.userInput='从现场人物的视角回顾去年';
    draft.story!.variableGuide=[{group:'time',subjectHint:'time:retrospective',textEvidence:'回顾去年',observedFact:
      JSON.stringify({npcId:'scene',perspectiveRequest:'现场人物的视角',pastRequest:'回顾去年',temporalScope:'past_only',currentPlotAdvances:false})}];
  }
  settings.runtime.failureAutoRetry=!options.fixed;
  const channel=newChannel(protocol);
  channel.baseUrl='https://repair.mock.invalid';
  channel.compatibility.maxOutputTokens=options.canCap??true;
  channel.parameters.maxOutputTokens=61;
  const store={ getItem:()=> 'private-fixture-key', setItem:()=>{}, removeItem:()=>{} };
  const vault=new CredentialVault(store,store), snapshot=channelSnapshot(channel,vault,'fixture-model','variables');
  return parseSceneWithClockRepair(input,{ state, draft, settings, snapshot, client:new AiClient(fetcher), secrets:['private-fixture-key'],
    signal:options.aborted?AbortSignal.abort():undefined, budgetAvailable:options.budget??true, originalResponseId:'fixture-primary', generation:stageResponses.generation() });
}

it.each(['openai','deepseek','gemini','anthropic'] as const)('%s 单字段补算使用当前渠道及更低的玩家限额', async protocol=>{
  let wire:Record<string,unknown>={};
  const result=await repair(protocol, async (_url,init)=>{
    wire=JSON.parse(String(init?.body));
    const text=JSON.stringify(projectedTime);
    return Response.json(protocol==='gemini'?{candidates:[{content:{parts:[{text}]},finishReason:'STOP'}]}
      :protocol==='anthropic'?{content:[{type:'text',text}],stop_reason:'end_turn'}
      :{choices:[{message:{content:text},finish_reason:'stop'}]});
  },section('set protagonist.emotionText = "十分钟后"\n'+invalid));
  expect(protocol==='gemini'?wire.generationConfig:wire).toMatchObject(protocol==='gemini'?{maxOutputTokens:61}:{max_tokens:61});
  expect(JSON.stringify(wire)).not.toContain('private-fixture-key');
  expect(result.result.commands).toMatchObject([{type:'SetWorldClock',worldClock:projectedTime},
    {type:'UpdateProtagonist',changes:{emotionText:'十分钟后'}}]);
});
it.each([
  {budget:false}, {canCap:false}, {aborted:true}, {story:'甲'.repeat(3000)}, {story:'原文中有 private-fixture-key'},
  {input:section(invalid+'\n'+invalid)},
])('预算、上下文、取消或歧义阻止额外请求 %j', async options=>{
  const fetcher=vi.fn<typeof fetch>();
  await expect(repair('deepseek',fetcher,'input' in options?options.input:undefined,options)).rejects.toBeInstanceOf(AiError);
  expect(fetcher).not.toHaveBeenCalled();
});
it.each(['pause','past'] as const)('已获领域确认的时钟 %s 只在本地恢复',async fixed=>{
  const fetcher=vi.fn<typeof fetch>();
  const result=await repair('deepseek',fetcher,section(invalid),{fixed,budget:false});
  expect(result.result.commands).toMatchObject([{type:'SetWorldClock',worldClock:fixed==='past'?context().state.worldClock:projectedTime}]);
  expect(fetcher).not.toHaveBeenCalled();
});
it('补算的故障不触发整段重发',async()=>{
  const failure=await repair('deepseek',async()=>new Response('',{status:503})).catch(error=>error);
  expect(failure).toMatchObject({code:'server',status:503});
  expect(manualRetryOnly.has(failure)).toBe(true);
});
it('程序、存储和并发故障不归责给候选命令',async()=>{
  const unit={input:1,position:{group:'variables' as const,category:'state' as const,commandIndex:0,groupIndex:0},writes:[],refs:[]};
  for(const failure of [worldValidationError(new TypeError('fixture-private')), new AiError('storage'),
    new AiError('candidate_conflict',undefined,{fieldPath:'text.revision_conflict'})]) {
    const verify=vi.fn(()=>{throw failure;});
    await expect(isolateUpdates([unit],verify)).rejects.toBe(failure);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(failure.message).not.toContain('fixture-private');
  }
});
it('场外错误位置扣除实际生效的人物前缀，即使现场阶段已关闭',async()=>{
  const {state,draft}=context();
  const {contactedNpcIds,...result}=await parsePartialEntities(section('set npc[scene].healthText = "精神好"'),state,draft);
  const first={...draft,entities:{contactedNpcIds,result,storyRevision:1,candidateRevision:1,requestRevision:0,
    validation:'structural' as const},useVariableStage:false};
  const raw=worldResult(['one','two'].map(id=>({type:'CreateLocation',commandId:id,location:{id,name:id},evidence:'记录'})));
  const actual=new CommandDataError(new DataError('NOT_FOUND','fixture'),1,'CreateLocation');
  expect(worldProjectionError(actual,raw,state,first).details).toMatchObject({fieldPath:'worldCommands.0',commandIndex:0});
});
it('明示剧情计划不授予失效人物权限，独立场外更新仍可保存',async()=>{
  const {state,draft}=context();
  const person=npc('visitor'), update='set npc[visitor].healthText = "好转"';
  const invalid=await parsePartialEntities(section(update+'\nset npc[visitor] = '+JSON.stringify(person)),state,draft);
  expect(invalid.commands).toHaveLength(0);
  const mismatched=await parsePartialEntities('<接触者>["visitor"]</接触者>'+section('set npc[visitor] = '+JSON.stringify({...person,id:'wrong'})),state,draft);
  expect(mismatched.commands).toHaveLength(0);
  const { contactedNpcIds, ...result } = mismatched;
  const first={...draft,entities:{contactedNpcIds,result,storyRevision:1,candidateRevision:1,requestRevision:0,validation:'structural' as const}};
  first.story!.variableGuideRaw='来访者的状况是本幕的重要事实。';
  const world=worldResult([{type:'UpdateNpc',commandId:'x',npcId:'visitor',expectedRevision:1,changes:{healthText:'好转'},evidence:'诊断'},
    {type:'CreateLocation',commandId:'annex',location:{id:'annex',name:'附楼'},evidence:'背景'}]);
  await expect(parsePartialWorld(JSON.stringify(world),state,first)).resolves.toMatchObject({
    worldCommands:[{type:'CreateLocation',commandId:'annex'}],settlement:{accepted:1,skipped:[{commandIndex:0,reason:'dependency'}]},
  });
});

it('时钟单字段补算接受完整 JSON 围栏，保留时间、凭证与单次请求边界', async () => {
  const respond = (text: string) => vi.fn<typeof fetch>(async () => Response.json({
    choices: [{ message: { content: text }, finish_reason: 'stop' }],
  }));
  const text = JSON.stringify(projectedTime);
  const ok = respond(['```json', text, '```'].join('\n'));
  const result = await repair('openai', ok);
  expect(result.result.commands).toMatchObject([{type:'SetWorldClock',worldClock:projectedTime}]);
  expect(ok).toHaveBeenCalledTimes(1);
  for (const raw of [['```json', '"1900-01-01T00:00:00Z"', '```'], ['```private-fixture-key', text, '```']]) {
    const send = respond(raw.join('\n'));
    await expect(repair('openai', send)).rejects.toBeInstanceOf(AiError);
    expect(send).toHaveBeenCalledTimes(1);
  }
});

it('时钟补算携带可信时区，错误偏移或损坏的抵达对象不能触发第二次补算', async () => {
  const options = { timeZone: 'Asia/Shanghai' };
  const answer = (at: string) => Response.json({ choices: [{ message: { content: JSON.stringify(at) }, finish_reason: 'stop' }] });
  const good = vi.fn<typeof fetch>(async (_url, init) => {
    const messages = JSON.parse(String(init?.body)).messages;
    expect(JSON.parse(messages.at(-1).content)).toMatchObject({ ...options, start: context().state.worldClock });
    return answer(projectedTime);
  });
  expect((await repair('openai', good, section(invalid), options)).result.commands)
    .toMatchObject([{ type: 'SetWorldClock', worldClock: projectedTime }]);
  expect(good).toHaveBeenCalledTimes(1);
  const wrong = vi.fn<typeof fetch>(async () => answer('2026-10-18T02:10:00+02:00'));
  await expect(repair('openai', wrong, section(invalid), options)).rejects.toMatchObject({
    code: 'time_data', details: { domainRule: 'clock_offset' },
  });
  expect(wrong).toHaveBeenCalledTimes(1);
  const broken = section('set worldClock = {"at":"十分钟后","timeZone":"Europe/London","locationId":"airport"}');
  await expect(repair('openai', wrong, broken, options)).rejects.toMatchObject({ code: 'time_data' });
  expect(wrong).toHaveBeenCalledTimes(1);
});
