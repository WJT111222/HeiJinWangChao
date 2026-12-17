import { expect, test, type Page } from '@playwright/test';

// The two pages deliberately read the same version before either acquires the Web Lock.
async function select(page: Page, npcId: string) {
  return page.evaluate(async id => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open('pure-love-tabs');
    try {
      const snapshot = Reflect.get(window, 'partnerSnapshot');
      await repo.setManualPartner(snapshot, { npcId: id, identityKey: snapshot.state.npc[id].identityKey });
      return 'saved';
    } catch (error) {
      if (error instanceof Error && 'code' in error) return error.code;
      throw error;
    } finally { repo.close(); }
  }, npcId);
}

test('纯爱档双标签同时选择联系人仅成功一次，刷新后保留原 NPC，零额外请求', async ({ page, context }) => {
  const posts: string[] = [];
  context.on('request', req => { if (req.method() === 'POST') posts.push(req.url()); });
  const other = await context.newPage();
  await Promise.all([page.goto('/'), other.goto('/')]);
  const original = await page.evaluate(async () => {
    const paths = ['/src/tests/fixtures/phone.ts', '/src/services/storage/saveRepository.ts', '/src/domain/pureLove/schema.ts'];
    const [{ phoneGame }, { SaveRepository }, { emptyPureLove }] = await Promise.all(paths.map(path => import(path)));
    const state = phoneGame();
    delete state.harem;
    state.relationshipMode = 'pureLove';
    state.pureLove = emptyPureLove();
    state.haremGenderPreference = 'any';
    Object.assign(state.npc.colleague, { gender: 'male', age: 27 });
    const repo = await SaveRepository.open('pure-love-tabs');
    try {
      const snapshot = { state };
      return (await repo.importBackup(snapshot, (await repo.compareBackup(snapshot)).confirmation)).npc;
    } finally { repo.close(); }
  });
  for (const tab of [page, other]) {
    await tab.evaluate(async () => {
      const path = '/src/services/storage/saveRepository.ts';
      const { SaveRepository } = await import(path);
      const repo = await SaveRepository.open('pure-love-tabs');
      try { Reflect.set(window, 'partnerSnapshot', await repo.loadGame('phone-fixture')); }
      finally { repo.close(); }
    });
  }
  const results = await Promise.all([select(page, 'partner'), select(other, 'colleague')]);
  expect(results.filter(value => value === 'saved')).toHaveLength(1);
  expect(['STORY_BUSY', 'REVISION_CONFLICT']).toContain(results.find(value => value !== 'saved'));
  await other.reload();
  const restored = await other.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open('pure-love-tabs');
    try { return await repo.load('phone-fixture'); } finally { repo.close(); }
  });
  const love = restored.pureLove;
  expect(Object.keys(love.segments)).toEqual([love.activeSegmentId]);
  expect(love.segments[love.activeSegmentId]).toMatchObject({
    npcId: results[0] === 'saved' ? 'partner' : 'colleague', origin: 'manual', status: 'unconfirmed',
  });
  expect(restored.npc).toEqual(original);
  expect(posts).toEqual([]);
});

for (const version of [16, 17]) test(`V${version} 旧标签在升级时关闭，旧数据库连接不能覆盖、删除或重开`, async ({ page, context }) => {
  const name = 'pure-love-upgrade-' + version;
  await page.goto('/');
  const old = await page.evaluate(async ({ name, version }) => {
    const path = '/src/tests/fixtures/storageHistory.ts';
    const { installHistoricalDatabase, storageHistory } = await import(path);
    const fixture = storageHistory.find((entry: { kind: string; version: number }) => entry.kind === 'saves' && entry.version === version);
    await installHistoricalDatabase({ ...fixture, name });
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const op = indexedDB.open(name, version);
      op.onsuccess = () => resolve(op.result);
      op.onerror = () => reject(op.error);
    });
    db.onversionchange = () => db.close();
    Reflect.set(window, 'oldSaveConnection', db);
    const read = db.transaction('saves').objectStore('saves').getAll();
    return new Promise<{ saveId: string }[]>((resolve, reject) => {
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
  }, { name, version });
  expect(old.length).toBeGreaterThan(0);
  const modern = await context.newPage();
  await modern.goto('/');
  const created = await modern.evaluate(async ({ name, version }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/game.ts', '/src/domain/pureLove/schema.ts'];
    const [{ SaveRepository }, { game }, { emptyPureLove }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open(name);
    try {
      const created = await repo.create({ ...game('pure-new'), relationshipMode: 'pureLove', pureLove: emptyPureLove() });
      if (version === 17) {
        await repo.diaries.setAutomatic(created.saveId, null, false);
        created.pureLove.autoDiary = false;
      }
      return created;
    }
    finally { repo.close(); }
  }, { name, version });
  const results = await page.evaluate(async ({ name, version, stale }) => {
    const db: IDBDatabase = Reflect.get(window, 'oldSaveConnection');
    const attempt = (write: (store: IDBObjectStore) => void) => {
      try { write(db.transaction('saves', 'readwrite').objectStore('saves')); return 'unexpected-success'; }
      catch (error) { return (error as DOMException).name; }
    };
    const overwrite = attempt(store => store.put({ ...stale, saveId: 'pure-new' }));
    const deletion = attempt(store => store.delete('pure-new'));
    const reopen = await new Promise<string>(resolve => {
      const op = indexedDB.open(name, version);
      op.onerror = () => resolve(op.error?.name ?? '');
      op.onsuccess = () => { op.result.close(); resolve('unexpected-success'); };
    });
    return { overwrite, deletion, reopen };
  }, { name, version, stale: old[0] });
  expect(results).toEqual({ overwrite: 'InvalidStateError', deletion: 'InvalidStateError', reopen: 'VersionError' });
  const current = await modern.evaluate(async ({ name, ids }) => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open(name);
    try { return await Promise.all(ids.map(async id => (await repo.exportRaw(id)).records.saves[0].value)); }
    finally { repo.close(); }
  }, { name, ids: [...old.map(row => row.saveId), 'pure-new'] });
  expect(current).toEqual([...old, created]);
});
