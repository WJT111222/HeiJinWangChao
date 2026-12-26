import type { Page } from '@playwright/test';
import { checkLiteraryUi } from '../src/tests/fixtures/literaryUi';
import { generateLiteraryOpening, seedLiteraryGame } from './helpers/literaryGame';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const saveId = 'peinture-smoke';
const narrative = '船靠岸了，林舟沿着石阶往上走。';
const replies = ['', '{"terms":[]}', '<正文>' + narrative + '</正文><短期记忆>林舟上岸</短期记忆><变量规划>[]</变量规划>'];

function draftEvidence(page: Page) {
  return page.evaluate(async saveId => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const draft = await repo.loadDraft(saveId);
      if (draft.stageStatus.story === 'pending') return;
      const { generation, worldviewHash } = await repo.prepareWorldview(draft, true);
      return { status: draft.stageStatus.story, edition: await repo.readOfficialEdition(saveId),
        generation, worldviewHash, storyRevision: draft.storyRevision, story: draft.story ?? null };
    } finally { repo.close(); }
  }, saveId);
}

test.use({ fixedTime: '2026-10-18T01:50:00.000Z' });
test('呼噜呼噜空回复、自愈副请求及冻结世界书重试的完整请求', async ({ page }, info) => {
  const requests: { model: string; body: string; reply: string }[] = [];
  let release!: () => void;
  const holdDiagnosis = new Promise<void>(resolve => { release = resolve; });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
  await page.route('https://peinture.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const request = route.request();
    expect(request.method()).toBe('POST');
    const body = request.postDataBuffer()!.toString('utf8');
    const index = requests.length;
    const reply = JSON.stringify({ choices: [{ message: { content: replies[index] }, finish_reason: 'stop' }] });
    requests.push({ body, model: JSON.parse(body).model, reply });
    if (index === 1) await holdDiagnosis;
    return route.fulfill({ contentType: 'application/json', body: reply });
  });
  await seedLiteraryGame(page);
  await page.evaluate(async saveId => {
    localStorage.setItem('heijin.story-presets.v1', JSON.stringify({
      enabled: true, selected: 'huluhulu-120', packages: {},
    }));
    // The fixture has empty opening input. The scanner needs an action to diagnose.
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('heijinwangchao');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('drafts', 'readwrite');
        const store = tx.objectStore('drafts');
        const read = store.get(saveId);
        read.onsuccess = () => store.put({ ...read.result, userInput: '我去码头查收船只。' });
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => { open.result.close(); reject(tx.error); };
      };
    });
  }, saveId);
  await generateLiteraryOpening(page);
  await expect.poll(() => requests.length).toBe(2);
  await expect.poll(() => draftEvidence(page)).toMatchObject({ status: 'failed', edition: 'v2', story: null });
  const failed = await draftEvidence(page);
  if (!failed) throw new Error('缺少失败草稿');
  // Switch editions while the real script waits for its scanner. Only its /trigger may restart Story.
  await page.evaluate(async saveId => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { await repo.setOfficialEdition(saveId, null, 'v2', 'v3'); }
    finally { repo.close(); }
  }, saveId);
  release();
  await expect(page.locator('.story-entry.latest .story-reading')).toContainText(narrative);
  await expect.poll(() => draftEvidence(page)).toMatchObject({ status: 'ready', edition: 'v3',
    generation: failed.generation, worldviewHash: failed.worldviewHash, storyRevision: failed.storyRevision + 1,
    story: { narrative, summary: '林舟上岸' } });
  expect(requests.map(row => row.model)).toEqual(['fixture', 'pg/gemini-3.5-flash-lite', 'fixture']);
  for (const { body } of [requests[0], requests[2]]) {
    expect(body).toContain('\u2800');
    expect(body.replaceAll('\u2800', '').match(/｜V[23]\.0/g)).toEqual(['｜V2.0', '｜V2.0']);
  }
  const recovered = await draftEvidence(page);
  if (!recovered) throw new Error('缺少自愈后的正文');
  // The two layouts allocate different numbers of local IDs. Compare the real lease within
  // this page, then archive its continuity alongside the untouched POST and response bytes.
  const { generation: original, ...before } = failed;
  const { generation: resumed, ...after } = recovered;
  await checkLiteraryUi(info, 'hulu-heal', requests, { before, after, sameGeneration: original === resumed });
});
