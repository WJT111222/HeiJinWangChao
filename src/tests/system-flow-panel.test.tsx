import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { initializeSystemDoll, systemDollId } from '../domain/systemFlow/doll';
import type { SystemState, SystemTemplateId } from '../domain/systemFlow/schema';
import { SystemFlowPanel, SystemTurnNotice, systemTurnNotices } from '../ui/game/SystemFlowPanel';
import { targetFor } from '../services/images/model';
import { SettlementNotice } from '../ui/game/SettlementNotice';
import { NpcPanel } from '../ui/panels/NpcPanel';
import { playerView } from '../ui/panels/playerView';
import { game, npc } from './fixtures/game';

function bound(template: SystemTemplateId) {
  return { ...game(), system: initializeSystem(createSystemConfig(template)) };
}
function panel(state: ReturnType<typeof bound>, sceneEnabled = true) {
  const shop = { convertAttention: async () => {}, refresh: async () => {}, redeem: async () => {}, operation: undefined, feedback: undefined };
  return renderToStaticMarkup(<SystemFlowPanel state={state} system={state.system} sceneEnabled={sceneEnabled}
    busy={false} shop={shop} onClose={() => {}} />);
}

it.each([
  ['faction', '黑'], ['checkin', '签'], ['clown', '丑'], ['red', '颜'], ['doll', '零'], ['custom', '自'],
] as const)('系统面板按存档模板 %s 呈现印章、主人格和数值', (template, seal) => {
  const state = bound(template);
  state.system.personality = '只在这一个存档中出现的介绍';
  const html = panel(state);
  expect(html).toContain('system-' + template);
  expect(html).toContain('>' + seal + '</span>');
  expect(html).toContain('SYSTEM // 仅你可见');
  expect(html).toContain(state.system.personality);
  expect(html).toContain('<dt>积分</dt><dd>30</dd></div>');
  const bounded = state.system.stats.filter(stat => stat.id !== 'points');
  expect(html.match(/class="system-meter"/g) ?? []).toHaveLength(bounded.length);
  for (const stat of bounded) expect(html).toContain('<small> / ' + stat.max + '</small>');
});

it('商城兑换与回合间提示使用存档时间线，灵偶按存档名字署名', () => {
  const state = bound('doll');
  const purchase: SystemState['records'][number] = { id: 'shop', kind: 'redeemed', at: state.worldClock,
    afterTurnNumber: 0, revision: 0, text: '兑换笔记本' };
  const records = [purchase, { ...purchase, id: 'later', afterStoryTurnId: 'later-turn', text: '兑换纸条' }];
  const groups = systemTurnNotices(records, []);
  expect(groups.get(undefined)).toEqual([purchase]);
  const card = renderToStaticMarkup(<SystemTurnNotice system={state.system} records={groups.get('later-turn')} dollName="纸鸢" />);
  expect(card).toContain('兑换纸条');
  expect(card).not.toContain('兑换笔记本');
  expect(card).toContain('data-event="redeemed"');
  expect(card).toContain('—— 纸鸢');
});

it('系统面板仅在主角与现场关闭时提示任务暂停，并明确程序签到与到期仍生效', () => {
  const state = bound('checkin');
  expect(panel(state, false)).toContain('主角与现场阶段已关闭，系统任务暂停。签到和到期仍按游戏时间正常结算。');
  expect(panel(state)).not.toContain('系统任务暂停');
  const custom = bound('custom');
  custom.system.pointSources = [{ kind: 'periodic', intervalHours: 12, points: 4 }];
  expect(panel(custom, false)).toContain('定时发放也照常结算。');
  expect(panel(bound('clown'), false)).toContain('关注度衰减也照常结算。');
});

it('红颜任务只补充已交往人物的名字，不展示未结识人物身份、后台 ID 或私有信息', () => {
  const state = bound('red');
  state.npc.a = { ...npc('a'), name: '苏晴', gender: 'female', age: 25, lastInteractionAt: state.worldClock };
  state.npc.secret = { ...npc('secret'), name: '幕后姓名', gender: 'female', age: 31, appearedInStory: true, background: '未公开的过往' };
  state.system.tasks.push({
    id: 'delivery', kind: 'normal', npcId: 'a', participantNpcIds: ['a', 'secret'],
    goal: '为朋友送文件', condition: '确认签收', deadline: state.worldClock, issuedAt: state.worldClock,
    status: 'active', reward: { points: 2, deliveries: [] },
  });
  const html = panel(state);
  expect(html).toContain('任务对象</dt><dd>苏晴');
  expect(html).toContain('其他参与者</dt><dd>姓名待确认');
  expect(html).not.toMatch(/幕后姓名|未公开的过往|secret/u);
});

it.each([true, false])('电脑模式 %s：灵偶复用正式人物名录和详情、档案记忆与形象图入口', desktop => {
  const state = bound('doll');
  initializeSystemDoll(state);
  const id = systemDollId(state)!;
  const doll = state.npc[id];
  doll.affinity = 42;
  state.npc.ordinary = npc('ordinary');
  const view = playerView(state);
  const directory = renderToStaticMarkup(<NpcPanel view={view} desktop={desktop} />);
  expect(directory).toContain(`aria-label="查看人物：${doll.name}"`);
  expect(directory).toContain('灵偶 · 仅你可见');
  const detail = renderToStaticMarkup(<NpcPanel view={view} initialId={id} desktop={desktop} />);
  const detailHeader = detail.slice(detail.indexOf('npc-detail"'));
  expect(detailHeader).toContain('灵偶 · 仅你可见');
  expect(detailHeader).toContain('人物档案');
  expect(detailHeader).toContain('记忆与总结');
  expect(targetFor(state, 'npc', id)).toMatchObject({ id, kind: 'npc', title: doll.name });
  expect(panel(state)).toContain(`${doll.name}好感</dt><dd>42<small> / 100</small>`);
  expect(state.system.stats).toHaveLength(1);
});

it('本回合的积分、好感奖励和衰减逐项显示在系统提示，普通数值调整继续只在记录页展示', () => {
  const state = bound('custom');
  const base = { kind: 'stat' as const, at: state.worldClock, turnId: 'current', afterTurnNumber: 0, revision: 0 };
  const records: SystemState['records'] = [
    { ...base, id: 'a', source: 'affinity', text: '首次达到 20 好感，获得 2 积分' },
    { ...base, id: 'b', source: 'periodic', text: '按时发放 3 积分' },
    { ...base, id: 'c', source: 'decay', text: '关注度 20 → 18' },
    { ...base, id: 'd', source: 'conversion', text: '10 点关注度兑换 1 积分' },
    { ...base, id: 'e', text: '模型调整' },
    { ...base, id: 'f', turnId: 'previous', source: 'periodic', text: '上一回合发放' },
  ];
  const card = renderToStaticMarkup(<SystemTurnNotice system={state.system} records={systemTurnNotices(records, state.journal).get('current')} />);
  for (const r of records.slice(0, 4)) expect(card).toContain(r.text);
  expect(card).not.toMatch(/模型调整|上一回合发放/u);
});

it('同一回合的系统提示分别显示已完成的任务和每项未发放的奖励', () => {
  const state = bound('checkin');
  const base = { at: state.worldClock, turnId: 'today', afterTurnNumber: 1, revision: 1 };
  const records: SystemState['records'] = [
    { ...base, id: 'done', kind: 'completed', text: '完成任务：抵达广场，积分 +5。' },
    { ...base, id: 'missing', kind: 'reward_undelivered', taskId: 'plaza', deliveryIndex: 1, reason: 'INVALID_LOCATION', text: '任务「抵达广场」第 2 项「办公室」：资产发货地点不存在' },
    { ...base, turnId: 'yesterday', id: 'older', kind: 'reward_undelivered', text: '上回合的一项奖励' },
  ];
  const card = renderToStaticMarkup(<SystemTurnNotice system={state.system} records={systemTurnNotices(records, state.journal).get('today')} />);
  expect(card).toContain(records[0].text);
  expect(card).toContain('奖励未发放');
  expect(card).toContain(records[1].text);
  expect(card).not.toMatch(/待结算|上回合的一项奖励/u);
});

it('无效的任务提议显示截止时间原因，旧存档的整任务待结算记录仍然可读', () => {
  const result = renderToStaticMarkup(<SettlementNotice settlement={{
    systemTaskIssues: [{ taskId: 'legacy', message: '旧版未完成整项任务' }],
    variables: { accepted: 2, skipped: [{ commandIndex: 1, group: 'variables', groupIndex: 1, category: 'task', reason: 'system_task_deadline' }] },
  }} />);
  expect(result).toContain('跳过 1 项更新，1 个系统任务待结算');
  expect(result).toContain('任务截止时间必须晚于实际发布时间');
  expect(result).toContain('系统任务 legacy · 旧版未完成整项任务');
});
