import { test, expect } from './helpers/test';
import type { Page } from '@playwright/test';
import { rosterGame } from './helpers/npcRoster';
import { openWorldArchive } from './helpers/gameLayout';

async function openFaction(page: Page) {
  await expect(page.locator('.game-layout')).toBeVisible();
  await openWorldArchive(page);
  await page.getByRole('complementary', { name: '世界资料' }).getByRole('button', { name: /我的势力/ }).click();
  const dialog = page.getByRole('dialog', { name: '我的势力', exact: true });
  await expect(dialog).toBeVisible(); return dialog;
}
async function seedFaction(page: Page, bound = false, appearance?: 'day' | 'night') {
  await page.goto('/');
  await page.evaluate(async ({ bound, appearance }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/npcRoster.ts', '/src/domain/drafts.ts', '/src/ui/settings/model.ts'];
    const [{ SaveRepository }, { npcRosterState }, { createTurnDraft }, { defaultSettings, settingsKey }] =
      await Promise.all(paths.map(path => import(path)));
    const state = npcRosterState();
    if (bound) {
      state.organizations['org-mine'] = { id: 'org-mine', kind: 'gang', name: '青龙会', description: '以夜场和码头生意起家的本地帮派。',
        protagonistRelation: '正式成员', relationHistory: ['拜码头入会'], keyNpcIds: [], currentTaskIds: [], industries: ['夜场', '码头货运'],
        territoryText: '解放碑一带', reputationText: '道上都知道', leadership: [{ position: '话事人', publicName: '龙叔' }],
        departments: [{ id: 'dept-door', name: '看场组', duty: '夜场看场', headPosition: '红棍', headPublicName: state.npc.person.name, headNpcId: 'person' }],
        members: [{ npcId: 'person', position: '红棍', departmentId: 'dept-door' }],
        protagonistKnown: [{ id: 'k1', category: 'intel', text: '账由二把手的人亲自来收', source: '夜班时亲眼看到', learnedAt: state.worldClock, knowledgeKind: 'observed' }] };
      state.protagonistFaction = { organizationId: 'org-mine', position: '看场', departmentId: 'dept-door', joinedAt: state.worldClock, bondText: '由红棍引荐入会，在夜场看场' };
    }
    if (bound && appearance) {
      const { event } = await import('/src/tests/fixtures/game.ts' as string);
      const org = state.organizations['org-mine'];
      const long = '港口运输与街区仓储协作登记'.repeat(9) + 'WAREHOUSEOPERATIONSCOORDINATION'.repeat(4);
      state.npc.person.name = '码头联络员兼夜间运输协调负责人'.repeat(4);
      org.description = long;
      org.departments[0].duty = long;
      org.departments[0].headPublicName = state.npc.person.name;
      org.departments.push({ id: 'dept-dock', name: '码头协作组', duty: long });
      org.members[0].position = long;
      org.leadership[0].publicName = long;
      org.relations = [{ organizationId: 'org-dock', relation: long, description: long }];
      state.organizations['org-dock'] = { id: 'org-dock', kind: 'gang', name: long, description: '码头合作方',
        protagonistRelation: '相识', relationHistory: [], keyNpcIds: [], currentTaskIds: [], industries: [] };
      state.protagonistFaction.position = long;
      state.events['dock-event'] = { ...event('dock-event'), title: long, eventKind: 'main',
        status: 'active', visibility: 'known', startAt: state.worldClock, estimatedEndAt: '2099-01-01T00:00:00Z',
        actorRefs: [{ kind: 'organization', id: org.id }, { kind: 'npc', id: 'person' }, { kind: 'protagonist', id: state.protagonist.id }] };
    }
    const settings = defaultSettings();
    if (appearance) settings.display.appearance = appearance;
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const repo = await SaveRepository.open();
    try {
      const backup = { state, draft: createTurnDraft(state.saveId, state.revision, 'faction-next', 'regular', '') };
      await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
    } finally { repo.close(); }
  }, { bound, appearance });
  await page.goto('/#game/save-a');
  await page.reload();
}

test('我的势力：未绑定显示孤身一人，只读不写状态', async ({ page }) => {
  await seedFaction(page); await page.route('https://**/*', route => route.abort());
  const before = await rosterGame(page);
  const dialog = await openFaction(page);
  await expect(dialog).toContainText('目前孤身一人');
  expect(await rosterGame(page)).toEqual(before);
});

for (const appearance of ['day', 'night'] as const) {
  test('势力档案按可用宽度排版，长部门与事件不溢出 · ' + appearance, async ({ page, isMobile }) => {
    await seedFaction(page, true, appearance);
    await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
    const before = await rosterGame(page);
    // Zoom reduces the effective CSS viewport. Cover those effective widths as well as the desktop breakpoint.
    const cases = isMobile ? [{ width: 320, height: 667, columns: 1 }, { width: 430, height: 920, columns: 1 },
      { width: 823, height: 620, columns: 1 }]
      : [{ width: 901, height: 768, columns: 1 }, { width: 960, height: 680, columns: 1 },
        { width: 1152, height: 816, columns: 2 }, { width: 1440, height: 1020, columns: 2 }];
    for (const { width, height, columns } of cases) {
      await page.setViewportSize({ width, height });
      const dialog = await openFaction(page);
      const panel = dialog.locator('.faction-panel');
      const layout = await panel.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return {
          width: Math.round(rect.width),
          columns: [...el.querySelectorAll('.fc-grid,.fc-departments')]
            .map(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length),
          overflow: [el, ...el.querySelectorAll<HTMLElement>('.fc-head,.fc-card,.fc-dept,.fc-link,.fc-pill,.fc-person,.fc-dl,.fc-events,dd')]
            .filter(row => row.scrollWidth > row.clientWidth + 1).map(row => row.className || row.tagName),
          readable: [...el.querySelectorAll('dd')].every(row => row.clientWidth >= 80),
          overlapping: [...el.querySelectorAll('.fc-dl .detail')].some(row => {
            const term = row.querySelector('dt')!.getBoundingClientRect();
            const value = row.querySelector('dd')!.getBoundingClientRect();
            return term.right > value.left + 1 && term.bottom > value.top && term.top < value.bottom;
          }),
        };
      });
      expect(layout, JSON.stringify(layout)).toEqual({
        width: expect.any(Number), columns: [columns, columns, columns, columns], overflow: [], readable: true, overlapping: false,
      });
      await expect(panel.locator('.fc-dept')).toHaveCount(2);
      await expect(panel.locator('.fc-person')).toHaveCount(2);
      await expect(panel.locator('.fc-events > li')).toHaveCount(1);
      await expect(dialog.getByRole('region', { name: '对外关系' }).getByRole('button')).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await dialog.getByRole('button', { name: '关闭资料界面', exact: true }).click();
    }
    expect(await rosterGame(page)).toEqual(before);
  });
}

test('我的势力：显示公开信息、部门与内情，点名字跳到人物资料', async ({ page }) => {
  await seedFaction(page, true); await page.route('https://**/*', route => route.abort());
  const before = await rosterGame(page), name = before.state.npc.person.name;
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const dialog = await openFaction(page);
  for (const text of ['青龙会', '我的身份：看场', '由红棍引荐入会，在夜场看场', '话事人 · 龙叔', '道上都知道', '看场组', '我在这里', '账由二把手的人亲自来收'])
    await expect(dialog).toContainText(text);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: `查看人物：${name}（红棍）`, exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'NPC', exact: true })).toBeVisible();
  expect(await rosterGame(page)).toEqual(before); expect(errors).toEqual([]);
});
