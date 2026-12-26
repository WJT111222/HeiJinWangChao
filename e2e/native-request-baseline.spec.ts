import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import type { TurnDraft } from '../src/domain/drafts';
import { inspectedContext } from '../src/services/ai/inspection';
import { later } from '../src/tests/fixtures/localClockObject';
import { variableReply } from '../src/tests/fixtures/variableReply';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const endpoint = 'https://native-baseline.mock.invalid';
const action = '翻开书，静静读几页。';
const narrative = '林舟把书翻到折角的那页。窗外的雨声轻了，屋里只剩下纸页的沙沙声。';
const summary = '林舟在家读书，逐渐放松。';
const stages = ['story', 'entities', 'variables', 'world'];
const replies: Record<string, string> = {
  story: `<正文>${narrative}</正文><短期记忆>${summary}</短期记忆><变量规划>[]</变量规划>`,
  entities: '<接触者>[]</接触者>' + variableReply({ commands: [] }),
  variables: variableReply({ commands: [
    { type: 'SetWorldClock', worldClock: later },
    { type: 'UpdateProtagonist', changes: { emotionText: '放松' } },
  ] }),
  world: JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }),
};
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

async function seed(page: Page, equal: boolean) {
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ endpoint, equal }) => {
    const [{ SaveRepository }, { localClockGame }, { talentAi }, { createTurnDraft }, { saveAiConfig },
      { CredentialVault }, { settingsKey }, { readPromptResource }, { savePromptOverrides }] =
      await Promise.all(['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/localClockObject.ts',
        '/src/tests/fixtures/talentAi.ts', '/src/domain/drafts.ts', '/src/services/ai/configuration.ts',
        '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts', '/src/prompts/loader.ts',
        '/src/prompts/overrides.ts'].map(path => import(path)));
    const { config, settings } = talentAi('openai');
    config.channels[0].baseUrl = endpoint + '/v1';
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(config.channels[0].id, 'synthetic-native-key');
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    if (equal) savePromptOverrides({ 'planning.regular': await readPromptResource('planning.regular') });
    const state = localClockGame();
    state.playMode = { kind: 'adventure', cityWorldview: '雨天，弄堂里的书店照常营业。' };
    const repo = await SaveRepository.open();
    try {
      const entry = { state, draft: createTurnDraft(state.saveId, state.revision, 'native-turn', 'regular', '') };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    } finally { repo.close(); }
  }, { endpoint, equal });
  await loadGameReader(page, () => page.goto('/#game/save-a'));
}

async function saved(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame('save-a');
      const { records } = await repo.exportRaw('save-a');
      return { state, draft, receipts: records.turnReceipts };
    } finally { repo.close(); }
  });
}

test.use({ fixedTime: '2026-10-18T01:50:00.000Z' });
for (const equal of [true, false]) {
  const label = equal ? '等值覆盖' : '默认规划';
  test(`原生冒险回合${label}经四阶段请求、候选落盘、一次结算及刷新读档`, async ({ page }, info) => {
    await playTurn(page, info, equal);
  });
}

async function playTurn(page: Page, info: TestInfo, equal: boolean) {
  const requests: { model: string; bytes: number; sha256: string }[] = [];
  await page.route(endpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    const request = route.request();
    expect(request.method()).toBe('POST');
    expect(request.url()).toBe(endpoint + '/v1/chat/completions');
    const { model, messages } = request.postDataJSON();
    const body = request.postDataBuffer()!;
    requests.push({ model, bytes: body.length, sha256: digest(body) });
    await writeFile(info.outputPath(`native-${requests.length}.body`), body);
    const text = body.toString('utf8');
    if (model === 'story') {
      expect(text).toContain(action);
      const legacy = '哪些只能作为待后续世界阶段处理的场外可能性';
      const adventure = '哪些已有的客观变化仍在主角视野外';
      expect(text).toContain(equal ? legacy : adventure);
      expect(text).not.toContain(equal ? adventure : legacy);
    }
    if (model === 'entities') expect(text).toContain('实际接触者与客观场外建档分别登记。');
    if (model === 'world') expect(inspectedContext(messages)?.SAVE_STATE).toMatchObject({
      worldClock: later, protagonist: { emotionText: '放松' },
    });
    await route.fulfill({ json: { choices: [{ message: { content: replies[model] }, finish_reason: 'stop' }] } });
  });
  await seed(page, equal);
  const before = await saved(page);
  // Only observe completed draft writes in this document. The next draft replaces the final candidate on commit.
  const writes = await page.evaluateHandle(turnId => {
    const rows: number[][] = [];
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: TurnDraft, ...args) {
      const request = put.call(this, value, ...args);
      if (this.name === 'drafts' && value.turnId === turnId && value.story) {
        const revisions = [value.executionRevision, value.storyRevision, value.entities?.candidateRevision ?? 0,
          value.variables?.candidateRevision ?? 0, value.world?.candidateRevision ?? 0];
        this.transaction.addEventListener('complete', () => rows.push(revisions));
      }
      return request;
    };
    return rows;
  }, before.draft.turnId);
  await page.locator('#player-input').fill(action);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await waitForCommittedTurn(page, 2);
  await expect(page.getByTestId('story-reader').getByText(narrative, { exact: true })).toHaveCount(1);
  const candidates = await writes.jsonValue();
  // executionRevision followed by Story, Entities, Variables and World candidate revisions.
  // Each stage after Story first saves its execution plan, then a single completed candidate.
  expect(candidates).toEqual([
    [0, 1, 0, 0, 0],
    [1, 1, 0, 0, 0], [1, 1, 1, 0, 0],
    [2, 1, 1, 0, 0], [2, 1, 1, 2, 0],
    [3, 1, 1, 2, 0], [3, 1, 1, 2, 3],
  ]);
  const committed = await saved(page);
  expect(committed.state).toMatchObject({ revision: before.state.revision + 1, turnNumber: 2,
    worldClock: later, protagonist: { emotionText: '放松' } });
  const turnId = before.draft.turnId;
  expect(committed.state.journal).toMatchObject([...before.state.journal, { turnId, playerAction: action, story: { narrative, summary } }]);
  expect(committed.receipts).toMatchObject([{ value: { turnId, revision: committed.state.revision, nextTurnId: committed.draft.turnId } }]);
  await loadGameReader(page, () => page.reload());
  await waitForCommittedTurn(page, 2);
  expect(await saved(page)).toEqual(committed);
  expect(requests.map(row => row.model)).toEqual(stages);
  await writeFile(info.outputPath('native-round.json'), JSON.stringify({
    requests, candidates, stateSha256: digest(JSON.stringify(committed.state)), receipts: committed.receipts.length,
  }, null, 2));
}
