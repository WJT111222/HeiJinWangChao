// Run from the checkout root. Every measurement uses the production prompt composer, offline.
import assert from 'node:assert/strict';
import process from 'node:process';
import { adventureBreakdown } from './adventure-context-breakdown.mjs';
import { log } from 'node:console';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';
import { comparisonFixture, fixedEntityCandidate, fixedSceneCandidate } from './variable-comparison-fixture.mjs';

const server = await createServer({logLevel:'error',server:{middlewareMode:true,hmr:false,ws:false},appType:'custom'});
try {
  const load = path => server.ssrLoadModule('/src/' + path + '.ts');
  const [{npc,organizations,event,task}, {historyState}, {GameStateSchema}, {composePrompt}, {defaultSettings},
    {selectVariableDomains}, {selectWorldDomains}, {projectTurn}, {contextStatistics}] = await Promise.all([
    'tests/fixtures/game','tests/fixtures/history','domain/state','prompts/composer','ui/settings/model',
    'prompts/variableDomains','prompts/worldDomains','domain/turnProjection','prompts/statistics',
  ].map(load));
  const breakdown = process.argv.includes('--breakdown');
  const metrics = breakdown ? Object.assign({}, ...await Promise.all([
    load('prompts/budgetInspection'), load('prompts/contextMessage'), load('prompts/statistics'),
  ])) : undefined;
  const stages = ['story','entities','variables','world'];
  const rows = [];
  for (const size of [1,8,32]) {
    const {state,draft,scene} = await comparisonFixture(load);
    const turns = 10 * size;
    Object.assign(state,{playMode:{kind:'adventure',cityWorldview:'港区发展'}, journal:historyState(turns).journal,revision:turns,turnNumber:turns});
    draft.baseSaveRevision = turns;
    for (let i=0;i<12*size;i++) {
      const person=npc('worker-'+i);
      state.npc[person.id]={...person,name:'档案员'+i,onScene:false,affinity:0,relationshipText:'未接触',background:'负责整理港口资料、跟进仓储登记及跨部门核对。'};
    }
    for (let i=0;i<5*size;i++) {
      const id='office-'+i;
      state.organizations[id]={...organizations[i%4],id,name:'港区单位'+i,keyNpcIds:['worker-'+i]};
    }
    const actor = i => ({kind:'organization',id:'office-'+(i%(5*size))});
    for (let i=0;i<15*size;i++) {
      const id='duty-'+i;
      state.tasks[id]={...task(id),goal:'核验本季度货单'+i,actorRef:actor(i)};
    }
    for (let i=0;i<16*size;i++) {
      const id='case-'+i;
      state.events[id]={...event(id),actorRefs:[actor(i)],title:'第'+i+'号业务',sourceTurnIds:['history-1'],
        ...(i%2 ? {status:'resolved',resolvedAt:state.worldClock,resolutionText:'档案核查已经结案，材料存入库房。'} :
          {status:'active',estimatedEndAt:i===0?state.worldClock:'2027-01-01T10:00:00+08:00'})};
    }
    // Mix current main/sub events with older-format events and archived decisions.
    for (let i=4;i<16*size;i+=8) {
      const main=state.events['case-'+i], sub=state.events['case-'+(i+2)];
      main.eventKind='main';
      Object.assign(sub,{eventKind:'sub',parentEventId:main.id,fixedEndAt:sub.estimatedEndAt});
      delete sub.estimatedEndAt;
    }
    for (let i=0;i<24*size;i++) state.timeline.push({id:'archive-'+i,title:'旧港档案'+i,summary:'经核查，去年的仓储与资料管理调整已完成交接。',
      recordedAt:state.worldClock,sourceTurnId:'history-1',knowledgeKind:'established',actorRefs:[actor(i)],relatedEntryIds:[]});
    for (let i=0;i<8*size;i++) state.memories.long.push({id:'long-'+i,text:'过去数季的库房人员和运输安排已在会议上由各方确认。',sourceTurnIds:['history-1'],
      affectedEntityRefs:[actor(i)],createdAtGameTime:state.worldClock,visibility:'internal'});
    const formal=GameStateSchema.parse(state);
    const counts={people:Object.keys(formal.npc).length,organizations:Object.keys(formal.organizations).length,events:Object.keys(formal.events).length,
      tasks:Object.keys(formal.tasks).length,history:formal.timeline.length,longMemories:formal.memories.long.length,turns};
    // Same ownership, prose and counts. Distribute old archive provenance over the same formal journal.
    const distributed = metrics && size===32 ? globalThis.structuredClone(formal) : undefined;
    if (distributed) {
      const source = i => distributed.journal[i % turns].turnId;
      distributed.timeline.forEach((entry,i)=>{entry.sourceTurnId=source(i);});
      Object.values(distributed.events).filter(event=>event.status==='resolved').forEach((event,i)=>{event.sourceTurnIds=[source(i)];});
      GameStateSchema.parse(distributed);
    }
    for (const stage of stages) {
      if(stage==='variables') fixedEntityCandidate(draft);
      if(stage==='world') fixedSceneCandidate(draft,scene);
      const times=[];
      let stats, analysis;
      // One warm-up, then the median of three independent assemblies. Domain selection and projection included.
      for(let i=0;i<4;i++) {
        const began=performance.now();
        const domains=stage==='world'?selectWorldDomains(projectTurn(formal,draft),draft).domains:
          stage==='story'?[]:selectVariableDomains(formal,draft,stage).domains;
        const {messages}=await composePrompt({stage,state:formal,draft,mode:'regular',domains,settings:defaultSettings(),userInput:draft.userInput});
        const ms=performance.now()-began;
        if(i) times.push(ms);
        const contextMessage=messages.find(message=>message.content.startsWith('<GAME_CONTEXT>'));
        const context=JSON.parse(contextMessage.content.slice('<GAME_CONTEXT>\n'.length,-'\n</GAME_CONTEXT>'.length));
        assert.equal(context.SAVE_STATE.events['case-0'].status,'active');
        assert.equal(context.SAVE_STATE.timeline.length,counts.history);
        assert.equal(context.SAVE_STATE.memories.long.length,counts.longMemories);
        if(stage==='world') assert.ok(context.EVENT_SCHEDULE.due.some(entry=>entry.eventId==='case-0'));
        stats=contextStatistics(messages);
        if (metrics && i===3) analysis=adventureBreakdown(messages,context,metrics);
      }
      if (distributed) {
        const domains=stage==='world'?selectWorldDomains(projectTurn(distributed,draft),draft).domains:
          stage==='story'?[]:selectVariableDomains(distributed,draft,stage).domains;
        const {messages}=await composePrompt({stage,state:distributed,draft,mode:'regular',domains,settings:defaultSettings(),userInput:draft.userInput});
        const context=JSON.parse(messages.find(m=>m.content.startsWith('<GAME_CONTEXT>')).content.slice('<GAME_CONTEXT>\n'.length,-'\n</GAME_CONTEXT>'.length));
        const control=contextStatistics(messages);
        analysis.distributedSources={characters:control.characters,estimatedTokens:control.estimatedTokens,
          fullHistory:context.SAVE_STATE.timeline.filter(entry=>'summary' in entry).length,
          terminalFull:Object.values(context.SAVE_STATE.events).filter(event=>event.status==='resolved' && 'backgroundText' in event).length,
          recalledTurns:context.MEMORY_CONTEXT.recalledTurns.map(turn=>turn.turnId)};
        assert.equal(context.SAVE_STATE.timeline.length,counts.history);
        assert.equal(Object.keys(context.SAVE_STATE.events).length,counts.events);
        if (stage==='world') assert.ok(context.EVENT_SCHEDULE.due.some(entry=>entry.eventId==='case-0'));
      }
      rows.push({counts,stage,characters:stats.characters,estimatedTokens:stats.estimatedTokens,
        medianAssemblyMs:Number(times.sort((a,b)=>a-b)[1].toFixed(1)), ...(analysis ? {analysis} : {})});
    }
  }
  for(const stage of stages) {
    const samples=rows.filter(row=>row.stage===stage);
    assert.ok(samples.every((row,i)=>!i||row.characters>samples[i-1].characters));
  }
  log(JSON.stringify({method:'unicode-heuristic-v1',providerUsage:null,rows},null,2));
} finally { await server.close(); }
