import { test, expect } from './helpers/test';
import { variableReply } from '../src/tests/fixtures/variableReply';
import { replyToModelProbe } from './helpers/modelProbe';

test('朋友圈操作、生成时只读、场外回复与结算通知', { tag: '@core' }, async ({ page }, info) => {
  test.setTimeout(75_000);
  await page.goto('/');
  await page.evaluate(async theme => {
    const [{SaveRepository}, {phoneGame}, {createTurnDraft}, {defaultSettings, settingsKey},
      {defaultAiConfig, newChannel, saveAiConfig}, {CredentialVault}] = await Promise.all([
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/phone.ts', '/src/domain/drafts.ts',
      '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts',
    ].map(path => import(path)));
    const state = phoneGame();
    state.phone.moments = [{
      id:'partner-post', author:{kind:'npc',id:'partner'}, at:state.worldClock,
      text:'明天江边见。', related:true, npcLikes:[], npcComments:[],
    }];
    const settings = defaultSettings();
    settings.display.appearance = theme;
    settings.runtime.useEntityStage = false;
    settings.runtime.streamStory = false;
    settings.prompts.minNarrativeChars = 5;
    settings.prompts.actionOptions = false;
    for (const rule of Object.values(settings.memory.summaries) as {automatic:boolean}[]) rule.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig(), channel = {...newChannel(), baseUrl:'https://moments-ui.invalid/v1', defaultModel:'story'};
    config.channels = [channel];
    config.routes.story = {channelId:channel.id,modelId:'story'};
    for (const stage of ['variables','world']) config.routes[stage] = {mode:'independent',channelId:channel.id,modelId:stage};
    saveAiConfig(localStorage,config);
    new CredentialVault(sessionStorage,localStorage).set(channel.id,'synthetic-credential');
    const repo = await SaveRepository.open();
    try {
      const entry = {state,draft:createTurnDraft(state.saveId,state.revision,'moment-turn','regular','',true,true,false)};
      await repo.importBackup(entry,(await repo.compareBackup(entry)).confirmation);
    } finally { repo.close(); }
  }, info.project.name === 'mobile' ? 'day' : 'night');

  const calls: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let storyArrived!: () => void;
  const started = new Promise<void>(resolve => { storyArrived = resolve; });
  await page.route('https://moments-ui.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const request = route.request().postDataJSON();
    calls.push(request.model);
    const all = request.messages.map((m: { content:string }) => m.content).join('\n');
    const ctx = JSON.parse(all.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/)![1]);
    const at = '2026-10-18T21:41:00+08:00';
    let text: string;
    if (request.model === 'story') {
      expect(ctx.PLAYER_MOMENTS.map((row: {kind:string}) => row.kind)).toEqual(['like','comment','publish']);
      storyArrived();
      await hold;
      text = '<thinking>整理当前场景。</thinking><正文>林舟望向江边，安静地等了一分钟。</正文><短期记忆>在江边等候。</短期记忆><变量规划>[]</变量规划>';
    } else if (request.model === 'variables') {
      text = variableReply({ commands:[{type:'SetWorldClock',commandId:'clock',worldClock:at,evidence:'过去了一分钟'}], rejectedSuggestions:[], unresolved:[] });
    } else {
      const post = ctx.PLAYER_MOMENTS.find((row: {kind:string}) => row.kind === 'publish');
      const comment = ctx.PLAYER_MOMENTS.find((row: {kind:string}) => row.kind === 'comment');
      expect(post.text).toBe('晚霞很亮。');
      text = JSON.stringify({ worldCommands:[
        {type:'LikeMoment', commandId:'friend-like',momentId:post.id,npcId:'partner',at,evidence:'熟人看到动态'},
        {type:'CommentMoment',commandId:'friend-reply',momentId:'partner-post',npcId:'partner',at,text:'明天九点。',replyToCommentId:comment.id,evidence:'回应留言'},
      ], eventCommands:[],taskCommands:[],unresolved:[],visibleHooks:[] });
    }
    await route.fulfill({headers:{'access-control-allow-origin':'*'},json:{choices:[{finish_reason:'stop',message:{content:text}}]}});
  });
  async function snapshot() {
    return page.evaluate(async () => {
      const {SaveRepository} = await import('/src/services/storage/saveRepository.ts' as string), repo = await SaveRepository.open();
      try { return await repo.loadGame('phone-fixture'); } finally {repo.close();}
    });
  }
  await page.goto('/#game/phone-fixture');
  await page.reload();
  const phone = page.getByRole('dialog', {name:'林舟的手机 · 游戏内'});
  async function open() {
    await page.locator('[data-phone-entry]:visible').click();
    await expect(phone).toBeVisible();
    const unlock = phone.getByRole('button',{name:'点按进入'});
    if (await unlock.count()) await unlock.click();
    const moments = phone.getByRole('button',{name:/^朋友圈/});
    await expect(moments.locator('.ph-badge')).toHaveText('1');
    expect(await phone.locator('.ph-scroll').evaluate(el => el.scrollWidth)).toBe(
      await phone.locator('.ph-scroll').evaluate(el => el.clientWidth),
    );
    await moments.click();
  }
  await open();
  const friend = phone.getByRole('article',{name:'方宁的动态'});
  await friend.getByRole('button',{name:'赞',exact:true}).click();
  await expect(friend.getByRole('button',{name:/^取消赞/})).toHaveAttribute('aria-pressed','true');
  await friend.getByRole('button',{name:'评论',exact:true}).click();
  await phone.getByRole('textbox',{name:'评论内容'}).fill('几点？');
  await phone.getByRole('button',{name:'保存到待结算'}).click();
  await expect(friend).toContainText('几点？');
  await phone.getByRole('button',{name:'发朋友圈'}).click();
  await phone.getByRole('textbox',{name:'朋友圈正文'}).fill('晚霞很亮。');
  await phone.getByRole('textbox',{name:'配图描述（可选）'}).fill('江边的夕阳');
  await phone.getByRole('button',{name:'保存到待结算'}).click();
  const own = phone.getByRole('article',{name:'我的动态'});
  await expect(own).toContainText('待结算');
  await expect(own).toContainText('江边的夕阳');
  expect(calls).toEqual([]);
  expect((await snapshot()).state.phone.moments).toHaveLength(1);
  await phone.getByRole('button',{name:'回到行动框'}).click();
  await page.locator('#player-input').fill('在江边等一分钟');
  await page.getByRole('button',{name:'发送',exact:true}).click();
  try {
    await started;
    await open();
    await expect(phone.getByRole('button',{name:'发朋友圈'})).toBeDisabled();
    await expect(friend.getByRole('button',{name:'评论',exact:true})).toBeDisabled();
  } finally { release(); }
  await expect.poll(async () => (await snapshot()).state.turnNumber).toBe(2);
  await expect(own).toContainText('赞 · 方宁');
  await expect(own.getByText('待结算',{exact:true})).toHaveCount(0);
  await expect(friend).toContainText('方宁 回复你');
  await expect(friend).toContainText('明天九点。');
  expect(calls).toEqual(['story','variables','world']);
  await phone.getByRole('button',{name:'返回手机主屏'}).click();
  await expect(phone.getByRole('heading',{name:'手机主屏'})).toBeAttached();
  await expect(phone.getByRole('button',{name:/^朋友圈/}).locator('.ph-badge')).toHaveText('3');
  await phone.getByRole('button',{name:/^通知/}).click();
  await expect(phone.getByRole('button',{name:/方宁 · 赞了你的动态/})).toBeVisible();
  await expect(phone.getByRole('button',{name:/方宁 · 回复了你的评论/})).toBeVisible();
});
