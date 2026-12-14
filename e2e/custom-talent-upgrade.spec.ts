import { test, expect } from './helpers/test';
import { buildSaveV15, openSaveV15 } from './helpers/saveV15';
import { goToCreationStep } from './helpers/creation';

let assets: Awaited<ReturnType<typeof buildSaveV15>>;
test.beforeAll(async () => {
  assets = await buildSaveV15(test.info());
});

test(
  'main V15 旧页面不能改写自定义天赋存档、创角草稿或开局包',
  { tag: '@ui-webkit' },
  async ({ page, context }) => {
    const old = await context.newPage();
    const client = await openSaveV15(old, assets);
    await goToCreationStep(old, 3);
    const name = old.getByLabel('姓名', { exact: true });
    await name.fill('旧稿');
    await old.getByLabel('年龄', { exact: true }).fill('29');
    await old.getByRole('radio', { name: '女性', exact: true }).check();
    const before = await client.evaluate(async ({ client: c, repo }) => {
      const create = (id: string, talentId?: string) =>
        c.createProfileSave(repo, { ...c.initialCompanionCreation(0), saveId: id, talentId }, c.defaultSettings());
      await create('original');
      await create('official', 'golden_edict');
      const source = await c.SaveRepository.open('old-backup');
      try {
        await c.createProfileSave(
          source,
          { ...c.initialCompanionCreation(0), saveId: 'overwrite' },
          c.defaultSettings()
        );
        const backup = await c.serializeBackup(await source.exportBackup(['overwrite']), 'old');
        const entry = (await c.parseBackup(backup)).entries[0];
        if (!entry.ok) throw Error('old backup not readable');
        return { backup, rows: await Promise.all(['original', 'official'].map((id) => repo.exportRaw(id))) };
      } finally {
        source.close();
      }
    });
    // V16 连接建立后旧版界面会禁用操作。先在旧页仍有写权限时验证草稿的独立边界。
    await page.goto('/prompts/manifest.json');
    const draft = () => page.evaluate(() => localStorage.getItem('heijin.creation.v2'));
    const legacy = () => old.evaluate(() => localStorage.getItem('heijin.creation.v1'));
    const legacyText = await legacy();
    const chosen = await page.evaluate(async () => {
      const [
        { readCreationDraft, copyLegacyDraft },
        { writeDocument },
        { CreationSchema, creationKey, creationStep },
        { originalTalent },
      ] = await Promise.all(
        [
          '/src/ui/creation/draftStorage.ts',
          '/src/services/local/documents.ts',
          '/src/ui/creation/model.ts',
          '/src/tests/fixtures/talentStorageBrowser.ts',
        ].map((path) => import(path))
      );
      const source = readCreationDraft(localStorage);
      if (!source.legacy) throw Error('missing old draft');
      copyLegacyDraft(localStorage, source.form);
      return writeDocument(localStorage, creationKey, CreationSchema, {
        ...source.form,
        step: creationStep.profession,
        customTalent: originalTalent(),
      });
    });
    expect(chosen.person.name).toBe('旧稿');
    expect(await legacy()).toBe(legacyText);
    const saved = await draft();
    expect(JSON.parse(saved!)).toEqual(chosen);
    await name.fill('旧页继续编辑');
    expect(JSON.parse((await legacy())!).person.name).toBe('旧页继续编辑');
    const edited = (await draft()) === saved;
    await old.getByRole('button', { name: '清空重填', exact: true }).click();
    await old.getByRole('button', { name: '确认清空' }).click();
    expect(await legacy()).toBeNull();
    const reset = (await draft()) === saved;
    console.log('V15_DRAFT', JSON.stringify({ edited, reset }));
    expect({ edited, reset }).toEqual({ edited: true, reset: true });
    // 保留旧连接，并携带旧客户端实际签发的备份覆盖确认跨越升级。
    const pending = await client.evaluateHandle(async ({ repo }) => {
      const [entry] = await repo.exportBackup(['official']);
      const compared = await repo.compareBackup(entry);
      return { entry, confirmation: compared.confirmation };
    });
    const modern = await page.evaluateHandle(async (customTalent) => {
      const [
        { SaveRepository, saveDatabaseVersion },
        { initialCompanionCreation },
        { createProfileSave },
        { OpeningPackStore },
        { defaultSettings },
        { talentLibrary },
      ] = await Promise.all(
        [
          '/src/services/storage/saveRepository.ts',
          '/src/tests/fixtures/initialCompanions.ts',
          '/src/ui/creation/model.ts',
          '/src/ui/creation/openingPacks.ts',
          '/src/ui/settings/model.ts',
          '/src/services/storage/talentLibrary.ts',
        ].map((path) => import(path))
      );
      const repo = await SaveRepository.open();
      const form = { ...initialCompanionCreation(0), customTalent };
      await talentLibrary.save(customTalent);
      for (const saveId of ['remove', 'overwrite'])
        await createProfileSave(repo, { ...form, saveId }, defaultSettings());
      const pack = new OpeningPackStore(localStorage).save('自定义天赋', form);
      return { repo, pack, saveDatabaseVersion };
    }, chosen.customTalent);
    const fresh = await modern.evaluate(async ({ repo, pack, saveDatabaseVersion }) => ({
      pack,
      saveDatabaseVersion,
      rows: await Promise.all(['original', 'official'].map((id) => repo.exportRaw(id))),
      created: await Promise.all(['remove', 'overwrite'].map((id) => repo.exportRaw(id))),
    }));
    expect(fresh.rows).toEqual(before.rows);
    const attempts = await client.evaluate(
      async ({ client: c, repo, closed }, { backup, packId, pending }) => {
        async function outcome(work: () => unknown) {
          try {
            await work();
            return 'succeeded';
          } catch (e) {
            return e instanceof Error || e instanceof DOMException ? e.name : 'unknown';
          }
        }
        const entry = (await c.parseBackup(backup)).entries[0];
        const write = await outcome(() => repo.create({ ...entry.state, saveId: 'late-write' }));
        const remove = await outcome(() => repo.deleteUnreadable('remove'));
        const stale = await outcome(() => repo.importBackup(pending.entry, pending.confirmation, { overwrite: true }));
        let newRepo;
        const reopen = await outcome(async () => {
          newRepo = await c.SaveRepository.open();
        });
        const writer = newRepo ?? repo;
        let kind;
        const overwrite = await outcome(async () => {
          const comparison = await writer.compareBackup(entry);
          kind = comparison.kind;
          await writer.importBackup(entry, comparison.confirmation, { overwrite: true });
        });
        writer.close();
        const store = new c.OpeningPackStore(localStorage);
        const pack = [
          await outcome(() => store.rename(packId, '旧名')),
          await outcome(() => store.save('旧包', c.initialCompanionCreation(0), packId)),
          await outcome(() => store.delete(packId)),
        ];
        return { closed: closed(), write, remove, reopen, kind, overwrite, stale, pack };
      },
      { backup: before.backup, packId: fresh.pack.id, pending }
    );
    const after = await modern.evaluate(async ({ repo }) => {
      try {
        const keys = (await repo.list()).map((s: { saveId: string }) => s.saveId);
        return {
          rows: await Promise.all(['original', 'official'].map((id) => repo.exportRaw(id))),
          created: await Promise.all(
            ['remove', 'overwrite'].filter((id) => keys.includes(id)).map((id) => repo.exportRaw(id))
          ),
          custom: (await repo.load('overwrite')).protagonist.customTalent?.name ?? 'none',
          statuses: (await repo.list()).map((s: { saveId: string }) => s.saveId).sort(),
        };
      } finally {
        repo.close();
      }
    });
    console.log(
      'V15_SAVES',
      JSON.stringify({ version: fresh.saveDatabaseVersion, attempts, ids: after.statuses, custom: after.custom })
    );
    expect(fresh.saveDatabaseVersion).toBe(16);
    expect(attempts).toMatchObject({
      closed: 1,
      write: 'InvalidStateError',
      remove: 'InvalidStateError',
      reopen: 'VersionError',
      overwrite: 'InvalidStateError',
      stale: 'InvalidStateError',
    });
    expect(attempts.pack).toEqual(['ZodError', 'ZodError', 'ZodError']);
    expect(after.created).toEqual(fresh.created);
    expect(after.rows).toEqual(before.rows);
    expect(after.custom).toBe(chosen.customTalent.name);
    expect(after.statuses).toEqual(['official', 'original', 'overwrite', 'remove']);
    await expect(old.getByText(/其他页面正在升级本机存档库/)).toBeVisible();
    await expect(old.getByRole('button', { name: '清空重填', exact: true })).toBeDisabled();
    await page.goto('/#create');
    const radio = page.getByRole('radio', { name: '自定义天赋 · 观微' });
    await expect(radio).toBeChecked();
    await page.getByRole('radio', { name: '天工奇才', exact: true }).check();
    await radio.check();
    await page.reload();
    await expect(radio).toBeChecked();
    expect(JSON.parse((await draft())!).customTalent).toEqual(chosen.customTalent);
    expect(await legacy()).toBeNull();
    expect(
      await page.evaluate(
        async () =>
          new (await import('/src/ui/creation/openingPacks.ts' as string)).OpeningPackStore(localStorage).list().packs
      )
    ).toEqual([fresh.pack]);
  }
);
