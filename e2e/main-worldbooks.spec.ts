import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openSettings } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';

import { stageFixtureReply, variableReply } from '../src/tests/fixtures/variableReply';

const titles = ['黑金王朝·世界观 V2.0','现代现实基本逻辑与地下社会生态 V2.0'];
async function settings(page: Page) {
  await openSettings(page);
  await page.getByRole('button', {name:/^世界书/}).click();
  await expect(page.getByRole('heading', {name:'内置主世界书'})).toBeVisible();
}

for (const appearance of ['day','night'] as const) {
  test(appearance + ' 官方双开关、独立副本、用途与跨页刷新', async ({ context, page }, info) => {
    test.setTimeout(75_000);
    await page.goto('/');
    await page.evaluate(async value => {
      const path = '/src/ui/settings/model.ts', {defaultSettings, settingsKey} = await import(path);
      const cfg = defaultSettings(); cfg.display.appearance = value; localStorage.setItem(settingsKey, JSON.stringify(cfg));
    }, appearance);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
    await settings(page);
    const second = await context.newPage();
    await second.goto('/'); await settings(second);
    const flag = (p: Page, i: number) => p.getByRole('checkbox', {name:'启用「' + titles[i] + '」',exact:true});
    await expect(flag(page,0)).toBeChecked(); await expect(flag(page,1)).toBeChecked();
    await Promise.all([flag(page,0).click(),flag(second,1).click()]);
    for (const p of [page,second]) for (const i of [0,1]) await expect(flag(p,i)).not.toBeChecked();
    const official = page.getByRole('region',{name:'内置主世界书'});
    const first = official.locator('article').first();
    await first.locator('summary').click();
    await expect(first.locator('pre')).toContainText('中国城市与地域差异');
    await first.locator('summary').click();
    await first.getByRole('button',{name:'复制为自定义世界书'}).click();
    const detail = page.locator('.wb-detail');
    await expect(detail.getByLabel('书籍用途')).toHaveValue('main');
    await expect(detail.getByRole('checkbox',{name:/启用整本/})).not.toBeChecked();
    await expect(flag(page,0)).not.toBeChecked();
    for (const [name, locator] of [['official',official],['player',detail]] as const) {
      await locator.locator(name === 'official' ? 'h3' : '.wb-purpose').scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const screenshot = info.outputPath(name + '.png');
      await page.screenshot({path:screenshot});
      await info.attach(name, {path:screenshot,contentType:'image/png'});
    }
    await detail.getByLabel('书籍用途').selectOption('ordinary');
    await detail.getByRole('button',{name:'保存修改'}).click();
    await expect(detail.locator('.wb-savebar')).toHaveCount(0);
    await second.getByRole('button',{name:'恢复官方默认开关'}).click();
    await expect(flag(page,0)).toBeChecked(); await expect(flag(page,1)).toBeChecked();
    await expect(detail.getByLabel('书籍用途')).toHaveValue('ordinary');
    await expect(detail.getByRole('checkbox',{name:/启用整本/})).not.toBeChecked();
    await page.reload(); await settings(page);
    await page.locator('.wb-info').filter({hasText:'副本'}).click();
    await expect(page.getByLabel('书籍用途')).toHaveValue('ordinary');
  });
}

test('完整文学预设和真实 Worker 将主书常驻与关键词各发送一次', {tag:'@ui-webkit'}, async ({page}, info) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem('heijin.story-presets.v1',JSON.stringify({enabled:true,selected:'peinture-1118',packages:{}})));
  const bodies: {messages:{role:string;content:string}[];tools?:unknown[]}[] = [];
  await page.route('https://worldbook.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const body = route.request().postDataJSON();
    bodies.push(body);
    const content = '<正文>林舟在月港停下脚步。</正文><短期记忆>来到月港。</短期记忆><变量规划>[]</变量规划>';
    return route.fulfill({json:{choices:[{message:{tool_calls:[{id:'fixture',type:'function',function:{name:'actual_content',arguments:JSON.stringify({content})}}]},finish_reason:'tool_calls'}]}});
  });
  await page.goto('/');
  const story = await page.evaluate(async () => {
    const paths = ['/src/workflows/storyStage.ts','/src/services/storage/saveRepository.ts','/src/domain/drafts.ts',
      '/src/tests/fixtures/game.ts','/src/ui/settings/model.ts','/src/services/ai/configuration.ts','/src/services/ai/credentials.ts',
      '/src/services/storage/worldbookLibrary.ts','/src/domain/worldbook/mainWorldbook.ts'];
    const [{StoryStage},{SaveRepository},{createTurnDraft},{game},{defaultSettings},{newChannel,defaultAiConfig},{CredentialVault},
      {WorldbookLibrary},{officialIds}] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open(), opened = await WorldbookLibrary.open();
    if (!opened.ok) throw Error('书库打开失败');
    const lib = opened.library;
    try {
      await Promise.all(officialIds.map((id:string) => lib.setOfficial(id,false)));
      const blank = await lib.createBook('月港');
      const id = blank.release.bookId;
      await lib.reviseBook(id,{purpose:'main',add:[{entryId:'tidal',constant:true,content:'月港潮历 {{user}}'},
        {entryId:'wharf',keys:['码头'],content:'码头有七盏航灯。'}]},{baseVersionId:blank.release.versionId});
      await lib.setEnabled(id,true);
      const state = await repo.create(game('main-book-wave'));
      const draft = createTurnDraft(state.saveId,state.revision,'wave-main','opening','去码头看看');
      await repo.saveDraft(draft,null);
      const config = defaultAiConfig(), channel = newChannel('openai');
      channel.baseUrl = 'https://worldbook.mock.invalid/v1'; channel.defaultModel = 'fixture';
      config.channels = [channel]; config.routes.story = {channelId:channel.id,modelId:'fixture'};
      const vault = new CredentialVault(sessionStorage,localStorage); vault.set(channel.id,'synthetic-key');
      const settings = defaultSettings(); settings.prompts.actionOptions = false; settings.prompts.minNarrativeChars = 5; settings.runtime.streamStory = false;
      const accepted = await new StoryStage(repo).generate({draft,settings,config,vault});
      return accepted.story.narrative;
    } finally { repo.close(); lib.close(); }
  });
  expect(story).toBe('林舟在月港停下脚步。');
  expect(bodies).toHaveLength(1);
  const body = bodies[0], wire = JSON.stringify(body);
  expect(body.tools).toBeDefined();
  expect(wire).not.toMatch(/中国城市与地域差异|现实身份、制度与社会边界/);
  for (const text of ['月港潮历 {{user}}','码头有七盏航灯。']) {
    expect(wire.split(text)).toHaveLength(2);
    expect(body.messages.find(m => m.content.includes(text))?.role).toBe('user');
  }
  await info.attach('literary-wire.json',{body:JSON.stringify(body),contentType:'application/json'});
});

test('双槽替换、创建、导入与预算设置在两页同步，旧页面不能覆盖同槽新选择', {tag:'@ui-webkit'}, async ({page,context},info) => {
  await page.goto('/');
  await settings(page);
  const slot = (p:Page,n:number) => p.getByLabel('主世界书槽位 '+n);
  const first = page.locator('.wb-official-book').first();
  const second = page.locator('.wb-official-book').last();
  await expect(slot(page,1)).toHaveValue('official');
  await expect(slot(page,2)).toHaveValue('official');
  const capture = async (name:string) => {
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if(process.env.WORLDBOOK_SHOTS) await page.screenshot({path:process.env.WORLDBOOK_SHOTS+'/'+info.project.name+'-'+name+'.png'});
  };
  await capture('slots');
  const other = await context.newPage();
  await other.goto('/');
  await settings(other);
  await first.getByRole('button',{name:'新建并替换'}).click();
  await expect(slot(other,1)).toHaveValue(/^book:/);
  const original = await slot(other,1).inputValue();
  await expect(slot(other,2).locator('option:disabled')).toHaveAttribute('value',original);
  const upload = page.waitForEvent('filechooser');
  await second.getByRole('button',{name:'导入并替换'}).click();
  await (await upload).setFiles({ name:'渡口志.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({
    name:'渡口志',entries:{'1':{uid:1,constant:true,content:'港口设定',position:4,depth:13}},
  })) });
  await expect(slot(other,2)).toHaveValue(/^book:/);
  await expect(second.locator('strong')).toHaveText('渡口志');
  await expect(page.locator('.wb-detail')).toContainText('渡口志');
  const stale = async(p:Page,next:true|null) => p.evaluate(async ({expected,next})=>{
    const { WorldbookLibrary } = await import('/src/services/storage/worldbookLibrary.ts' as string);
    const {library} = await WorldbookLibrary.open();
    try { return await library.setSlot(0,next,expected); } finally {library.close();}
  },{expected:original.slice(5),next});
  const changes = await Promise.all([stale(page,true),stale(other,null)]);
  expect(changes.filter(r => r.ok)).toHaveLength(1);
  expect(changes.find(r=>!r.ok)?.code).toBe('version_conflict');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(slot(page,1)).not.toHaveValue(original);
  await slot(page,1).selectOption(original);
  await expect(slot(other,1)).toHaveValue(original);
  await second.getByText('恢复此槽官方书').click();
  await expect(slot(other,2)).toHaveValue('official');
  await expect(slot(page,1)).toHaveValue(original);
  await page.getByText('恢复官方默认开关').click();
  await expect(slot(other,1)).toHaveValue('official');
  await expect(page.locator('.wb-item')).toHaveCount(2);
  const controls=page.locator('.wb-controls').first();
  await controls.locator('summary').click();
  await controls.evaluate(el=>el.scrollIntoView({block:'start'}));
  await expect(controls.getByLabel('世界书预算参考（Token）')).toHaveValue('128000');
  await expect(controls).toContainText('预算用尽时仍会发送完整的必要内容');
  await expect(controls.getByLabel('关键词扫描深度')).toHaveValue('6');
  await expect(controls.getByLabel('新建条目注入深度')).toHaveValue('6');
  await capture('settings');
  await controls.getByLabel('关键词扫描深度').fill('9');
  await controls.getByLabel('新建条目注入深度').fill('12');
  await controls.getByLabel('递归扫描',{exact:true}).check();
  await controls.getByText('保存世界书设置').click();
  await expect(other.getByLabel('关键词扫描深度')).toHaveValue('9');
  await page.reload();
  await settings(page);
  await controls.locator('summary').click();
  await expect(controls.getByLabel('新建条目注入深度')).toHaveValue('12');
  await expect(controls.getByLabel('递归扫描',{exact:true})).toBeChecked();
  await controls.getByText('恢复默认值').click();
  await controls.getByText('保存世界书设置').click();
  await expect(other.getByLabel('关键词扫描深度')).toHaveValue('6');
  await page.setViewportSize({width:760,height:360});
  await controls.locator('summary').evaluate(el=>el.scrollIntoView({block:'start'}));
  await capture('landscape');
  await other.close();
});

test('跨标签改为 16 本普通书后，旧草稿在 Worker 保留两本冻结主书', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const wires: string[] = [];
  await page.route('https://worldview-source.mock.invalid/**', async (route) => {
    if (await replyToModelProbe(route)) return;
    const body = route.request().postDataJSON();
    wires.push(JSON.stringify(body));
    const content =
      body.model === 'story'
        ? '<正文>王先生在南城散步。经过十分钟，主角完成用餐。</正文><短期记忆>用餐</短期记忆><变量规划>[]</变量规划>'
        : stageFixtureReply('entities', variableReply({ commands: [] }));
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  const setup = (p: Page, main: boolean) =>
    p.evaluate(async (main) => {
      const { WorldbookLibrary } = await import('/src/services/storage/worldbookLibrary.ts' as string);
      const { library: lib } = await WorldbookLibrary.open();
      try {
        if (!main && !(await lib.setOfficial()).ok) throw Error('恢复官方书失败');
        for (let i = 0; i < (main ? 2 : 16); i++) {
          const title = (main ? 'FROZEN' : 'EXTRA') + '_' + i + '_END';
          const {
            release: { bookId, versionId },
          } = await lib.createBook(title);
          const saved = await lib.reviseBook(
            bookId,
            {
              purpose: main ? 'main' : 'ordinary',
              add: [
                ...(main ? [{ entryId: 'base', constant: true, content: 'BASE_' + title }] : []),
                { entryId: 'key', keys: ['用餐'], content: 'KEY_' + title },
              ],
            },
            { baseVersionId: versionId }
          );
          if (!saved.ok || !(main ? await lib.setSlot(i, bookId, true) : await lib.setEnabled(bookId, true)).ok)
            throw Error('无法配置 ' + title);
        }
        return (await lib.enabledBooks(true)).books.map((b: { title: string }) => b.title) as string[];
      } finally {
        lib.close();
      }
    }, main);
  const action = (op: string) =>
    page.evaluate(async (op) => (await import('/src/tests/fixtures/worldviewBrowser.ts' as string)).action(op), op);
  const snapshots = () =>
    page.evaluate(async () => (await import('/src/tests/fixtures/worldviewFaults.ts' as string)).snapshots('read'));
  await page.goto('/');
  const mains = await setup(page, true);
  expect(mains).toHaveLength(2);
  await action('seed');
  await action('story');
  const frozen = await snapshots();
  expect(frozen).toHaveLength(1);
  const other = await context.newPage();
  await other.goto('/');
  const ordinary = await setup(other, false);
  expect(ordinary).toHaveLength(16);
  await page.reload();
  await action('entities');
  expect(await snapshots()).toEqual(frozen);
  expect(wires).toHaveLength(2);
  const report = await page.evaluate(
    async () => (await import('/src/services/worldbook/injection.ts' as string)).recentInjections()[0]
  );
  expect(report.notes.join()).toContain('2 本普通世界书');
  expect(report.via).toBe('worker');
  for (const name of mains) expect(wires[1].split('BASE_' + name)).toHaveLength(2);
  for (const name of [...mains, ...ordinary.slice(0, 14)]) expect(wires[1].split('KEY_' + name)).toHaveLength(2);
  for (const name of ordinary.slice(14)) {
    expect(wires[1]).not.toContain('KEY_' + name);
    expect(report.sources).toContainEqual(expect.stringMatching(name + '.*数量上限未扫描'));
  }
  await other.close();
});

test('1800 条短资料经 Worker 和正文工具组装，超限时只发送一次', { tag: '@ui-webkit' }, async ({ page }, info) => {
  await page.goto('/');
  const rows = await page.evaluate(async () => {
    const modules = [
      '/src/services/storage/worldbookLibrary.ts',
      '/src/services/worldbook/injection.ts',
      '/src/services/ai/client.ts',
      '/src/services/ai/snapshot.ts',
      '/src/services/ai/configuration.ts',
      '/src/services/ai/credentials.ts',
      '/src/domain/worldbook/triggerSupport.ts',
      '/src/prompts/playerWorldbook.ts',
    ];
    const [
      { WorldbookLibrary },
      { prepareWorldbookRequest, recentInjections },
      { AiClient },
      { channelSnapshot },
      { newChannel },
      { CredentialVault },
      { conservativeTokens },
      { foundationMessage },
    ] = await Promise.all(modules.map((path) => import(path)));
    const { library: lib } = await WorldbookLibrary.open();
    try {
      const add = async (main: boolean) => {
        const {
          release: { bookId, versionId },
        } = await lib.createBook(main ? '主书' : '短条目');
        const entries = main
          ? [
              { entryId: 'base', constant: true, content: 'BASE_941' },
              { entryId: 'key', keys: ['用餐'], content: 'MAIN_718' },
            ]
          : Array.from({ length: 1800 }, (_, i) => ({
              entryId: 'k' + i,
              keys: ['用餐'],
              content: i.toString(36).padStart(3, '0'),
            }));
        const r = await lib.reviseBook(
          bookId,
          { purpose: main ? 'main' : 'ordinary', add: entries },
          { baseVersionId: versionId }
        );
        if (!r.ok) throw Error(r.code);
        return bookId;
      };
      if (!(await lib.setSlot(0, await add(true))).ok) throw Error('主书配置失败');
      const extra = await add(false);
      const view = await lib.worldview(),
        prefs = await lib.preferences();
      const channel = newChannel('openai');
      channel.baseUrl = 'https://worldbook.mock.invalid/v1';
      const output = channel.parameters.maxOutputTokens;
      const vault = new CredentialVault(sessionStorage, localStorage);
      vault.set(channel.id, 'mock-credential');
      const snapshot = channelSnapshot(channel, vault, 'fixture', 'story');
      const results = [];
      for (const oracleStory of [false, true]) {
        const messages = [
          { role: 'system', content: '<run_tool_replacement>' },
          { role: 'user', content: 'FACT_514' },
        ];
        let required = 0;
        for (const spare of [null, 4300, 0, -1]) {
          if (!(await lib.setEnabled(extra, spare !== null)).ok) throw Error('启用失败');
          const contextTokens = spare === null ? 128000 : required + spare;
          if (
            !(
              await lib.savePreferences({
                ...prefs,
                contextTokens,
                budgetPercent: 100,
                budgetCap: spare === null ? 0 : 16384,
              })
            ).ok
          )
            throw Error('保存失败');
          const request = await prepareWorldbookRequest({
            channel: 'story',
            view,
            foundation: foundationMessage(view),
            messages,
            output,
            scan: { messages: ['去用餐'], messageCount: 1, seed: 'wire' },
          });
          const bodies: string[] = [];
          const client = new AiClient(async (_url: string, init: RequestInit) => {
            bodies.push(String(init.body));
            const message = oracleStory
              ? {
                  tool_calls: [
                    {
                      id: 'synthetic',
                      type: 'function',
                      function: {
                        name: 'soliumbra_reply',
                        arguments: JSON.stringify({ think_nya: 'fixture', game_content: '<正文>测试</正文>' }),
                      },
                    },
                  ],
                }
              : { content: '测试' };
            return Response.json({ choices: [{ message, finish_reason: oracleStory ? 'tool_calls' : 'stop' }] });
          });
          await client.generate(snapshot, messages, {
            oracleStory,
            oracleEdition: '2.1.9-3',
            stream: false,
            playerWorldbook: request.playerWorldbook,
          });
          const wire = bodies[0],
            report = recentInjections()[0];
          const tokens = conservativeTokens(wire);
          if (spare === null) required = tokens + output + 12 * messages.length;
          const decoded = JSON.parse(wire)
            .messages.map((m: { content?: string }) => m.content ?? '')
            .join('\n');
          const count = oracleStory
            ? (decoded.match(/\\"[0-9a-z]{3}\\"/g) ?? []).length
            : (decoded.match(/"[0-9a-z]{3}"/g) ?? []).length;
          results.push({
            oracleStory,
            spare,
            tokens,
            contextTokens,
            used: tokens + output + 12 * messages.length,
            wireTokens: report.wireTokens,
            optionalTokens: report.optionalTokens,
            via: report.via,
            calls: bodies.length,
            bytes: new TextEncoder().encode(wire).length,
            count,
            hasMain: wire.includes('MAIN_718'),
            facts: wire.includes('FACT_514') && wire.includes('BASE_941'),
            selected: report.included,
            tools: !!JSON.parse(wire).tools,
            stop: report.stop,
          });
        }
      }
      return results;
    } finally {
      lib.close();
    }
  });
  if (process.env.WORLDBOOK_WIRE_DIR) {
    await writeFile(
      process.env.WORLDBOOK_WIRE_DIR + '/' + info.project.name + '-wire.json',
      JSON.stringify(rows, null, 2) + '\n'
    );
  }
  await info.attach('short-entry-wire.json', { body: JSON.stringify(rows, null, 2), contentType: 'application/json' });
  for (const row of rows) {
    expect(row.calls).toBe(1);
    expect(row.via).toBe('worker');
    if (row.spare === -1) expect(row.used).toBe(row.contextTokens + 1);
    else expect(row.used).toBeLessThanOrEqual(row.contextTokens);
    expect(row.wireTokens).toBe(row.tokens);
    expect(row.facts).toBe(true);
    expect(row.tools).toBe(row.oracleStory);
    expect(row.hasMain).toBe(row.spare === 4300);
    if (row.spare === 4300) {
      expect(row.count).toBeGreaterThan(0);
      expect(row.count).toBeLessThan(1800);
      expect(row.selected).toBe(row.count + 1);
      expect(row.stop).toBe('封装后预算不足');
    } else expect(row.count).toBe(0);
  }
});
