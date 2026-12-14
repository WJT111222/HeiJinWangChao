import { expect, test } from './helpers/test';
import { openSettings } from './helpers/gameLayout';
import { openV4Page } from './helpers/worldbookV4';
import { stageFixtureReply, variableReply } from '../src/tests/fixtures/variableReply';
import type { Page } from '@playwright/test';

async function database(page: Page) {
  return page.evaluate(async () => {
    const opened = indexedDB.open('heijinwangchao-worldbooks');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      opened.onsuccess = () => resolve(opened.result);
      opened.onerror = () => reject(opened.error);
    });
    try {
      const stores = [...db.objectStoreNames];
      const tx = db.transaction(stores);
      const read = (op: IDBRequest) =>
        new Promise((resolve, reject) => {
          op.onsuccess = () => resolve(op.result);
          op.onerror = () => reject(op.error);
        });
      const rows = await Promise.all(
        stores.map(async (name) => {
          const store = tx.objectStore(name);
          return [name, ...(await Promise.all([read(store.getAllKeys()), read(store.getAll())]))];
        })
      );
      return { version: db.version, rows };
    } finally {
      db.close();
    }
  });
}

test(
  'main V4 与新版同源并存，旧连接和重连都不能改槽位或破坏草稿冻结版本',
  { tag: '@ui-webkit' },
  async ({ page, context }, info) => {
    const legacy = await context.newPage();
    const client = await openV4Page(legacy, info);
    const { ids, version } = await client.evaluate(async ({ lib }) => {
      if (!(await lib.setOfficial(undefined, false)).ok) throw Error('official');
      const ids: string[] = [];
      for (let i = 0; i < 4; i++) {
        const {
          release: { bookId, versionId },
        } = await lib.createBook('V4书籍' + i);
        const r = await lib.reviseBook(
          bookId,
          {
            purpose: i === 3 ? 'ordinary' : 'main',
            add: [
              { entryId: 'base', constant: true, content: 'BASE_OLD_' + i },
              { entryId: 'hit', keys: ['用餐'], content: 'HIT_OLD_' + i },
            ],
          },
          { baseVersionId: versionId }
        );
        if (!r.ok || (i !== 2 && !(await lib.setEnabled(bookId, true)).ok)) throw Error('seed');
        ids.push(bookId);
      }
      const prior = await lib.captureWorldview('legacy-save', 'owner', 'generation');
      return { ids, version: prior.books.find((b: { bookId: string }) => b.bookId === ids[0]).versionId as string };
    });
    const old = await database(legacy);
    expect(old.version).toBe(4);
    const wires: string[] = [];
    await page.route('https://worldview-source.mock.invalid/**', async (route) => {
      const body = route.request().postDataJSON();
      wires.push(JSON.stringify(body));
      const content =
        body.model === 'story'
          ? '<正文>王先生在南城散步。经过十分钟，主角完成用餐。</正文><短期记忆>用餐</短期记忆><变量规划>[]</变量规划>'
          : stageFixtureReply('entities', variableReply({ commands: [] }));
      await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
    });
    await page.goto('/');
    await page.evaluate(async () => {
      const { WorldbookLibrary } = await import('/src/services/storage/worldbookLibrary.ts' as string);
      const opened = await WorldbookLibrary.open();
      if (!opened.ok) throw Error(opened.code);
      opened.library.close();
    });
    const current = await database(page);
    expect(current.rows).toEqual(old.rows);
    await page.evaluate(async (ids) => {
      const { WorldbookLibrary } = await import('/src/services/storage/worldbookLibrary.ts' as string);
      const { library: lib } = await WorldbookLibrary.open();
      try {
        const shelf = await lib.shelf();
        if (!(await lib.setSlots(ids.slice(0, 2), shelf.selection)).ok) throw Error('slots');
      } finally {
        lib.close();
      }
    }, ids);
    const action = (op: string) =>
      page.evaluate(async (op) => (await import('/src/tests/fixtures/worldviewBrowser.ts' as string)).action(op), op);
    await action('seed');
    await action('story');
    const frozen = await database(page);
    const attempts = await client.evaluate(
      async ({ lib, open, changes }, { ids, version }) => {
        const retained = await lib.setOfficial();
        const result = await open();
        const writer = result.ok ? result.library : lib;
        try {
          const enable = await writer.setEnabled(ids[2], true);
          const edit = await writer.reviseBook(
            ids[0],
            { entries: { hit: { content: 'OLD_EDIT' } } },
            { baseVersionId: version }
          );
          const remove = await writer.deleteBook(ids[1]);
          const lower = indexedDB.open('heijinwangchao-worldbooks', 4);
          const reopen = await new Promise((resolve) => {
            lower.onsuccess = () => {
              lower.result.close();
              resolve('opened');
            };
            lower.onerror = () => resolve(lower.error?.name);
          });
          return {
            changes,
            retained: retained.ok,
            reconnected: result.ok,
            reopen,
            enable: enable.ok,
            edit: edit.ok,
            remove: remove.ok,
          };
        } finally {
          writer.close();
        }
      },
      { ids, version }
    );
    const after = await database(page);
    const releases = after.rows.find((row) => row[0] === 'releases')![2] as {
      release: { entries: { content: string }[] };
    }[];
    const evidence = {
      version: current.version,
      ...attempts,
      unchanged: JSON.stringify(frozen) === JSON.stringify(after),
      retainedKeywords: releases
        .flatMap((r) => r.release.entries.map((e) => e.content))
        .filter((t) => t.startsWith('HIT_OLD_'))
        .sort(),
    };
    await info.attach('v4-writes.json', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
    expect(evidence).toEqual({
      version: 5,
      changes: [[4, 5]],
      retained: false,
      reconnected: false,
      reopen: 'VersionError',
      enable: false,
      edit: false,
      remove: false,
      unchanged: true,
      retainedKeywords: ['HIT_OLD_0', 'HIT_OLD_1', 'HIT_OLD_2', 'HIT_OLD_3'],
    });
    expect(after.rows).toEqual(frozen.rows);
    await page.evaluate(async (ids) => {
      const { WorldbookLibrary } = await import('/src/services/storage/worldbookLibrary.ts' as string);
      const { library: lib } = await WorldbookLibrary.open();
      try {
        if ((await lib.setEnabled(ids[2], true)).code !== 'slots_full') throw Error('slot protection');
        const previous = await lib.readWorldview('legacy-save', 'owner', 'generation');
        const version = previous.books.find((b: { bookId: string }) => b.bookId === ids[0]).versionId;
        if (
          !(await lib.reviseBook(ids[0], { entries: { hit: { content: 'V5_EDIT' } } }, { baseVersionId: version }))
            .ok ||
          !(await lib.deleteBook(ids[1])).ok
        )
          throw Error('new edit/delete');
      } finally {
        lib.close();
      }
    }, ids);
    await page.reload();
    await action('entities');
    expect(wires).toHaveLength(2);
    for (const wire of wires) {
      for (const i of [0, 1, 3])
        for (const prefix of ['BASE_OLD_', 'HIT_OLD_']) expect(wire.split(prefix + i)).toHaveLength(2);
      expect(wire).not.toMatch(/OLD_EDIT|V5_EDIT|HIT_OLD_2/);
    }
    const report = await page.evaluate(
      async () => (await import('/src/services/worldbook/injection.ts' as string)).recentInjections()[0]
    );
    expect(report.via).toBe('worker');
    await legacy.close();
  }
);

test('旧连接阻塞时提示关闭，释放后原地重试；过期页面不自动刷新', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto('/');
  const blocker = await other.evaluateHandle(async () => {
    const db = indexedDB.open('heijinwangchao-worldbooks', 4);
    return new Promise<IDBDatabase>((resolve, reject) => {
      db.onsuccess = () => resolve(db.result);
      db.onerror = () => reject(db.error);
    });
  });
  await page.goto('/');
  const documentBefore = await page.evaluateHandle(() => document);
  await openSettings(page);
  await page.getByRole('button', { name: /^世界书/ }).click();
  const notice = page.locator('.worldbook-library').getByRole('alert');
  await expect(notice).toContainText('关闭旧标签页');
  await expect(page.getByText('还没有导入任何世界书。')).toHaveCount(0);
  await blocker.evaluate((db) => db.close());
  await page.getByRole('button', { name: '重试读取书库' }).click();
  await expect(page.getByRole('heading', { name: '内置主世界书' })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await other.evaluate(async () => {
    const op = indexedDB.open('heijinwangchao-worldbooks', 6);
    await new Promise<void>((resolve, reject) => {
      op.onsuccess = () => {
        op.result.close();
        resolve();
      };
      op.onblocked = () => reject(Error('stale connection'));
      op.onerror = () => reject(op.error);
    });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(notice).toContainText('当前页面版本过旧');
  await expect(notice).toContainText('生成结束后');
  expect(await documentBefore.evaluate((doc) => doc === document)).toBe(true);
  await other.close();
});
