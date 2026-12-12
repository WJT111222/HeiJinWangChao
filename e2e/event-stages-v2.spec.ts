import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { openGameTools, openTurnTools, openWorkflowDiagnostics } from './helpers/gameLayout';
import { decisionEntrySchedule } from '../src/domain/events/decisionEntries';
import { GameStateSchema } from '../src/domain/state';
async function seed(page:Page,clock?:string,unseen=false,historicalEntry?:{action:string; waiting:boolean}) {
  await page.goto('/');
  const response=await page.evaluate(async({clock,unseen,historicalEntry})=>{
    const paths=['/src/services/storage/saveRepository.ts','/src/tests/fixtures/eventStages.ts','/src/domain/drafts.ts','/src/services/ai/configuration.ts','/src/services/ai/credentials.ts','/src/ui/settings/model.ts'];
    const [{SaveRepository},{stageContext,endStage,stageCommand},{createTurnDraft,rerollStory},{defaultAiConfig,newChannel,saveAiConfig},{CredentialVault},{defaultSettings,settingsKey}]=await Promise.all(paths.map(path=>import(path)));
    const settings=defaultSettings();settings.runtime.useEntityStage=false;settings.prompts.minNarrativeChars=1;settings.prompts.actionOptions=false;
    for(const value of Object.values(settings.memory.summaries) as {automatic:boolean}[])value.automatic=false;
    localStorage.setItem(settingsKey,JSON.stringify(settings));
    const config=defaultAiConfig(),channel=newChannel();channel.baseUrl='https://event-stages.mock.invalid/v1';channel.defaultModel='world-stage-mock';
    config.channels=[channel];config.routes.story={channelId:channel.id,modelId:'story'};config.routes.variables={mode:'independent',channelId:channel.id,modelId:'variables'};config.routes.world={mode:'independent',channelId:channel.id,modelId:'world'};saveAiConfig(localStorage,config);
    new CredentialVault(sessionStorage,localStorage).set(channel.id,'stage-browser-test-only');
    const a=stageContext(clock),repo=await SaveRepository.open();
    if (historicalEntry) {
      try {
        const fixturePath = '/src/tests/fixtures/issue194.ts', decisionPath = '/src/domain/events/decisionEntries.ts';
        const { issue194 } = await import(fixturePath), { decisionPresentationEvidence } = await import(decisionPath);
        const { state } = issue194(historicalEntry.waiting ? 'presented' : 'pending');
        const event = state.events['handoff-source'];
        event.entryIntent = 'decision';
        if (historicalEntry.waiting) event.protagonistEntry.textEvidence = decisionPresentationEvidence(event.protagonistEntry.textEvidence);
        const draft = createTurnDraft(state.saveId, state.revision, 'retrospective', 'regular', historicalEntry.action, true, true, false);
        const backup = { state, draft };
        await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
      } finally { repo.close(); }
      return;
    }
    if(unseen){const stage=a.state.events['stage-one'];stage.sourceTurnIds=[a.draft.turnId];stage.protagonistEntry={id:'unseen-stage-entry',sourceTurnId:a.draft.turnId,queuedAt:a.state.worldClock,channel:'电话',cue:'尚未呈现的旧安排',status:'pending'};}
    try {await repo.create(a.state);const initial=createTurnDraft('save-a',0,a.draft.turnId,'opening','',true,true,false);await repo.saveDraft(initial,null);await repo.saveDraft(rerollStory(initial,a.draft.story),0,undefined,initial,await repo.prepareWorldview(initial,false));await repo.saveDraft({...a.draft,draftRevision:2},1);}finally{repo.close();}
    return {...a.response,eventCommands:[stageCommand(endStage(a.state.events['stage-one'])),{type:'DeleteEvent',commandId:'cleanup-stage',eventId:'stage-one',expectedStatus:'resolved',reason:'阶段成果保留后清理',evidence:'合成测试'}]};
  },{clock,unseen,historicalEntry});
  await page.goto('/#game/save-a');await page.reload();await openGameTools(page);return response;
}
const stored=(page:Page)=>page.evaluate(async()=>{const path='/src/services/storage/saveRepository.ts',{SaveRepository}=await import(path),repo=await SaveRepository.open();try{return await repo.loadGame('save-a');}finally{repo.close();}});
for(const firstFailure of [false,true])test(`固定阶段积压结算保留原时刻并退役，${firstFailure?'失败仅重试World':'直接自动提交'}后刷新不重复请求`,async({page,isMobile})=>{
  const response=await seed(page),initial=await stored(page);let invalid=firstFailure,calls=0;
  await page.route('https://event-stages.mock.invalid/**',async route=>{
    calls++;const reply=structuredClone(response);
    await route.fulfill({contentType:'application/json',body:JSON.stringify({choices:[{message:{content:invalid ? '{"eventCommands": [' : JSON.stringify(reply)},finish_reason:'stop'}]})});
  });
  await page.getByRole('button',{name:'继续未完成阶段',exact:true}).click();
  if(firstFailure){
    const diagnostics = page.getByRole('dialog',{name:'重试与变更详情',exact:true});
    if (!isMobile) await openWorkflowDiagnostics(page);
    const log = (isMobile ? diagnostics : page.getByRole('region',{name:'运行诊断',exact:true})).getByTestId('runtime-log');
    await expect(log).toContainText('invalid_json');
    const failed=await stored(page);expect(failed.state).toEqual(initial.state);expect(failed.draft.story).toEqual(initial.draft.story);expect(failed.draft.variables).toEqual(initial.draft.variables);
    expect(calls).toBe(1);await page.reload();await openGameTools(page);expect(calls).toBe(1);invalid=false;
    await page.getByRole('button',{name:'继续未完成阶段',exact:true}).click();
  }
  await expect(page.getByRole('region',{name:'四阶段工作流'}).getByRole('status')).toContainText('本回合已结算');
  const saved=await stored(page);expect(saved.state.events['stage-one']).toBeUndefined();
  expect(saved.state.retiredEvents['stage-one'].detail).toMatchObject({resolvedAt:'2027-01-03T00:00:00+08:00',outcome:'success',resolutionText:expect.any(String),resultKnowledge:{reported:['值班人员提出另一种说法']}});
  expect(saved.state.events['main-stage']).toEqual(initial.state.events['main-stage']);expect(saved.state.worldClock).toBe('2027-04-01T00:00:00+08:00');
  expect(calls).toBe(firstFailure?2:1);await page.reload();await openGameTools(page);
  expect((await stored(page)).state).toEqual(saved.state);expect(calls).toBe(firstFailure?2:1);await expect(page.getByLabel('你的行动',{exact:true})).toHaveValue('');
});

for (const initiallyWaiting of [false, true]) test(initiallyWaiting
  ? '连续历史回顾不消耗抉择等待，第三个正式回合回应后可以撤回'
  : '历史回顾不呈现当前抉择，回到当前剧情后呈现', async ({ page }) => {
  const eventId = 'handoff-source';
  const perspectiveRequest = '切换到同事的视角';
  const pastRequest = '仅回顾昨天的安排';
  const retrospective = `${perspectiveRequest}，${pastRequest}。`;
  const normal = '继续整理资料';
  const decline = '回绝这次核对邀请';
  const historicalNarrative = '昨天，那位同事收好了资料。';
  const calls: string[] = [];
  const schedules: unknown[] = [];
  await seed(page, undefined, false, { action: initiallyWaiting ? normal : retrospective, waiting: initiallyWaiting });
  const readState = async () => GameStateSchema.parse((await stored(page)).state);
  const original = await readState();
  const entryId = original.events[eventId].protagonistEntry!.id;
  await page.route('https://event-stages.mock.invalid/**', async route => {
    const request = route.request().postDataJSON(), stage = String(request.model);
    calls.push(stage);
    const joined = request.messages.map((message: { content: string }) => message.content).join('\n');
    const context = JSON.parse(joined.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/)![1]);
    const past = context.PLAYER_ACTION === retrospective;
    let content: string;
    if (stage === 'story') {
      const guide: unknown[] = [];
      if (past) guide.push({ group: 'time', subjectHint: 'time:retrospective', textEvidence: historicalNarrative,
        observedFact: JSON.stringify({ npcId: 'npc-a', perspectiveRequest, pastRequest, temporalScope: 'past_only', currentPlotAdvances: false }) });
      if (past || context.PLAYER_ACTION === decline) guide.push({ group: 'event', observedFact: '回绝核对邀请', textEvidence: '拒绝了电话邀请',
        eventInteraction: { eventId, entryId, action: 'declined' } });
      content = `<正文>${past ? historicalNarrative : '主角处理手边的资料。'}</正文><短期记忆>整理资料。</短期记忆><变量规划>${JSON.stringify(guide)}</变量规划>`;
    } else if (stage === 'variables') {
      content = past ? '<说明>仅回顾过去。</说明><命令></命令>'
        : `<说明>本幕时钟不变。</说明><命令>set worldClock = "${original.worldClock}"</命令>`;
    } else {
      schedules.push(context.EVENT_SCHEDULE);
      content = JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
    }
    await route.fulfill(stage === 'story' ? {
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
    } : { contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }) });
  });

  async function send(action: string, turnNumber: number) {
    await page.getByLabel('你的行动', { exact: true }).fill(action);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(async () => (await readState()).turnNumber).toBe(turnNumber);
    return readState();
  }

  await page.getByRole('button', { name: '自动生成本回合', exact: true }).click();
  await expect.poll(async () => (await readState()).turnNumber).toBe(2);
  const second = await readState();
  if (!initiallyWaiting) {
    const story = page.getByRole('region', { name: '剧情与行动' });
    expect(second.events).toEqual(original.events);
    expect(second.journal.at(-1)!.story.narrative).toBe(historicalNarrative);
    await expect(story.getByText('请核对样本清单')).toHaveCount(0);
    const first = await send(normal, 3);
    expect(first.events[eventId].protagonistEntry?.status).toBe('presented');
    await expect(story.getByText('抉择 · 电话', { exact: true })).toBeVisible();
    await expect(story.getByText('请核对样本清单')).toBeVisible();
    expect(schedules).toEqual([
      expect.objectContaining({ readOnly: true }),
      expect.objectContaining({ waitingDecisionEntries: [expect.objectContaining({ eventId, waitedTurns: 0 })] }),
    ]);
    expect(calls).toEqual(['story', 'variables', 'world', 'story', 'variables', 'world']);
    return;
  }
  const waiting = decisionEntrySchedule(second);
  expect(waiting.waiting).toEqual([{ eventId, presentedTurnId: original.journal[0].turnId, waitedTurns: 2 }]);
  for (const turnNumber of [3, 4]) {
    const recalled = await send(retrospective, turnNumber);
    expect(recalled.events).toEqual(second.events);
    expect(recalled.worldClock).toBe(second.worldClock);
    expect(recalled.journal.at(-1)!.story.variableGuide).toEqual([expect.objectContaining({ subjectHint: 'time:retrospective' })]);
    expect(decisionEntrySchedule(recalled)).toEqual(waiting);
  }
  const answered = await send(decline, 5);
  expect(answered.events[eventId].protagonistEntry).toMatchObject({ status: 'declined', handledTurnId: answered.journal.at(-1)!.turnId });
  expect(decisionEntrySchedule(answered)).toEqual({ waiting: [], unanswered: [] });
  expect(schedules).toEqual([
    expect.objectContaining({ waitingDecisionEntries: [expect.objectContaining({ eventId, waitedTurns: 1 })] }),
    expect.objectContaining({ readOnly: true }), expect.objectContaining({ readOnly: true }),
    expect.objectContaining({ due: expect.any(Array) }),
  ]);
  await openTurnTools(page);
  await page.getByRole('button', { name: '撤回（4）', exact: true }).click();
  await page.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect.poll(async () => (await readState()).turnNumber).toBe(4);
  await page.reload();
  await openGameTools(page);
  const restored = await readState();
  expect(restored.events).toEqual(second.events);
  expect(decisionEntrySchedule(restored)).toEqual(waiting);
  expect(calls).toEqual(Array.from({ length: 4 }, () => ['story', 'variables', 'world']).flat());
});

test('真实新阶段入场→下一轮Story回执→Variables提前结案，World不覆盖，不增加阶段调用',async({page})=>{
  const response=await seed(page,'2027-01-02T00:00:00+08:00'),calls:string[]=[];let worlds=0;
  const invited={...response.eventCommands[0].event,id:'early-invited',title:'提前入场的阶段',status:'active',locationText:'街角诊室',developmentPhase:'发展',revealVia:'手机消息',continuation:{direction:'protagonist',reason:'现在需要电话核对',entry:{channel:'电话',cue:'请核对本阶段材料'}}};
  for(const key of ['resolvedAt','outcome','resolutionText','resultKnowledge'])delete invited[key];
  await page.route('https://event-stages.mock.invalid/**',async route=>{
    const body=route.request().postDataJSON(),stage=String(body.model);calls.push(stage);
    const joined=body.messages.map((m:{content:string})=>m.content).join('\n'),matched=joined.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/);if(!matched)throw Error('missing final context');
    const context=JSON.parse(matched[1]);let text:string;
    if(stage==='story') {
      const entry=context.EVENT_ENTRIES.find((e:{eventId:string})=>e.eventId==='early-invited');expect(entry).toBeTruthy();
      text=`<thinking>按玩家行动处理当前来电。</thinking><正文>【旁白】主角在通话中实际核对并结束了本阶段。</正文><短期记忆>主角已经完成本次核对。</短期记忆><变量规划>${JSON.stringify([{group:'event',observedFact:'阶段实际结束',textEvidence:'通话中核对完成',eventInteraction:{eventId:'early-invited',entryId:entry.entryId,action:'left'}}])}</变量规划>`;
    } else if(stage==='variables') {
      text='<thinking>只落实本幕现场变化。</thinking><说明>实际提前结束本阶段。</说明><命令>set worldClock = "2027-01-02T01:00:00+08:00"\nset events[early-invited].sceneState = {"status":"resolved","resolvedAt":"2027-01-02T01:00:00+08:00","outcome":"changed","resolutionText":"主角实际核对并结束了阶段。"}</命令>';
    } else {
      worlds++;
      if (worlds === 2) {
        expect(context.SAVE_STATE.events['early-invited'].status).toBe('resolved');
        expect(context.EVENT_SCHEDULE.nearby).toMatchObject({ basis: 'world', count: 0, eventIds: [] });
      }
      text=JSON.stringify({worldCommands:[],taskCommands:[],eventCommands:worlds===1?[{type:'SaveEvent',commandId:'invite-stage',event:invited,evidence:'真实开始的合成阶段'}]:[],nearbyEventIds:worlds===1?['early-invited']:[],visibleHooks:[],unresolved:[]});
    }
    await route.fulfill({contentType:stage==='story'?'text/event-stream':'application/json',body:stage==='story'?`data: ${JSON.stringify({choices:[{delta:{content:text}}]})}\n\ndata: [DONE]\n\n`:JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}]})});
  });
  await page.getByRole('button',{name:'继续未完成阶段',exact:true}).click();
  await expect.poll(async()=>(await stored(page)).state.turnNumber).toBe(1);
  const first = (await stored(page)).state;
  expect(first.events['early-invited']).toMatchObject({ protagonistEntry: { status: 'pending' }, locationText: '街角诊室', developmentPhase: '发展', revealVia: '手机消息' });
  expect(first.nearbyAssessment).toEqual({ locationId: first.protagonist.locationId, eventIds: ['early-invited'] });
  await page.getByLabel('你的行动',{exact:true}).fill('接听并结束本阶段');await page.getByRole('button',{name:'发送',exact:true}).click();
  await expect.poll(async()=>(await stored(page)).state.turnNumber).toBe(2);
  const data=await stored(page);expect(data.state.events['early-invited']).toMatchObject({resolvedAt:'2027-01-02T01:00:00+08:00',fixedEndAt:'2027-01-03T00:00:00+08:00',outcome:'changed',protagonistEntry:{status:'left'}});
  expect(calls).toEqual(['world','story','variables','world']);await page.reload();expect(calls).toHaveLength(4);
});

test('阶段成功自然结束且不需后继时，未呈现邀请可原子失效，不强造取消结果或玩家回应',async({page})=>{
  const response=await seed(page,undefined,true),before=await stored(page);let calls=0;
  await page.route('https://event-stages.mock.invalid/**',async route=>{calls++;await route.fulfill({contentType:'application/json',body:JSON.stringify({choices:[{message:{content:JSON.stringify(response)},finish_reason:'stop'}]})});});
  await page.getByRole('button',{name:'继续未完成阶段',exact:true}).click();
  await expect.poll(async()=>(await stored(page)).state.turnNumber).toBe(1);
  const saved=await stored(page);expect(saved.state.events['stage-one']).toBeUndefined();expect(saved.state.retiredEvents['stage-one'].detail.outcome).toBe('success');
  expect(Object.values(saved.state.events).some((e:unknown)=>Boolean((e as {protagonistEntry?:unknown}).protagonistEntry))).toBe(false);
  expect(saved.state.protagonist).toEqual(before.state.protagonist);expect(calls).toBe(1);await page.reload();expect((await stored(page)).state).toEqual(saved.state);expect(calls).toBe(1);
});

test('等待玩家的抉择按原渠道自动呈现，经过三个正式回合后由 World 按未回应结案', async ({ page }) => {
  const response = await seed(page, '2027-01-02T00:00:00+08:00');
  const eventId = 'required-decision';
  const original = response.eventCommands[0].event;
  const invite = {
    ...original, id: eventId, title: '资料查阅的期限', status: 'active',
    resolvedAt: undefined, outcome: undefined, resolutionText: undefined, resultKnowledge: undefined,
    entryIntent: 'decision',
    continuation: { direction: 'protagonist', reason: '需要玩家确认', entry: { channel: '电话', cue: '是否查阅保留资料？' } },
  };
  const times = ['2027-01-03T01:00:00+08:00', '2027-01-04T01:00:00+08:00',
    '2027-01-05T01:00:00+08:00', '2027-01-06T01:00:00+08:00'];
  const calls: string[] = [];
  const schedules: unknown[] = [];
  let variables = 0;
  await page.route('https://event-stages.mock.invalid/**', async route => {
    const request = route.request().postDataJSON();
    const stage = String(request.model);
    calls.push(stage);
    let content: string;
    if (stage === 'story') {
      content = '<正文>【旁白】主角整理桌上的材料。</正文><短期记忆>主角整理了材料。</短期记忆><变量规划>[]</变量规划>';
    } else if (stage === 'variables') {
      content = `<说明>确认世界时间。</说明><命令>set worldClock = "${times[variables++]}"</命令>`;
    } else {
      const messages = request.messages.map((message: { content: string }) => message.content).join('\n');
      const context = JSON.parse(messages.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/)![1]);
      schedules.push(context.EVENT_SCHEDULE);
      let eventCommands: unknown[] = [];
      if (schedules.length === 1) {
        eventCommands = [{ type: 'SaveEvent', commandId: 'queue-decision', event: invite, evidence: '对方发出查阅邀请' }];
      } else if (schedules.length === 2) {
        const old = response.eventCommands[0];
        eventCommands = [{ ...old, event: { ...old.event, sourceTurnIds: [context.TURN_CONTEXT.turnId] } }];
      } else if (schedules.length === 5) {
        const event = context.SAVE_STATE.events[eventId];
        eventCommands = [{ type: 'SaveEvent', commandId: 'resolve-decision', evidence: '对方依约不再保留资料',
          event: { ...event, status: 'resolved', outcome: 'failure', resolvedAt: context.worldClock,
            resolutionText: '主角没有回应，资料已交给下一位申请者。',
            sourceTurnIds: [...event.sourceTurnIds, context.TURN_CONTEXT.turnId], continuation: { direction: 'end', reason: '保留截止' } } }];
      }
      content = JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands, visibleHooks: [], unresolved: [] });
    }
    await route.fulfill(stage === 'story' ? {
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
    } : { contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }) });
  });

  await page.getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
  expect((await stored(page)).state.events[eventId].protagonistEntry.status).toBe('pending');
  for (let turn = 2; turn <= 5; turn++) {
    await page.getByLabel('你的行动', { exact: true }).fill('继续整理手头材料');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(turn);
    const { state } = await stored(page);
    if (turn === 2) {
      await expect(page.getByText('抉择 · 电话', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('是否查阅保留资料？', { exact: true }).first()).toBeVisible();
      expect(state.events[eventId].protagonistEntry.handledTurnId).toBe(state.journal.at(-1).turnId);
    }
    expect(state.events[eventId].protagonistEntry.status).toBe(turn < 4 ? 'presented' : 'invalidated');
    expect(state.events[eventId].status).toBe(turn === 5 ? 'resolved' : 'active');
  }
  expect(schedules.slice(1, 4)).toEqual([0, 1, 2].map(waitedTurns => expect.objectContaining({
    due: expect.not.arrayContaining([expect.objectContaining({ eventId })]),
    waitingDecisionEntries: [expect.objectContaining({ eventId, waitedTurns })],
  })));
  expect(schedules[4]).toMatchObject({ unansweredDecisionEntries: [{ eventId, waitedTurns: 3 }] });
  await page.reload();
  expect((await stored(page)).state.events[eventId]).toMatchObject({ status: 'resolved', outcome: 'failure' });
  expect(calls).toEqual(['world', ...Array.from({ length: 4 }, () => ['story', 'variables', 'world']).flat()]);
});
