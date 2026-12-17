import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { SharedRecords } from '../ui/game/partner/SharedRecords';
import { playerView, type PlayerPartner } from '../ui/panels/playerView';
import { partnerAlbum } from './fixtures/partnerAlbum';

function render(partner: PlayerPartner) {
  return renderToStaticMarkup(<SharedRecords partner={partner} onPerson={() => {}}/>);
}

it('同一时刻的关系与共同经历共用日期，重复说明只显示一次，未知时间不会借用记录时间', () => {
  const partner = playerView(partnerAlbum()).pureLove!.active!;
  const wedding = partner.history.at(-1)!;
  const timeline = [
    { ...wedding, id: 'certificate', text: wedding.reason, occurredAt: new Date(wedding.at).toISOString() },
    { ...wedding, id: 'meeting', text: '那天第一次见面。', occurredAt: null },
  ];
  const html = render({ ...partner, timeline });
  expect(html).toContain('已婚');
  expect(html.split(wedding.reason)).toHaveLength(2);
  expect(html.split('2022/05/20 10:30')).toHaveLength(2);
  expect(html).toContain('时间不详');
  expect(html.indexOf('那天第一次见面。')).toBeGreaterThan(html.indexOf('时间不详'));
  const pending = render({ ...partner, timePending: true, timeline: [], history: [wedding], promises: [], jointPlans: [], keepsakes: [], children: [] });
  expect(pending).not.toContain('2022/05/20');
  expect(pending).toContain('时间不详');
});

it('同一人重新确立关系后独立展示旧档与新档，不泄露未公开子女或其他分段记录', () => {
  const state = partnerAlbum();
  const snapshot = structuredClone(state);
  const love = playerView(state).pureLove!;
  const active = render(love.active!);
  const first = render(love.previous.find(segment => segment.id === 'first')!);
  const second = render(love.previous.find(segment => segment.id === 'second')!);
  expect(active).toContain('末班轮渡的两张船票');
  expect(active).toContain('林禾');
  expect(active).not.toMatch(/夏星|未公开的亲属记录|毕业时的黑白合影|离校以后/);
  expect(first).not.toMatch(/林禾|末班轮渡的两张船票|蓝边搪瓷杯/);
  for (const text of ['毕业时的黑白合影', '离校以后', '已失效', '已取消', '分手']) expect(first).toContain(text);
  expect(second).toContain('尚未确立');
  expect(second.split('解除档案绑定')).toHaveLength(2);
  expect(state).toEqual(snapshot);
});
