from pathlib import Path


def insert(path, before, after):
    file = Path(path)
    text = file.read_text()
    if text.count(before) != 1:
        raise ValueError(f"Probe location is not unique: {path}: {before}")
    file.write_text(text.replace(before, after, 1))


def append(path, source):
    with Path(path).open('a') as file:
        file.write(source)


append('src/workflows/memorySummaryQueue.ts', r'''

const auditMemory = (event, details = {}) => console.log('AUDIT_MEMORY_BROWSER ' + JSON.stringify({
  event, sim: Date.now(), perf: performance.now(), ...details,
}));
let auditQueueId = 0;
const auditEnqueue = MemorySummaryQueue.prototype.enqueue;
MemorySummaryQueue.prototype.enqueue = function (key, work) {
  if (!this.auditQueueId) {
    this.auditQueueId = ++auditQueueId;
    const load = this.options.load;
    this.options.load = async () => {
      const current = await load();
      auditMemory('load-resolved', { id: this.auditQueueId, turn: current.state.turnNumber, busy: current.busy });
      return current;
    };
  }
  const id = this.auditQueueId;
  auditMemory('enqueue', { id, key, stopped: this.stopped, queued: [...this.queued] });
  const tail = auditEnqueue.call(this, key, async () => {
    auditMemory('work-start', { id, key });
    try { return await work(); }
    finally { auditMemory('work-end', { id, key }); }
  });
  void tail.then(() => auditMemory('tail-settled', { id, key, queued: [...this.queued] }));
  return tail;
};
const auditStop = MemorySummaryQueue.prototype.stop;
MemorySummaryQueue.prototype.stop = function () {
  auditMemory('stop', { id: this.auditQueueId });
  return auditStop.call(this);
};
const auditSetInterval = window.setInterval;
const auditClearInterval = window.clearInterval;
const auditTimers = new Set();
window.setInterval = function (callback, delay, ...args) {
  if (delay !== 60000 || typeof callback !== 'function') return auditSetInterval.call(this, callback, delay, ...args);
  const id = auditSetInterval.call(this, (...values) => {
    auditMemory('timer-fired', { id });
    return callback(...values);
  }, delay, ...args);
  auditTimers.add(id);
  auditMemory('timer-registered', { id });
  return id;
};
window.clearInterval = function (id) {
  if (auditTimers.delete(id)) auditMemory('timer-cleared', { id });
  return auditClearInterval.call(this, id);
};
const auditSetItem = Storage.prototype.setItem;
Storage.prototype.setItem = function (key, value) {
  const result = auditSetItem.call(this, key, value);
  if (key.startsWith('heijin.summary.schedule:')) auditMemory('cursor-written', { cursor: JSON.parse(value) });
  if (/^heijin\.summary\.(records|attempt|failures):/.test(key)) auditMemory('record-written', { name: key.split(':')[0] });
  return result;
};
''')

append('src/services/storage/saveRepository.ts', r'''

const auditCommitTurn = SaveRepository.prototype.commitTurn;
SaveRepository.prototype.commitTurn = function (...args) {
  const result = auditCommitTurn.apply(this, args);
  void result.then(({ state, replayed }) => console.log('AUDIT_MEMORY_BROWSER ' + JSON.stringify({
    event: 'commit-resolved', sim: Date.now(), turn: state.turnNumber, replayed,
  })), () => {});
  return result;
};
''')

memory = 'e2e/memory-summary-safety.spec.ts'
insert(memory, "  await page.clock.install();\n  const { memory, story } = await intercept(page, mode);", """  const timeline: unknown[] = [];
  const record = (event: string, details: object = {}) => timeline.push({ event, wall: Date.now(), ...details });
  page.on('console', message => {
    const text = message.text();
    if (text.startsWith('AUDIT_MEMORY_BROWSER ')) record('browser', JSON.parse(text.slice('AUDIT_MEMORY_BROWSER '.length)));
  });
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).hostname === 'summary.mock.invalid')
      record('post', { model: request.postDataJSON().model });
  });
  page.on('response', response => {
    if (response.request().method() === 'POST' && new URL(response.url()).hostname === 'summary.mock.invalid')
      record('response', { model: response.request().postDataJSON().model, status: response.status() });
  });
  try {
  await page.clock.install();
  const { memory, story } = await intercept(page, mode);""")
insert(memory, "  const failed = await progress(page);\n  expect(failed).toMatchObject", "  const failed = await progress(page);\n  record('failure-visible', { cursor: failed.cursor, turn: failed.turn });\n  expect(failed).toMatchObject")
insert(memory, "  await closeFailure(page);\n  await expect(failureDialog(page)).toHaveCount(0);\n  const settings", "  await closeFailure(page);\n  await expect(failureDialog(page)).toHaveCount(0);\n  record('failure-closed');\n  const settings")
insert(memory, "  await step(page);\n  await expect.poll(async () => JSON.stringify((await progress(page)).cursor)).not.toBe(JSON.stringify(failed.cursor));", """  record('fast-forward-start', { advance: 61000 });
  await step(page);
  record('fast-forward-done');
  await expect.poll(async () => {
    const { cursor, turn } = await progress(page);
    record('cursor-sample', { cursor, turn });
    return JSON.stringify(cursor);
  }).not.toBe(JSON.stringify(failed.cursor));""")
insert(memory, "  expect(memory[2].ids.some(id => memory[0].ids.includes(id))).toBe(false);\n  expect(new Set((await progress(page)).sources).size).toBe(20);\n});", """  expect(memory[2].ids.some(id => memory[0].ids.includes(id))).toBe(false);
  expect(new Set((await progress(page)).sources).size).toBe(20);
  } finally {
    const trace = { mode, project: info.project.name, sample: info.repeatEachIndex, timeline };
    console.log('AUDIT_MEMORY ' + JSON.stringify(trace));
    await info.attach('audit-memory', { body: JSON.stringify(trace), contentType: 'application/json' });
  }
});""")

width = 'e2e/helpers/mobileArchives.ts'
insert(width, "  const body=dialog.locator(':scope>.modal-body');expect(await body.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);", """  const body=dialog.locator(':scope>.modal-body');
  const details=await body.evaluate(e=>{
    const fits=e.scrollWidth<=e.clientWidth+1;
    const content=e.querySelector('.settings-layout[data-tab=channels] .settings-content');
    if(!content)return {fits};
    const frame=(element:Element)=>{
      const r=element.getBoundingClientRect(), s=getComputedStyle(element);
      return { name: element.tagName+'.'+[...element.classList].join('.'), role: element.getAttribute('role'),
        client: element.clientWidth, scroll: element.scrollWidth,
        rect: [r.x,r.y,r.width,r.height,r.right], width:s.width,min:s.minWidth,max:s.maxWidth,
        display:s.display,flex:s.flex,grid:s.gridTemplateColumns,white:s.whiteSpace,
        overflow:[s.overflowX,s.overflowY], transform:s.transform,animation:s.animationName,
        visibility:s.visibility,hidden:element.hasAttribute('hidden'),inert:!!element.closest('[inert]') };
    };
    const right=e.getBoundingClientRect().right;
    const overflow=[...e.querySelectorAll('*')].filter(n=>n.getClientRects().length && n.getBoundingClientRect().right>right+1)
      .slice(0,12).map(n=>{const chain=[];for(let p:Element|null=n;p&&p!==e;p=p.parentElement)chain.push(frame(p));return chain;});
    const animations=content.getAnimations().map(a=>({name:(a as CSSAnimation).animationName,status:a.playState,time:a.currentTime}));
    const viewport=window.visualViewport;
    return {fits, now:performance.now(), inner:[innerWidth,innerHeight],
      visual:viewport&&[viewport.width,viewport.height,viewport.offsetLeft,viewport.offsetTop],
      mobile:matchMedia('(max-width: 900px)').matches, fontStatus:document.fonts.status,
      focus:document.activeElement&&frame(document.activeElement), nested:e.querySelectorAll('dialog[open]').length,
      body:frame(e), dialog:frame(e.parentElement!), content:frame(content), animations, overflow};
  });
  if('body' in details)console.log('AUDIT_WIDTH '+JSON.stringify(details));
  if(!details.fits) {
    await body.evaluate(async element=>{
      const content=element.querySelector('.settings-content');
      await Promise.allSettled(content?.getAnimations().map(a=>a.finished)??[]);
      console.log('AUDIT_WIDTH_SETTLED '+JSON.stringify({ now:performance.now(), inner:[innerWidth,innerHeight],
        client:element.clientWidth, scroll:element.scrollWidth, transform:content&&getComputedStyle(content).transform }));
    });
  }
  expect(details.fits).toBe(true);""")
spec = 'e2e/mobile-archives.spec.ts'
insert(spec, "test('原生内层手势、遮罩、Esc 与 settings 跨尺寸编辑保留',async({page})=>{", """test('原生内层手势、遮罩、Esc 与 settings 跨尺寸编辑保留',async({page},info)=>{
 page.on('console',message=>{if(/^AUDIT_WIDTH_(SETTLED|RESIZE) /.test(message.text()))console.log(message.text());});
 try {""")
insert(spec, "await settings.getByRole('textbox',{name:'渠道名称',exact:true}).fill('跨尺寸编辑保留');await page.setViewportSize({width:901,height:900});", """await settings.getByRole('textbox',{name:'渠道名称',exact:true}).fill('跨尺寸编辑保留');
 await settings.evaluate(dialog=>{
   const sample=(source:string, size?:number[])=>console.log('AUDIT_WIDTH_RESIZE '+JSON.stringify({
     source, now:performance.now(), inner:[innerWidth,innerHeight], visual:[visualViewport?.width,visualViewport?.height],
     size, dialog:dialog.className, fonts:document.fonts.status,
   }));
   addEventListener('resize',()=>sample('window'));
   visualViewport?.addEventListener('resize',()=>sample('visual'));
   document.fonts.addEventListener('loadingdone',()=>sample('fonts'));
   const observer=new ResizeObserver(entries=>{for(const {target,contentRect} of entries)
     sample(target.className,[contentRect.width,contentRect.height]);});
   observer.observe(dialog);
   observer.observe(dialog.querySelector('.modal-body')!);
   observer.observe(dialog.querySelector('.settings-content')!);
 });
 await page.setViewportSize({width:901,height:900});""")
insert(spec, "await archiveFits(page);expect(await storedArchives(page)).toEqual(before);verify();\n});\n\ntest('世界家族", """await archiveFits(page);expect(await storedArchives(page)).toEqual(before);verify();
 } catch(error) {
   await page.screenshot({path:info.outputPath('audit-width-after-measurement.png')});
   throw error;
 }
});

test('世界家族""")
