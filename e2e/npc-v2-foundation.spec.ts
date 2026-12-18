import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { chromium } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return { ...await repo.loadGame('save-a'), undo: await repo.undoStatus('save-a') }; } finally { repo.close(); }
  });
}
test('NPC新字段与休眠档案真实持久化、刷新及原子撤回；零模型请求', async ({ page }) => {
  const calls: string[] = [];
  await page.route('https://**/*', route => { calls.push(route.request().url()); return route.abort(); });
  await page.goto('/');
  await page.evaluate(async () => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/npcV2.ts', '/src/domain/npc/profiles.ts', '/src/tests/fixtures/turn.ts', '/src/tests/fixtures/world.ts'];
    const [{ SaveRepository }, { npcV2State }, { hibernateNpcProfile }, { completeDraft, elapsedVariables, submission }, { worldResult }] = await Promise.all(paths.map(path => import(path)));
    const state = npcV2State(), sleeping = hibernateNpcProfile(state, 'special', state.npc.special.identityKey), repo = await SaveRepository.open();
    try {
      await repo.create(sleeping);
      for (let turn = 0; turn < 2; turn++) await repo.commitTurn(submission(await completeDraft(repo, { variables: await elapsedVariables(repo, '合成日常', 60), world: worldResult() }), ''));
    } finally { repo.close(); }
  });
  await page.goto('/#game/save-a'); await page.reload(); await expect(page.locator('.game-layout')).toBeVisible();
  const before = await stored(page);
  expect(before.state.schemaVersion).toBe(17); expect(before.undo.available).toBe(1);
  expect(before.state.npc.person.usualLocations[0]).toMatchObject({ locationId: 'home', knownToProtagonist: false });
  expect(before.state.npc.special.kind).toBe('ordinary'); expect(before.state.dormantNpcProfiles.special.profile).toHaveProperty('privateProfile');
  await page.getByRole('button', { name: '撤回（1）', exact: true }).click();
  await page.getByRole('button', { name: '确认撤回', exact: true }).click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
  const restored = await stored(page);
  expect(restored.state.npc).toEqual(before.state.npc); expect(restored.state.dormantNpcProfiles).toEqual(before.state.dormantNpcProfiles);
  expect(restored.undo.available).toBe(0);
  await page.reload(); await expect(page.locator('.game-layout')).toBeVisible();
  expect(await stored(page)).toEqual(restored);
  expect(calls).toEqual([]);
});

test('V6旧档不可读且原样保留；V11档上旧RetireNpc拒绝，刷新不删档案', async ({ page }) => {
  const calls: string[] = [];
  await page.route('https://**/*', route => { calls.push(route.request().url()); return route.abort(); });
  await page.goto('/');
  const legacyChecked = await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts', fixturePath = '/src/tests/fixtures/world.ts';
    const { SaveRepository } = await import(repoPath), { worldState } = await import(fixturePath);
    const state = worldState(); state.initialCompanionId = 'npc-a'; state.contactNpcIds = ['npc-a'];
    let repo = await SaveRepository.open(); await repo.create(state); repo.close();
    const raw = { ...state, schemaVersion: 6 };
    const put = (value: unknown) => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('heijinwangchao'); request.onsuccess = () => {
        const db = request.result, tx = db.transaction('saves', 'readwrite'); tx.objectStore('saves').put(value);
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => { db.close(); reject(tx.error); };
      }; request.onerror = () => reject(request.error);
    });
    await put(raw);
    repo = await SaveRepository.open();
    try {
      const status = (await repo.list())[0]?.status;
      let loadCode: unknown, loadError = '';
      try { await repo.load('save-a'); } catch (error) {
        if (error && typeof error === 'object' && 'code' in error) loadCode = error.code;
        loadError = error instanceof Error ? error.message : String(error);
      }
      const kept = (await repo.exportRaw('save-a')).records.saves;
      // The fixture has a V1 phone and no birthdays, so it can exercise the V11 load path.
      const legacyMoneyPath = '/src/tests/fixtures/legacyMoney.ts';
      const { legacyMoneyFixture } = await import(legacyMoneyPath);
      await put(legacyMoneyFixture({ ...state, schemaVersion: 11 }));
      return { status, loadCode, loadError, raw, kept };
    } finally { repo.close(); }
  });
  expect(legacyChecked.status).toBe('unreadable');
  expect(legacyChecked.loadCode).toBe('UNSUPPORTED_VERSION');
  expect(legacyChecked.loadError).toBe('当前版本仅支持 V10 至 V17 存档，原始数据已保留');
  expect(legacyChecked.kept).toStrictEqual([{ key: 'save-a', value: legacyChecked.raw }]);
  await page.goto('/#game/save-a'); await page.reload(); await expect(page.locator('.game-layout')).toBeVisible();
  const current = await stored(page);
  expect(current.state.schemaVersion).toBe(17);
  expect(current.state.initialCompanionId).toBe('npc-a'); expect(current.state.contactNpcIds).toEqual(['npc-a']);
  const failed = await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try {
      const state = await repo.load('save-a');
      const before = await repo.exportRaw('save-a');
      let issues: unknown;
      try {
        await repo.save('save-a', state.revision, 'retire', [{ type: 'RetireNpc', commandId: 'retire', npcId: 'scene', expectedIdentityKey: state.npc.scene.identityKey, reason: '旧清理', evidence: '旧候选', retainMemoryIds: [] }]);
      } catch (error) {
        if (!(error && typeof error === 'object' && 'issues' in error)) throw error;
        issues = error.issues;
      }
      return { issues, before, after: await repo.exportRaw('save-a') };
    } finally { repo.close(); }
  });
  expect(failed.issues).toMatchObject([{ code: 'invalid_union', path: [0, 'type'] }]);
  expect(failed.after).toStrictEqual(failed.before);
  await page.reload(); await expect(page.locator('.game-layout')).toBeVisible();
  expect(await stored(page)).toStrictEqual(current); expect(calls).toEqual([]);
});
test('完整关闭浏览器再打开，持久人物与休眠专属档案仍一致', async ({ baseURL }, info) => {
  test.setTimeout(60000);
  const directory = await mkdtemp(join(tmpdir(), 'heijin-npc-v2-'));
  const calls: string[] = [];
  const launch = async () => {
    const context = await chromium.launchPersistentContext(directory, {
      executablePath: process.env.CHROMIUM_PATH, viewport: info.project.use.viewport,
    });
    await context.route('https://**/*', route => { calls.push(route.request().url()); return route.abort(); });
    await context.addInitScript(() => {
      const now = new Date();
      localStorage.setItem('heijin.notices.hidden-on.v1', [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-'));
    });
    return context;
  };
  let context: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    context = await launch(); let page = context.pages()[0]; await page.goto(baseURL!);
    await page.evaluate(async () => {
      const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/npcV2.ts', '/src/domain/npc/profiles.ts', '/src/domain/drafts.ts'];
      const [{ SaveRepository }, { npcV2State }, { hibernateNpcProfile }, { createTurnDraft }] = await Promise.all(paths.map(path => import(path)));
      const state = npcV2State(), repo = await SaveRepository.open();
      try {
        await repo.create(hibernateNpcProfile(state,'special',state.npc.special.identityKey));
        await repo.saveDraft(createTurnDraft(state.saveId,0,'persistent-opening','opening',''),null);
      } finally { repo.close(); }
    });
    await page.goto(baseURL+'#game/save-a'); await expect(page.locator('.game-layout')).toBeVisible();
    const original = await stored(page);
    await context.close(); context = undefined; // closes the Chromium process and its IndexedDB connections
    context = await launch(); page = context.pages()[0];
    await page.goto(baseURL+'#game/save-a'); await expect(page.locator('.game-layout')).toBeVisible();
    expect(await stored(page)).toEqual(original); expect(calls).toEqual([]);
  } finally { await context?.close(); await rm(directory, { recursive:true, force:true }); }
});
