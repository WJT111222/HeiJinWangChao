import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { defaultWorldbookPreferences } from '../domain/worldbook/preferences';
import { conservativeTokens } from '../domain/worldbook/triggerSupport';
import { importWorldbookValue } from '../domain/worldbook/importWorldbook';
import { foundationMessage, insertPlayerWorldbook } from '../prompts/playerWorldbook';
import { tavernWire } from '../presets/tavern/wire';
import { newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { channelSnapshot } from '../services/ai/snapshot';
import { prepareWorldbookRequest, recentInjections } from '../services/worldbook/injection';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';

let fixture: Awaited<ReturnType<typeof seed>>;
beforeAll(async () => {
  fixture = await seed();
});
afterAll(() => {
  fixture.lib.close();
  vi.unstubAllGlobals();
});

const history = Array.from({ length: 6 }, (_, i) => ({ role: 'user' as const, content: '存档事实' + i }));
const messages = [
  { role: 'system' as const, content: '核心协议' },
  ...history,
  { role: 'user' as const, content: '输出约束' },
];
const output = 4096;
const raw = {
  messages,
  n: 1,
  stream: false,
  chat_completion_source: 'custom',
  custom_prompt_post_processing: '',
  tools: [
    {
      type: 'function',
      function: { name: 'deliver', description: '工具说明'.repeat(400), parameters: { type: 'object' } },
    },
  ],
};
const scan = { messages: ['港口'], messageCount: 2, seed: 'test' };
const special = '"<>&\\\t\n\u0001';
const ordinary = Array.from({ length: 90 }, (_, i) => ({
  entryId: 'N' + i,
  keys: ['港口'],
  content: 'N' + i + '_' + (i % 10 === 0 ? special : ''),
  position: i % 7,
  depth: i % 6,
}));
const mains = [
  { entryId: 'A', keys: ['港口'], content: 'MAIN_A', order: 200 },
  { entryId: 'B', keys: ['港口'], content: 'MAIN_B' + '舟'.repeat(180), order: 100 },
];

async function seed() {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error('open');
  const lib = opened.library;
  const initial = await lib.createBook('主');
  if (!initial.ok) throw Error('create');
  const { bookId, versionId } = initial.release;
  const saved = await lib.reviseBook(
    bookId,
    { purpose: 'main', add: [{ entryId: 'base', constant: true, content: '常驻资料' }, ...mains] },
    { baseVersionId: versionId }
  );
  if (!saved.ok || !(await lib.setSlot(0, bookId)).ok) throw Error('enable');
  const imported = await importWorldbookValue({
    name: '普通',
    entries: Object.fromEntries(
      ordinary.map((e, uid) => [
        uid,
        {
          uid,
          key: e.keys,
          comment: e.entryId,
          position: e.position,
          depth: e.depth,
          content: e.content,
          order: 200 - uid,
        },
      ])
    ),
  });
  if (
    !imported.ok ||
    !(await lib.install(imported.release)).ok ||
    !(await lib.setEnabled(imported.release.bookId, true)).ok
  )
    throw Error('import');
  const view = await lib.worldview();
  return { lib, view, foundation: foundationMessage(view)! };
}

it.each(['openai', 'gemini', 'anthropic'] as const)(
  '%s 以最终工具请求为准，先减普通条目，再减主书关键词，必要输入单独超限才阻止',
  async (protocol) => {
    const { lib, view, foundation } = fixture;
    const store = { getItem: () => 'fixture-secret', setItem() {}, removeItem() {} };
    const channel = newChannel(protocol);
    channel.parameters.maxOutputTokens = output;
    const snapshot = channelSnapshot(channel, new CredentialVault(store, store), 'fixture');
    const base = tavernWire(snapshot, raw, undefined, { foundation }).init.body;
    const required = conservativeTokens(base) + 12 * messages.length + output;
    for (const spare of [900, 250, 0, -1]) {
      const contextTokens = required + spare;
      await lib.savePreferences({ ...defaultWorldbookPreferences, contextTokens, budgetPercent: 100 });
      const request = await prepareWorldbookRequest({
        channel: 'story',
        messages,
        scan,
        history,
        view,
        foundation,
        output,
      });
      const wire = tavernWire(snapshot, raw, undefined, request.playerWorldbook).init.body;
      if (spare < 0) {
        expect(wire).toBe(base);
        expect(() => request.verifyWire(wire)).toThrow();
        continue;
      }
      request.verifyWire(wire);
      const report = recentInjections()[0];
      expect(report.wireTokens).toBe(conservativeTokens(wire));
      expect(report.optionalTokens).toBe(conservativeTokens(wire) - conservativeTokens(base));
      expect(report.wireTokens! + output + 12 * messages.length).toBeLessThanOrEqual(contextTokens);
      expect(JSON.parse(wire).tools).toEqual(JSON.parse(base).tools);
      for (const text of ['核心协议', '常驻资料', '输出约束', ...history.map((h) => h.content)])
        expect(wire.split(text)).toHaveLength(2);
      expect(wire.includes('MAIN_A')).toBe(spare > 0);
      expect(wire.includes('MAIN_B')).toBe(spare === 900);
      const sent = ordinary.filter((e) => wire.includes(e.entryId + '_'));
      if (spare === 900) {
        expect(sent.length).toBeGreaterThan(0);
        expect(sent.length).toBeLessThan(ordinary.length);
        expect(wire).toContain('\\\\u003c');
        expect(wire.split('<PLAYER_WORLDBOOK>').length).toBeGreaterThan(2);
      } else expect(sent).toHaveLength(0);
      if (!spare) expect(wire).toBe(base);
      const included = [...mains.filter((e) => wire.includes(e.content)), ...sent];
      expect(
        report.rows
          .filter((r) => r.included)
          .map((r) => r.title.split(' · ').at(-1))
          .sort()
      ).toEqual(included.map((e) => e.entryId).sort());
      expect(report.used).toBe(report.rows.filter((r) => r.included).reduce((n, r) => n + r.tokens, 0));
      expect(report.rows.filter((r) => !r.included).every((r) => r.reason.includes('预算'))).toBe(true);
    }
  }
);

it('多位置离线预览与最终请求都按容器转义后的用量执行配置硬上限', async () => {
  const { lib, view, foundation } = fixture;
  const budgetCap = 600;
  await lib.savePreferences({ ...defaultWorldbookPreferences, budgetCap });
  const input = { channel: 'story', view, foundation, messages, history, scan, output };
  const preview = await prepareWorldbookRequest({ ...input, preview: true });
  const request = await prepareWorldbookRequest(input);
  const store = { getItem: () => 'fixture-secret', setItem() {}, removeItem() {} };
  const snapshot = channelSnapshot(newChannel('openai'), new CredentialVault(store, store), 'fixture');
  const base = tavernWire(snapshot, raw, undefined, { foundation }).init.body;
  const wire = tavernWire(snapshot, raw, undefined, request.playerWorldbook).init.body;
  request.verifyWire(wire);
  const messagesWithPlan = insertPlayerWorldbook(messages, preview.playerWorldbook);
  expect(JSON.parse(wire).messages).toEqual(messagesWithPlan);
  expect(conservativeTokens(wire) - conservativeTokens(base)).toBeLessThanOrEqual(budgetCap);
  expect(preview.report.included).toBeGreaterThan(2);
  expect(preview.report.included).toBe(request.report.included);
  expect(preview.report.rows).toEqual(request.report.rows);
  expect(preview.report.stop).toBe('封装后预算不足');
});
