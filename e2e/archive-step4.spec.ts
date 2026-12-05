import {expect,test} from './helpers/test';
import type {Page} from '@playwright/test';
import {writeFileSync} from 'node:fs';
import {openWorldArchive,openWorkflow,openSettings} from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
const sizes=[{width:1920,height:1080},{width:1440,height:900},{width:1280,height:800},{width:1100,height:800},{width:901,height:800}];
async function seed(page:Page,extra=0){
 await page.goto('/');await page.evaluate(async extra=>{
  const paths=['/src/tests/fixtures/archiveReading.ts','/src/services/storage/saveRepository.ts','/src/domain/drafts.ts','/src/ui/settings/model.ts'];
  const [{archiveReadingState},{SaveRepository},{createTurnDraft},{defaultSettings,settingsKey}]=await Promise.all(paths.map(p=>import(p))),state=archiveReadingState(extra);
  const settings=defaultSettings();for(const cfg of Object.values(settings.memory.summaries) as {automatic:boolean}[])cfg.automatic=false;localStorage.setItem(settingsKey,JSON.stringify(settings));
  const r=await SaveRepository.open();r.close();await new Promise<void>((resolve,reject)=>{const q=indexedDB.open('heijinwangchao');q.onsuccess=()=>{const db=q.result,t=db.transaction(['saves','drafts'],'readwrite');t.objectStore('saves').put(state);t.objectStore('drafts').put(createTurnDraft(state.saveId,state.revision,'reading-draft','regular','保留草稿'));t.oncomplete=()=>{db.close();resolve();};t.onabort=()=>reject(t.error);};q.onerror=()=>reject(q.error);});
 },extra);
 await loadGameReader(page, () => page.goto('/?fixture=archive-step4#game/save-a'));
}
const stored=(page:Page)=>page.evaluate(async()=>{const p='/src/services/storage/saveRepository.ts',{SaveRepository}=await import(p),r=await SaveRepository.open();try{return await r.loadGame('save-a');}finally{r.close();}});
async function open(page:Page,name:string){await openWorldArchive(page);await page.getByRole('complementary',{name:'世界资料'}).getByRole('button',{name,exact:true}).click();return page.getByRole('dialog',{name,exact:true});}
async function guards(page:Page){let calls=0;const errors:string[]=[];await page.route('https://**',async r=>{calls++;await r.abort();});page.on('pageerror',e=>errors.push(e.message));return()=>{expect(calls).toBe(0);expect(errors).toEqual([]);};}
async function fit(page:Page){expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);const archive=page.locator('.archive');if(await archive.count()){expect(await archive.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);for(const item of await archive.locator('.event-directory,.event-detail-pane,.hp,.mem-main,.mem-rail').all())expect(await item.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);}}
async function shots(page:Page,desktop:boolean,name:string){for(const size of desktop?sizes:[{width:390,height:844}]){await page.setViewportSize(size);await fit(page);await page.screenshot({animations:'disabled',path:`docs/desktop-archive-step4/screenshots/${name}-${desktop?size.width:'mobile'}.png`});}}

async function openRepairEvent(page: Page) {
  const panel = await open(page, '世界事件');
  await panel.getByRole('button', { name: '查看主事件：临江旧城档案修复工程', exact: true }).click();
  return panel;
}

async function openRetiredStage(panel: Awaited<ReturnType<typeof openRepairEvent>>) {
  await panel.getByRole('button', { name: /已退役的纸本修复阶段/ }).click();
  const stage = panel.getByRole('article', { name: '阶段档案' });
  await stage.getByText('阅读完整阶段经过', { exact: true }).click();
  return stage;
}

test('第四批事件家族五视口边界与并行、退役档案截图', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await seed(page);
  await openWorkflow(page);
  const panel = await openRepairEvent(page);
  await shots(page, !isMobile, 'events');
  if (!isMobile) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await panel.locator('.event-detail-pane').evaluate(pane => {
      const stages = pane.querySelector('.event-stages')!;
      pane.scrollTop += stages.getBoundingClientRect().top - pane.getBoundingClientRect().top - 20;
    });
    await page.screenshot({ animations: 'disabled', path: 'docs/desktop-archive-step4/screenshots/events-parallel-1440.png' });
    await page.setViewportSize({ width: 901, height: 800 });
  }
  const stage = await openRetiredStage(panel);
  await expect(stage).toContainText('完整阶段经过终点');
  await page.screenshot({ animations: 'disabled', path: `docs/desktop-archive-step4/screenshots/events-retired-${isMobile ? 'mobile' : '901'}.png` });
});

test('第四批事件家族、并行与退役成果，合法组织目标、缓存、Esc和只读性',async({page},info)=>{
 const desktop=info.project.name==='desktop';await page.setViewportSize(desktop?{width:1440,height:900}:{width:390,height:844});await seed(page);const verify=await guards(page),before=await stored(page);
 await openWorkflow(page);let panel=await openRepairEvent(page);await expect(panel).toHaveJSProperty('tagName',desktop?'SECTION':'DIALOG');await expect(panel.locator('[data-file-heading]:visible')).toBeFocused();
 const running=panel.getByRole('region',{name:'正在进行的阶段',exact:true});await expect(running.getByRole('button')).toHaveCount(3);for(const text of ['材料抢救','独立资料核查','对外资料说明'])await expect(running).toContainText(text);
 await expect(panel).toContainText('（预计）');await expect(panel).not.toContainText('倒计时');
 if(desktop)await page.setViewportSize({width:901,height:800});
 const stage=await openRetiredStage(panel);for(const text of ['退役保留档案','陆澄','青禾修复学社','已核实事实','转述（未核实）','推测'])await expect(stage).toContainText(text);
 await expect(stage).toContainText('完整阶段经过终点');
 if(desktop){await panel.press('1');await panel.press('Control+Enter');await panel.press('Meta+Enter');await expect(page.locator('.story-column')).toHaveAttribute('inert');await open(page,'记忆');panel=await open(page,'世界事件');await expect(panel.getByRole('article',{name:'阶段档案'})).toContainText('已退役的纸本修复阶段');}
 await panel.getByRole('button',{name:'返回主事件',exact:true}).click();
 if(!desktop)await panel.getByRole('button',{name:'返回事件列表',exact:true}).click();
 await panel.getByText('其他事件家族资料',{exact:false}).first().click();await panel.getByRole('button',{name:/已结案但仍有跟进阶段的工程/}).click();await panel.getByRole('button',{name:'前往历史时间轴',exact:true}).click();await expect(page.getByRole('dialog',{name:'历史时间轴',exact:true})).toContainText('临江档案修复正式结案');
 if(desktop){
  const org=await open(page,'势力组织');await org.getByRole('button',{name:'查看组织：青禾修复学社',exact:true}).click();await org.getByRole('button',{name:'独立资料核查',exact:true}).click();panel=page.getByRole('dialog',{name:'世界事件',exact:true});await expect(panel.getByRole('heading',{name:'独立资料核查',exact:true})).toBeFocused();
  await page.getByRole('button',{name:'查看天气详情',exact:true}).click();await expect(page.getByRole('dialog',{name:'天气与环境详情',exact:true})).toBeVisible();await page.keyboard.press('Escape');await expect(panel).toBeVisible();await expect(page.getByRole('dialog',{name:'天气与环境详情',exact:true})).toBeHidden();
  await openSettings(page);const settings=page.getByRole('dialog',{name:'设置',exact:true});await expect(settings).toHaveJSProperty('tagName','DIALOG');await page.keyboard.press('Escape');await expect(settings).toHaveCount(0);panel=await open(page,'世界事件');await expect(panel.getByRole('heading',{name:'独立资料核查',exact:true})).toBeVisible();await expect(panel).toBeFocused();
  await page.keyboard.press('Escape');await expect(panel).toHaveCount(0);await expect(page.locator('[data-archive-panel="世界事件"]')).toBeFocused();panel=await open(page,'世界事件');await page.locator('[data-archive-panel="世界事件"]').click();await expect(panel).toHaveCount(0);
 }else await page.keyboard.press('Escape');
 expect(await stored(page)).toEqual(before);verify();
});

test('统一正式历史投影、双轨五尺寸、精度与详情全文，回焦与地图档案切换',async({page},info)=>{
 const desktop=info.project.name==='desktop';await page.setViewportSize(desktop?{width:1440,height:900}:{width:390,height:844});await seed(page);const verify=await guards(page),before=await stored(page);let panel=await open(page,'历史时间轴');
 const keys=await page.evaluate(async()=>{const paths=['/src/domain/history/projection.ts','/src/ui/panels/playerView.ts','/src/services/storage/saveRepository.ts'],[{historyProjection},{playerView},{SaveRepository}]=await Promise.all(paths.map(p=>import(p))),r=await SaveRepository.open();try{return historyProjection(playerView(await r.load('save-a')).timeline).slots.slice(0,12).map((s:{key:string})=>s.key);}finally{r.close();}});
 expect(await panel.locator('.history-slot').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-time-key')))).toEqual(keys);await expect(panel).toContainText('时间待考');await expect(panel).toContainText('年内日期未详');await expect(panel).toContainText('08:09:10.123');
 await shots(page,desktop,'history');if(desktop){await page.setViewportSize({width:1440,height:900});await panel.locator('.hp').evaluate(e=>{const target=e.querySelector('[data-time-key="day:2021-12-10"]')!;e.scrollTop+=target.getBoundingClientRect().top-e.getBoundingClientRect().top-80;});await page.screenshot({animations:'disabled',path:'docs/desktop-archive-step4/screenshots/history-paired-1440.png'});await page.setViewportSize({width:901,height:800});}await panel.locator('[data-history-id="hero-opening"]').click();await expect(panel.getByRole('article',{name:'纪事详情'})).toContainText('后续的运营与人员安排仍继续推进');
 if(desktop){await expect(panel.locator('[data-history-heading]')).toBeFocused();await open(page,'记忆');panel=await open(page,'历史时间轴');await expect(panel.getByRole('article',{name:'纪事详情'})).toBeVisible();}
 await page.screenshot({animations:'disabled',path:`docs/desktop-archive-step4/screenshots/history-detail-${desktop?'901':'mobile'}.png`});await panel.getByRole('button',{name:'返回时间轴',exact:true}).click();
 const year=panel.getByRole('combobox',{name:'年代',exact:true});
 if(desktop)await year.selectOption('2021');else{
  await year.click();await page.getByRole('listbox',{name:'年代',exact:true}).getByRole('option',{name:'2021年',exact:true}).click();
  await expect(year).toHaveAttribute('value','2021');
 }await panel.getByLabel('搜索纪事',{exact:true}).fill('馆长');await expect(panel.locator('[data-history-id]')).toHaveCount(1);await panel.getByRole('button',{name:'史料记录 · 1',exact:true}).click();await expect(panel).toContainText('大学时期');await expect(panel).toContainText('人物陈述');
 if(desktop){const map=await open(page,'地图');await expect(map).toHaveJSProperty('tagName','SECTION');await expect.poll(()=>map.evaluate(e=>e.contains(document.activeElement))).toBe(true);await page.keyboard.press('Escape');panel=await open(page,'历史时间轴');}
 await panel.getByRole('button',{name:'关闭资料界面',exact:true}).click();if(desktop)await expect(page.locator('[data-archive-panel="历史时间轴"]')).toBeFocused();expect(await stored(page)).toEqual(before);verify();
});

test('六层记忆原文与归属、多来源分页和层级缓存；手机保持原生界面',async({page},info)=>{
 const desktop=info.project.name==='desktop';await page.setViewportSize(desktop?{width:1440,height:900}:{width:390,height:844});await seed(page);const verify=await guards(page),before=await stored(page);let panel=await open(page,'记忆');
 for(const name of ['即时记忆','短期记忆','中期记忆','长期记忆','人物记忆','永久正文档案']){
  await panel.getByRole('button',{name,exact:true}).click();await expect(panel.getByRole('button',{name,exact:true})).toHaveAttribute('aria-pressed','true');await expect(panel.getByRole('region',{name,exact:true})).toBeVisible();
  if(name==='长期记忆')await expect(panel).toContainText('长期原文终点');if(name==='人物记忆')await expect(panel).toContainText('人物私有记录 · 不代表主角已知');
  await page.screenshot({animations:'disabled',path:`docs/desktop-archive-step4/screenshots/memory-${name}-${desktop?'desktop':'mobile'}.png`});
 }
 await panel.getByRole('button',{name:'中期记忆',exact:true}).click();await panel.getByRole('button',{name:'查看来源回合',exact:true}).click();const picker=panel.getByRole('region',{name:'来源回合选择',exact:true});await expect(picker.getByRole('button',{name:/查看第/})).toHaveCount(20);await picker.getByRole('button',{name:'后续来源',exact:true}).click();await expect(picker.getByRole('button',{name:/查看第/})).toHaveCount(5);await picker.getByRole('button',{name:'查看第 21 回合原文',exact:true}).click();await expect(panel.getByRole('region',{name:'摘要来源原文',exact:true})).toBeFocused();await shots(page,desktop,'memory-source');
 if(desktop){await open(page,'世界事件');panel=await open(page,'记忆');await expect(panel.getByRole('button',{name:'中期记忆',exact:true})).toHaveAttribute('aria-pressed','true');await expect(panel.getByRole('region',{name:'摘要来源原文',exact:true})).toBeVisible();}
 await panel.getByRole('button',{name:'关闭来源原文',exact:true}).click();await panel.getByRole('button',{name:'关闭来源列表',exact:true}).click();await panel.getByLabel('搜索当前记忆层级',{exact:true}).fill('后台记录');await expect(panel.locator('article')).toHaveCount(1);await expect(panel).toContainText('内部世界记录 · 不代表任何角色已知');await panel.getByLabel('搜索历史回合',{exact:true}).fill('蓝色钥匙');await expect(panel.getByRole('button',{name:'永久正文档案',exact:true})).toHaveAttribute('aria-pressed','true');await page.keyboard.press('Escape');if(desktop)await expect(page.locator('[data-archive-panel="记忆"]')).toBeFocused();expect(await stored(page)).toEqual(before);verify();
});

test('大型并行家族、长标题与长记忆、历史分段有界；reduced motion和只读压力',async({page},info)=>{
 test.skip(info.project.name!=='desktop','桌面专用分栏压力，手机正式阅读另测');test.setTimeout(90000);await seed(page,100);const verify=await guards(page),before=await stored(page);let panel=await open(page,'世界事件');const started=Date.now();await panel.getByLabel('搜索活动主事件',{exact:true}).fill('临江旧城');await panel.getByRole('button',{name:'查看主事件：临江旧城档案修复工程',exact:true}).click();const parallel=panel.getByRole('region',{name:'正在进行的阶段',exact:true});await expect(parallel.getByRole('button',{name:/固定终止/})).toHaveCount(20);await parallel.getByRole('button',{name:'下一页',exact:true}).click();await expect(parallel).toContainText('第 2 页');await page.setViewportSize({width:1100,height:800});await fit(page);await page.screenshot({animations:'disabled',path:'docs/desktop-archive-step4/screenshots/events-many-1100.png'});
 await panel.getByLabel('搜索活动主事件',{exact:true}).fill('长主事件');await panel.getByRole('button',{name:/查看主事件/}).click();await panel.getByText('阅读完整背景',{exact:true}).click();await fit(page);await page.screenshot({animations:'disabled',path:'docs/desktop-archive-step4/screenshots/events-long-1100.png'});
 await page.emulateMedia({reducedMotion:'reduce'});await expect(panel.locator('.ev-st.active').first()).toHaveCSS('animation-name','none');expect(await panel.locator('.ev-st.active').first().evaluate(e=>getComputedStyle(e,'::before').animationName)).toBe('none');
 panel=await open(page,'历史时间轴');await expect(panel.locator('.history-slot')).toHaveCount(12);await panel.getByRole('button',{name:'下一页',exact:true}).click();await expect(panel.locator('.history-slot')).toHaveCount(12);await page.screenshot({animations:'disabled',path:'docs/desktop-archive-step4/screenshots/history-many-1100.png'});
 await panel.getByLabel('搜索纪事',{exact:true}).fill('长纪事');await panel.locator('[data-history-id="hero-opening"]').click();await expect(panel).toContainText('历史原文终点');await fit(page);await page.screenshot({animations:'disabled',path:'docs/desktop-archive-step4/screenshots/history-long-1100.png'});
 panel=await open(page,'记忆');await panel.getByRole('button',{name:'中期记忆',exact:true}).click();await expect(panel.locator('article')).toHaveCount(20);await panel.getByRole('button',{name:'下一页记忆',exact:true}).click();await expect(panel).toContainText('第 2 页');await page.screenshot({animations:'disabled',path:'docs/desktop-archive-step4/screenshots/memory-many-1100.png'});await panel.getByRole('button',{name:'长期记忆',exact:true}).click();await expect(panel.locator('.prose')).toHaveText(before.state.memories.long[0].text);await fit(page);await page.screenshot({animations:'disabled',path:'docs/desktop-archive-step4/screenshots/memory-long-1100.png'});
 await panel.getByRole('button',{name:'中期记忆',exact:true}).click();await panel.getByRole('button',{name:'查看来源回合',exact:true}).click();const picker=panel.getByRole('region',{name:'来源回合选择',exact:true});await picker.getByRole('button',{name:'后续来源',exact:true}).click();await picker.getByRole('button',{name:'查看第 21 回合原文',exact:true}).click();const original=panel.getByRole('region',{name:'摘要来源原文',exact:true}).locator('.prose');await expect(original).toHaveText(before.state.journal[20].story.narrative);await expect(original).toHaveAttribute('tabindex','0');await original.focus();await original.press('End');await expect.poll(()=>original.evaluate(e=>e.scrollTop)).toBeGreaterThan(0);await fit(page);await page.screenshot({animations:'disabled',path:'docs/desktop-archive-step4/screenshots/memory-original-long-1100.png'});
 writeFileSync('docs/desktop-archive-step4/validation/stress.json',JSON.stringify({note:'Automation elapsed time includes navigation, assertions and screenshots; not a render benchmark.',elapsedMs:Date.now()-started,events:Object.keys(before.state.events).length,memories:before.state.memories.medium.length,journal:before.state.journal.length,history:before.state.timeline.length},null,2)+'\n');expect(await stored(page)).toEqual(before);verify();
});
