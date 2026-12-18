import { explicitMoneyFixture } from './moneyReply';
/** 仅用于把旧测试的数据场景写成新模型协议；生产代码从不导入，不解析真实模型回复。 */
function object(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('invalid variable fixture');
  return Object.fromEntries(Object.entries(value));
}
const line=(op:string,path:string,value:unknown)=>`${op} ${path} = ${JSON.stringify(value)}`;
function withoutId(value:unknown){const {id:_id,...rest}=object(value);void _id;return rest;}
function commandText(value:unknown):string[]{
  const c=object(value),nested=(key:string)=>object(c[key]);
  switch(c.type){
    case 'SetWorldClock':return[line('set','worldClock',c.worldClock)];
    case 'SaveEvent':{const e=nested('event');return[line('set',`events[${e.id}].sceneState`,Object.fromEntries(Object.entries(e).filter(([key])=>['status','resolvedAt','resolutionText','outcome','resultKnowledge'].includes(key))))];}
    case 'SaveTask':return[line('set',`tasks[${nested('task').id}]`,withoutId(c.task))];
    case 'SpendFunds': {
      const path = typeof c.account === 'string' ? `economy.${c.account}`
        : `economy.balances[${nested('account').currencyId}].${nested('account').kind}`;
      return [line('add', path, typeof c.amount === 'number' ? -c.amount : c.amount)];
    }
    case 'UpdateProtagonist':return Object.entries(nested('changes')).map(([key,v])=>line('set',`protagonist.${key}`,v));
    case 'UpdateNpc':return [...Object.entries(nested('changes')).filter(([key])=>!c.affinityChange||key!=='relationshipText').map(([key,v])=>line('set',`npc[${c.npcId}].${key}`,v)),
      ...(c.affinityChange?[line('set',`npc[${c.npcId}].affinityChange`,{to:object(c.affinityChange).to,reason:object(c.affinityChange).reason,relationshipText:nested('changes').relationshipText})]:[]),
      ...(c.activeGoals?[line('set',`npc[${c.npcId}].activeGoals`,c.activeGoals)]:[])];
    case 'CreateNpc':return[line('set',`npc[${nested('npc').id}]`,withoutId(c.npc))];
    case 'RegisterContact':return[line('set',`npc[${c.npcId}].contact`,{reason:c.reason})];
    case 'CreateOrganization':return[line('set',`organizations[${nested('organization').id}]`,withoutId(c.organization))];
    case 'RecordOrgRelation':return[line('set',`organizations[${c.organizationId}].protagonistRelation`,{relation:c.relation,reason:c.reason})];
    case 'CreateLocation':return[line('set',`locations[${nested('location').id}]`,withoutId(c.location))];
    case 'ReceiveIncome':return[line('set',`economy.incomes[${nested('income').id}]`,withoutId(c.income))];
    case 'TransferFunds':return[line('push','economy.transfers',{from:c.from,to:c.to,amount:c.amount})];
    case 'Borrow':return[line('set',`economy.debts[${nested('debt').id}]`,{account:c.account,debt:withoutId(c.debt)})];
    case 'RepayDebt':return[line('push',`economy.debts[${c.debtId}].repayments`,{account:c.account,amount:c.amount})];
    case 'AcquireItem':return[line('set',`items[${nested('item').id}]`,withoutId(c.item))];
    case 'PurchaseItem':return[line('set',`items[${nested('item').id}].purchase`,{account:c.account,price:c.price,item:withoutId(c.item)})];
    case 'PurchaseVehicle':return[line('set',`economy.vehicles[${nested('vehicle').id}].purchase`,{account:c.account,price:c.price,vehicle:withoutId(c.vehicle)})];
    case 'PurchaseProperty':return[line('set',`economy.properties[${nested('property').id}].purchase`,{account:c.account,price:c.price,property:withoutId(c.property)})];
    case 'PurchaseOtherAsset':return[line('set',`economy.otherAssets[${nested('asset').id}].purchase`,{account:c.account,price:c.price,asset:withoutId(c.asset)})];
    case 'AcquireAsset':{const a=nested('asset');return[line('set',`economy.${a.kind==='property'?'properties':a.kind==='vehicle'?'vehicles':'otherAssets'}[${a.id}]`,withoutId(c.asset))];}
    case 'ReacquireAsset':return[line('set',`economy.assets[${c.assetId}].reacquisition`,c.reacquisition)];
    case 'TransferItem':return[line('set',`items[${c.itemId}].transfer`,{from:c.from,to:c.to})];
    case 'LoseItem':return[line('set',`items[${c.itemId}].loss`,{expectedOwner:c.expectedOwner,locationId:c.locationId,conditionText:c.conditionText})];
    case 'SetEquipment':return[line('set','protagonist.currentWear',c.equipment)];
    case 'RecordNpcMemory':{
      const m=nested('memory');return[line('push',`npc[${c.npcId}].${c.addToKnownInformation?'knownInformation':c.layer==='longTerm'?'longTermMemories':'memories'}`,{text:m.text,knowledgeKind:c.knowledgeKind,knowledgeSource:m.knowledgeSource,visibility:m.visibility})];
    }
    case 'UpdateItem':return Object.entries(nested('changes')).map(([key,v])=>line(key==='quantity'?'add':'set',`items[${c.itemId}].${key}`,key==='quantity'&&typeof v==='number'&&typeof c.expectedQuantity==='number'?v-c.expectedQuantity:v));
    default:throw new Error(`No text fixture mapping for ${String(c.type)}`);
  }
}
export function variableReply(value:unknown):string{
  const result=object(value);if(!Array.isArray(result.commands))throw new Error('missing fixture commands');
  return variableTextEnvelope(`<命令>\n${result.commands.flatMap(commandText).join('\n')}\n</命令>`);
}

/** 仅升级旧Mock为源仓库三标签协议；生产入口不会导入或宽容补标签。 */
export function variableTextEnvelope(text: string): string {
  text = explicitMoneyFixture(text);
  return text.trimStart().startsWith('<thinking>') ? text : `<thinking>变量分析结果：保持未变化字段。</thinking>\n${text.trimStart().startsWith('<说明>') ? '' : '<说明></说明>\n'}${text}`;
}

/** Split fixed, single-line test commands by the owner expected in a four-stage replay. */
export function stageFixtureReply(stage: 'entities' | 'variables', text: string) {
  const lines = /<命令>([\s\S]*?)<\/命令>/.exec(text)?.[1].split('\n') ?? [];
  const entityLine = (line: string) => /^(?:set|push|delete|add) (?:npc\[|locations\[|organizations\[[^\]]+\] =|harem\.)/.test(line.trim());
  const entities = lines.filter(entityLine);
  if (stage === 'variables' && !entities.length) return explicitMoneyFixture(text);
  const selected = stage === 'entities' ? entities : lines.filter(line => !entityLine(line));
  const contacts = [...new Set(entities.flatMap(line => /npc\[([^\]]+)\]/.exec(line)?.slice(1,2) ?? []))];
  const declaration = stage === 'entities' ? '<接触者>'+JSON.stringify(contacts)+'</接触者>' : '';
  const commands = '<命令>\n'+selected.join('\n')+'\n</命令>';
  const template = /<命令>[\s\S]*?<\/命令>/.test(text) ? text.replace(/<命令>[\s\S]*?<\/命令>/, () => commands) : commands;
  return declaration + variableTextEnvelope(template);
}
