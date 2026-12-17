import {test,expect} from './helpers/test';
import {backToList,choosePreset,openChannel,saveAi,stageModel} from './helpers/aiSettings';
import type {Page} from '@playwright/test';
import {selectNpc,rosterGame} from './helpers/npcRoster';
import {fullPrivateProfile} from '../src/tests/fixtures/npcUnified';
import {mkdirSync,writeFileSync} from 'node:fs';
import {seedMobileArchives,storedArchives,openArchive,openEconomy,openPaperSettings,archiveFits,enterArchiveGame} from './helpers/mobileArchives';
// 手机专项：只在 mobile 项目（Pixel 7，isMobile）运行；电脑端由各自的 PC 用例覆盖。PC 像素对照用例另由 E2E_PIXEL_COMPARE 控制。
test.skip(({ isMobile }) => !isMobile, '手机专项，只在 mobile 项目运行');
const shots='docs/mobile-batch5/screenshots';mkdirSync(shots,{recursive:true});mkdirSync('docs/mobile-batch5/validation',{recursive:true});
test.beforeEach(async({page})=>{await page.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());});
async function readonly(page:Page){let calls=0;const errors:string[]=[];page.on('request',r=>{if(r.method()==='POST')calls++;});page.on('pageerror',e=>errors.push(e.message));return()=>{expect(calls).toBe(0);expect(errors).toEqual([]);};}
async function shot(page:Page,name:string){await page.mouse.move(0,0);await page.evaluate(()=>document.fonts.ready);await page.screenshot({animations:'disabled',path:`${shots}/${name}.png`});}
for(const [width,height] of [[375,667],[390,844],[430,932],[392,420],[900,800]])test(`档案纸 ${width}×${height}：全部资料、单一滚动、只读与手机边界`,async({page})=>{
 await page.setViewportSize({width,height});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page);
 for(const name of ['NPC','势力组织','地图','物品栏','世界事件','历史时间轴','记忆']){
  const paper=await openArchive(page,name);await expect(paper).toHaveCSS('background-color','rgb(228, 220, 202)');await expect(paper).toHaveAttribute('aria-modal','true');await archiveFits(page);
  await expect.poll(async()=>{const rect=await paper.boundingBox();return rect!==null&&rect.y>=9&&rect.y+rect.height<=height+1;}).toBe(true);
  if(name==='地图')await expect(paper.locator('.map-zone')).toHaveCount(1);
  if(name==='物品栏')await expect(paper.locator('.inventory-tile')).toHaveCount(9);
  if(width===390||width===392)await shot(page,`${name}-${width}x${height}`);
  await page.keyboard.press('Escape');await expect(paper).toHaveCount(0);
 }
 const settings = await openPaperSettings(page);
 const categories = settings.getByRole('navigation', { name: '设置分类' }).locator('button[data-page]');
 await expect(categories).toHaveText([
  '连渠道与密钥', '配模型分配', '网跨域与网络', '文正文与风格', '预文学预设', '词提示词开关', '私私密设置',
  '书世界书', '发发送方式', '段生成阶段', '时超时与重试', '忆记忆', '机手机', '图文生图',
  '剧小剧场', '色外观与提示音', '乐背景音乐', '量变量管理', '管提示词管理', '言反馈建议',
 ].map(label => new RegExp(label)));
 await expect(settings.getByLabel('渠道名称', { exact: true })).toHaveCount(0);
 await archiveFits(page);
 await shot(page, `设置首页-${width}x${height}`);
 await page.keyboard.press('Escape');
 await expect(settings).toHaveCount(0);
 expect(await storedArchives(page)).toEqual(before);
 verify();
});
test('物品内层子抽屉：网格不卸载、筛选滚动与焦点恢复、未知估值、全部属性',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page,80);const before=await storedArchives(page),verify=await readonly(page),paper=await openArchive(page,'物品栏');
 const filter=paper.getByRole('button',{name:'生活用品与杂物，81种物品',exact:true});await filter.click();const tile=paper.locator('[data-item-id="ui5-extra-item-45"]');await tile.scrollIntoViewIfNeeded();await tile.focus();const body=paper.locator(':scope>.modal-body'),scroll=await body.evaluate(e=>e.scrollTop);await tile.press('Enter');
 const sub=paper.getByRole('dialog',{name:'库存记录0045',exact:true});await expect(sub).toBeVisible();await expect(sub.getByRole('heading',{name:'库存记录0045',exact:true}).last()).toBeFocused();await expect(paper.locator('.inventory-tile')).toHaveCount(81);await expect(sub).toContainText('120.00 元');await archiveFits(page);await shot(page,'物品子抽屉-390x844');await page.keyboard.press('Escape');await expect(sub).toHaveCount(0);await expect(tile).toBeFocused();expect(await body.evaluate(e=>e.scrollTop)).toBe(scroll);await expect(filter).toHaveAttribute('aria-pressed','true');
 await paper.getByRole('button',{name:'全部，89种物品',exact:true}).click();await paper.locator('[data-item-id="ui5-coat"]').click();const coat=paper.getByRole('dialog',{name:'日常棉布外套',exact:true});await expect(coat).toContainText('120.00 元');await expect(coat).toContainText('棉布');await expect(coat).not.toContainText('不适用字段不可见');await page.keyboard.press('Escape');await paper.locator('[data-item-id="ui5-watch"]').click();await expect(paper.getByRole('dialog',{name:'旧机械腕表',exact:true})).toContainText('待估价');await page.keyboard.press('Escape');expect(await storedArchives(page)).toEqual(before);verify();
});
test('地图逐层下钻、多根、路径搜索与定位到我，人物和事件跨档案',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page,120);const before=await storedArchives(page),verify=await readonly(page);let paper=await openArchive(page,'地图');
 await paper.getByRole('navigation',{name:'地图层级',exact:true}).getByRole('button',{name:'阅览街',exact:true}).click();await expect(paper.locator('.map-zone')).toHaveCount(2);await paper.locator('[data-location-id="map-old-block"]').click();await expect(paper.locator('.map-zone')).toHaveCount(1);
 await paper.getByRole('navigation',{name:'地图层级',exact:true}).getByRole('button',{name:'全部地点',exact:true}).click();await expect(paper.locator('.map-zone')).toHaveCount(3);await paper.getByRole('button',{name:'定位到我',exact:true}).click();await expect(paper.locator('[data-location-id="map-cafe"]')).toHaveAttribute('aria-pressed','true');
 await paper.getByLabel('搜索地点',{exact:true}).fill('跨城关联');
 const results=paper.getByRole('region',{name:'地点搜索结果',exact:true});
 await expect(results).toContainText('海外地点档案 › 国外的工作地点');
 await results.getByRole('button',{name:'跨城关联的旧地点 海外地点档案 › 国外的工作地点',exact:true}).click();
 await expect(paper.locator('[data-location-id="map-cross-city"]')).toHaveAttribute('aria-pressed','true');
 await paper.getByRole('button',{name:'定位到我',exact:true}).click();await paper.getByRole('region',{name:'此地人物',exact:true}).getByRole('button',{name:'陆澄',exact:true}).click();paper=page.getByRole('dialog',{name:'NPC',exact:true});await expect(paper.getByRole('heading',{name:'陆澄',exact:true})).toBeVisible();await page.keyboard.press('Escape');
 paper=await openArchive(page,'地图');await paper.getByRole('region',{name:'地点事件',exact:true}).getByRole('button',{name:'临江旧城档案修复工程',exact:true}).click();await expect(page.getByRole('dialog',{name:'世界事件',exact:true}).getByRole('heading',{name:'临江旧城档案修复工程',exact:true})).toBeVisible();expect(await storedArchives(page)).toEqual(before);verify();
});
test('经济共享金额口径：未知、部分合计、取消收入、原进度与车辆字段',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page),paper=await openEconomy(page);
 await expect(paper.getByRole('region',{name:'现金',exact:true})).toContainText('3,280.00 元');await expect(paper.getByRole('region',{name:'资产估值合计',exact:true})).toContainText('56,500.00 元');await expect(paper.getByRole('region',{name:'资产估值合计',exact:true})).toContainText('合计不完整');await expect(paper.locator('.ledger-row.cancelled')).toContainText('已取消');await expect(paper.locator('.ledger-row.cancelled .amt')).toHaveCSS('text-decoration-line','line-through');
 await paper.getByRole('button',{name:'债务 4',exact:true}).click();await expect(paper.locator('[data-debt-id="ui5-loan"] [role="progressbar"]')).toHaveAttribute('aria-valuenow','70');await expect(paper.locator('[data-debt-id="ui5-unknown"] [role="progressbar"]')).toHaveCount(0);await shot(page,'经济债务-390x844');
 await paper.getByRole('button',{name:'资产 3',exact:true}).click();await expect(paper).toContainText('渝A·00001');await expect(paper).toContainText('旧款小型车');await expect(paper).not.toContainText('他人资产不应显示');await shot(page,'经济资产-390x844');await archiveFits(page);expect(await storedArchives(page)).toEqual(before);verify();
});
test('历史同轴、月季年模糊精度、范围筛选、内层年代选择与返回回焦',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page),paper=await openArchive(page,'历史时间轴');
 const keys=await paper.locator('[data-time-key]').evaluateAll(es=>es.map(e=>e.getAttribute('data-time-key')));expect(keys.length).toBeGreaterThan(3);await expect(paper).toContainText('时间待考');await expect(paper).toContainText('年内日期未详');
 const same=paper.locator('.history-slot:has([data-history-id="hero-opening"])');await expect(same.locator('.history-pin')).toHaveCount(1);const world=same.locator('.history-world'),hero=same.locator('.history-protagonist');expect((await hero.boundingBox())!.y).toBeGreaterThanOrEqual((await world.boundingBox())!.y+(await world.boundingBox())!.height-1);
 const card=paper.locator('[data-history-id="hero-opening"]');await card.scrollIntoViewIfNeeded();const body=paper.locator(':scope>.modal-body'),scroll=await body.evaluate(e=>e.scrollTop);await card.click();await expect(paper.getByRole('article',{name:'纪事详情'})).toContainText('后续的运营与人员安排仍继续推进');await shot(page,'历史详情-390x844');await paper.getByRole('button',{name:'返回时间轴',exact:true}).click();await expect(card).toBeFocused();expect(await body.evaluate(e=>e.scrollTop)).toBe(scroll);
 await paper.getByRole('navigation',{name:'纪事范围'}).getByRole('button',{name:'主角重大纪事',exact:true}).click();await expect(paper.locator('.history-world .history-node')).toHaveCount(0);await paper.getByRole('navigation',{name:'纪事范围'}).getByRole('button',{name:'全部',exact:true}).click();expect(await paper.locator('[data-time-key]').evaluateAll(es=>es.map(e=>e.getAttribute('data-time-key')))).toEqual(keys);
 await paper.getByRole('combobox',{name:'年代',exact:true}).click();const year=paper.getByRole('dialog',{name:'年代',exact:true});await expect(year).toBeVisible();await year.getByRole('option',{name:'2021年',exact:true}).click();await expect(year).toHaveCount(0);await expect(paper.getByRole('combobox',{name:'年代',exact:true})).toBeFocused();await paper.getByRole('button',{name:'史料记录 · 1',exact:true}).click();await expect(paper).toContainText('大学时期');await expect(paper).toContainText('人物陈述');expect(await storedArchives(page)).toEqual(before);verify();
});
test('人物分节、列表回焦、七字段资格与组织/事件链接，记忆各层只读',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page);let paper=await openArchive(page,'NPC');
 const person=paper.getByRole('button',{name:'查看人物：陆澄',exact:true});await person.click();const tabs=paper.getByRole('navigation',{name:'人物资料分节'});await tabs.getByRole('button',{name:'记忆与总结',exact:true}).click();await expect(tabs.getByRole('button',{name:'记忆与总结',exact:true})).toHaveAttribute('aria-current','true');await shot(page,'人物分节-390x844');await paper.getByRole('button',{name:'← 返回人物名录',exact:true}).click();await expect(person).toBeFocused();
 await person.click();await paper.getByRole('button',{name:'青禾修复学社',exact:true}).click();paper=page.getByRole('dialog',{name:'势力组织',exact:true});await expect(paper.getByRole('heading',{name:'青禾修复学社',exact:true})).toBeVisible();await paper.getByRole('navigation',{name:'组织资料分节'}).getByRole('button',{name:'当前动态',exact:true}).click();await shot(page,'组织详情-390x844');await paper.getByRole('button',{name:'独立资料核查',exact:true}).click();await expect(page.getByRole('dialog',{name:'世界事件',exact:true}).getByRole('heading',{name:'独立资料核查',exact:true})).toBeVisible();await page.keyboard.press('Escape');
 paper=await openArchive(page,'记忆');for(const label of ['即时记忆','短期记忆','中期记忆','长期记忆','人物记忆','永久正文档案']){await paper.getByRole('button',{name:label,exact:true}).click();await expect(paper.getByRole('region',{name:label,exact:true})).toBeVisible();}
 await paper.getByRole('button',{name:'中期记忆',exact:true}).click();await paper.getByRole('button',{name:'查看来源回合',exact:true}).click();const sources=paper.getByRole('region',{name:'来源回合选择',exact:true});await sources.getByRole('button',{name:'后续来源',exact:true}).click();await sources.getByRole('button',{name:'查看第 21 回合原文',exact:true}).click();await expect(paper.getByRole('region',{name:'摘要来源原文',exact:true})).toBeFocused();await shot(page,'记忆来源-390x844');await archiveFits(page);expect(await storedArchives(page)).toEqual(before);verify();
});
test('设置分类、AI/记忆未保存保护、手动保存与存储失败、短视口可达',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page),paper=await openPaperSettings(page);
 await paper.getByRole('button',{name:'渠道与密钥',exact:true}).click();await paper.getByRole('button',{name:'＋ 添加渠道',exact:true}).click();await paper.getByRole('textbox',{name:'渠道名称',exact:true}).fill('档案测试渠道');await backToList(paper);await paper.getByRole('button',{name:'返回设置',exact:true}).click();await paper.getByRole('button',{name:'记忆',exact:true}).click();let confirm=page.getByRole('dialog',{name:'AI 配置尚未保存',exact:true});await expect(confirm).toBeVisible();await page.keyboard.press('Escape');await expect(confirm).toHaveCount(0);await openChannel(paper,'档案测试渠道');await expect(paper.getByRole('textbox',{name:'渠道名称',exact:true})).toHaveValue('档案测试渠道');await backToList(paper);await paper.getByRole('button',{name:'返回设置',exact:true}).click();await paper.getByRole('button',{name:'超时与重试',exact:true}).click();await confirm.getByRole('button',{name:'放弃本次修改',exact:true}).click();
 const timeout=paper.getByRole('spinbutton',{name:'请求超时（秒）',exact:true});await timeout.fill('241');await page.setViewportSize({width:392,height:420});await timeout.click();await expect(timeout).toBeFocused();await expect(paper.getByRole('button',{name:'保存本地设置',exact:true})).toBeInViewport({ratio:1});await paper.getByRole('button',{name:'保存本地设置',exact:true}).click();await expect(paper).toContainText('本地偏好已保存');await shot(page,'设置运行短视口-392x420');
 const saved=await page.evaluate(()=>localStorage.getItem('heijin.settings.v1'));await page.evaluate(()=>{const original=Storage.prototype.setItem;(window as unknown as {restoreStorage:()=>void}).restoreStorage=()=>{Storage.prototype.setItem=original;};Storage.prototype.setItem=function(key,value){if(key==='heijin.settings.v1')throw new Error('fixture-storage-only');return original.call(this,key,value);};});await timeout.fill('242');await paper.getByRole('button',{name:'保存本地设置',exact:true}).click();await expect(paper).toContainText('本地保存失败');expect(await page.evaluate(()=>localStorage.getItem('heijin.settings.v1'))).toBe(saved);await page.evaluate(()=>(window as unknown as {restoreStorage:()=>void}).restoreStorage());await paper.getByRole('button',{name:'返回设置',exact:true}).click();await page.setViewportSize({width:390,height:844});
 await paper.getByRole('button',{name:'记忆',exact:true}).click();await page.getByRole('dialog',{name:'本地偏好尚未保存'}).getByRole('button',{name:'放弃本次修改'}).click();const toggle=paper.getByRole('checkbox').first();await toggle.click();await paper.getByRole('button',{name:'返回设置',exact:true}).click();confirm=page.getByRole('dialog',{name:'记忆设置尚未保存',exact:true});await expect(confirm).toBeVisible();await confirm.getByRole('button',{name:'放弃本次修改',exact:true}).click();
 await paper.getByRole('button',{name:'提示词管理',exact:true}).click();await expect(paper.getByRole('button',{name:'保存本地设置',exact:true})).toBeVisible();await shot(page,'提示词管理-390x844');await expect(paper).not.toContainText('校验与失败恢复');await archiveFits(page);await page.keyboard.press('Escape');await page.reload();expect(await storedArchives(page)).toEqual(before);verify();
});
for(const width of [901,1440])test(`PC ${width}px：档案与设置和未修改 main 真实像素对照`,async({browser})=>{test.skip(!process.env.E2E_PIXEL_COMPARE, '像素对照：需另外启动改动前后两个服务器，只在专门对照时设置 E2E_PIXEL_COMPARE 运行');
 test.setTimeout(120000);const contexts=[];const pages:Page[]=[];let state:unknown;
 for(const [index,port] of [5176,5271].entries()){
  const ctx=await browser.newContext({baseURL:`http://127.0.0.1:${port}`,viewport:{width,height:900},isMobile:false,hasTouch:false,deviceScaleFactor:1,reducedMotion:'reduce'});contexts.push(ctx);await ctx.addInitScript(()=>{const d=new Date();localStorage.setItem('heijin.notices.hidden-on.v1',[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'));});const page=await ctx.newPage();await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  if(!index)state=await seedMobileArchives(page);else{await page.goto('/');await page.evaluate(async state=>{const paths=['/src/services/storage/saveRepository.ts','/src/domain/drafts.ts','/src/ui/settings/model.ts'],[{SaveRepository},{createTurnDraft},{defaultSettings,settingsKey}]=await Promise.all(paths.map(p=>import(p)));const s=state as {saveId:string;revision:number};const settings=defaultSettings();for(const c of Object.values(settings.memory.summaries) as {automatic:boolean}[])c.automatic=false;localStorage.setItem(settingsKey,JSON.stringify(settings));const repo=await SaveRepository.open();repo.close();await new Promise<void>((resolve,reject)=>{const q=indexedDB.open('heijinwangchao');q.onsuccess=()=>{const db=q.result,t=db.transaction(['saves','drafts'],'readwrite');t.objectStore('saves').put(s);t.objectStore('drafts').put(createTurnDraft(s.saveId,s.revision,'mobile-paper-draft','regular','保留原有草稿输入'));t.oncomplete=()=>{db.close();resolve();};t.onabort=()=>reject(t.error);};});},state);await enterArchiveGame(page);}pages.push(page);
 }
 const measurements=[];
 for(const name of ['NPC','势力组织','地图','物品栏','经济与资产','世界事件','历史时间轴','记忆','设置']){
  const images=[];
  for(const [i,page] of pages.entries()){
   if(name==='设置')await openPaperSettings(page);else if(name==='经济与资产')await openEconomy(page);else await openArchive(page,name);
   await page.mouse.move(0,0);await page.evaluate(async()=>{await document.fonts.ready;await new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));});images.push(await page.screenshot({animations:'disabled',path:`${shots}/${i?'main':'react'}-pc-${name}-${width}.png`}));await page.keyboard.press('Escape');
  }
  measurements.push({panel:name,identical:images[0].equals(images[1])});expect(images[0].equals(images[1]),`${width}px ${name}: untouched main pixel comparison`).toBe(true);
 }
 writeFileSync(`docs/mobile-batch5/validation/pc-${width}.json`,JSON.stringify(measurements,null,2)+'\n');for(const c of contexts)await c.close();
});


test('NPC 原星标入口与私密档案：旧档缺项、休眠恢复、普通人物、刷新和零请求',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await seedMobileArchives(page,0,true);
 const before=await rosterGame(page),verify=await readonly(page);
 const paper=await openArchive(page,'NPC');
 const detail=await selectNpc(page,'许岸');
 const privateFile=detail.getByRole('region',{name:'香闺秘档',exact:true});
 const checkLegacyProfile=async()=>{
  // #420 added assDescription for both genders. An older save has no value to backfill.
  await expect(privateFile.locator('.detail dt')).toHaveText([
   '身材描述','胸部描述','臀部','小穴描述','是否处女','初次经历对象','初次经历时间','初次性经历',
  ]);
  const profile=fullPrivateProfile;
  expect(await privateFile.locator('.detail dd').allTextContents()).toEqual([
   profile.bodyDescription,profile.chestDescription,'未记录',profile.pussyDescription,'否',
   profile.firstExperienceTarget,profile.firstExperienceTime,profile.firstExperienceText,
  ]);
 };
 await checkLegacyProfile();
 await detail.getByRole('button',{name:'取消特殊身份：许岸',exact:true}).click();
 await expect(detail.getByRole('button',{name:'设为特殊人物：许岸',exact:true})).toBeEnabled();
 await expect(privateFile).toHaveCount(0);
 const ordinary=await rosterGame(page);
 expect(ordinary.state.dormantNpcProfiles!.special.profile.privateProfile).toEqual(fullPrivateProfile);
 expect(ordinary.state.memories).toEqual(before.state.memories);
 expect(ordinary.state.npc.special.memories).toEqual(before.state.npc.special.memories);
 await detail.getByRole('button',{name:'设为特殊人物：许岸',exact:true}).click();
 await checkLegacyProfile();
 const restored=await rosterGame(page);
 expect(restored.state.npc.special).toEqual({...before.state.npc.special,importancePreference:'special'});
 expect(restored.state.journal).toEqual(before.state.journal);
 expect(restored.state.revision).toBe(before.state.revision);
 await selectNpc(page,'林澄');
 await expect(paper.getByRole('region',{name:/^(香闺秘档|私密档案)$/})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await page.reload();
 await openArchive(page,'NPC');
 await selectNpc(page,'许岸');
 await checkLegacyProfile();
 expect(await rosterGame(page)).toEqual(restored);
 verify();
});

test('手机设置真实保存 AI 与记忆：无模型 POST，关闭拦截、记忆费用保护和重载',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page);await page.route('https://archives.mock.invalid/**',route=>route.request().method()==='GET'?route.fulfill({json:{data:[]}}):route.abort());const paper=await openPaperSettings(page);
 await paper.getByRole('button',{name:'渠道与密钥',exact:true}).click();await paper.getByRole('button',{name:'＋ 添加渠道',exact:true}).click();await choosePreset(paper,'OpenAI 兼容');await paper.getByRole('textbox',{name:'渠道名称',exact:true}).fill('仅供测试的渠道');await paper.getByRole('textbox',{name:'服务地址',exact:true}).fill('https://archives.mock.invalid/v1');await stageModel(paper,'正文生成','仅供测试的渠道','mock-chat');await saveAi(paper);const config=await page.evaluate(()=>JSON.parse(localStorage.getItem('heijin.ai.v1')!));expect(config.channels[0].name).toBe('仅供测试的渠道');await archiveFits(page);await shot(page,'设置AI-390x844');await paper.getByRole('button',{name:'返回设置',exact:true}).click();
 await paper.getByRole('button',{name:'记忆',exact:true}).click();const windowSize=paper.getByRole('spinbutton',{name:'即时记忆完整回合数',exact:true});await windowSize.fill('9');await expect(paper.getByRole('button',{name:/^立即总结/}).first()).toBeDisabled();await paper.getByRole('button',{name:'关闭资料界面',exact:true}).click();const confirm=page.getByRole('dialog',{name:'记忆设置尚未保存',exact:true});await expect(confirm).toBeVisible();await confirm.getByRole('button',{name:'继续编辑',exact:true}).click();await expect(windowSize).toHaveValue('9');await paper.getByRole('button',{name:'保存记忆设置',exact:true}).click();await expect(paper).toContainText('记忆设置已保存');const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('heijin.settings.v1')!).memory);expect(saved.immediateWindowSize).toBe(9);expect(Object.values(saved.summaries).every(v=>!(v as {automatic:boolean}).automatic)).toBe(true);await shot(page,'设置记忆-390x844');await page.keyboard.press('Escape');await page.reload();const reopened=await openPaperSettings(page);await reopened.getByRole('button',{name:'记忆',exact:true}).click();await expect(reopened.getByRole('spinbutton',{name:'即时记忆完整回合数',exact:true})).toHaveValue('9');expect(await storedArchives(page)).toEqual(before);verify();
});

test('手机提示词管理：四开关手动保存、跨分类、刷新及迟到预览隔离',async({page})=>{
 test.setTimeout(60000);await page.route('**/src/prompts/preview.ts',async route=>{const response=await route.fetch(),source=await response.text();expect(source).toContain('async function buildStagePreviews(');await route.fulfill({response,body:source.replace('async function buildStagePreviews(','async function buildStagePreviewsForUi5(')+'\nexport async function buildStagePreviews(...args) { if (!args[0].domains) return buildStagePreviewsForUi5(...args); if (window.__ui5Hold) await new Promise(resolve => window.previewGates.push(resolve)); try { return await buildStagePreviewsForUi5(...args); } finally { window.__ui5Builds = (window.__ui5Builds || 0) + 1; } }'});});await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page),paper=await openPaperSettings(page);await paper.getByRole('button',{name:'提示词管理',exact:true}).click();await paper.getByRole('button',{name:'模块库',exact:true}).click();await paper.getByRole('group',{name:'提示词分类'}).getByRole('button',{name:/^写作设定/}).click();
 const rows=paper.locator('[data-prompt-id]').filter({has:page.locator('input[type=checkbox]')});await expect(rows).toHaveCount(4);const old=await page.evaluate(()=>localStorage.getItem('heijin.settings.v1'));for(const row of await rows.all())await row.getByRole('checkbox').uncheck();expect(await page.evaluate(()=>localStorage.getItem('heijin.settings.v1'))).toBe(old);await expect(paper.getByRole('button',{name:'保存本地设置',exact:true})).toBeVisible();await paper.getByRole('button',{name:'保存本地设置',exact:true}).click();await expect(paper).toContainText('本地偏好已保存');
 await paper.getByRole('button',{name:'返回设置',exact:true}).click();await paper.getByRole('button',{name:'提示词开关',exact:true}).click();for(const name of ['防抢话 NoControl','自然文风修复','行动选项','真实世界模式'])await expect(paper.getByRole('checkbox',{name,exact:true})).not.toBeChecked();await paper.getByRole('button',{name:'返回设置',exact:true}).click();await paper.getByRole('button',{name:'提示词管理',exact:true}).click();
 await paper.getByRole('button',{name:/高级/}).click();
 const advanced=paper.getByRole('region',{name:'高级',exact:true});
 const assemble=advanced.getByRole('button',{name:'生成四阶段组装预览（不联网）',exact:true});
 await advanced.getByRole('combobox',{name:'预览存档',exact:true}).selectOption('save-a');
 await advanced.getByRole('combobox',{name:'回合模式',exact:true}).selectOption('opening');
 await assemble.click();
 await expect(advanced.getByRole('region',{name:'发送顺序'})).toContainText('已按此配置组装预览，尚未发送。');
 await expect(advanced.locator('[data-module-id="stages.opening.story"]')).toBeVisible();
 // Advanced previews pass their selected domains; the default live save preview runs independently.
 await page.evaluate(()=>{const target=window as unknown as {__ui5Hold:boolean;releasePreview:()=>void;previewGates:Array<()=>void>};target.__ui5Hold=true;target.previewGates=[];target.releasePreview=()=>{target.__ui5Hold=false;for(const release of target.previewGates)release();};});
 await assemble.click();
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {previewGates:Array<()=>void>}).previewGates.length)).toBe(1);
 await paper.getByRole('button',{name:'返回设置',exact:true}).click();
 await paper.getByRole('button',{name:'提示词管理',exact:true}).click();
 const live=paper.getByRole('region',{name:'完整组装',exact:true});
 const currentStory=live.locator('[data-prompt-sources~="stages.regular.story"]');
 const staleStory=live.locator('[data-prompt-sources~="stages.opening.story"]');
 // The save already has a regular-turn draft. Finish its actual preview before releasing the old opening preview.
 await expect(currentStory).toBeVisible();
 await page.evaluate(()=>(window as unknown as {releasePreview:()=>void}).releasePreview());
 await expect.poll(()=>page.evaluate(()=>(window as unknown as {__ui5Builds:number}).__ui5Builds)).toBe(2);
 await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
 await expect(currentStory).toBeVisible();
 await expect(staleStory).toHaveCount(0);
 await paper.getByRole('button',{name:'模块库',exact:true}).click();await paper.getByRole('group',{name:'提示词分类'}).getByRole('button',{name:/^写作设定/}).click();for(const row of await rows.all())await expect(row.getByRole('checkbox')).not.toBeChecked();await page.reload();const next=await openPaperSettings(page);await next.getByRole('button',{name:'提示词开关',exact:true}).click();for(const name of ['防抢话 NoControl','自然文风修复','行动选项','真实世界模式'])await expect(next.getByRole('checkbox',{name,exact:true})).not.toBeChecked();expect(await storedArchives(page)).toEqual(before);verify();
});

test('设计稿参考截图：五个档案面板，演示数据不进入正式界面',async({page})=>{
 await page.setViewportSize({width:390,height:844});for(const [panel,hash] of [['地图','map'],['经济','eco'],['历史','hist'],['物品','inv'],['设置','set']]){await page.goto(`/docs/mobile-batch3/reference/heijin-mobile-panels.html#p=${hash}`);await expect(page.locator('#ps')).toBeVisible();await page.screenshot({animations:'disabled',path:`${shots}/design-${panel}-390x844.png`});}
});

test('原生内层手势、遮罩、Esc 与 settings 跨尺寸编辑保留',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page);const paper=await openArchive(page,'物品栏'),tile=paper.locator('[data-item-id="ui5-coat"]');await tile.tap();const sub=paper.getByRole('dialog',{name:'日常棉布外套',exact:true});await expect(sub).toBeVisible();const cdp=await page.context().newCDPSession(page),grab=sub.locator('.mobile-sheet-grab');const box=(await grab.boundingBox())!,x=box.x+box.width/2,y=box.y+box.height/2;
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});for(let i=1;i<=6;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+140*i/6}]});await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve())));}await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await expect(sub).toHaveCount(0);await expect(paper).toBeVisible();await expect(tile).toBeFocused();
 // A mixed CDP-drag/Playwright-tap sequence emitted touch events but no browser click.
 // Reopen with the real keyboard, then verify a real touch on the native backdrop.
 await tile.press('Enter');await expect(sub).toBeVisible();const top=(await sub.boundingBox())!.y;await page.touchscreen.tap(4,top/2);await expect(sub).toHaveCount(0);await expect(paper).toBeVisible();await page.keyboard.press('Escape');await cdp.detach();
 const settings=await openPaperSettings(page);await settings.getByRole('button',{name:'渠道与密钥',exact:true}).click();await settings.getByRole('button',{name:'＋ 添加渠道',exact:true}).click();await settings.getByRole('textbox',{name:'渠道名称',exact:true}).fill('跨尺寸编辑保留');await page.setViewportSize({width:901,height:900});await expect(settings.getByRole('textbox',{name:'渠道名称',exact:true})).toHaveValue('跨尺寸编辑保留');await page.setViewportSize({width:392,height:420});await expect(settings.getByRole('textbox',{name:'渠道名称',exact:true})).toHaveValue('跨尺寸编辑保留');await settings.getByRole('button',{name:'关闭资料界面',exact:true}).click();const confirm=page.getByRole('dialog',{name:'AI 配置尚未保存',exact:true});await expect(confirm).toBeVisible();await page.setViewportSize({width:1440,height:900});await expect(confirm).toBeVisible();await page.setViewportSize({width:390,height:844});await page.keyboard.press('Escape');await expect(confirm).toHaveCount(0);await expect(settings).toBeVisible();await expect(settings.getByRole('textbox',{name:'渠道名称',exact:true})).toHaveValue('跨尺寸编辑保留');await archiveFits(page);expect(await storedArchives(page)).toEqual(before);verify();
});

test('900/901 像素切换时设置正文首帧不裁切渠道表单', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 901, height: 900 });
  await seedMobileArchives(page);
  const storedBefore = await storedArchives(page), verify = await readonly(page);
  const settings = await openPaperSettings(page);
  await expect(settings).toHaveClass(/\bsettings-paper\b/);
  await settings.getByRole('button', { name: '渠道与密钥', exact: true }).click();
  await settings.getByRole('button', { name: '＋ 添加渠道', exact: true }).click();
  const name = settings.getByRole('textbox', { name: '渠道名称', exact: true });
  await name.fill('900 像素边界编辑');

  const sampleKey = 'e2eSettingsEntryWidth';
  await page.evaluate(key => {
    function sample(event: AnimationEvent) {
      const content = event.target;
      if (event.animationName !== 'paper-push' || !(content instanceof HTMLElement) ||
        !content.matches('.settings-mobile-paper .settings-content')) return;
      const body = content.closest('.modal-body')!;
      const animation = content.getAnimations().find(value =>
        value instanceof CSSAnimation && value.animationName === event.animationName);
      if (!animation) return;
      document.removeEventListener('animationstart', sample, true);
      const time = animation.currentTime;
      // Sample the actual CSS animation at its widest frame, even on a busy worker.
      animation.currentTime = 0;
      const { left, right } = body.getBoundingClientRect();
      const controls = [...content.querySelectorAll('button, input, select, textarea')]
        .filter(control => control.getClientRects().length && getComputedStyle(control).visibility === 'visible');
      const clipped = controls.filter(control => {
        const bounds = control.getBoundingClientRect();
        return bounds.left < left - 1 || bounds.right > right + 1;
      }).map(control => control.getAttribute('aria-label') || control.className || control.tagName);
      Reflect.set(window, key, { viewport: innerWidth, clientWidth: body.clientWidth, scrollWidth: body.scrollWidth, clipped });
      animation.currentTime = time;
    }
    document.addEventListener('animationstart', sample, true);
  }, sampleKey);

  await page.setViewportSize({ width: 900, height: 900 });
  await expect(settings).toHaveClass(/\bsettings-mobile-paper\b/);
  await expect(name).toHaveValue('900 像素边界编辑');
  const sample = () => page.evaluate(key => Reflect.get(window, key) as
    { viewport: number; clientWidth: number; scrollWidth: number; clipped: string[] } | undefined, sampleKey);
  await expect.poll(sample).toMatchObject({ viewport: 900 });
  const firstFrame = (await sample())!;
  expect(firstFrame.scrollWidth, JSON.stringify(firstFrame)).toBeLessThanOrEqual(firstFrame.clientWidth + 1);
  expect(firstFrame.clipped).toEqual([]);
  await name.fill('手机端继续编辑');
  await expect(settings.getByRole('button', { name: '保存 AI 配置', exact: true })).toBeVisible();
  await archiveFits(page);
  await page.setViewportSize({ width: 901, height: 900 });
  await expect(settings).toHaveClass(/\bsettings-paper\b/);
  await expect(name).toHaveValue('手机端继续编辑');
  expect(await storedArchives(page)).toEqual(storedBefore);
  verify();
});

test('世界家族并行、退役成果、计划、历史及参与者地点真实 ID 导航',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page);let paper=await openArchive(page,'世界事件');await paper.getByRole('button',{name:'查看主事件：临江旧城档案修复工程',exact:true}).click();const running=paper.getByRole('region',{name:'正在进行的阶段',exact:true});await expect(running.getByRole('button')).toHaveCount(3);await expect(paper).toContainText('（预计）');await paper.getByRole('button',{name:/已退役的纸本修复阶段/}).click();const stage=paper.getByRole('article',{name:'阶段档案',exact:true});await expect(stage).toContainText('退役保留档案');for(const text of ['已核实事实','转述（未核实）','推测'])await expect(stage).toContainText(text);await stage.getByText('阅读完整阶段经过',{exact:true}).click();await expect(stage).toContainText('完整阶段经过终点');await shot(page,'世界退役阶段-390x844');
 await stage.getByRole('button',{name:'陆澄',exact:true}).click();await expect(page.getByRole('dialog',{name:'NPC',exact:true}).getByRole('heading',{name:'陆澄',exact:true})).toBeVisible();await page.keyboard.press('Escape');paper=await openArchive(page,'世界事件');await paper.getByRole('button',{name:'查看主事件：临江旧城档案修复工程',exact:true}).click();await paper.getByRole('article',{name:'事件档案',exact:true}).getByRole('button',{name:'街角阅览室',exact:true}).click();await expect(page.getByRole('dialog',{name:'地图',exact:true}).getByRole('heading',{name:'街角阅览室',exact:true})).toBeVisible();await page.keyboard.press('Escape');
 paper=await openArchive(page,'世界事件');await paper.getByText('其他事件家族资料',{exact:false}).first().click();await paper.getByRole('button',{name:/已结案但仍有跟进阶段的工程/}).click();await expect(paper).toContainText('结案家族的独立跟进');await paper.getByRole('button',{name:'前往历史时间轴',exact:true}).click();await expect(page.getByRole('dialog',{name:'历史时间轴',exact:true})).toContainText('临江档案修复正式结案');expect(await storedArchives(page)).toEqual(before);verify();
});


test('同刻纪事与史料分页保持、详情回到原页',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page,24);const before=await storedArchives(page),verify=await readonly(page),paper=await openArchive(page,'历史时间轴');
 const group=paper.locator('.history-slot:has([data-history-id="hero-opening"])'),pages=group.getByLabel('世界重大纪事同组分页',{exact:true});await expect(pages).toContainText('共7条');await pages.getByRole('button',{name:'同组下一页',exact:true}).click();await expect(pages).toContainText('2/3');const selected=group.locator('.history-world [data-history-id]').first(),id=await selected.getAttribute('data-history-id');await selected.click();await paper.getByRole('button',{name:'返回时间轴',exact:true}).click();await expect(pages).toContainText('2/3');await expect(paper.locator(`[data-history-id="${id}"]`)).toBeFocused();await paper.getByRole('button',{name:'史料记录 · 25',exact:true}).click();const records=paper.getByRole('region',{name:'史料记录',exact:true});await expect(records.locator('article')).toHaveCount(20);await records.getByRole('button',{name:'下一页',exact:true}).click();await expect(records.locator('article')).toHaveCount(5);await page.keyboard.press('Escape');expect(await storedArchives(page)).toEqual(before);verify();
});

test('封面打开设置的软键盘可视区：输入、保存与关闭可达',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.goto('/');let posts=0;page.on('request',r=>{if(r.method()==='POST')posts++;});await page.getByRole('button',{name:'设置',exact:true}).click();const settings=page.getByRole('dialog',{name:'设置',exact:true});await settings.getByRole('button',{name:'超时与重试',exact:true}).click();await page.evaluate(()=>{Object.defineProperty(window.visualViewport!,'height',{configurable:true,value:420});window.visualViewport!.dispatchEvent(new Event('resize'));});
 const input=settings.getByRole('spinbutton',{name:'请求超时（秒）',exact:true});await input.click();await input.fill('242');await expect(settings.getByRole('button',{name:'保存本地设置',exact:true})).toBeInViewport({ratio:1});const box=(await settings.boundingBox())!;expect(box.y+box.height).toBeLessThanOrEqual(421);await expect(settings.getByRole('button',{name:'关闭资料界面',exact:true})).toBeInViewport({ratio:1});await settings.getByRole('button',{name:'保存本地设置',exact:true}).click();await expect(settings).toContainText('本地偏好已保存');await shot(page,'封面设置键盘可视区-390x844');await settings.getByRole('button',{name:'关闭资料界面',exact:true}).click();await expect(settings).toHaveCount(0);expect(posts).toBe(0);
});

test('地图跨档案新目标覆盖旧层级：保留普通重开、搜索、定位与只读',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page);
 let paper=await openArchive(page,'地图');
 await paper.getByRole('navigation',{name:'地图层级',exact:true}).getByRole('button',{name:'全部地点',exact:true}).click();
 await paper.locator('.map-zones [data-location-id="map-overseas"]').click();await paper.locator('.map-zones [data-location-id="map-abroad"]').click();await paper.locator('.map-zones [data-location-id="map-cross-city"]').click();
 await expect(paper.locator('.mobile-map-box h4')).toHaveText('国外的工作地点');await page.keyboard.press('Escape');
 paper=await openArchive(page,'地图');await expect(paper.locator('.mobile-map-box h4')).toHaveText('国外的工作地点');await expect(paper.locator('.map-zones [data-location-id="map-cross-city"]')).toHaveAttribute('aria-pressed','true');
 await paper.getByLabel('搜索地点',{exact:true}).fill('旧宿舍');await page.keyboard.press('Escape');
 paper=await openArchive(page,'世界事件');await paper.getByRole('button',{name:'查看主事件：临江旧城档案修复工程',exact:true}).click();await paper.getByRole('article',{name:'事件档案',exact:true}).getByRole('button',{name:'街角阅览室',exact:true}).click();
 paper=page.getByRole('dialog',{name:'地图',exact:true});await expect(paper.locator('.place-card h3')).toHaveText('街角阅览室');await expect(paper.getByLabel('搜索地点',{exact:true})).toHaveValue('');
 await expect(paper.locator('.map-breadcrumb [aria-current="location"]')).toHaveText('旧厂房街区');await expect(paper.locator('.mobile-map-box h4')).toHaveText('旧厂房街区');await expect(paper.locator('.map-zones [data-location-id]')).toHaveCount(1);await expect(paper.locator('.map-zones [data-location-id="map-cafe"]')).toHaveAttribute('aria-pressed','true');
 await page.keyboard.press('Escape');paper=await openArchive(page,'地图');await expect(paper.locator('.mobile-map-box h4')).toHaveText('旧厂房街区');
 await paper.getByLabel('搜索地点',{exact:true}).fill('跨城关联');
 await paper.getByRole('region',{name:'地点搜索结果',exact:true})
  .getByRole('button',{name:'跨城关联的旧地点 海外地点档案 › 国外的工作地点',exact:true}).click();
 await expect(paper.locator('.mobile-map-box h4')).toHaveText('国外的工作地点');
 await expect(paper.locator('.map-zones [data-location-id="map-cross-city"]')).toHaveAttribute('aria-pressed','true');
 await paper.getByRole('button',{name:'定位到我',exact:true}).click();await expect(paper.locator('.mobile-map-box h4')).toHaveText('旧厂房街区');await expect(paper.locator('.map-zones [data-location-id="map-cafe"]')).toHaveAttribute('aria-pressed','true');await archiveFits(page);await shot(page,'地图跨档案定位-390x844');expect(await storedArchives(page)).toEqual(before);verify();
});

test('地图同一挂载目标变更仅消费一次：无效目标、失效节点及异常父级安全',async({page})=>{
 await page.setViewportSize({width:390,height:844});await seedMobileArchives(page);const before=await storedArchives(page),verify=await readonly(page);
 await page.evaluate(async()=>{
  const paths=['/node_modules/.vite/deps/react.js','/node_modules/.vite/deps/react-dom_client.js','/src/ui/Dialog.tsx','/src/ui/panels/MapPanel.tsx','/src/ui/panels/playerView.ts','/src/tests/fixtures/mobileArchives.ts'];
  const [ReactModule,ClientModule,{Dialog},{MapPanel},{playerView},{mobileArchivesState}]=await Promise.all(paths.map(p=>import(p)));
  const React=ReactModule.default??ReactModule,createRoot=ClientModule.createRoot??ClientModule.default.createRoot,view=playerView(mobileArchivesState(80));
  const host=document.createElement('div');document.querySelector('.app-shell')!.append(host);const root=createRoot(host,{identifierPrefix:'map-navigation-'});
  let initialId='map-cross-city';const render=()=>root.render(React.createElement(Dialog,{title:'地图同步回归',className:'mobile-archive',mobileVariant:'sheet',sheetFull:true,onClose:()=>root.unmount()},React.createElement(MapPanel,{view,mobile:true,initialId,onNpc:()=>{},onEvent:()=>{}})));
  Object.assign(window,{mapNavigationTarget:(id:string)=>{initialId=id;render();},mapNavigationRefresh:()=>render(),mapNavigationRemove:()=>{view.locations=view.locations.filter((p:{id:string})=>p.id!=='map-extra-0070');render();},mapNavigationOrphan:()=>{view.locations=[...view.locations,{id:'orphan',name:'孤立地点',parentId:'missing'}];initialId='orphan';render();}});render();
 });
 const paper=page.getByRole('dialog',{name:'地图同步回归',exact:true});await expect(paper.locator('.mobile-map-box h4')).toHaveText('国外的工作地点');
 await page.evaluate(()=>Reflect.get(window,'mapNavigationTarget')('map-extra-0070'));await expect(paper.locator('.mobile-map-box h4')).toHaveText('沿江资料区');await expect(paper.locator('.map-zones [data-location-id="map-extra-0070"]')).toHaveAttribute('aria-pressed','true');await expect(paper.locator('.place-card h3')).toHaveText('地点档案70');
 await paper.getByRole('navigation',{name:'地图层级',exact:true}).getByRole('button',{name:'全部地点',exact:true}).click();await page.evaluate(()=>Reflect.get(window,'mapNavigationRefresh')());await expect(paper.locator('.mobile-map-box h4')).toHaveText('全部已记录地点');
 await paper.getByLabel('搜索地点',{exact:true}).fill('旧宿舍');await page.evaluate(()=>Reflect.get(window,'mapNavigationRefresh')());await expect(paper.getByLabel('搜索地点',{exact:true})).toHaveValue('旧宿舍');await paper.getByRole('region',{name:'地点搜索结果'}).getByRole('button').click();await expect(paper.locator('.mobile-map-box h4')).toHaveText('阅览街');
 await page.evaluate(()=>Reflect.get(window,'mapNavigationTarget')('not-recorded'));await expect(paper.locator('.place-card h3')).toHaveText('旧宿舍');await expect(paper.locator('.mobile-map-box h4')).toHaveText('阅览街');
 await page.evaluate(()=>Reflect.get(window,'mapNavigationTarget')('map-extra-0070'));await expect(paper.locator('.map-zones [data-location-id="map-extra-0070"]')).toHaveAttribute('aria-pressed','true');await page.evaluate(()=>Reflect.get(window,'mapNavigationRemove')());await expect(paper.locator('.place-card h3')).toHaveText('街角阅览室');await expect(paper.locator('.mobile-map-box h4')).toHaveText('旧厂房街区');
 await page.evaluate(()=>Reflect.get(window,'mapNavigationOrphan')());await expect(paper.locator('.mobile-map-box h4')).toHaveText('全部已记录地点');await expect(paper.locator('.map-zones [data-location-id="orphan"]')).toHaveAttribute('aria-pressed','true');await expect(paper).toContainText('上级地点记录缺失');await expect(paper.locator('.place-card h3')).toHaveText('孤立地点');await page.keyboard.press('Escape');expect(await storedArchives(page)).toEqual(before);verify();
});
