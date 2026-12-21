import { expect } from '@playwright/test';
import { openLibrary } from './home';
import type { Page } from '@playwright/test';

/** The preview and the candidate also display a chapter number. Wait for the saved entry. */
export async function waitForCommittedTurn(page: Page, turn: number) {
  const committed = page.getByTestId('story-reader').locator('article.story-entry:not(:has(.preview-tag))');
  await committed.getByRole('heading', { name: `第 ${turn} 回合`, exact: true }).waitFor();
}

// 原有高级工作流/资料测试显式打开折叠区，继续验证原操作；默认折叠由独立布局测试覆盖。
export async function openGameTools(page: Page, entering = false) {
  if (entering) await expect.poll(() => new URL(page.url()).hash.startsWith('#game/')).toBe(true);
  if (!new URL(page.url()).hash.startsWith('#game/')) return;
  await expect(page.locator('.game-layout')).toBeVisible();
  await closeWorldArchive(page);
  await openWorkflow(page);
}

export async function openStoryJump(page: Page) {
  await page.getByTestId('story-reader').waitFor({ state: 'visible' });
  const trigger = page.getByRole('button', { name: '跳转', exact: true });
  if (await trigger.isVisible() && await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
}

// 旧版手机端把回合按钮折进「⋯ 回合操作」；现在常驻显示。仍兼容出现折叠菜单的情况。
export async function openTurnTools(page: Page) {
  const tools = page.getByRole('button', { name: '回合操作', exact: true });
  if (await tools.isVisible() && await tools.getAttribute('aria-expanded') !== 'true') await tools.click();
}

// 操作高级控件前显式展开；不调用生成/恢复，也不修改业务状态。
export async function openWorkflow(page: Page) {
  const disclosure = page.locator('.workflow-disclosure');
  await expect(disclosure).toBeAttached();
  if (!(await disclosure.evaluate(element => element.hasAttribute('open'))))
    await workflowTrigger(page).click();
}

// 两端复用阶段页签；手机在 #122 原生模态 Dialog 中提供两层导航。
const desktopWorkflow = (page: Page) => (page.viewportSize()?.width ?? 0) > 900;
export type WorkflowStage = 'story' | 'entities' | 'variables' | 'world';
export async function openStageSwitches(page: Page) {
  await openWorkflow(page);
  const back=page.getByRole('button',{name:'返回四阶段列表',exact:true});
  if(await back.isVisible())await back.click();
}
async function openRailView(page:Page,name:'运行诊断'|'已绑定输入') {
  await openStageSwitches(page);await page.locator('.wf-aux .wf-ri').filter({hasText:name}).click();
}
export async function openWorkflowDiagnostics(page:Page){await openRailView(page,'运行诊断');}
export async function openBoundInput(page:Page){await openRailView(page,'已绑定输入');}
export async function openWorkflowStage(page:Page,stage:WorkflowStage){
  await openStageSwitches(page);
  const button = page.locator(`.wf-rail .workflow-stages > li[data-stage=${stage}]`).locator('.wf-ri');
  const failure = page.getByRole('dialog', { name: '重试与变更详情', exact: true });
  // 失败后诊断页会自动打开并盖住阶段按钮。这与 main 相同；点阶段前先关掉，避免一次可见性检查赶在弹出之前。
  await expect(async () => {
    if (await failure.isVisible()) {
      await failure.getByRole('button', { name: '关闭资料界面', exact: true }).click();
      await expect(failure).toBeHidden();
    }
    await button.click({ timeout: 2000 });
  }).toPass({ timeout: 15000 });
}
export async function openStageTab(page:Page,stage:WorkflowStage,tab:'概览'|'候选'|'模型原文'|'未通过'){
  await openWorkflowStage(page,stage);await page.locator('.wf-stage').getByRole('tab',{name:new RegExp(`^${tab}`)}).click();
}
export async function openStageRaw(page: Page, stage: WorkflowStage) {
  await openStageTab(page, stage, '模型原文');
  return page.locator(`.wf-stage[data-stage="${stage}"]`)
    .getByRole('tabpanel', { name: '模型原文', exact: true })
    .getByRole('region', { name: '模型原文', exact: true });
}
export async function openStageCandidates(page:Page,stage:'entities'|'variables'|'world'){await openStageTab(page,stage,'候选');return page.locator('.wf-stage');}
export async function openCandidateRaw(page:Page,stage:'entities'|'variables'|'world'){await openStageTab(page,stage,'模型原文');return page.getByRole('region',{name:'模型原文',exact:true});}
export async function openStoryInspection(page:Page){return openStageRaw(page,'story');}
// Candidate is a tab inside the workflow now; return to its first level on phones.
export async function closeStageCandidates(page:Page){if(!desktopWorkflow(page))await openStageSwitches(page);}
export async function closeWorkflowSheet(page:Page){if(!desktopWorkflow(page)&&await page.getByRole('dialog',{name:'四阶段工作流',exact:true}).isVisible())await page.keyboard.press('Escape');}

// Responsive navigation opens the existing directory/profile dialogs, without touching save state.
export async function openWorldArchive(page: Page) {
  await closeWorkflowSheet(page);
  const opener = page.getByRole('navigation', { name: '底部导航' }).getByRole('button', { name: '世界资料', exact: true });
  if (await opener.isVisible() && !await page.getByRole('dialog', { name: '世界资料', exact: true }).isVisible()) await opener.click();
}
export async function openProfile(page: Page) {
  await closeWorkflowSheet(page);
  const hero = page.getByRole('navigation', { name: '底部导航' }).getByRole('button', { name: '人物', exact: true });
  if (await hero.isVisible()) {
    await hero.click();
    await page.getByRole('dialog', { name: '此时此地', exact: true }).getByRole('button', { name: '人物档案', exact: true }).click();
  } else {
    const compact = page.getByRole('button', { name: '展开人物状态', exact: true });
    if (await compact.isVisible()) await compact.click();
    else await page.getByRole('button', { name: '人物档案', exact: true }).click();
  }
}
export async function goHome(page: Page) {
  await closeWorkflowSheet(page);
  const directory = page.getByRole('dialog', { name: '世界资料', exact: true });
  if (await directory.isVisible()) await page.keyboard.press('Escape');
  const desktopHome = page.getByRole('navigation', { name: '系统操作' }).getByRole('button', { name: '返回首页', exact: true });
  if (await desktopHome.isVisible()) { await desktopHome.click(); await openLibrary(page); return; }
  const menu = page.getByRole('button', { name: '打开游戏菜单', exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: '游戏首页', exact: true }).click(); await openLibrary(page);
}

async function closeWorldArchive(page: Page) {
  const directory = page.getByRole('dialog', { name: '世界资料', exact: true });
  if (await directory.isVisible()) await directory.getByRole('button', { name: '关闭资料界面', exact: true }).click();
}
export async function openSettings(page: Page) {
  await closeWorkflowSheet(page);
  await closeWorldArchive(page);
  await page.getByRole('button', { name: '设置', exact: true }).click();
}

export const workflowTrigger = (page: Page) => page.locator('details.workflow-disclosure > summary, .workflow-summary .workflow-toggle');
export const workflowSummary = (page: Page) => page.locator('details.workflow-disclosure > summary, .workflow-summary');
