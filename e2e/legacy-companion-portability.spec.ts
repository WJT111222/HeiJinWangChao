import { expect, test } from './helpers/test';
import legacy from '../src/tests/fixtures/legacy-companion-creation.json' with { type: 'json' };

for (const source of ['旧创角草稿', '旧单同伴开局包'] as const) {
  test(`${source}直接建档，导入全新浏览器后保留初始同伴原始档案`, async ({ page, browser, baseURL, isMobile }) => {
    const posts: string[] = [];
    const origin = new URL(baseURL!).origin;
    const watchRequests = async (tab: typeof page) => {
      tab.on('request', request => {
        if (request.method() === 'POST') posts.push(request.url());
      });
      await tab.route(url => url.origin !== origin, route => route.abort());
    };
    const seed = source === '旧创角草稿' ? legacy.draft : legacy.pack;
    const authored = source === '旧创角草稿' ? legacy.draft.value.companion : legacy.pack.value.settings.companion;
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), seed);
    await watchRequests(page);
    await page.goto('/');
    await page.getByRole('button', { name: /开始新游戏/ }).click();
    if (source === '旧单同伴开局包') {
      await page.getByRole('button', { name: '我的开局包', exact: true }).click();
      await page.getByRole('radio', { name: /旧单同伴开局包/ }).check();
      await page.getByRole('button', { name: '套用开局包', exact: true }).click();
      await page.getByRole('button', { name: '确认替换并套用' }).click();
    }
    await expect(page.getByRole('heading', { name: '确认与开局', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
    await expect(page).toHaveURL(/#game\//);
    const exported = await page.evaluate(async () => {
      const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
      const { serializeBackup } = await import('/src/services/storage/backup.ts' as string);
      const { companionProfileKey } = await import('/src/services/local/companionProfile.ts' as string);
      const repository = await SaveRepository.open();
      try {
        const saveId = location.hash.slice(6);
        const entries = await repository.exportBackup([saveId]);
        return { text: await serializeBackup(entries, 'test'), saveId,
          localProfile: localStorage.getItem(companionProfileKey(saveId)) };
      } finally { repository.close(); }
    });
    expect(exported.localProfile).toBeNull();
    const fresh = await browser.newContext({ baseURL, viewport: page.viewportSize(), isMobile, hasTouch: isMobile });
    try {
      const receivingTab = await fresh.newPage();
      await watchRequests(receivingTab);
      await receivingTab.route('**/__companion-backup-import', route => route.fulfill({
        contentType: 'text/html', body: '<!doctype html><title>同伴备份导入测试</title>',
      }));
      await receivingTab.goto('/__companion-backup-import');
      const imported = await receivingTab.evaluate(async ({ text, saveId }) => {
        const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
        const { parseBackup } = await import('/src/services/storage/backup.ts' as string);
        const { companionProfileKey, companionProfiles } = await import('/src/services/local/companionProfile.ts' as string);
        const repository = await SaveRepository.open();
        try {
          const before = await repository.list();
          const [entry] = (await parseBackup(text)).entries;
          if (!entry.ok) throw new Error(entry.code);
          const comparison = await repository.compareBackup(entry);
          await repository.importBackup(entry, comparison.confirmation);
          const state = await repository.load(saveId);
          return { before, kind: comparison.kind, version: state.schemaVersion, id: state.initialCompanionId,
            localProfile: localStorage.getItem(companionProfileKey(saveId)),
            archive: state.initialCompanionProfiles?.companion, visible: companionProfiles(state) };
        } finally { repository.close(); }
      }, exported);
      expect(imported).toEqual({ before: [], kind: 'new', version: 17, id: 'companion', localProfile: null,
        archive: imported.visible[0], visible: [{
          version: 1, saveId: exported.saveId, npcId: 'companion',
          identityKey: exported.saveId + ':initial-companion', name: authored.name, identity: authored.identity,
          relationshipText: authored.relationship, profile: {
            age: Number(authored.age), appearance: authored.appearance, temperament: authored.personality,
            skills: authored.skills.split('\n'), background: authored.background,
          },
        }] });
    } finally { await fresh.close(); }
    expect(posts).toEqual([]);
  });
}
