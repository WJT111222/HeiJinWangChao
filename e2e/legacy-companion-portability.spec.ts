import { expect, test } from './helpers/test';

for (const source of ['旧创角草稿', '旧单同伴开局包'] as const) {
  test(`${source}直接建档，导入全新浏览器后保留初始同伴原始档案`, async ({ page, browser, isMobile }) => {
    const posts: string[] = [];
    await page.route('**/*', route => {
      if (route.request().method() !== 'POST') return route.continue();
      posts.push(route.request().url());
      return route.abort();
    });
    await page.goto('/');
    const authored = await page.evaluate(async source => {
      const { legacySingleCompanionCreation } = await import('/src/tests/fixtures/initialCompanions.ts' as string);
      const { creationKey } = await import('/src/ui/creation/model.ts' as string);
      const { OpeningPackStore } = await import('/src/ui/creation/openingPacks.ts' as string);
      const form = legacySingleCompanionCreation();
      if (source === '旧创角草稿') {
        // Step 6 in the issued V1 draft is the final confirmation step.
        localStorage.setItem(creationKey, JSON.stringify({ ...form, version: 1, step: 6 }));
      } else {
        const pack = new OpeningPackStore(localStorage).save('旧单同伴开局包', form);
        if ('companions' in pack.settings) throw new Error('夹具必须使用旧版单同伴字段');
      }
      return form.companion;
    }, source);
    await page.reload();
    await page.getByRole('button', { name: /开始新游戏/ }).click();
    if (source === '旧单同伴开局包') {
      await page.getByRole('button', { name: '我的开局包', exact: true }).click();
      await page.getByRole('radio', { name: /旧单同伴开局包/ }).check();
      await page.getByRole('button', { name: '套用开局包', exact: true }).click();
      await page.getByRole('button', { name: '确认替换并套用' }).click();
    }
    await expect(page.getByRole('heading', { name: '确认与开局', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
    await expect(page.locator('.game-layout')).toBeVisible();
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
    const fresh = await browser.newContext({ viewport: page.viewportSize(), isMobile, hasTouch: isMobile });
    try {
      const receivingTab = await fresh.newPage();
      await receivingTab.goto('/');
      const imported = await receivingTab.evaluate(async ({ text, saveId }) => {
        const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
        const { parseBackup } = await import('/src/services/storage/backup.ts' as string);
        const { companionProfileKey, loadCompanionProfile } = await import('/src/services/local/companionProfile.ts' as string);
        const { playerView } = await import('/src/ui/panels/playerView.ts' as string);
        const repository = await SaveRepository.open();
        try {
          const before = await repository.list();
          const [entry] = (await parseBackup(text)).entries;
          if (!entry.ok) throw new Error(entry.code);
          const comparison = await repository.compareBackup(entry);
          await repository.importBackup(entry, comparison.confirmation);
          const state = await repository.load(saveId);
          const view = playerView(state, loadCompanionProfile(localStorage, state));
          return { before, kind: comparison.kind, version: state.schemaVersion, id: state.initialCompanionId,
            localProfile: localStorage.getItem(companionProfileKey(saveId)),
            archive: state.initialCompanionProfiles?.companion, visible: view.npc[0].authoredProfile };
        } finally { repository.close(); }
      }, exported);
      expect(imported).toEqual({ before: [], kind: 'new', version: 16, id: 'companion', localProfile: null,
        archive: imported.visible, visible: {
          version: 1, saveId: exported.saveId, npcId: 'companion',
          identityKey: exported.saveId + ':initial-companion', name: authored.name, identity: authored.identity,
          relationshipText: authored.relationship, profile: {
            age: Number(authored.age), appearance: authored.appearance, temperament: authored.personality,
            skills: authored.skills.split('\n'), background: authored.background,
          },
        } });
    } finally { await fresh.close(); }
    expect(posts).toEqual([]);
  });
}
