import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import type { SystemDelivery } from '../domain/systemFlow/schema';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { settleTurn } from '../domain/turnCommit';
import { EconomyPanel } from '../ui/panels/EconomyPanel';
import { InventoryPanel } from '../ui/panels/InventoryPanel';
import { playerView } from '../ui/panels/playerView';
import { PhoneAssets } from '../ui/phone/PhoneAssets';
import { game, gameTime } from './fixtures/game';

it('正式签到结算将款项、物品及三类资产发到既有账本，主角档案和手机资产读取同一笔发货', () => {
  const state = game();
  const config = createSystemConfig('checkin');
  config.rewardCaps.assets = 3;
  const system = initializeSystem(config);
  state.system = system;
  const deliveries: SystemDelivery[] = [
    { kind: 'money', amount: 12345 },
    { kind: 'item', name: '活动证件', quantity: 1, category: 'document' },
    { kind: 'asset', name: '签约工作室', assetKind: 'property', value: 500000 },
    { kind: 'asset', name: '城市旅行车', assetKind: 'vehicle', value: 80000 },
    { kind: 'asset', name: '工作室份额', assetKind: 'other', value: 15000 },
  ];
  system.tasks.push({ id: 'opening-visit', kind: 'checkin', goal: '在重庆报到', condition: '到达集合点',
    status: 'active', locationId: state.protagonist.locationId, startsAt: gameTime, deadline: gameTime, issuedAt: gameTime,
    reward: { points: 2, deliveries } });
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'opening-visit-turn', 'opening', '报到', false, false, false),
    { turnKind: 'opening', narrative: '主角抵达集合点。', summary: '在重庆报到。', variableGuide: [] });
  const settled = settleTurn(state, draft, state.updatedAt);
  expect(settled.system?.tasks[0].status).toBe('completed');
  expect(Object.values(settled.economy.incomes)).toMatchObject([
    { amount: 12345, account: 'onlineBalance', status: 'received', receivedAt: gameTime, source: '系统：打卡签到系统' },
  ]);
  expect(settled.economy.balances.CNY.onlineBalance).toBe(32345);
  const ownerRef = { kind: 'protagonist', id: state.protagonist.id };
  expect(Object.values(settled.items)).toMatchObject([{ name: '活动证件', quantity: 1, ownerRef }]);
  expect(Object.values(settled.economy.properties)).toMatchObject([{ name: '签约工作室', ownerRef, locationId: state.protagonist.locationId }]);
  expect(Object.values(settled.economy.vehicles)).toMatchObject([{ name: '城市旅行车', ownerRef }]);
  expect(Object.values(settled.economy.otherAssets)).toMatchObject([{ name: '工作室份额', ownerRef }]);

  const view = playerView(settled);
  const economyPanel = renderToStaticMarkup(<EconomyPanel view={view}/>).replace(/<[^>]*>/g, '');
  const phone = renderToStaticMarkup(<PhoneAssets state={settled} soon={new Set()} select={() => {}}/>);
  expect(renderToStaticMarkup(<InventoryPanel view={view} desktop/>)).toContain('活动证件');
  expect(economyPanel).toContain('系统：打卡签到系统');
  expect(economyPanel).toContain('323.45 元');
  expect(phone).toContain('¥323.45');
  for (const asset of ['签约工作室', '城市旅行车', '工作室份额']) {
    expect(economyPanel).toContain(asset);
    expect(phone).toContain(asset);
  }
});
