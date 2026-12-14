import { afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { importWorldbookValue } from '../domain/worldbook/importWorldbook';
import { insertPlayerWorldbook, worldbookWire } from '../prompts/playerWorldbook';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { prepareWorldbookRequest, settingText } from '../services/worldbook/injection';

afterEach(() => vi.unstubAllGlobals());

it('创角扫描只取字符串值，按原有字段顺序保留重复值、行内换行和长文本尾部', () => {
  const tail = '城'.repeat(8200) + '港口';
  const request = { kind: 'system', config: { 名称: '  海湾 ', rules: [false, 12, null, { value: '潮汐\n海湾' }] }, idea: tail };
  expect(settingText([request, [' ', ' 海湾 ', undefined]])).toBe('system\n海湾\n潮汐\n海湾\n' + tail + '\n海湾');
  expect(settingText([{}, [], null, '  '])).toBe('');
});

it('创角按主书优先保留同文条目，跨位置只入包一次，普通回合仍分别入包', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error('open');
  const lib = opened.library;
  try {
    const start = await lib.createBook('主书');
    if (!start.ok) throw Error('create');
    const { bookId, versionId } = start.release;
    const main = await lib.reviseBook(bookId, {
      purpose: 'main',
      add: [{ entryId: 'port', keys: ['物流'], content: '港口', position: 0 }],
    }, { baseVersionId: versionId });
    expect(main.ok).toBe(true);
    expect(await lib.setSlot(0, bookId)).toMatchObject({ ok: true });
    const imported = await importWorldbookValue({
      name: '位置',
      entries: [
        { uid: 1, content: '港口', position: 0, order: 300 },
        { uid: 2, content: '段后', position: 1, order: 250 },
        { uid: 3, content: '示例', position: 5, order: 240 },
        { uid: 4, content: '浅层', position: 4, depth: 1, order: 230 },
        { uid: 5, content: '深层', position: 4, depth: 6, order: 220 },
        { uid: 6, content: '段后', position: 3, order: 210 },
        { uid: 7, content: '旁路', position: 7, outletName: 'other', order: 200 },
      ].map(entry => ({ ...entry, key: ['物流'], comment: '资料' + entry.uid })),
    });
    if (!imported.ok) throw Error('import');
    expect(await lib.install(imported.release)).toMatchObject({ ok: true });
    expect(await lib.setEnabled(imported.release.bookId, true)).toMatchObject({ ok: true });
    const view = await lib.worldview();
    const messages = [{ role: 'user' as const, content: '物流' }];
    for (const creation of [true, false]) {
      const { playerWorldbook, report } = await prepareWorldbookRequest({
        view, messages, creation, channel: creation ? 'creation.appearance' : 'story',
        scan: { messages: ['物流'], messageCount: 1, seed: 'placement' },
      });
      const wire = worldbookWire(playerWorldbook, selection => ({
        init: { body: JSON.stringify(insertPlayerWorldbook(messages, selection)) },
      }));
      const sent = JSON.parse(wire.init.body);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual(messages[0]);
      const contents = JSON.parse(sent[0].content.split('<PLAYER_WORLDBOOK>')[1].split('</PLAYER_WORLDBOOK>')[0]).entries;
      expect(contents).toEqual(creation
        ? ['港口', '段后', '示例', '浅层', '深层']
        : ['港口', '港口', '段后', '段后', '示例', '深层', '浅层']);
      expect(report.included).toBe(contents.length);
      expect(report.rows.filter(row => row.reason === '重复内容已合并')).toHaveLength(creation ? 2 : 0);
      expect(report.rows.find(row => row.title.endsWith('资料1'))?.included).toBe(!creation);
    }
  } finally {
    lib.close();
  }
});
