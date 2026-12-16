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
