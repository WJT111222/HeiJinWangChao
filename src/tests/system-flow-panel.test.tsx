import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { SystemFlowPanel } from '../ui/game/SystemFlowPanel';
import { game } from './fixtures/game';

it('系统面板仅在主角与现场关闭时提示任务暂停，并明确程序签到与到期仍生效', () => {
  const state = { ...game(), system: initializeSystem(createSystemConfig('checkin')) };
  const shop = { refresh: async () => {}, redeem: async () => {}, operation: undefined, feedback: undefined };
  const render = (sceneEnabled: boolean) => renderToStaticMarkup(<SystemFlowPanel
    state={state} system={state.system} sceneEnabled={sceneEnabled} busy={false} shop={shop} onClose={() => {}} />);
  expect(render(false)).toContain('主角与现场阶段已关闭，系统任务暂停。签到和到期仍按游戏时间正常结算。');
  expect(render(true)).not.toContain('系统任务暂停');
});
