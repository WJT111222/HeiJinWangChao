import { expect, test } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NpcPanel } from '../ui/panels/NpcPanel';
import { playerView } from '../ui/panels/playerView';
import { npcRosterState } from './fixtures/npcRoster';

test.each(['person','special','other'])('桌面纸柜保留移动端既有全部字段和值：%s', id => {
 const state=npcRosterState();state.npc[id].birthDate={month:6,day:2};
 const view=playerView(state);
 const render=(desktop:boolean)=>renderToStaticMarkup(createElement(NpcPanel,{view,initialId:id,desktop}));
 const fields=(s:string)=>[...s.matchAll(/<dt>(.*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map(m=>[m[1],m[2]]);
 const desktop=fields(render(true));
 expect(desktop).toEqual(fields(render(false)));
 expect(desktop).toContainEqual(['生日','6月2日']);
 if(id==='other')expect(desktop.map(([label])=>label)).not.toContain('年龄');
 expect(desktop.length).toBeGreaterThanOrEqual(14);
});
test('桌面不绕过现有未成年人私密字段边界',()=>{
 const state=npcRosterState();state.npc.special.age=17;
 const html=renderToStaticMarkup(createElement(NpcPanel,{view:playerView(state),initialId:'special',desktop:true}));
 expect(html).not.toContain('香闺秘档');expect(html).toContain('详细经历');
});
