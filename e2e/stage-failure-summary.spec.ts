import {expect,test} from './helpers/test';
import type {Page} from '@playwright/test';
import {openWorkflowDiagnostics,openStageRaw} from './helpers/gameLayout';
import {variableReply} from '../src/tests/fixtures/variableReply';
import {mkdir} from 'node:fs/promises';

// Multi-page journeys capture three real screenshots and reload; no retries.
test.describe.configure({timeout:60000});
const evidence='docs/stage-diagnostics/screenshots';
const action=(p:Page)=>p.locator('.composer-workflow-action');
async function setup(page:Page,mode:'settled'|'pending'='settled',useEntityStage=false){
 await page.goto('/');await page.evaluate(async ({mode,useEntityStage})=>{
  const paths=['/src/services/storage/saveRepository.ts','/src/tests/fixtures/world.ts','/src/tests/fixtures/turn.ts','/src/services/ai/configuration.ts','/src/services/ai/credentials.ts','/src/ui/settings/model.ts'];
  const [{SaveRepository},{worldState},{completeDraft},{defaultAiConfig,newChannel,saveAiConfig},{CredentialVault},{defaultSettings,settingsKey}]=await Promise.all(paths.map(p=>import(p)));
  const settings=defaultSettings(); settings.runtime.useEntityStage = useEntityStage;settings.prompts.minNarrativeChars=5;settings.prompts.actionOptions=false;
  for(const c of Object.values(settings.memory.summaries) as {automatic:boolean}[])c.automatic=false;
  localStorage.setItem(settingsKey,JSON.stringify(settings));const channel=newChannel(),config=defaultAiConfig();channel.baseUrl='https://failure-summary.mock.invalid/v1';config.channels=[channel];config.routes.story={channelId:channel.id,modelId:'story'};for(const stage of ['entities','variables','world'])config.routes[stage]={mode:'independent',channelId:channel.id,modelId:stage};saveAiConfig(localStorage,config);new CredentialVault(sessionStorage,localStorage).set(channel.id,'synthetic-not-a-real-key');
  const repo=await SaveRepository.open();try{const s=worldState();s.protagonist.name='合成调查角色';s.openingCityId='chongqing';await repo.create(s);const done=await repo.commitTurn({draft:await completeDraft(repo),nextAction:'',useVariableStage:true,useWorldStage:true});if(mode==='pending')await repo.bindTurnAction(done.draft,'到街边观察',true,true);const second=worldState();second.saveId='save-b';second.title='另一隔离存档';await repo.create(second);}finally{repo.close();}
 },{mode,useEntityStage});await page.goto('/#game/save-a');await page.reload();await expect(page.getByTestId('story-reader')).toBeVisible();
}
async function stored(page:Page){return page.evaluate(async()=>{const p='/src/services/storage/saveRepository.ts',{SaveRepository}=await import(p),r=await SaveRepository.open();try{return await r.loadGame('save-a');}finally{r.close();}});}
async function server(page:Page){const calls:string[]=[];const plan:{ok:boolean;hold?:Promise<void>}={ok:false};await page.route('https://failure-summary.mock.invalid/**',async route=>{
 const request=route.request().postDataJSON() as {model:string;messages:{content:string}[]};const stage=request.model,ok=plan.ok,hold=plan.hold;calls.push(stage);if(hold)await hold;
 const content=request.messages.map(m=>m.content).join('\n'),match=content.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/);if(!match)throw new Error('Missing composed context');const ctx=JSON.parse(match[1]) as {SAVE_STATE:{worldClock:string}};
 const text=stage==='entities'?'<接触者>[]</接触者><说明>没有人物更新。</说明><命令></命令>':stage==='story'?`<thinking>合成计划</thinking><正文>${ok?'主角在街边观察，经过一分钟，继续等候。':'短'}</正文><短期记忆>主角观察街道。</短期记忆><变量规划>[]</变量规划>`:stage==='variables'?variableReply({commands:[{type:'SetWorldClock',commandId:'clock',worldClock:new Date(Date.parse(ctx.SAVE_STATE.worldClock)+60000).toISOString(),evidence:'经过一分钟'}],rejectedSuggestions:[],unresolved:[]}):JSON.stringify({worldCommands:[],taskCommands:[],eventCommands:[],visibleHooks:[],unresolved:[]});
 await route.fulfill({contentType:stage==='story'?'text/event-stream':'application/json',body:stage==='story'?`data: ${JSON.stringify({choices:[{delta:{content:text}}]})}\n\ndata: [DONE]\n\n`:JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}]})}).catch(()=>{});
 });return {calls,plan};}
async function closeDiagnostics(page:Page){const modal=page.locator('dialog.mobile-diagnostics-sheet[open]');if(await modal.isVisible()){
 await modal.getByRole('button',{name:'关闭资料界面',exact:true}).click();
 await expect(modal).toHaveCount(0);
}}
async function diagnostic(page:Page, fullMobile=false){
 await closeDiagnostics(page);await openWorkflowDiagnostics(page);
 if(!fullMobile)return page.locator('.workflow-diagnostics');
 await page.getByRole('button',{name:'重试与变更详情',exact:true}).click();
 const sheet=page.getByRole('dialog',{name:'重试与变更详情',exact:true});
 await sheet.getByRole('tab',{name:/^运行日志/}).click();
 return sheet;
}
async function send(page:Page,text='到街边观察'){await closeDiagnostics(page);await page.locator('#player-input').fill(text);await page.getByRole('button',{name:'发送',exact:true}).click();}
async function failed(page:Page,mobile:boolean){await expect.poll(async()=>(await stored(page)).draft?.stageStatus.story).toBe('failed');await expect(action(page)).toHaveAttribute('data-kind','continue');if(mobile)await expect(page.locator('dialog.mobile-diagnostics-sheet[open]')).toBeVisible();}
async function screenshot(page:Page,name:string){await mkdir(evidence,{recursive:true});await page.screenshot({path:`${evidence}/${name}.png`,fullPage:true});}

for(const mode of ['automatic','manual'] as const)test(`${mode} invalid_output：本页细节、持久摘要、复制、清空和刷新`,async({page},info)=>{
 const mobile=info.project.name==='mobile';await setup(page,mode==='manual'?'pending':'settled');const before=await stored(page),mock=await server(page);
 if(mode==='manual')await action(page).click();else await send(page);
 await failed(page,mobile);const after=await stored(page);expect(after.state).toEqual(before.state);expect(after.draft?.failures).toEqual([{stage:'story',attempt:1,storyRevision:0,errorCode:'invalid_output',retryable:false}]);expect(after.draft?.story).toBeUndefined();expect(after.draft?.userInput).toBe('到街边观察');expect(mock.calls).toEqual(['story']);
 const diag=await diagnostic(page,mobile);await expect(diag.getByRole('region',{name:'持久失败摘要',exact:true})).toContainText('第 1 次尝试');await expect(diag).toContainText('当前可主动生成本回合正文');const log=diag.getByTestId('runtime-log');await expect(log).toContainText('narrative_short');await expect(log).toContainText('错误 1 条');await screenshot(page,`${mode}-before-refresh-${info.project.name}`);
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(t:string)=>{(window as typeof window&{diagnosticCopy?:string}).diagnosticCopy=t;}}}));await log.getByRole('button',{name:'复制此条',exact:true}).click();const copied=await page.evaluate(()=>(window as typeof window&{diagnosticCopy?:string}).diagnosticCopy);expect(copied).toContain('narrative_short');expect(copied).toContain('saveRef');expect(copied).toContain('turnRef');expect(copied).not.toMatch(/synthetic-not-a-real-key|save-a|到街边观察|合成计划/);expect(await stored(page)).toEqual(after);
 await log.getByRole('button',{name:'清空日志',exact:true}).click();await expect(diag).toContainText('本页没有该次请求的详细运行日志');await expect(diag).not.toContainText('narrative_short');await expect(diag).not.toContainText('本次页面尚无错误');await expect(log).toContainText('错误 0 条');expect(await stored(page)).toEqual(after);expect(mock.calls).toHaveLength(1);await screenshot(page,`${mode}-cleared-${info.project.name}`);
 await page.reload();const refreshed=await diagnostic(page,mobile);await expect(refreshed.getByRole('region',{name:'持久失败摘要',exact:true})).toContainText('invalid_output');await expect(refreshed).toContainText('本页没有该次请求的详细运行日志');await expect(refreshed).not.toContainText('narrative_short');expect(await stored(page)).toEqual(after);expect(mock.calls).toHaveLength(1);await screenshot(page,`${mode}-refreshed-${info.project.name}`);
 await closeDiagnostics(page);await openStageRaw(page,'story');await expect(page.locator('.wf-stage')).toContainText('本页面没有可恢复的模型原文');expect(await stored(page)).toEqual(after);expect(mock.calls).toHaveLength(1);
});

test('修改失败输入重新发送、成功结算与撤回；旧回合错误不冒认新回合',async({page},info)=>{
 await setup(page);const mock=await server(page);await send(page);await failed(page,info.project.name==='mobile');await diagnostic(page);const previous=await stored(page);mock.plan.ok=true;await send(page,'沿江步行观察');await expect.poll(async()=>(await stored(page)).state.turnNumber).toBe(2);await expect(action(page)).toHaveAttribute('data-kind','idle');expect(mock.calls).toEqual(['story','story','variables','world']);
 const current=await stored(page);expect(current.draft?.turnId).not.toBe(previous.draft?.turnId);const diag=await diagnostic(page);await expect(diag.getByRole('region',{name:'持久失败摘要',exact:true})).toHaveCount(0);await diag.getByTestId('runtime-log').locator('summary').click();await expect(diag).toContainText('本页暂无错误');await expect(diag).not.toContainText('invalid_output');expect(await stored(page)).toEqual(current);
 await closeDiagnostics(page);if(info.project.name==='mobile')await page.keyboard.press('Escape');await page.getByRole('button',{name:/^撤回/}).click();const confirmation=page.getByRole('dialog',{name:'撤回上一回合',exact:true});await confirmation.getByRole('button',{name:'确认撤回',exact:true}).click();await expect(confirmation).toBeHidden();await expect(page.locator('#player-input')).toHaveValue('沿江步行观察');const undone=await stored(page);expect(undone.state.revision).toBe(current.state.revision+1);expect(Date.parse(undone.state.updatedAt)).toBeGreaterThanOrEqual(Date.parse(current.state.updatedAt));expect(undone.state).toEqual({...JSON.parse(JSON.stringify(previous.state)),revision:current.state.revision+1,updatedAt:undone.state.updatedAt});expect(undone.draft?.story).toBeUndefined();expect(mock.calls).toHaveLength(4);await diagnostic(page);await expect(page.locator('.workflow-diagnostics')).not.toContainText('narrative_short');
});

test('取消不算失败；刷新、迟到旧响应、手动失败与切档不串诊断',async({page},info)=>{
 await setup(page);const before=await stored(page),mock=await server(page);let release!:()=>void;mock.plan.hold=new Promise<void>(r=>release=r);await send(page);await expect.poll(()=>mock.calls.length).toBe(1);await expect(action(page)).toHaveAttribute('data-kind','cancel');await action(page).click();await expect(action(page)).toHaveAttribute('data-kind','continue');await expect(page.locator('.workflow-summary')).toContainText('已取消');const cancelled=await stored(page);expect(cancelled.state).toEqual(before.state);expect(cancelled.draft?.failures).toEqual([]);let diag=await diagnostic(page);const log=diag.getByTestId('runtime-log');await log.locator('summary').click();await expect(log).toContainText('错误 0 条');await expect(log).toContainText('已取消');await expect(diag.getByRole('region',{name:'持久失败摘要',exact:true})).toHaveCount(0);
 await page.reload();await expect(page.getByTestId('story-reader')).toBeVisible();expect(await stored(page)).toEqual(cancelled);expect(mock.calls).toHaveLength(1);mock.plan.hold=undefined;await action(page).click();await failed(page,info.project.name==='mobile');diag=await diagnostic(page);await expect(diag.getByTestId('runtime-log')).toContainText('错误 1 条');const latest=await stored(page);release();await expect.poll(()=>mock.calls.length).toBe(2);expect(await stored(page)).toEqual(latest);await expect(diag).toContainText('invalid_output');
 await page.evaluate(()=>location.hash='#game/save-b');await expect(page.getByTestId('story-reader')).toBeVisible();diag=await diagnostic(page);await expect(diag).not.toContainText('invalid_output');await expect(diag.getByRole('region',{name:'持久失败摘要',exact:true})).toHaveCount(0);await page.evaluate(()=>location.hash='#game/save-a');await expect(page.getByTestId('story-reader')).toBeVisible();diag=await diagnostic(page);await expect(diag).toContainText('invalid_output');await expect(diag).toContainText('本页没有该次请求的详细运行日志');await expect(diag).not.toContainText('narrative_short');expect(await stored(page)).toEqual(latest);expect(mock.calls).toHaveLength(2);
});

test('待生成、无 Web Locks 与过期草稿不伪造模型输出失败',async({page},info)=>{
 await setup(page,'pending');const mock=await server(page),before=await stored(page);let diag=await diagnostic(page);await diag.getByTestId('runtime-log').locator('summary').click();await expect(diag).toContainText('本页暂无错误');await expect(diag.getByRole('region',{name:'持久失败摘要',exact:true})).toHaveCount(0);await page.evaluate(()=>Object.defineProperty(navigator,'locks',{configurable:true,value:undefined}));await closeDiagnostics(page);await action(page).click();await expect(action(page)).toHaveAttribute('data-kind','continue');if(info.project.name==='mobile')await expect(page.locator('dialog.mobile-diagnostics-sheet[open]')).toBeVisible();diag=await diagnostic(page);await expect(diag).toContainText('concurrency_unavailable');expect(mock.calls).toHaveLength(0);expect(await stored(page)).toEqual(before);
 await page.evaluate(async()=>{const p='/src/services/storage/saveRepository.ts',{SaveRepository}=await import(p),repo=await SaveRepository.open();try{const s=await repo.load('save-a');await repo.save(s.saveId,s.revision,'other-tab',[{type:'UpdateProtagonist',commandId:'independent',expectedRevision:s.revision,protagonistId:s.protagonist.id,evidence:'合成独立写入',changes:{emotionText:'平静'}}]);}finally{repo.close();}});await page.reload();await expect(page.locator('.workflow-summary')).toContainText('草稿不可用');diag=await diagnostic(page);await expect(diag.getByRole('region',{name:'持久失败摘要',exact:true})).toHaveCount(0);await expect(diag).not.toContainText('invalid_output');expect(mock.calls).toHaveLength(0);
});

test('自动失败后手动正文重试成功：清除过期当前错误，后续阶段仍需主动继续',async({page},info)=>{
 await setup(page,'settled',true);const initial=await stored(page),mock=await server(page);await send(page);await failed(page,info.project.name==='mobile');mock.plan.ok=true;await closeDiagnostics(page);await action(page).click();await expect.poll(async()=>(await stored(page)).draft?.stageStatus.story).toBe('ready');await expect(action(page)).toHaveAttribute('data-kind','continue');expect(mock.calls).toEqual(['story','story']);const ready=await stored(page);expect(ready.state).toEqual(initial.state);expect(ready.draft?.failures).toHaveLength(1);expect(ready.draft?.stageStatus.variables).toBe('pending');
 const diag=await diagnostic(page);await expect(diag.getByRole('region',{name:'持久失败摘要',exact:true})).toHaveCount(0);await expect(page.locator('.workflow-errors')).toHaveCount(0);
 // The attempt is kept for diagnostics, while the recovered Story no longer blocks progress.
 const log=diag.getByTestId('runtime-log');await expect(log).toContainText('错误 1 条');await expect(log).toContainText('invalid_output');
 await expect(page.locator('.workflow-summary')).not.toContainText('生成失败');expect(await stored(page)).toEqual(ready);
 await closeDiagnostics(page);await action(page).click();await expect.poll(async()=>(await stored(page)).state.turnNumber).toBe(2);expect(mock.calls).toEqual(['story','story','entities','variables','world']);
 await expect((await diagnostic(page)).getByTestId('runtime-log')).toContainText('错误 0 条');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
