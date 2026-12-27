import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { pureLoveNpcText } from '../src/prompts/pureLoveText';
import { ask, askTools, chat, mockAssistant, open as openAssistant, results, type Call } from './helpers/assistantActions';
import { replyToModelProbe } from './helpers/modelProbe';

const store = 'heijin.prompt-overrides.v1';
const id = 'identity.fusheng';
const worldbook = 'worldbooks.heijin.worldview';
const own = '  # 海雾\n\n{{playerName}}，保留 {{自建}}。  ';
const story = '<正文>沈砚沿着石阶走向港口，海雾里传来船钟。</正文><短期记忆>沈砚来到港口。</短期记忆><变量规划>[]</变量规划>';

async function manager(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '提示词管理', exact: true }).click();
}

async function seed(page: Page, appearance?: 'day', bindFirst = false) {
  await page.goto('/');
  await page.evaluate(async ({ appearance, bindFirst }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/domain/drafts.ts',
      '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { worldState }, { createTurnDraft }, { defaultSettings, settingsKey },
      { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings();
    if (appearance) settings.display.appearance = appearance;
    Object.assign(settings.runtime, { useEntityStage: false, useVariableStage: false, useWorldStage: false, streamStory: false });
    Object.assign(settings.prompts, { minNarrativeChars: 5, actionOptions: false, playerInstructions: '原生正文保持自然的对白。' });
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig(), channel = newChannel('openai');
    channel.baseUrl = 'https://manager-v2.mock.invalid/v1';
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'fixture-story' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'fixture-only');
    const repo = await SaveRepository.open();
    try {
      for (const saveId of ['save-a','save-b']) {
        const state = { ...worldState(), saveId };
        state.protagonist.name = '沈砚';
        if (bindFirst && saveId === 'save-a') {
          const modulePath = '/src/domain/systemFlow/templates.ts';
          const { initializeSystem, createSystemConfig } = await import(modulePath);
          state.system = initializeSystem(createSystemConfig('checkin'));
        }
        await repo.create(state);
        await repo.saveDraft(createTurnDraft(saveId, state.revision, saveId + '-opening', 'opening', '', false, false, false), null);
      }
    } finally { repo.close(); }
  }, { appearance, bindFirst });
  await page.goto('/?prompt-manager-fixture=first#game/save-a');
}

test('首页模块库编辑常驻规则、保留空覆盖、合并导入未知项及跨标签恢复', async ({ page, context }, info) => {
  const external: string[] = [];
  context.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:')) external.push(request.url()); });
  await page.goto('/');
  await manager(page);
  const library = page.getByRole('region', { name: '模块库' });
  await expect(library).toBeVisible();
  await expect(page.getByRole('region', { name: '完整组装' })).toHaveCount(0);
  const screenshot = info.outputPath('home-library.png');
  await page.screenshot({ path: screenshot, animations: 'disabled' });
  const row = library.locator('[data-prompt-id="' + id + '"]');
  await expect(row).toContainText('官方默认');
  await row.getByRole('button').click();
  const details = page.getByRole('region', { name: '模块原文' });
  const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
  const input = editor.getByRole('textbox', { name: '自定义提示词正文' });
  await details.getByRole('button', { name: '编辑', exact: true }).click();
  await input.fill(own);
  await expect(editor.getByText('适用阶段 · 正文')).toBeVisible();
  await expect(editor.getByText(Array.from(own).length + ' 字', { exact: true })).toBeVisible();
  await expect(editor.locator('.pm-code-highlights mark')).toHaveText(['{{playerName}}', '{{自建}}']);
  await expect(input).toHaveValue(own);
  await expect(editor.locator('.pm-code-highlights')).toHaveCSS('pointer-events', 'none');
  await expect(editor.getByText('尚未保存', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: '取消修改' }).click();
  expect(await page.evaluate(key => localStorage.getItem(key), store)).toBeNull();
  await details.getByRole('button', { name: '编辑', exact: true }).click();
  await input.fill('');
  await editor.getByRole('button', { name: '保存修改' }).click();
  await expect(details.getByLabel('当前模块内容')).toBeEmpty();
  await details.getByRole('button', { name: /返回列表/u }).click();
  await expect(row).toContainText('已自定义');
  await library.getByRole('button', { name: '提示词方案', exact: true }).click();
  await library.getByLabel('提示词方案文件').setInputFiles({
    name:'shared.json', mimeType:'application/json',
    buffer: Buffer.from(JSON.stringify({ overrides: { [worldbook]: own, 'retired.example': '保留此项' } })),
  });
  await expect(library.getByText('retired.example · 当前版本未使用')).toBeVisible();
  const download = page.waitForEvent('download');
  await library.getByRole('button', { name: '导出全部自定义' }).click();
  const exported = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(exported).toEqual({ overrides: { [id]: '', [worldbook]: own, 'retired.example': '保留此项' } });
  const second = await context.newPage();
  await second.goto('/');
  await manager(second);
  await expect(second.getByRole('region', { name: '模块库' }).locator('[data-prompt-id="' + worldbook + '"]')).toContainText('已自定义');
  await library.getByRole('button', { name: '全部恢复默认' }).click();
  await expect(second.getByRole('region', { name: '模块库' }).locator('[data-prompt-id="' + worldbook + '"]')).toContainText('官方默认');
  expect(external).toEqual([]);
});

test('阶段旧方案沿用三个覆盖目标，逐项恢复默认且不新增冒险版入口', { tag: '@ui-webkit' }, async ({ page }) => {
  const overrides = {
    'stages.opening.entities': '  旧方案开局人物\n',
    'stages.regular.entities': '旧方案普通回合人物',
    'stages.opening.world': '旧方案开局场外世界',
  };
  await page.goto('/');
  await manager(page);
  const library = page.getByRole('region', { name: '模块库' });
  const details = page.getByRole('region', { name: '模块原文' });
  await library.getByRole('button', { name: '提示词方案', exact: true }).click();
  await library.getByLabel('提示词方案文件').setInputFiles({
    name: 'legacy-stages.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ overrides })),
  });
  await expect(library.getByRole('status')).toContainText('已导入 3 项覆盖');
  for (const [target, text] of Object.entries(overrides)) {
    const row = library.locator(`[data-prompt-id^="${target}"]`);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-prompt-id', target);
    await expect(row).toContainText('已自定义');
    await row.getByRole('button').click();
    await expect.poll(() => details.getByLabel('当前模块内容').textContent()).toBe(text);
    await details.getByRole('button', { name: '恢复默认', exact: true }).click();
    await expect(details.getByLabel('当前模块内容')).toHaveCount(0);
    const official = await readFile(new URL(`../prompts/${target.replaceAll('.', '/')}.md`, import.meta.url), 'utf8');
    expect(await details.getByLabel('模块完整原文').textContent()).toBe(official);
    await details.getByRole('button', { name: /返回列表/u }).click();
    await expect(row).toContainText('官方默认');
  }
});

const sharedParts = ['01_agency', '04_state_authority', 'entity_output'];

async function sharedEditions(part: string) {
  const id = 'shared.' + part;
  const official = await readFile(new URL('../prompts/shared/' + part + '.md', import.meta.url), 'utf8');
  const history = await readFile(new URL('../docs/refactor-round2/phase1/evidence/replacement-adventure.csv', import.meta.url), 'utf8');
  const rules = history.split('\n').map(line => line.split(',')).filter(row => row[2] === id);
  expect(rules.map(row => row[0])).toEqual(part === '01_agency' ? ['A13'] :
    part === '04_state_authority' ? ['A05', 'A15'] : ['A06', 'A14']);
  const adventure = rules.reduce((text, [, , , , from, to]) => text.replace(from, to), official);
  return { id, official, adventure, rules };
}

for (const part of sharedParts) {
  test('冒险共享协议 ' + part + ' 等值旧方案、空白及局部编辑，刷新、恢复与导入导出', { tag: '@ui-webkit' }, async ({ page }) => {
    const { id, official, adventure, rules } = await sharedEditions(part);
    const legacy = { 'retired.shared': '保留旧键' };
    const overrides: Record<string, string> = { ...legacy, [id]: official };
    await page.goto('/');
    await manager(page);
    const library = page.getByRole('region', { name: '模块库' });
    const details = page.getByRole('region', { name: '模块原文' });
    const row = library.locator('[data-prompt-id^="' + id + '"]');
    const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
    const input = editor.getByRole('textbox', { name: '自定义提示词正文' });
    const file = library.getByLabel('提示词方案文件');
    const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), store);
    const current = () => details.getByLabel('当前模块内容').textContent();
    await library.getByRole('button', { name: '提示词方案', exact: true }).click();
    await file.setInputFiles({
      name: 'legacy-shared.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ overrides })),
    });
    await expect(library.getByRole('status')).toContainText('已导入 2 项覆盖');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-prompt-id', id);
    await expect(row).toContainText('已自定义');
    await row.getByRole('button').click();
    await expect.poll(current).toBe(official);
    // Only edit the first slot. In entity_output the other slot is on the very same line.
    const edited = official.replace(rules[0][4], '玩家保留 {{自建}}');
    expect(edited).not.toBe(official);
    if (rules.length > 1) expect(edited).toContain(rules[1][4]);
    for (const text of [adventure, ' \t　\n', edited]) {
      await details.getByRole('button', { name: '编辑', exact: true }).click();
      await expect(input).toHaveValue(overrides[id]);
      await input.fill(text);
      await editor.getByRole('button', { name: '保存修改' }).click();
      await expect.poll(current).toBe(text);
      overrides[id] = text;
      expect(await saved()).toEqual({ overrides });
    }
    await page.reload();
    await manager(page);
    await library.getByRole('button', { name: '提示词方案', exact: true }).click();
    const download = page.waitForEvent('download');
    await library.getByRole('button', { name: '导出全部自定义' }).click();
    const buffer = await readFile((await (await download).path())!);
    expect(JSON.parse(buffer.toString())).toEqual({ overrides });
    await row.getByRole('button').click();
    await expect.poll(current).toBe(edited);
    await details.getByRole('button', { name: '恢复默认', exact: true }).click();
    await expect(details.getByLabel('当前模块内容')).toHaveCount(0);
    expect(await details.getByLabel('模块完整原文').textContent()).toBe(official);
    expect(await saved()).toEqual({ overrides: legacy });
    await details.getByRole('button', { name: /返回列表/u }).click();
    await expect(row).toContainText('官方默认');
    await file.setInputFiles({ name: 'roundtrip.json', mimeType: 'application/json', buffer });
    await expect.poll(saved).toEqual({ overrides });
    await row.getByRole('button').click();
    await expect.poll(current).toBe(edited);
  });
}

for (const modified of [false, true]) {
  test('冒险共享协议 浮生切换探索和冒险存档，分页读取默认稿和' + (modified ? '玩家稿' : '生效稿'),
    { tag: '@ui-webkit' }, async ({ page, isMobile }) => {
      const editions = await Promise.all(sharedParts.map(sharedEditions));
      const overrides: Record<string, string> = {};
      if (modified) {
        for (const { id, official, adventure, rules } of editions) {
          // Opposite equal-value overrides in the two saves and an A14-only edit retaining A06.
          overrides[id] = id === 'shared.01_agency' ? adventure :
            id === 'shared.04_state_authority' ? official : official.replace(rules[1][4], '玩家编辑后半句');
        }
      }
      await page.goto('/');
      await page.evaluate(async values => {
        const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/organizationDomainScenarios.ts',
          '/src/prompts/overrides.ts'];
        const [{ SaveRepository }, { organizationDomainFixture }, { savePromptOverrides }] =
          await Promise.all(paths.map(path => import(path)));
        savePromptOverrides(values);
        const repo = await SaveRepository.open();
        try {
          for (const mode of ['exploration', 'adventure']) {
            const { state } = organizationDomainFixture(mode, 3, [], []);
            state.saveId = mode;
            const entry = { state };
            await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
          }
        } finally { repo.close(); }
      }, overrides);
      const answer = '已读取三份共享协议的原文和当前稿。';
      const calls: Call[] = [];
      const wires = await mockAssistant(page, (_, round) => round % 2 ? askTools(...calls) : answer);
      for (const mode of ['exploration', 'adventure']) {
        calls.length = 0;
        const expected = [];
        for (const { id, official, adventure } of editions) {
          const current = overrides[id] ?? (mode === 'adventure' ? adventure : official);
          for (const [source, text] of Object.entries({ default: official, current })) {
            const chars = Array.from(text);
            for (let offset = 0; offset < chars.length; offset += 1600) {
              const args = { id, stage: 'entities', mode: 'regular', source, offset };
              calls.push({ id: mode + '-' + calls.length, name: 'prompt_read', args });
              expected.push({ data: { ...args, modified, total: chars.length, text: chars.slice(offset, offset + 1600).join(''),
                ...(offset + 1600 < chars.length && { nextOffset: offset + 1600 }) } });
            }
          }
        }
        await page.goto('/?shared=' + mode + '#game/' + mode);
        await expect(page.getByTestId('story-reader')).toBeVisible();
        await openAssistant(page, isMobile);
        await ask(page, '请逐页读取当前存档三份共享协议的默认和当前模板。');
        await expect(chat(page).locator('.assistant-answer')).toHaveText(answer);
        expect(wires).toHaveLength(mode === 'exploration' ? 2 : 4);
        expect(results(wires.at(-1)!)).toMatchObject(expected);
      }
      expect(wires.map(wire => wire.model)).toEqual(Array(4).fill('action-assistant'));
    });
}

const variableSets = {
  A10: ['org_gang.init', 'org_government.init', 'org_civil.init', 'org_business.init'],
  A11: ['npc_ordinary.init', 'npc_special.init', 'items.init'],
  A12: ['protagonist.update', 'npc_ordinary.update', 'npc_special.update', 'items.update', 'economy.update'],
};

for (const [rule, parts] of Object.entries(variableSets)) {
  test('冒险变量组 ' + rule + ' 旧方案往返，原入口逐项编辑、保存与恢复', { tag: '@ui-webkit' }, async ({ page }) => {
    const legacy = { 'retired.entry': '保留旧键' };
    const overrides: Record<string, string> = { ...legacy, ...Object.fromEntries(parts.map(part => ['variableGroups.' + part, '  旧方案 ' + part + '\n'])) };
    await page.goto('/');
    await manager(page);
    const library = page.getByRole('region', { name: '模块库' });
    const details = page.getByRole('region', { name: '模块原文' });
    const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
    const input = editor.getByRole('textbox', { name: '自定义提示词正文' });
    const file = library.getByLabel('提示词方案文件');
    const saved = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), store);
    await library.getByRole('button', { name: '提示词方案', exact: true }).click();
    await file.setInputFiles({
      name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ overrides })),
    });
    await expect(library.getByRole('status')).toContainText('已导入 ' + (parts.length + 1) + ' 项覆盖');
    const download = page.waitForEvent('download');
    await library.getByRole('button', { name: '导出全部自定义' }).click();
    const buffer = await readFile((await (await download).path())!);
    expect(JSON.parse(buffer.toString())).toEqual({ overrides });
    for (const part of parts) {
      const [domain, step] = part.split('.');
      const target = 'variableGroups.' + part;
      const official = await readFile(new URL('../prompts/variableGroups/' + domain + '/' + step + '.md', import.meta.url), 'utf8');
      const button = library.locator('[data-domain="' + domain + '"]').getByRole('button',
        { name: step === 'init' ? /初始化规则$/u : /常规更新规则$/u });
      await expect(button).toHaveAttribute('data-content-status', '已自定义');
      await button.click();
      await expect.poll(() => details.getByLabel('当前模块内容').textContent()).toBe(overrides[target]);
      expect(await details.getByLabel('模块完整原文').textContent()).toBe(official);
      await details.getByRole('button', { name: '编辑', exact: true }).click();
      await expect(input).toHaveValue(overrides[target]);
      const edited = official + own;
      await input.fill(edited);
      await editor.getByRole('button', { name: '保存修改' }).click();
      await expect.poll(() => details.getByLabel('当前模块内容').textContent()).toBe(edited);
      expect((await saved()).overrides[target]).toBe(edited);
      await details.getByRole('button', { name: '恢复默认', exact: true }).click();
      await expect(details.getByLabel('当前模块内容')).toHaveCount(0);
      expect(await details.getByLabel('模块完整原文').textContent()).toBe(official);
      await details.getByRole('button', { name: /返回列表/u }).click();
      await expect(button).toHaveAttribute('data-content-status', '官方默认');
    }
    expect(await saved()).toEqual({ overrides: legacy });
    await file.setInputFiles({ name: 'roundtrip.json', mimeType: 'application/json', buffer });
    await expect.poll(saved).toEqual({ overrides });
  });
}

for (const modified of [false, true]) {
  test('冒险变量组 浮生分页读取纯爱开局与更新的默认稿和' + (modified ? '局部编辑稿' : '生效稿'),
    { tag: '@ui-webkit' }, async ({ page, isMobile }) => {
      const history = await readFile(new URL('../docs/refactor-round2/phase1/evidence/replacement-adventure.csv', import.meta.url), 'utf8');
      const calls: Call[] = [];
      const expected = [];
      const overrides: Record<string, string> = {};
      for (const mode of ['opening', 'regular']) {
        const step = mode === 'opening' ? 'init' : 'update';
        const id = 'variableGroups.npc_ordinary.' + step;
        const official = await readFile(new URL('../prompts/variableGroups/npc_ordinary/' + step + '.md', import.meta.url), 'utf8');
        const [, , , , from, to] = history.split('\n').map(line => line.split(',')).find(row => row[2] === id)!;
        if (modified) overrides[id] = official.replace('后宫专属事实', '玩家保留的事实');
        const pure = pureLoveNpcText(overrides[id] ?? official, official);
        const current = modified ? pure : pure.replace(from, to);
        for (const [source, text] of Object.entries({ default: official, current })) {
          const chars = Array.from(text);
          for (let offset = 0; offset < chars.length; offset += 1600) {
            calls.push({ id: 'read-' + calls.length, name: 'prompt_read', args: { id, mode, source, offset } });
            expected.push({ data: { id, mode, source, offset, modified, total: chars.length, text: chars.slice(offset, offset + 1600).join('') } });
          }
        }
      }
      await page.goto('/');
      await page.evaluate(async values => {
        const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/organizationDomainScenarios.ts',
          '/src/domain/pureLove/schema.ts', '/src/prompts/overrides.ts'];
        const [{ SaveRepository }, { organizationDomainFixture }, { emptyPureLove }, { savePromptOverrides }] =
          await Promise.all(paths.map(path => import(path)));
        const { state } = organizationDomainFixture('adventure', 3, [], []);
        state.relationshipMode = 'pureLove';
        state.pureLove = emptyPureLove();
        savePromptOverrides(values);
        const repo = await SaveRepository.open();
        const entry = { state };
        try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
        finally { repo.close(); }
      }, overrides);
      const answer = '已读取普通人物两阶段的原文与当前模板。';
      const wires = await mockAssistant(page, (_, round) => round === 1 ? askTools(...calls) : answer);
      await page.goto('/?adventure-prompts#game/save-a');
      await expect(page.getByTestId('story-reader')).toBeVisible();
      await openAssistant(page, isMobile);
      await ask(page, '请读取普通人物开局和更新的默认与当前模板。');
      await expect(chat(page).locator('.assistant-answer')).toHaveText(answer);
      expect(wires.map(wire => wire.model)).toEqual(['action-assistant', 'action-assistant']);
      expect(results(wires[1])).toMatchObject(expected);
    });
}

test('存档直接组装，编辑静态来源立即刷新且实际出站保持同序', { tag: '@core' }, async ({ page, context }, info) => {
  const calls: {role:string; content:string}[][] = [];
  await context.route('https://manager-v2.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    calls.push(route.request().postDataJSON().messages);
    await route.fulfill({ json: { choices: [{ message: { content: story }, finish_reason: 'stop' }] } });
  });
  await seed(page);
  await manager(page);
  const assembly = page.getByRole('region', { name: '完整组装' });
  const block = assembly.locator('[data-prompt-sources~="' + id + '"]');
  await expect(assembly).toBeVisible();
  await expect(block).toBeVisible();
  expect(calls).toHaveLength(0);
  await expect(assembly.locator('[data-prompt-sources~="player-instructions"]')).toBeVisible();
  await expect(assembly.getByText('固定游戏上下文', { exact: false })).toBeVisible();
  await page.screenshot({ path: info.outputPath('active-assembly.png'), animations: 'disabled' });
  await block.locator('summary').click();
  const edit = block.getByRole('button', { name: /^编辑/u });
  await edit.click();
  const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
  const text = editor.getByRole('textbox', { name: '自定义提示词正文' });
  const save = editor.getByRole('button', { name: '保存修改' });
  await text.fill(own);
  await expect(save).toBeInViewport();
  const textBounds = (await text.boundingBox())!;
  expect((await save.boundingBox())!.y).toBeGreaterThan(textBounds.y + textBounds.height);
  await page.screenshot({ path: info.outputPath('edit-from-assembly.png'), animations: 'disabled' });
  await save.click();
  const expected = own.replace('{{playerName}}', '沈砚');
  await assembly.getByRole('button', { name: '完整视图' }).click();
  const full = assembly.getByLabel('完整组装全文');
  await expect(full).toContainText('保留 {{自建}}');
  const rendered = (await full.textContent())!;
  expect(rendered.indexOf('<STABLE_GAME_CONTEXT>')).toBeGreaterThan(0);
  expect(rendered.indexOf('<GAME_CONTEXT>')).toBeGreaterThan(rendered.indexOf('</STABLE_GAME_CONTEXT>'));
  expect(calls).toHaveLength(0);
  await page.goto('/?prompt-manager-fixture=second#game/save-b');
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.getByTestId('story-reader')).toContainText('海雾里传来船钟');
  expect(calls).toHaveLength(1);
  expect(calls[0][0]).toEqual({ role:'system', content:expected });
  const stable = calls[0].filter(message => message.content.startsWith('<STABLE_GAME_CONTEXT>'));
  expect(stable).toHaveLength(1);
  expect(stable[0].role).toBe('user');
  expect(rendered).toContain(stable[0].content);
  expect(calls[0].map((message,index) => '['+(index+1)+' · '+message.role+']').every(header => rendered?.includes(header))).toBe(true);
  await manager(page);
  await assembly.getByRole('button', { name: '最近实际请求' }).click();
  const advanced = page.getByRole('region', { name: '高级' });
  await expect(advanced.getByText('收到完整文本响应', {exact:false})).toBeVisible();
});

test('日间编辑器在窄视口中保持保存操作可见，长文可滚动', { tag: '@ui-webkit' }, async ({ page, isMobile }) => {
  await seed(page, 'day');
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'day');
  await manager(page);
  const block = page.locator('[data-prompt-sources~="' + id + '"]');
  await block.locator('summary').click();
  await block.getByRole('button', { name: /^编辑/u }).click();
  const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
  if (isMobile) await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  const text = editor.getByRole('textbox', { name: '自定义提示词正文' });
  await text.fill(own);
  await expect(editor.locator('.pm-code-highlights mark')).toHaveText(['{{playerName}}', '{{自建}}']);
  await expect(editor.locator('.pm-code-highlights mark').first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(text).toHaveValue(own);
  await text.fill((own + '\n').repeat(500));
  expect(await text.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
  await expect(editor.getByRole('button', { name: '保存修改' })).toBeInViewport();
  await editor.getByRole('button', { name: '取消修改' }).click();
  expect(await page.evaluate(key => localStorage.getItem(key), store)).toBeNull();
});

test('绑定档商城刷新展示实际使用的完整组装，保存模块后原地更新，未绑定档没有该入口', async ({ page }) => {
  test.setTimeout(120_000);
  const requests: string[] = [];
  await page.route('https://manager-v2.mock.invalid/**', route => {
    requests.push(route.request().method());
    return route.abort();
  });
  await seed(page, 'day', true);
  await manager(page);
  const assembly = page.getByRole('region', { name: '完整组装' });
  const shop = assembly.getByRole('button', { name: '商城刷新', exact: true });
  await shop.click();
  const source = assembly.locator('[data-prompt-sources~="system_flow.shop_refresh"]');
  await source.locator('summary').click();
  await source.getByRole('button', { name: /^编辑/u }).click();
  const editor = page.getByRole('dialog', { name: /^编辑提示词/u });
  await editor.getByRole('textbox', { name: '自定义提示词正文' }).fill('货架只陈列纸质札记。');
  await editor.getByRole('button', { name: '保存修改' }).click();
  await assembly.getByRole('button', { name: '完整视图' }).click();
  const full = assembly.getByLabel('完整组装全文');
  await expect(full).toContainText('货架只陈列纸质札记。');
  await expect(full).toContainText('打卡签到系统');
  expect(requests).toEqual([]);
  await page.goto('/?prompt-manager-fixture=second#game/save-b');
  await manager(page);
  await expect(assembly.getByRole('button', { name: '完整视图' })).toBeVisible({ timeout: 30_000 });
  await expect(shop).toHaveCount(0);
  expect(requests).toEqual([]);
});
