import type { Page } from '@playwright/test';
import { samples, home, reportedClock, zone } from '../src/tests/fixtures/localClockObject';
import { travelReply } from '../src/tests/fixtures/globalTravel';
import { variableReply } from '../src/tests/fixtures/variableReply';
import { inspectedContext } from '../src/services/ai/inspection';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const endpoint = 'https://local-clock.mock.invalid';
const narrative = '林舟在石库门住宅里把书桌收拾整齐，又读了几页书，心情渐渐放松。';
const action = '留在房间，收拾桌面再看一会儿书。';

const registerMember = 'push harem.members = {"npcId":"companion","identityKey":"identity-companion","statusValue":100}';
const legacySamples = [reportedClock, ...samples];
const cases = [
  ...samples.map((clock, index) => ({ title: `玩家时钟样本 ${index + 1}`, clock, legacy: false, core: true })),
  ...legacySamples.map((clock, index) => ({ title: `无时区旧档样本 ${index + 1}`, clock, legacy: true, core: index === 0 })),
];

async function seed(page: Page, legacy: boolean) {
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ endpoint, legacy }) => {
    const [{ SaveRepository }, { localClockGame, legacyClockGame }, { npc }, { talentAi }, { createTurnDraft }, { saveAiConfig }, { CredentialVault }, { settingsKey }] =
      await Promise.all(['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/localClockObject.ts', '/src/tests/fixtures/game.ts',
        '/src/tests/fixtures/talentAi.ts', '/src/domain/drafts.ts', '/src/services/ai/configuration.ts',
        '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts'].map(path => import(path)));
    const { config, settings } = talentAi('openai');
    config.channels[0].baseUrl = endpoint + '/v1';
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(config.channels[0].id, 'synthetic-local-clock-key');
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const state = legacy ? legacyClockGame() : localClockGame();
    if (legacy) {
      state.relationshipMode = 'harem';
      state.npc.companion = { ...npc('companion'), age: 28, gender: 'female', name: '林澄', locationId: state.protagonist.locationId };
    }
    const repo = await SaveRepository.open();
    try {
      const entry = { state, draft: createTurnDraft(state.saveId, state.revision, 'advance', 'regular', '') };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    } finally { repo.close(); }
  }, { endpoint, legacy });
  await loadGameReader(page, () => page.goto('/#game/save-a'));
}

async function saved(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try { return await repo.loadGame('save-a'); } finally { repo.close(); }
  });
}

for (const { title, clock, legacy, core } of cases) {
  test(`${title} 可一次结算且刷新后可读`, { tag: core ? '@core' : [] }, async ({ page }) => {
    const playerAction = legacy ? action + '把林澄登记为后宫成员，地位设为100。' : action;
    const updates = ['set protagonist.emotionText = "放松"', ...(legacy ? [registerMember] : [])];
    const calls: string[] = [];
    const replies: Record<string, string> = {
      story: `<正文>${narrative}</正文><短期记忆>整理书桌，心情放松。</短期记忆><变量规划>[]</变量规划>`,
      entities: '<接触者>[]</接触者>' + variableReply({ commands: [] }),
      variables: travelReply(clock, undefined, updates.join('\n')),
      world: JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }),
    };
    await page.route(endpoint + '/**', async route => {
      if (await replyToModelProbe(route)) return;
      const { model, messages } = route.request().postDataJSON();
      calls.push(model);
      if (model === 'world') {
        const context = inspectedContext(messages);
        expect(context?.TIME_WINDOW).toMatchObject({ to: clock.at });
        expect(context?.SAVE_STATE).toMatchObject({ worldClock: clock.at,
          protagonist: { locationId: home, emotionText: '放松' } });
        if (legacy) expect(context?.SAVE_STATE).not.toHaveProperty('timeZone');
        else expect(context?.SAVE_STATE).toHaveProperty('timeZone', zone);
      }
      await route.fulfill({ json: { choices: [{ message: { content: replies[model] }, finish_reason: 'stop' }] } });
    });
    await seed(page, legacy);
    const { state: before } = await saved(page);
    if (legacy) expect(before).not.toHaveProperty('timeZone');
    await page.locator('#player-input').fill(playerAction);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await waitForCommittedTurn(page, 2);
    await expect(page.getByTestId('story-reader').getByText(narrative, { exact: true })).toHaveCount(1);
    await expect(page.locator('header[aria-label="城市与当前场景"] time')).toHaveAttribute('datetime', clock.at);
    const committed = await saved(page);
    expect(committed.state).toMatchObject({ worldClock: clock.at,
      revision: before.revision + 1, turnNumber: before.turnNumber + 1, protagonist: { locationId: home, emotionText: '放松' } });
    if (legacy) {
      expect(committed.state).not.toHaveProperty('timeZone');
      expect(committed.state.harem?.members.companion?.changes).toMatchObject([
        { from: null, to: 100, turnId: committed.state.journal.at(-1)?.turnId },
      ]);
    } else expect(committed.state).toHaveProperty('timeZone', zone);
    expect(committed.state.locations).toEqual(before.locations);
    expect(committed.state.journal.slice(0, -1)).toEqual(before.journal);
    expect(committed.state.journal.at(-1)).toMatchObject({ story: { narrative }, playerAction });
    expect(committed.state.journal.at(-1)?.settlement?.variables?.skipped ?? []).toEqual([]);
    expect(committed.state.appliedCommands.filter((row: { turnId: string }) => row.turnId === committed.state.journal.at(-1)?.turnId))
      .toHaveLength(legacy ? 3 : 2);
    await loadGameReader(page, () => page.reload());
    await waitForCommittedTurn(page, 2);
    expect(await saved(page)).toEqual(committed);
    expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
  });
}
