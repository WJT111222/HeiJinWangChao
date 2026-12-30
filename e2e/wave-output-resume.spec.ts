import { test, expect } from './helpers/test';
import { seedLegacyWriting } from './helpers/legacy-writing';
import { replyToModelProbe } from './helpers/modelProbe';

// The two interrupted drafts were captured with captureStoryWriting and nextStoryPartial at 45f39af0.
const checkpoints = [
  ['default', '21274239efcbcbd522e61e19da999a01482ac42339dd4c32202b4287400dd397'],
  ['custom', '1a15c5b14b534a12fbe03aa6c73007da6ada61e3d84a20191b641b0c12a77765'],
];
for (const [name, configuration] of checkpoints) test('R1 输出 1203 从修复前的 ' + name + ' 断点续写', async ({ page }) => {
  const writing = { source: 'preset', id: 'peinture-1203', version: '1203-heijin.1', configurationVersion: 4, configuration };
  const draft = {
    saveId: 'save-a', turnId: 'wave-' + name, baseSaveRevision: 1, draftRevision: 0, storyRevision: 0, turnKind: 'regular',
    userInput: '查看渡口', useEntityStage: false, useVariableStage: false, useWorldStage: false, executionRevision: 0,
    requestedStages: [], stageRequestRevisions: { entities: 0, variables: 0, world: 0 },
    stageStatus: { story: 'failed', entities: 'skipped', variables: 'skipped', world: 'skipped' },
    failures: [{ stage: 'story', attempt: 1, storyRevision: 0, errorCode: 'output_limit', retryable: false }],
    storyPartial: { writing, text: '<正文>渡轮靠岸了。', storyRevision: 0, continuations: 0 },
  };
  const saved = await seedLegacyWriting(page, draft, 'preset');
  expect(saved.draft.storyPartial).toEqual(draft.storyPartial);
  await page.evaluate(async ({ name, writing }) => {
    const { savePresetSettings } = await import('/src/presets/settings.ts' as string);
    const { editOutput } = await import('/src/presets/peintureSettings.ts' as string);
    const custom = editOutput({ version: writing.version, entries: {}, scripts: {} }, { mode: 'text', unescape: true });
    savePresetSettings({ enabled: true, selected: writing.id, packages: name === 'custom' ? { [writing.id]: custom } : {} });
  }, { name, writing });
  // Reload the preferences at home so a hash navigation cannot start a competing game load.
  await page.reload();
  await page.getByRole('button', { name: /^继续游戏/u }).click();
  await expect(page.locator('.story-partial')).toContainText('渡轮靠岸了。');
  let calls = 0;
  const suffix = '岸边传来一声钟响。</正文><短期记忆>渡轮靠岸。</短期记忆><变量规划>[]</变量规划>';
  await page.route('https://legacy.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    calls++;
    await route.fulfill({ json: { choices: [{ message: { content: suffix }, finish_reason: 'stop' }] } });
  });
  await page.getByRole('button', { name: '续写正文', exact: true }).click();
  await expect(page.getByTestId('story-reader')).toContainText('渡轮靠岸了。岸边传来一声钟响。');
  await expect(page.locator('.story-partial')).toHaveCount(0);
  expect(calls).toBe(1);
});
