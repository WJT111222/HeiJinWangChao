import {test,expect} from './helpers/test';
import type {Page} from '@playwright/test';
import {writeFileSync} from 'node:fs';
import {openWorldArchive,openWorkflow,openSettings,goHome} from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import {addChannel,aiTab,settingsCategory,openChannel,saveAi,stageModel,testReply} from './helpers/aiSettings';
test.use({trace:'off'});
const sizes=[{width:1920,height:1080},{width:1440,height:900},{width:1280,height:800},{width:1100,height:800},{width:901,height:800}];
async function seed(page:Page,extra=0,channels=true){
 await page.goto('/');await page.evaluate(async({extra,channels})=>{
  const paths=['/src/tests/fixtures/mapArchive.ts','/src/services/storage/saveRepository.ts','/src/domain/drafts.ts','/src/ui/settings/model.ts','/src/services/ai/configuration.ts'];
  const [{mapArchiveState},{SaveRepository},{createTurnDraft},{defaultSettings,settingsKey},{defaultAiConfig,newChannel,saveAiConfig}]=await Promise.all(paths.map(p=>import(p))),state=mapArchiveState(extra),settings=defaultSettings();for(const cfg of Object.values(settings.memory.summaries) as {automatic:boolean}[])cfg.automatic=false;localStorage.setItem(settingsKey,JSON.stringify(settings));
  const config=defaultAiConfig();if(channels){config.channels=['openai','anthropic','gemini'].map((protocol,index)=>({...newChannel(),protocol,name:`合成通道 ${index+1}`,baseUrl:`https://archive-settings.mock.invalid/${protocol}/v1`,defaultModel:`ui-${protocol}`}));config.routes.story={channelId:config.channels[0].id,modelId:''};}saveAiConfig(localStorage,config);
  const r=await SaveRepository.open();r.close();await new Promise<void>((resolve,reject)=>{const q=indexedDB.open('heijinwangchao');q.onsuccess=()=>{const db=q.result,t=db.transaction(['saves','drafts'],'readwrite');t.objectStore('saves').put(state);t.objectStore('drafts').put(createTurnDraft(state.saveId,state.revision,'map-settings-draft','regular','保留行动草稿'));t.oncomplete=()=>{db.close();resolve();};t.onabort=()=>reject(t.error);};q.onerror=()=>reject(q.error);});
 },{extra,channels});
 await loadGameReader(page, () => page.goto('/?fixture=archive-final#game/save-a'));
}
const stored=(page:Page)=>page.evaluate(async()=>{const p='/src/services/storage/saveRepository.ts',{SaveRepository}=await import(p),r=await SaveRepository.open();try{return await r.loadGame('save-a');}finally{r.close();}});
const digest=(page:Page)=>page.evaluate(async()=>{const text=JSON.stringify({local:{...localStorage},session:{...sessionStorage}}),hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');});
async function panel(page:Page,name:string){await openWorldArchive(page);await page.getByRole('complementary',{name:'世界资料'}).getByRole('button',{name,exact:true}).click();return page.getByRole('dialog',{name,exact:true});}
async function fit(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  for (const item of await page.locator('.archive,.settings-paper,.mp-tree,.mp-main,.settings-content,.settings-nav').all()) {
    if (!await item.isVisible()) continue;
    const size = await item.evaluate(element => ({ name: element.className, content: element.scrollWidth, available: element.clientWidth, viewport: innerWidth }));
    expect(size.content, `${size.name} at ${size.viewport}px`).toBeLessThanOrEqual(size.available + 1);
  }
}
async function readonly(page:Page){let calls=0;const errors:string[]=[];await page.route('https://**',async r=>{calls++;await r.abort();});page.on('pageerror',e=>errors.push(e.message));return()=>{expect(calls).toBe(0);expect(errors).toEqual([]);};}

test('地图正式层级、当前位置、四入口同步与五尺寸，NPC/事件关联、缓存和只读性',async({page},info)=>{
 const desktop=info.project.name==='desktop';await page.setViewportSize(desktop?{width:1440,height:900}:{width:390,height:844});await seed(page);const verify=await readonly(page),before=await stored(page),config=await digest(page);let map=await panel(page,'地图');await expect(map).toHaveJSProperty('tagName',desktop?'SECTION':'DIALOG');
 await expect(map).toContainText('街角阅览室');
 if(desktop)await expect(map).toContainText('海外地点档案');
 else {
  await map.getByLabel('搜索地点',{exact:true}).fill('跨城');
  const found=map.getByRole('region',{name:'地点搜索结果',exact:true})
   .getByRole('button',{name:'跨城关联的旧地点 海外地点档案 › 国外的工作地点',exact:true});
  await expect(found).toContainText('海外地点档案');
  await found.click();
  await expect(map.getByRole('navigation',{name:'地点路径',exact:true})).toContainText('海外地点档案');
  await map.getByRole('button',{name:'定位到我',exact:true}).click();
  await expect(map.getByRole('navigation',{name:'地点路径',exact:true})).toContainText('街角阅览室');
 }
 await expect(map).not.toContainText('移动到');await expect(map).not.toContainText('自动寻路');
 for(const size of desktop?sizes:[{width:390,height:844}]){await page.setViewportSize(size);await fit(page);await page.screenshot({animations:'disabled',path:`docs/desktop-archive-final/screenshots/map-${desktop?size.width:'mobile'}.png`});}
 if(desktop){
  // The hierarchy diagram keeps its paper surface inside the ink-coloured map archive.
  const mapPaper = map.getByRole('region', { name: '地点层级示意' });
  await expect(mapPaper.locator('.cm-hd h4')).toHaveCSS('color', 'rgb(48, 42, 35)');
  await expect(mapPaper.locator('.legend')).toHaveCSS('color', 'rgb(99, 88, 71)');

  await expect(page.locator('.story-column')).toHaveAttribute('inert');await map.press('1');await map.press('Control+Enter');await map.press('Meta+Enter');
  const tree=map.getByRole('region',{name:'地点层级',exact:true});await expect(tree.locator('[data-location-id="map-cafe"]')).toHaveAttribute('aria-pressed','true');await tree.getByRole('button',{name:'收起阅览街',exact:true}).click();await expect(tree.locator('[data-location-id="map-cafe"]')).toHaveCount(0);await tree.getByRole('button',{name:'展开阅览街',exact:true}).click();
  await tree.getByLabel('搜索地点',{exact:true}).fill('跨城');await tree.locator('[data-location-id="map-cross-city"]').click();await expect(map.getByRole('heading',{name:'跨城关联的旧地点',exact:true})).toBeFocused();await expect(map.getByRole('navigation',{name:'地点路径',exact:true})).toContainText('海外地点档案');await expect(map.locator('.city-map .river')).toHaveCount(0);
  await tree.getByLabel('搜索地点',{exact:true}).fill('');await tree.locator('[data-location-id="map-cafe"]').click();await map.getByRole('navigation',{name:'地点路径',exact:true}).getByRole('button',{name:'阅览街',exact:true}).click();await expect(map.locator('[data-location-id="map-street"]')).toHaveAttribute('aria-pressed','true');await map.locator('.kids').getByRole('button',{name:/旧厂房街区/}).click();await map.locator('.pins [data-map-pin="map-cafe"]').click();await expect(map.getByRole('heading',{name:'街角阅览室',exact:true})).toBeFocused();
  await map.getByRole('region',{name:'此地人物',exact:true}).getByRole('button',{name:'陆澄',exact:true}).click();await expect(page.getByRole('dialog',{name:'NPC',exact:true}).getByRole('heading',{name:'陆澄',exact:true})).toBeVisible();map=await panel(page,'地图');await expect(map.locator('[data-location-id="map-cafe"]')).toHaveAttribute('aria-pressed','true');await map.getByRole('region',{name:'地点事件',exact:true}).getByRole('button',{name:'临江旧城档案修复工程',exact:true}).click();await expect(page.getByRole('dialog',{name:'世界事件',exact:true}).getByRole('heading',{name:'临江旧城档案修复工程',exact:true})).toBeFocused();map=await panel(page,'地图');
  await page.setViewportSize({width:1440,height:900});await map.locator('.mp-main').evaluate(e=>{e.scrollTop=e.scrollHeight;});await map.getByText('地点资料',{exact:true}).click();await expect(map).toContainText('map-old-block');await page.screenshot({animations:'disabled',path:'docs/desktop-archive-final/screenshots/map-details-1440.png'});
 }
 await page.keyboard.press('Escape');await expect(map).toHaveCount(0);if(desktop)await expect(page.locator('[data-archive-panel="地图"]')).toBeFocused();expect(await stored(page)).toEqual(before);expect(await digest(page)).toBe(config);verify();
});

test('设置五类、长表单与双端截图，浏览零写入',async({page},info)=>{
 const desktop=info.project.name==='desktop';await page.setViewportSize(desktop?{width:1440,height:900}:{width:390,height:844});await seed(page);const verify=await readonly(page),before=await stored(page),config=await digest(page);await openSettings(page);const settings=page.getByRole('dialog',{name:'设置',exact:true});expect(await settings.evaluate(e=>e.matches(':modal'))).toBe(!desktop);
 if (desktop) {
  await expect(settings).toBeFocused();
  await expect(page.locator('.story-column')).toHaveAttribute('inert');
  await page.keyboard.press('1');
  await page.keyboard.press('Control+Enter');
  await page.keyboard.press('Meta+Enter');
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.world-sidebar')))).toBe(true);
  await page.keyboard.press('Tab');
  await expect.poll(() => settings.evaluate(dialog => dialog.contains(document.activeElement))).toBe(true);
 }
 for(const name of ['渠道与密钥','正文与风格','记忆','生成阶段','提示词管理']){await settingsCategory(page,name);await expect(settings.getByRole('heading',{name,exact:true})).toBeVisible();await fit(page);await page.screenshot({animations:'disabled',path:`docs/desktop-archive-final/screenshots/settings-${name}-${desktop?'desktop':'mobile'}.png`});}
 await settings.getByRole('button',{name:'高级',exact:true}).click();await expect(settings.getByRole('button',{name:'保存提示词排序',exact:true})).toBeVisible();await expect(settings.getByRole('button',{name:'生成四阶段组装预览（不联网）',exact:true})).toBeVisible();
 expect(await digest(page)).toBe(config);expect(await stored(page)).toEqual(before);verify();
});

test('设置渠道和模型分配在窄窗口、宽窗口及手机可达',async({page},info)=>{
 const desktop=info.project.name==='desktop';await seed(page);const before=await stored(page),config=await digest(page),verify=await readonly(page);
 await openSettings(page);const settings=page.getByRole('dialog',{name:'设置',exact:true});
 await settingsCategory(page,'渠道与密钥');
 for(const size of desktop?sizes:[{width:390,height:844}]){
  await page.setViewportSize(size);
  const content=settings.locator('.settings-content');
  await content.evaluate(e=>{e.scrollTop=0;});
  await fit(page);
  if(size.width===901){
   const pane=(await content.boundingBox())!;
   for(const control of [settings.getByLabel('API 密钥',{exact:true}),settings.getByRole('button',{name:/^测试回复/})]){
    await control.scrollIntoViewIfNeeded();await expect(control).toBeInViewport({ratio:1});
    const bounds=(await control.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(pane.x);
    expect(bounds.x+bounds.width).toBeLessThanOrEqual(pane.x+pane.width);
   }
  }
  await page.screenshot({animations:'disabled',path:`docs/desktop-archive-final/screenshots/settings-${desktop?size.width:'mobile'}.png`});
 }
 if(desktop){await page.setViewportSize({width:1440,height:900});await settings.locator('.settings-content').evaluate(e=>{const target=e.querySelector('.ai-editor')!;e.scrollTop+=target.getBoundingClientRect().top-e.getBoundingClientRect().top-15;});await page.screenshot({animations:'disabled',path:'docs/desktop-archive-final/screenshots/settings-channel-1440.png'});await settingsCategory(page,'模型分配');await settings.locator('.settings-content').evaluate(e=>{const target=e.querySelector('.ai-uses')!;e.scrollTop+=target.getBoundingClientRect().top-e.getBoundingClientRect().top-15;});await page.screenshot({animations:'disabled',path:'docs/desktop-archive-final/screenshots/settings-routes-1440.png'});}
 expect(await digest(page)).toBe(config);expect(await stored(page)).toEqual(before);verify();
});

test('设置草稿跨分类保留，显式保存后重新加载',async({page},info)=>{
 const desktop=info.project.name==='desktop';await seed(page);
 const verify=await readonly(page),before=await stored(page);
 await openSettings(page);let settings=page.getByRole('dialog',{name:'设置',exact:true});
 await settingsCategory(page,'正文与风格');await settings.getByLabel('正文最低字数',{exact:true}).fill('17');for(const name of ['渠道与密钥','记忆']){await settingsCategory(page,name);const keep=page.getByRole('button',{name:'保留草稿并前往'});if(await keep.isVisible())await keep.click();if(desktop)await expect(settings.locator('.local-save-bar')).toBeHidden();await expect(settings.getByRole('button',{name:name==='渠道与密钥'?'保存 AI 配置':'保存记忆设置',exact:true})).toBeVisible();}await settingsCategory(page,'正文与风格');await expect(settings.getByLabel('正文最低字数',{exact:true})).toHaveValue('17');await settings.getByRole('button',{name:'保存本地设置',exact:true}).click();await expect(settings).toContainText('本地偏好已保存');await settingsCategory(page,'超时与重试');await settings.getByLabel('请求超时（秒）',{exact:true}).fill('0');await settings.getByRole('button',{name:'保存本地设置',exact:true}).click();await expect(settings).toContainText('请输入有效的正整数');await settings.getByLabel('请求超时（秒）',{exact:true}).fill('123');await settings.getByRole('button',{name:'保存本地设置',exact:true}).click();await settings.getByRole('button',{name:'关闭资料界面',exact:true}).click();if(desktop)await expect(page.getByRole('button',{name:'设置',exact:true})).toBeFocused();await page.reload();await openSettings(page);settings=page.getByRole('dialog',{name:'设置',exact:true});await settingsCategory(page,'正文与风格');await expect(settings.getByLabel('正文最低字数',{exact:true})).toHaveValue('17');await settingsCategory(page,'超时与重试');await expect(settings.getByLabel('请求超时（秒）',{exact:true})).toHaveValue('123');expect(await stored(page)).toEqual(before);verify();
});

test('地图大量地点与异常长名称分段可达；展开选择恢复与原文不丢失',async({page},info)=>{
 test.skip(info.project.name!=='desktop','桌面层级交互；手机保持原版');await page.setViewportSize({width:1100,height:800});await seed(page,250);const verify=await readonly(page),before=await stored(page),started=Date.now(),map=await panel(page,'地图');const tree=map.getByRole('region',{name:'地点层级',exact:true});await tree.getByLabel('搜索地点',{exact:true}).fill('地点档案249');await tree.locator('[data-location-id="map-extra-0249"]').click();await expect(map.getByRole('heading',{name:'地点档案249',exact:true})).toBeFocused();await tree.getByLabel('搜索地点',{exact:true}).fill('');await tree.getByRole('button',{name:'查看地点：'+before.state.locations['map-extra-0000'].name,exact:true}).click();await expect(map.locator('.pc-title h3')).toHaveText(before.state.locations['map-extra-0000'].name);await fit(page);await page.screenshot({animations:'disabled',path:'docs/desktop-archive-final/screenshots/map-long-1100.png'});await page.emulateMedia({reducedMotion:'reduce'});for(const pin of await map.locator('.pin.me').all())expect(await pin.evaluate(e=>getComputedStyle(e,'::before').animationName)).toBe('none');await page.locator('[data-archive-panel="NPC"]').click();await panel(page,'地图');await expect(map.locator('.pc-title h3')).toHaveText(before.state.locations['map-extra-0000'].name);await map.locator('.mp-main').evaluate(e=>{e.scrollTop=0;});await page.screenshot({animations:'disabled',path:'docs/desktop-archive-final/screenshots/map-many-1100.png'});writeFileSync('docs/desktop-archive-final/validation/map-stress.json',JSON.stringify({note:'Browser automation elapsed time including waits and screenshots, not an isolated render benchmark.',locations:Object.keys(before.state.locations).length,elapsedMs:Date.now()-started},null,2)+'\n');expect(await stored(page)).toEqual(before);verify();
});

test('游戏设置与地图互切、记忆未保存确认、Esc和首页纸色模态',async({page},info)=>{
 const desktop=info.project.name==='desktop';await seed(page);await openWorkflow(page);await panel(page,'地图');if(!desktop)await page.keyboard.press('Escape');await openSettings(page);let settings=page.getByRole('dialog',{name:'设置',exact:true});await settings.getByRole('button',{name:'记忆',exact:true}).click();await settings.getByLabel('即时记忆完整回合数',{exact:true}).fill('12');
 if(desktop)await page.locator('[data-archive-panel="地图"]').click();else await settings.getByRole('button',{name:'关闭资料界面',exact:true}).click();const confirm=page.getByRole('dialog',{name:'记忆设置尚未保存',exact:true});await expect(confirm).toBeVisible();expect(await confirm.evaluate(e=>e.matches(':modal'))).toBe(true);await page.keyboard.press('Escape');await expect(confirm).toHaveCount(0);await expect(settings.getByLabel('即时记忆完整回合数',{exact:true})).toHaveValue('12');await settings.getByRole('button',{name:'保存记忆设置',exact:true}).click();if(desktop){await page.locator('[data-archive-panel="地图"]').click();await expect(settings).toHaveCount(0);await expect(page.getByRole('dialog',{name:'地图',exact:true})).toBeVisible();await page.keyboard.press('Escape');await expect(page.locator('[data-archive-panel="地图"]')).toBeFocused();}else await settings.getByRole('button',{name:'关闭资料界面',exact:true}).click();await goHome(page);if(desktop)await page.getByRole('button',{name:'封面',exact:true}).click();else await expect(page.locator('.mobile-home')).toBeVisible();await openSettings(page);settings=page.getByRole('dialog',{name:'设置',exact:true});expect(await settings.evaluate(e=>e.matches(':modal'))).toBe(true);await page.screenshot({animations:'disabled',path:`docs/desktop-archive-final/screenshots/settings-home-${desktop?'desktop':'mobile'}.png`});await page.keyboard.press('Escape');await expect(settings).toHaveCount(0);
});

test.describe('凭证安全',()=>{
 test('密钥保持遮蔽、跨901边界不重挂载；切换拦截、明确保存、Mock连接与删除',async({page},info)=>{
  const desktop=info.project.name==='desktop';await page.setViewportSize(desktop?{width:1440,height:900}:{width:390,height:844});await seed(page,0,false);const before=await stored(page);let generationCalls=0,authorized=false;const secret=crypto.randomUUID();await page.route('https://credential-ui.mock.invalid/**',async route=>{const req=route.request();if(req.url().endsWith('/models'))await route.fulfill({json:{data:[{id:'ui-mock-model'}]}});else{generationCalls++;authorized=req.headers()['authorization']===`Bearer ${secret}`;await route.fulfill({json:{choices:[{message:{content:'OK'}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}});}});
  await openSettings(page);let settings=await aiTab(page);await addChannel(settings,{preset:'OpenAI 兼容',name:'临时测试通道',url:'https://credential-ui.mock.invalid/v1'});const key=settings.getByLabel('API 密钥',{exact:true});await key.fill(secret);await expect(settings.locator('.ai-connect')).toContainText('连接正常');await stageModel(settings,'正文生成','临时测试通道','ui-mock-model','list');await openChannel(settings,'临时测试通道');await key.evaluate(e=>Reflect.set(window,'credentialNode',e));
  if(desktop)for(const width of [1100,901,900,390,1440]){await page.setViewportSize({width,height:900});expect(await key.evaluate((e,value)=>(e as HTMLInputElement).value===value,secret)).toBe(true);expect(await key.evaluate(e=>e===Reflect.get(window,'credentialNode'))).toBe(true);await expect(key).toHaveAttribute('type','password');}
  if(desktop)await page.locator('[data-archive-panel="地图"]').click();else await settings.getByRole('button',{name:'关闭资料界面',exact:true}).click();const unsaved=page.getByRole('dialog',{name:'AI 配置尚未保存',exact:true});await expect(unsaved).toBeVisible();expect(await unsaved.evaluate(e=>e.matches(':modal'))).toBe(true);if(desktop)for(const width of [390,1440]){await page.setViewportSize({width,height:900});await expect.poll(()=>unsaved.evaluate(e=>e.contains(document.activeElement))).toBe(true);}
  await page.keyboard.press('Escape');await expect(unsaved).toHaveCount(0);expect(await page.evaluate(()=>document.body.style.overflow)).toBe(desktop?'':'hidden');expect(await key.evaluate((e,value)=>(e as HTMLInputElement).value===value,secret)).toBe(true);await expect(key).toHaveAttribute('type','password');await fit(page);await page.screenshot({animations:'disabled',path:`docs/desktop-archive-final/screenshots/settings-credential-masked-${desktop?'desktop':'mobile'}.png`});
  await saveAi(settings);expect(await page.evaluate(value=>JSON.stringify([...document.querySelectorAll('.ai-chlist,.ai-uses')].map(e=>e.textContent)).includes(value),secret)).toBe(false);expect(await page.evaluate(value=>Object.entries(localStorage).some(([k,v])=>!k.startsWith('heijin.credential.v1:')&&String(v).includes(value)),secret)).toBe(false);await testReply(settings);await expect(settings.locator('.ai-connect')).toContainText('收到了回复');expect(generationCalls).toBe(1);expect(authorized).toBe(true);
  await settings.getByRole('button',{name:'关闭资料界面',exact:true}).click();await page.reload();await openSettings(page);settings=await aiTab(page);await openChannel(settings,'临时测试通道');expect(await settings.getByLabel('API 密钥',{exact:true}).evaluate((e,value)=>(e as HTMLInputElement).value===value,secret)).toBe(true);await settings.getByRole('button',{name:'删除渠道',exact:true}).click();await page.getByRole('button',{name:'取消',exact:true}).click();await settings.getByRole('button',{name:'删除渠道',exact:true}).click();await page.getByRole('button',{name:'确认删除渠道',exact:true}).click();await settings.getByRole('button',{name:'保存 AI 配置',exact:true}).click();await expect(settings.locator('.ai-save-bar').getByRole('status')).toContainText('已保存');expect(await page.evaluate(value=>Object.values(localStorage).concat(Object.values(sessionStorage)).some(v=>String(v).includes(value)),secret)).toBe(false);expect(await stored(page)).toEqual(before);
 });
});
