import { formatAmount } from '../../domain/economy/money';
import type { GameState } from '../../domain/state';
import { DomainCommandSchema, fingerprint } from '../../domain/commands';
import { npcKnowledgeKind } from '../../domain/memories/schema';
import { appliedDebtIncreases } from '../../domain/economy/increases';
import { balanceText, accountLabels, debtIncreaseLabels, ownedAssets } from '../panels/economyView';
import { playerView,recordMoney,dateTime } from '../panels/playerView';
import { monetaryField } from '../panels/moneyFields';
import { protagonistInventory,itemDescription } from '../panels/inventory';
import { eventArchive,eventStatusLabels } from '../panels/eventArchive';
import { locationText } from './atmosphere';
import type { Level } from '../panels/MemoryPanel';

export type ChangeTarget={panel:'NPC'|'物品栏'|'势力组织'|'世界事件'|'地图';id?:string}|{panel:'我的势力'}
 |{panel:'人物档案'|'经济与资产'}|{panel:'历史时间轴';id?:string}|{panel:'记忆';level?:Level};
export interface ChangeRow {key:string;subject:string;field?:string;value:string;detail?:string;oldValue?:string;newValue?:string;time?:boolean;tone:'add'|'del'|'mod'|'up'|'down';target:ChangeTarget}
export interface ChangeGroup {key:'time'|'me'|'npc'|'item'|'world'|'mem';label:string;rows:ChangeRow[]}
const scope={player_known:'主角已知记录',npc_private:'人物私有记录 · 不代表主角已知',internal:'内部世界记录 · 不代表角色已知'};
const nature={observed:'亲历 / 观察',reported:'转述（未核实）',suspected:'推测（未确认）',unknown:'认知来源未分类'};
const text=(v:string|undefined)=>v?.trim()?v:'未记录';
const changed=(a:unknown,b:unknown)=>fingerprint(a)!==fingerprint(b);
function added<T>(before: readonly T[], after: readonly T[], key: (value: T) => string) {
 const remaining = new Map<string, number>();
 for (const value of before) {
  const id = key(value);
  remaining.set(id, (remaining.get(id) ?? 0) + 1);
 }
 return after.filter(value => {
  const id = key(value);
  const count = remaining.get(id) ?? 0;
  if (!count) return true;
  remaining.set(id, count - 1);
  return false;
 });
}

function update(rows: ChangeRow[], key: string, subject: string, a: string, b: string, target: ChangeTarget, field?: string, force = false) {
 if (force || a !== b) {
  rows.push({ key, subject, field, value: '变更', detail: `${a} → ${b}`, oldValue: a, newValue: b, tone: 'mod', target });
 }
}

type Inventory = ReturnType<typeof protagonistInventory>;

function appendInventoryChanges(rows: ChangeRow[], before: Inventory, after: Inventory,
  oldState: GameState, newState: GameState) {
 const oldItems = new Map(before.items.map(item => [item.id, item]));
 const newItems = new Map(after.items.map(item => [item.id, item]));
 for (const item of after.items) {
  const old = oldItems.get(item.id);
  const target: ChangeTarget = { panel: '物品栏', id: item.id };
  if (!old) {
   rows.push({ key: `item:${item.id}`, subject: item.name, value: '获得', detail: `×${item.quantity} · ${itemDescription(item)}`, tone: 'add', target });
   continue;
  }
  if (old.quantity !== item.quantity) {
   const delta = BigInt(item.quantity) - BigInt(old.quantity);
   rows.push({
    key: `quantity:${item.id}`, subject: item.name, field: '数量', value: `×${old.quantity} → ×${item.quantity}`,
    detail: `${delta > 0n ? '+' : ''}${delta} 件`, tone: delta > 0n ? 'up' : 'down', target,
   });
  }
  update(rows, `condition:${item.id}`, item.name, text(old.conditionText), text(item.conditionText), target, '状态');
  if (old.referenceValue !== item.referenceValue || old.referenceCurrencyId !== item.referenceCurrencyId) {
   update(rows, `reference:${item.id}`, item.name,
    recordMoney(old.referenceValue ?? null, old.referenceCurrencyId, oldState.economy.currencies),
    recordMoney(item.referenceValue ?? null, item.referenceCurrencyId, newState.economy.currencies), target, '参考价值');
  }
  const equipped = after.equipped.has(item.id);
  if (before.equipped.has(item.id) !== equipped) {
   rows.push({ key: `equipped:${item.id}`, subject: item.name, value: equipped ? '已装备' : '卸下装备', tone: 'mod', target });
  }
 }
 for (const item of before.items) {
  if (newItems.has(item.id)) continue;
  rows.push({
   key: `lost:${item.id}`, subject: item.name, value: '失去', detail: `×${item.quantity} · 当前主角物品栏中已无此物品`,
   tone: 'del', target: { panel: '物品栏' },
  });
 }
}

type Organizations = GameState['organizations'];

function appendOrganizationChanges(rows: ChangeRow[], visible: readonly Organizations[string][], oldState: GameState, newState: GameState) {
 const before = oldState.organizations, after = newState.organizations;
 for (const org of visible) {
  const old = before[org.id];
  const target: ChangeTarget = { panel: '势力组织', id: org.id };
  if (!old) {
   rows.push({ key: `org:${org.id}`, subject: org.name, value: '新组织', detail: text(org.description), tone: 'add', target });
   continue;
  }
  update(rows, `org-relation:${org.id}`, org.name, old.protagonistRelation, org.protagonistRelation, target, '与主角关系');
  for (const [key, heading] of [['funds','组织资金'], ['assetsEstimate','资产估值'], ['liquidityEstimate','流动资金估值']] as const) {
   const previous = monetaryField(key, Reflect.get(old, key), old, oldState.economy.currencies) ?? '未记录';
   const current = monetaryField(key, Reflect.get(org, key), org, newState.economy.currencies) ?? '未记录';
   update(rows, `org-amount:${org.id}:${key}`, org.name, previous, current, target, heading);
  }
  for (const relation of org.relations ?? []) {
   const was = old.relations?.find(entry => entry.organizationId === relation.organizationId);
   if (!changed(was, relation)) continue;
   const peerName = after[relation.organizationId]?.name ?? '历史组织';
   const previous = was ? `${was.relation}${was.description ? ` · ${was.description}` : ''}` : '未记录';
   const current = `${relation.relation}${relation.description ? ` · ${relation.description}` : ''}`;
   rows.push({
    key: `org-peer:${org.id}:${relation.organizationId}`, subject: org.name, field: '势力关系', value: '变更',
    detail: `${peerName}：${previous} → ${current}`, tone: 'mod', target,
   });
  }
  for (const relation of old.relations ?? []) {
   if (org.relations?.some(entry => entry.organizationId === relation.organizationId)) continue;
   const peerName = before[relation.organizationId]?.name ?? '历史组织';
   rows.push({
    key: `org-peer-removed:${org.id}:${relation.organizationId}`, subject: org.name, field: '势力关系', value: '移除',
    detail: `${peerName} · ${relation.relation}`, tone: 'del', target,
   });
  }
 }
}

const economyTarget = { panel: '经济与资产' } as const;
function appendEconomyChanges(rows: ChangeRow[], before: GameState, after: GameState) {
 const { economy: previous } = before, { economy: current } = after;
 const oldAssets = new Map(ownedAssets(before).map(asset => [asset.id, asset]));
 const assets = new Map(ownedAssets(after).map(asset => [asset.id, asset]));
 for (const id of new Set([...oldAssets.keys(), ...assets.keys()])) {
  const old = oldAssets.get(id), asset = assets.get(id);
  if (old?.estimatedValue == null && asset?.estimatedValue == null) continue;
  update(rows, `asset-value:${id}`, asset?.name ?? old!.name,
   old ? recordMoney(old.estimatedValue, old.currencyId, previous.currencies) : '未持有',
   asset ? recordMoney(asset.estimatedValue, asset.currencyId, current.currencies) : '已不持有',
   economyTarget, '资产估值');
 }
 for (const income of Object.values(current.incomes)) {
  const old = previous.incomes[income.id];
  if (old?.amount === income.amount && old.currencyId === income.currencyId && old.status === income.status) continue;
  const label = { expected: '预期收入', received: '已到账收入', cancelled: '已取消收入' };
  update(rows, `income-amount:${income.id}`, income.source,
   old ? label[old.status] + ' · ' + recordMoney(old.amount, old.currencyId, previous.currencies) : '未记录',
   label[income.status] + ' · ' + recordMoney(income.amount, income.currencyId, current.currencies), economyTarget, '收入');
 }
 for (const debt of Object.values(current.debts)) {
  const old = previous.debts[debt.id];
  update(rows, `debt-amount:${debt.id}`, debt.creditor,
   old ? recordMoney(old.outstanding, old.currencyId, previous.currencies) : '未记录',
   recordMoney(debt.outstanding, debt.currencyId, current.currencies), economyTarget, '未偿债务');
 }
}

function elapsed(a:string,b:string){const ms=Date.parse(b)-Date.parse(a),absolute=Math.abs(ms);
 const units=[['天',86400000],['小时',3600000],['分钟',60000],['秒',1000]] as const;let remaining=absolute;const parts:string[]=[];
 for(const [label,size] of units){const count=size===1000?remaining/1000:Math.floor(remaining/size);if(count){parts.push(`${count}${label}`);remaining-=count*size;}}
 return `${ms<0?'回溯':'经过'} ${parts.join(' ')||'0秒'}`;
}
/** Pure read-only presentation. Never interprets narrative or rewrites knowledge scope. */
export function diffTurn(before:GameState,after:GameState):ChangeGroup[]{
 const groups:ChangeGroup[]=[{key:'time',label:'时间与地点',rows:[]},{key:'me',label:'主角',rows:[]},{key:'npc',label:'人物',rows:[]},{key:'item',label:'物品',rows:[]},{key:'world',label:'世界',rows:[]},{key:'mem',label:'记忆与历史',rows:[]}];
 const [time,me,people,items,world,memories]=groups.map(g=>g.rows);
 const profile:ChangeTarget={panel:'人物档案'},map:ChangeTarget={panel:'地图',id:after.protagonist.locationId};
 const location=(state:GameState,id?:string)=>{if(!id)return '地点未记录';const value=locationText(state.locations,id);return [value.path,value.name].filter(Boolean).join(' › ');};
 if(Date.parse(before.worldClock)!==Date.parse(after.worldClock)) {
  const oldValue=dateTime(before.worldClock,before.timeZone),newValue=dateTime(after.worldClock,after.timeZone);
  time.push({key:'clock',subject:'时间',value:`${oldValue} → ${newValue}`,oldValue,newValue,time:true,detail:elapsed(before.worldClock,after.worldClock),tone:'mod',target:profile});
 }
 if(before.protagonist.locationId!==after.protagonist.locationId)update(time,'place','地点',location(before,before.protagonist.locationId),location(after,after.protagonist.locationId),map,undefined,true);
 update(time,'weather','天气',text(before.weatherText),text(after.weatherText),profile);
 update(time,'environment','环境',text(before.environmentText),text(after.environmentText),profile);
 const balanceCurrencies = new Set([...Object.keys(before.economy.balances), ...Object.keys(after.economy.balances)]);
 for (const id of balanceCurrencies) {
  for (const kind of ['cash', 'onlineBalance'] as const) {
   const previous = before.economy.balances[id]?.[kind], current = after.economy.balances[id]?.[kind];
   if (previous === current) continue;
   const accounts = Object.hasOwn(after.economy.currencies, id) ? after.economy : before.economy;
   const delta = previous != null && current != null ? BigInt(current) - BigInt(previous) : undefined;
   const amount = delta === undefined ? (current != null ? '确定余额' : '变更')
     : (delta > 0n ? '+' : '') + recordMoney(delta, id, accounts.currencies);
   me.push({key:id === 'CNY' ? kind : `balance:${id}:${kind}`,
     subject:id === 'CNY' ? accountLabels[kind] : `${id} ${accountLabels[kind]}`,value:amount,
     detail:`${balanceText(previous,id,accounts)} → ${balanceText(current,id,accounts)}`,
     tone:delta===undefined?'mod':delta>0n?'up':'down',target:{panel:'经济与资产'}});
  }
 }
 appendEconomyChanges(me,before,after);
 const receipts=added(before.appliedCommands,after.appliedCommands,receipt=>JSON.stringify([receipt.turnId,receipt.commandId]));
 for (const receipt of receipts) {
  if (!receipt.exchange) continue;
  let command: ReturnType<typeof DomainCommandSchema.safeParse>;
  try { command = DomainCommandSchema.safeParse(JSON.parse(receipt.fingerprint)); }
  catch { continue; }
  if (!command.success || command.data.type !== 'ExchangeFunds') continue;
  const fx = command.data;
  const out = formatAmount({currencyId:fx.from.currencyId,minor:fx.sourceMinor},after.economy.currencies);
  const received = formatAmount({currencyId:fx.to.currencyId,minor:receipt.exchange.netTargetMinor},after.economy.currencies);
  const fee = fx.fee ? ' · 手续费 ' + formatAmount(fx.fee,after.economy.currencies) : '';
  me.push({key:`exchange:${receipt.turnId}:${receipt.commandId}`,subject:'货币兑换',value:`${out} → ${received}`,
    detail:`1 ${fx.from.currencyId} = ${fx.quote.rate} ${fx.to.currencyId}${fee}`,tone:'mod',target:{panel:'经济与资产'}});
 }
 for(const entry of appliedDebtIncreases(receipts))me.push({key:`debt:${entry.turnId}:${entry.commandId}`,
  subject:after.economy.debts[entry.debtId]?.creditor??'债务',field:debtIncreaseLabels[entry.kind],value:`+${formatAmount({ minor: entry.amount, currencyId: entry.currencyId ?? 'CNY' }, after.economy.currencies)}`,
  detail:entry.reason+(entry.account?` · 到账 ${accountLabels[typeof entry.account === 'string' ? entry.account : entry.account.kind]}`:''),tone:'up',target:{panel:'经济与资产'}});
 for(const [key,label] of [['healthText','身体'],['emotionText','情绪'],['publicStatus','社会状态'],['legalStatus','法律状态']] as const)update(me,key,label,text(before.protagonist[key]),text(after.protagonist[key]),profile);
 const wearNames=(state:GameState,key:keyof GameState['protagonist']['currentWear'])=>{
  const value=state.protagonist.currentWear[key],ids=Array.isArray(value)?value:value?[value]:[];
  return ids.length?ids.map(id=>key==='currentVehicleAssetId'?state.economy.vehicles[id]?.name??'原载具已移除':state.items[id]?.name??'原物品已移除').join('、'):'无';
 };
 for(const [key,label] of [['topItemId','上衣'],['bottomItemId','下装'],['shoesItemId','鞋子'],['accessoryItemIds','饰品'],['primaryWeaponItemId','主武器'],['secondaryWeaponItemId','副武器'],['currentVehicleAssetId','载具']] as const)
  if(changed(before.protagonist.currentWear[key],after.protagonist.currentWear[key]))me.push({key:`wear:${key}`,subject:label,value:'变更',detail:`${wearNames(before,key)} → ${wearNames(after,key)}`,tone:'mod',target:profile});
 const factionName=(state:GameState)=>{const f=state.protagonistFaction,org=f&&state.organizations[f.organizationId];return f&&org?`${org.name} · ${f.position}`:'孤身一人';};
 if(factionName(before)!==factionName(after))update(me,'faction','主势力',factionName(before),factionName(after),{panel:'我的势力'});
 const factionId=after.protagonistFaction?.organizationId,learned=factionId?(after.organizations[factionId]?.protagonistKnown??[]).filter(row=>!(before.organizations[factionId]?.protagonistKnown??[]).some(old=>old.id===row.id)):[];
 if(learned.length)me.push({key:'faction-known',subject:'势力内情',value:`+${learned.length} 条`,detail:learned[0].text,tone:'add',target:{panel:'我的势力'}});
 const previousView=playerView(before),currentView=playerView(after),oldPeople=new Map(previousView.npc.map(n=>[n.id,n]));
 for(const person of currentView.npc){const old=oldPeople.get(person.id),target:ChangeTarget={panel:'NPC',id:person.id};
  if(!old){people.push({key:`npc:${person.id}`,subject:person.name,value:'新人物',detail:person.identity||'已加入人物资料',tone:'add',target});continue;}
  if(old.affinity!==person.affinity)people.push({key:`affinity:${person.id}`,subject:person.name,field:'关系倾向',value:`${old.affinity??'未确认'} → ${person.affinity??'未确认'}`,tone:old.affinity===null||person.affinity===null?'mod':person.affinity>old.affinity?'up':'down',target});
  update(people,`relationship:${person.id}`,person.name,old.relationshipText,person.relationshipText,target,'与主角关系');
  if(old.onScene!==person.onScene)people.push({key:`scene:${person.id}`,subject:person.name,value:person.onScene?'在场':'离场',tone:'mod',target});
  if(old.locationId!==person.locationId)update(people,`location:${person.id}`,person.name,location(before,old.locationId),location(after,person.locationId),target,'位置',true);
  const known=added(old.knownInformation,person.knownInformation,fingerprint);if(known.length)people.push({key:`known:${person.id}`,subject:person.name,field:'新增已知信息',value:`+${known.length} 条`,detail:`${known[0].text} · 来源：${known[0].source}`,tone:'add',target});
  for(const visibility of ['player_known','npc_private','internal'] as const)for(const kind of ['observed','reported','suspected','unknown'] as const){
   const entries=added(old.memories,person.memories,m=>m.id).filter(m=>m.visibility===visibility&&npcKnowledgeKind(m)===kind);
   if(entries.length)people.push({key:`npc-memory:${person.id}:${visibility}:${kind}`,subject:person.name,field:'新增人物记忆',value:`+${entries.length} 条`,detail:`${scope[visibility]} · ${nature[kind]} · ${entries[0].text}`,tone:'add',target});
  }
 }
 const oldInventory = protagonistInventory(previousView.items, before.protagonist);
 const newInventory = protagonistInventory(currentView.items, after.protagonist);
 appendInventoryChanges(items, oldInventory, newInventory, before, after);
 appendOrganizationChanges(world, currentView.organizations, before, after);
 const priorEvents=eventArchive(previousView),events=eventArchive(currentView),worldNote='客观世界档案 · 不代表主角新增知情';
 for(const event of events.records.values()){const old=priorEvents.records.get(event.id),title=event.detail?.title??old?.detail?.title??'历史事件',target:ChangeTarget={panel:'世界事件',id:event.id};
  if(!old)world.push({key:`event:${event.id}`,subject:title,value:event.eventKind==='sub'?'新阶段':'新事件',detail:`${worldNote} · ${eventStatusLabels[event.status]}${event.fixedEndAt?` · 固定结束：${dateTime(event.fixedEndAt)}`:''}`,tone:event.eventKind==='sub'?'mod':'add',target});
  else{
   if(old.status!==event.status)world.push({key:`event-status:${event.id}`,subject:title,value:`${eventStatusLabels[old.status]} → ${eventStatusLabels[event.status]}`,detail:worldNote,tone:'mod',target});
   if(old.retired!==event.retired)world.push({key:`event-archive:${event.id}`,subject:title,value:'转入历史档案',detail:worldNote,tone:'mod',target});
   if(old.fixedEndAt!==event.fixedEndAt)update(world,`fixed:${event.id}`,title,old.fixedEndAt?dateTime(old.fixedEndAt):'未记录',event.fixedEndAt?dateTime(event.fixedEndAt):'未记录',target,'固定结束时刻');
   if(event.detail?.resolutionText!==old.detail?.resolutionText&&event.detail?.resolutionText)world.push({key:`result:${event.id}`,subject:title,field:'正式结果叙述',value:'变更',detail:`${worldNote} · 完整叙述不代表每句均已核实：${event.detail.resolutionText}`,tone:'mod',target});
  }
  for(const [kind,label] of [['facts','已核实事实'],['reported','转述（未核实）'],['suspected','推测（未确认）']] as const){const entries=added(old?.detail?.resultKnowledge?.[kind]??[],event.detail?.resultKnowledge?.[kind]??[],v=>v);if(entries.length)world.push({key:`event-knowledge:${event.id}:${kind}`,subject:title,field:label,value:`+${entries.length} 条`,detail:`${worldNote} · ${entries.join('；')}`,tone:'add',target});}
 }
 const taskNames={planned:'已规划',active:'进行中',completed:'已完成',blocked:'受阻',cancelled:'已取消'};
 for(const task of currentView.tasks){const old=before.tasks[task.id],target:ChangeTarget={panel:'世界事件',...(task.linkedEventId&&events.records.has(task.linkedEventId)?{id:task.linkedEventId}:{})};
  if(!old||old.status!==task.status)world.push({key:`task:${task.id}`,subject:task.goal,field:'任务',value:old?`${taskNames[old.status]} → ${taskNames[task.status]}`:'新任务',detail:worldNote,tone:old?'mod':'add',target});
 }
 for(const place of currentView.locations)if(!before.locations[place.id])world.push({key:`place:${place.id}`,subject:place.name,value:'新地点',tone:'add',target:{panel:'地图',id:place.id}});
 // Use the same observed archive projection as MemoryPanel, excluding derived journal aliases.
 const oldMemoryKeys=new Set(previousView.memories.filter(m=>m.origin==='stored').map(m=>m.recordKey));
 const newMemories=currentView.memories.filter(m=>m.origin==='stored'&&!oldMemoryKeys.has(m.recordKey));
 for(const [tier,label] of [['short','短期记忆'],['medium','中期记忆'],['long','长期记忆'],['npc','人物记忆与总结']] as const)
  for(const visibility of ['player_known','npc_private','internal'] as const)for(const kind of ['observed','reported','suspected','unknown'] as const){
   const entries=newMemories.filter(m=>m.tier===tier&&m.visibility===visibility&&(m.knowledgeKind??'unknown')===kind);
   if(entries.length)memories.push({key:`memory:${tier}:${visibility}:${kind}`,subject:label,value:`+${entries.length} 条`,detail:`${scope[visibility]}${tier==='npc'||entries.some(m=>m.knowledgeKind!==undefined)?` · ${nature[kind]}`:''} · ${entries[0].text}`,tone:'add',target:{panel:'记忆',level:tier}});
  }
 const history=added(before.timeline,after.timeline,h=>h.id),historyNature={established:'剧情事实',reported:'人物陈述',suspected:'推测 / 传闻'};
 for(const [category,label] of [['world','世界重大纪事'],['protagonist','主角重大纪事'],['records','史料记录']] as const){const entries=history.filter(h=>(h.chronicle?.category??'records')===category);if(entries.length)memories.push({key:`history:${category}`,subject:label,value:`+${entries.length} 条`,detail:`${historyNature[entries[0].knowledgeKind]} · ${entries[0].title}：${entries[0].summary}`,tone:'add',target:{panel:'历史时间轴',...(entries[0].chronicle?{id:entries[0].id}:{})}});}
 return groups.filter(g=>g.rows.length);
}
