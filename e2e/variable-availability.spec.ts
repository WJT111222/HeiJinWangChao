import { expect, test } from './helpers/test';
import { openGameTools } from './helpers/gameLayout';
import type { Page } from '@playwright/test';

async function start(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const r='/src/services/storage/saveRepository.ts', w='/src/tests/fixtures/world.ts', h='/src/tests/fixtures/history.ts',
      d='/src/domain/drafts.ts', t='/src/tests/fixtures/turn.ts', c='/src/services/ai/configuration.ts',
      v='/src/services/ai/credentials.ts', s='/src/ui/settings/model.ts';
    const [{SaveRepository},{worldState},{historyState},{createTurnDraft,rerollStory},{seedFixtureTurn},
      {defaultAiConfig,newChannel,saveAiConfig},{CredentialVault},{defaultSettings,settingsKey}]=await Promise.all([r,w,h,d,t,c,v,s].map(path=>import(path)));
    const settings=defaultSettings(); settings.runtime.failureAutoRetry=true; settings.runtime.maxAutoRetries=3;
    settings.runtime.streamVariables=false; localStorage.setItem(settingsKey,JSON.stringify(settings));
    const config=defaultAiConfig(), channel=newChannel('deepseek');
    channel.baseUrl='https://availability.mock.invalid/v1'; config.channels=[channel];
    config.routes.story={channelId:channel.id,modelId:'story'};
    for(const stage of ['entities','variables','world']) config.routes[stage]={mode:'independent',channelId:channel.id,modelId:stage};
    saveAiConfig(localStorage,config); new CredentialVault(sessionStorage,localStorage).set(channel.id,'mock-availability');
    const state={...worldState(),revision:1,turnNumber:1,journal:historyState(1).journal};
    state.npc['npc-a'].phoneContact = { status: 'known' };
    const draft=rerollStory(createTurnDraft(state.saveId,1,'availability-turn','regular','在原地等候'),{
      turnKind:'regular',narrative:'主角等待了十分钟，心情平静下来。',summary:'等候',variableGuide:[],variableGuideRaw:'[]'});
    const repo=await SaveRepository.open();
    try { await seedFixtureTurn(repo,{state,draft}); } finally { repo.close(); }
  });
  await page.goto('/#game/save-a'); await page.reload(); await openGameTools(page);
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const path='/src/services/storage/saveRepository.ts', {SaveRepository}=await import(path), repo=await SaveRepository.open();
    try { return await repo.loadGame('save-a'); } finally { repo.close(); }
  });
}
for (const bad of [false,true]) {
  test('只补现场时钟 · '+(bad?'无效补算保留草稿，刷新后由玩家继续':'有效补算一次结算'),async ({page})=>{
    test.setTimeout(90_000);
    await start(page);
    const before=await stored(page), calls:string[]=[];
    const end='2026-10-18T08:10:00+08:00';
    let resumed=false;
    await page.route('https://availability.mock.invalid/**',async route=>{
      const body=route.request().postDataJSON();
      const repair=body.model==='variables' && body.messages[0].content.includes('仅补算本幕实际结束');
      calls.push(repair?'clock':body.model);
      const text=repair ? bad ? '{}' : JSON.stringify(end)
        : body.model==='entities' ? '<接触者>[]</接触者><命令>\n</命令>'
        : body.model==='variables' ? '<命令>\nset protagonist.emotionText = "安心"\nset worldClock = '+JSON.stringify(resumed?end:'十分钟后')+'\n</命令>'
        : JSON.stringify({worldCommands:[
          { type:'PublishMoment', commandId:'post', momentId:'rain', npcId:'npc-a', at:end,
            text:'雨后路边有积水。', evidence:'公开见闻' },
          { type:'PublishMoment', commandId:'invalid-post', momentId:'invalid', npcId:'scene', at:end,
            text:'无号码人物的动态。', evidence:'公开见闻' },
          { type:'LikeMoment', commandId:'like', momentId:'rain', npcId:'scene', at:end, evidence:'熟人看到动态' },
        ],eventCommands:[],taskCommands:[],visibleHooks:[],unresolved:[]});
      await route.fulfill({json:{choices:[{message:{content:text},finish_reason:'stop'}]}});
    });
    const resume=page.getByRole('button',{name:'继续未完成阶段',exact:true});
    await resume.click();
    if (bad) {
      await expect.poll(async()=>(await stored(page)).draft.stageStatus.variables,{timeout:25_000}).toBe('failed');
      const failed=await stored(page);
      expect(failed.state).toEqual(before.state);
      expect(failed.draft.story).toEqual(before.draft.story);
      expect(failed.draft.entities.validation).toBe('structural');
      expect(calls).toEqual(['entities','variables','clock']);
      await page.reload(); await openGameTools(page);
      expect(await stored(page)).toEqual(failed);
      resumed=true; await resume.click();
    }
    await expect.poll(async()=>(await stored(page)).state.revision,{timeout:25_000}).toBe(2);
    const saved=await stored(page);
    expect(saved.state.worldClock).toBe(end);
    expect(saved.state.protagonist.emotionText).toBe('安心');
    expect(saved.state.phone.moments).toMatchObject([{ id:'rain', npcLikes:['scene'] }]);
    expect(saved.state.journal.at(-1).story).toEqual(before.draft.story);
    expect(calls).toEqual(bad?['entities','variables','clock','variables','world']:['entities','variables','clock','world']);
    await page.reload(); await openGameTools(page); expect(await stored(page)).toEqual(saved);
  });
}
