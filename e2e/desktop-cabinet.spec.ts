import type { Locator } from '@playwright/test';
import { test, expect } from './helpers/test';
import { seedRoster, openNpcRoster, selectNpc, rosterGame } from './helpers/npcRoster';
test('纸柜非模态焦点、dock切换、关联旧容器、Esc和浏览不写状态',async({page},info)=>{
 if(info.project.name==='mobile') await page.setViewportSize({width:390,height:844});
 await seedRoster(page);let requests=0;await page.route('https://**/*',async r=>{requests++;await r.abort();});
 const before=await rosterGame(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 const dialog=await openNpcRoster(page);
 if(info.project.name==='mobile'){
  await expect(dialog).toHaveJSProperty('tagName','DIALOG');await selectNpc(page,'许岸');
  await page.screenshot({path:'docs/desktop-npc-cabinet/screenshots/react-mobile.png'});
  await dialog.getByRole('button',{name:'记忆与总结',exact:true}).click();
  await checkLanding(dialog, '记忆与总结');
  expect(requests).toBe(0);expect(errors).toEqual([]);
  await page.keyboard.press('Escape');expect(await rosterGame(page)).toEqual(before);return;
 }
 await expect(dialog).toHaveAttribute('aria-modal','false');await expect(dialog).toBeFocused();
 await expect(page.locator('.story-column')).toHaveAttribute('inert');
 await expect(page.getByRole('button',{name:'NPC',exact:true})).toHaveAttribute('aria-current','true');
 await page.setViewportSize({width:1440,height:900});await page.screenshot({path:'docs/desktop-npc-cabinet/screenshots/react-list.png'});
 await selectNpc(page,'许岸');await expect(dialog.getByRole('heading',{name:'许岸',exact:true})).toBeFocused();
 for(const size of [{width:1440,height:900},{width:1280,height:800},{width:1100,height:800}]){
  await page.setViewportSize(size);await page.screenshot({path:`docs/desktop-npc-cabinet/screenshots/react-${size.width}.png`});
  const rect=(await dialog.boundingBox())!;expect(rect.x).toBeGreaterThan(200);expect(rect.y).toBe(76);expect(rect.x+rect.width).toBeLessThan(size.width-60);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 const input=page.getByLabel('你的行动',{exact:true});await dialog.press('1');await dialog.press('Control+Enter');await expect(input).toHaveValue('');
 await dialog.getByRole('button',{name:'记忆与总结',exact:true}).click();await expect(dialog.getByRole('button',{name:'记忆与总结',exact:true})).toHaveAttribute('aria-current','true');
 await checkLanding(dialog, '记忆与总结');
 await page.getByRole('button',{name:'NPC',exact:true}).focus();await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(page.getByRole('button',{name:'NPC',exact:true})).toBeFocused();
 await openNpcRoster(page);await dialog.getByRole('button',{name:'关闭资料界面',exact:true}).click();await expect(dialog).toHaveCount(0);await expect(page.getByRole('button',{name:'NPC',exact:true})).toBeFocused();
 await openNpcRoster(page);await page.keyboard.press('Escape');await expect(page.getByRole('button',{name:'NPC',exact:true})).toBeFocused();
 await openNpcRoster(page);await page.getByRole('button',{name:'NPC',exact:true}).click();await expect(dialog).toHaveCount(0);
 for(const name of ['势力组织','地图','物品栏','世界事件','历史时间轴','记忆']){
  await openNpcRoster(page);await page.getByRole('button',{name,exact:true}).click();
  await expect(page.getByRole('dialog',{name,exact:true})).toHaveJSProperty('tagName','SECTION');await page.keyboard.press('Escape');
 }
 expect(await rosterGame(page)).toEqual(before);expect(requests).toBe(0);expect(errors).toEqual([]);
});

test('大量NPC长姓名长描述：独立滚动、筛选、分页与完整字段',async({page},info)=>{
 test.skip(info.project.name!=='desktop','桌面专属布局；手机由原NPC回归覆盖');
 await seedRoster(page);
 await page.evaluate(async()=>{const p='/src/services/storage/saveRepository.ts',{SaveRepository}=await import(p),r=await SaveRepository.open();const state=await r.load('save-a');r.close();
  state.npc.special.name='许岸与工作室的长期记录者'.repeat(10);
  for(let i=0;i<125;i++){const id=`stress-${i}`;state.npc[id]={...structuredClone(state.npc.person),id,identityKey:id,name:`名录测试${i}`,aliases:[]};}
  await new Promise<void>((resolve,reject)=>{const q=indexedDB.open('heijinwangchao');q.onsuccess=()=>{const db=q.result,t=db.transaction('saves','readwrite');t.objectStore('saves').put(state);t.oncomplete=()=>{db.close();resolve();};t.onabort=()=>reject(t.error);};});
 });await page.reload();const before=await rosterGame(page);const dialog=await openNpcRoster(page);
 await dialog.getByRole('button',{name:'下一页人物'}).click();await expect(dialog).toContainText('第 2 页');
 await dialog.getByLabel('搜索人物',{exact:true}).fill('许岸');await dialog.getByRole('button',{name:/查看人物：许岸/}).click();
 const detail=dialog.getByRole('region',{name:'人物详情',exact:true});await expect(detail.locator('.npc-detail-heading')).toHaveAttribute('data-long-heading','true');await expect(detail.getByRole('heading',{level:3})).toContainText('许岸与工作室的长期记录者'.repeat(10));
 for(const width of [1440,1280,1100]){await page.setViewportSize({width,height:800});await detail.evaluate(el=>{el.scrollTop=el.scrollHeight;});await page.screenshot({path:`docs/desktop-npc-cabinet/screenshots/stress-${width}.png`});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
 expect(await detail.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
 await page.emulateMedia({reducedMotion:'reduce'});await expect(dialog).toHaveCSS('animation-name','none');
 expect(await rosterGame(page)).toEqual(before);
});

test('NPC与关联组织往返保留目标定位，手机组织仍为原生模态',async({page},info)=>{
 await seedRoster(page);await page.evaluate(async()=>{
  const paths=['/src/services/storage/saveRepository.ts','/src/tests/fixtures/organizations.ts'];const [{SaveRepository},{organizationState}]=await Promise.all(paths.map(p=>import(p)));const r=await SaveRepository.open(),s=await r.load('save-a');r.close();s.organizations=organizationState().organizations;
  await new Promise<void>(resolve=>{const q=indexedDB.open('heijinwangchao');q.onsuccess=()=>{const db=q.result,t=db.transaction('saves','readwrite');t.objectStore('saves').put(s);t.oncomplete=()=>{db.close();resolve();};};});
 });await page.reload();const before=await rosterGame(page);let dialog=await openNpcRoster(page);await selectNpc(page,'林澄');
 await dialog.getByRole('button',{name:'澄川工贸',exact:true}).click();const org=page.getByRole('dialog',{name:'势力组织',exact:true});await expect(org).toHaveJSProperty('tagName',info.project.name==='desktop'?'SECTION':'DIALOG');await expect(org.getByRole('heading',{name:'澄川工贸',exact:true})).toBeVisible();
 await org.getByRole('button',{name:'林澄',exact:true}).click();dialog=page.getByRole('dialog',{name:'NPC',exact:true});await expect(dialog.getByRole('heading',{name:'林澄',exact:true})).toBeVisible();
 if(info.project.name==='desktop'){
  await dialog.locator('button,input,select,summary').last().focus();let dock=false;for(let i=0;i<20;i++){await page.keyboard.press('Tab');dock=await page.evaluate(()=>Boolean(document.activeElement?.closest('.world-sidebar')));if(dock)break;}expect(dock).toBe(true);
 }
 expect(await rosterGame(page)).toEqual(before);
});

async function checkLanding(dialog: Locator, name: string, label = name) {
  const nav = dialog.getByRole('navigation', { name: '人物资料分节' });
  const button = nav.getByRole('button', { name, exact: true });
  // 点击会立即高亮。只有到达目标（或触底）且连续三帧位置不变，才检查最终高亮。
  await expect.poll(() => button.evaluate(async el => {
    const detail = el.closest<HTMLElement>('.npc-detail')!;
    const mobile = detail.querySelector<HTMLElement>('.paper-section-nav');
    const pane = mobile ? detail.closest('.modal-body')! : detail;
    const head = mobile ?? detail.querySelector<HTMLElement>('.npc-detail-heading')!;
    const target = document.getElementById(el.getAttribute('aria-controls')!)!;
    const top = pane.scrollTop;
    for (let frame = 0; frame < 3; frame++) {
      await new Promise<number>(requestAnimationFrame);
      if (pane.scrollTop !== top) return false;
    }
    const boundary = mobile ? pane.getBoundingClientRect().top + mobile.offsetHeight + 8 :
      (head.getAttribute('data-long-heading') === 'true' ? pane.getBoundingClientRect().top : head.getBoundingClientRect().bottom) + 12;
    const gap = target.getBoundingClientRect().top - boundary;
    const remaining = pane.scrollHeight - pane.clientHeight - top;
    const landed = Math.abs(gap) < 1 || (remaining <= 1 && gap >= 0 && target.getBoundingClientRect().top < pane.getBoundingClientRect().bottom);
    if (landed) console.info('NPC分节', JSON.stringify({ top, gap, remaining, boundary, name: el.textContent, current: head.querySelector('[aria-current]')?.textContent }));
    return landed;
  })).toBe(true);
  await expect(nav.locator('[aria-current="true"]')).toHaveText([name]);
  await dialog.page().screenshot({path: test.info().outputPath(label + '.png')});
  await expect(button).toHaveAttribute('aria-current', 'true');
}

test('人物分节：桌面滚动中改选与临界回滚，双端切换人物与减弱动效', async ({page}, info) => {
  await seedRoster(page);
  const before = await rosterGame(page);
  const dialog = await openNpcRoster(page);
  const detail = await selectNpc(page, '许岸');
  const tabs = detail.getByRole('navigation', {name:'人物资料分节'});
  const click = (name: string) => tabs.getByRole('button', {name, exact:true}).click();
  const current = tabs.locator('[aria-current="true"]');
  if (info.project.name === 'desktop') {
    const head = detail.locator('.npc-detail-heading');
    await page.setViewportSize({width:1100,height:800});
    await expect(head).toHaveAttribute('data-long-heading', 'true');
    await fractionalLanding(detail, .25, '长标题');
    await detail.evaluate(el => { el.scrollTop = 0; });
    await page.setViewportSize({width:1440,height:1000});
    await expect(head).toHaveAttribute('data-long-heading', 'false');
    await click('记忆与总结');
    await page.waitForFunction(() => document.querySelector('.npc-detail')!.scrollTop > 0);
    const interrupted = await tabs.getByRole('button',{name:'联系与地点'}).evaluate(el => {
      const pane = el.closest('.npc-detail')!;
      const moving = pane.scrollTop > 0 && pane.querySelector('[data-npc-section="memory"]')!.getBoundingClientRect().top > pane.getBoundingClientRect().bottom;
      (el as HTMLButtonElement).click();
      return moving;
    });
    expect(interrupted).toBe(true);
    await checkLanding(dialog, '联系与地点');
    await click('特殊人物资料');
    await checkLanding(dialog, '特殊人物资料');
    await click('已知信息');
    await checkLanding(dialog, '已知信息');
    await fractionalLanding(detail, .25, '吸顶标题');
    await detail.evaluate(el => { el.scrollTop -= 1; });
    await expect(current).toHaveText(['已知信息']);
    await detail.hover();
    await page.mouse.wheel(0, -4000);
    await expect(current).toHaveText(['人物档案']);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await selectNpc(page, '林澄');
  await expect(current).toHaveText(['人物档案']);
  await selectNpc(page, '许岸');
  if (info.project.name === 'desktop') {
    await fractionalLanding(detail, 0, '整数落点');
    await click('人物档案');
    await checkLanding(dialog, '人物档案');
    await page.setViewportSize({width:1440,height:1350});
    await expect(detail.locator('.npc-detail-heading')).toHaveAttribute('data-long-heading', 'false');
  }
  await click('记忆与总结');
  await checkLanding(dialog, '记忆与总结');
  if (info.project.name === 'desktop') {
    expect(await detail.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBe(0);
  }
  expect(await rosterGame(page)).toEqual(before);
});

async function fractionalLanding(detail: Locator, fraction: number, label: string) {
  // 只改变前一节不足 1px 的留白，使落点的小数部分不依赖执行器字体。
  const destination = await detail.evaluate((pane, fraction) => {
    const head = pane.querySelector<HTMLElement>('.npc-detail-heading')!;
    const known = pane.querySelector<HTMLElement>('[data-npc-section="known"]')!;
    const memory = pane.querySelector('[data-npc-section="memory"]')!;
    const line = (head.dataset.longHeading === 'true' ? pane.getBoundingClientRect().top : head.getBoundingClientRect().bottom) + 12;
    const y = pane.scrollTop + memory.getBoundingClientRect().top - line;
    known.style.paddingBottom = (parseFloat(getComputedStyle(known).paddingBottom) + (fraction - y % 1 + 1) % 1) + 'px';
    return pane.scrollTop + memory.getBoundingClientRect().top - line;
  }, fraction);
  expect(destination % 1).toBeCloseTo(fraction);
  await detail.getByRole('button', { name:'记忆与总结', exact:true }).click();
  await checkLanding(detail, '记忆与总结', label);
  expect(await detail.evaluate(el => el.scrollTop)).toBe(Math.ceil(destination));
}
