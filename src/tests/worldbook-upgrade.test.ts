import { createServer } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createSystemConfig } from '../domain/systemFlow/templates';
import { officialIds } from '../domain/worldbook/mainWorldbook';
import { DEFAULT_TRIGGER_SETTINGS } from '../domain/worldbook/trigger';
import { blankEntry } from '../domain/worldbook/entryFields';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { storyTriggerInput } from '../services/worldbook/storyWorldbook';
import { completeCreation, type CreationCompletionInput } from '../services/ai/creationCompletion';
import { runStageRequest } from '../services/ai/runtime';
import { AiClient } from '../services/ai/client';
import { CredentialVault } from '../services/ai/credentials';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { talentPromptInput } from './fixtures/talentPrompt';

afterEach(() => vi.unstubAllGlobals());

async function library() {
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error('open');
  return opened.library;
}
async function book(lib: WorldbookLibrary, main: boolean) {
  const out = await lib.createBook(main ? '基础卷' : '补充卷');
  if (!out.ok) throw Error(out.code);
  const result = await lib.reviseBook(out.book.bookId, { purpose: main ? 'main' : 'ordinary', add: [
    ...(main ? [{entryId:'base',constant:true,content:'WB_BASE_830'}] : []),
    {entryId:'hit',keys:['物流'],content:main ? 'WB_MAIN_KEY_219' : 'WB_HIT_471'},
    {entryId:'miss',keys:['不会出现的暗语'],content:'WB_MISS_870'},
    {entryId:'disabled',keys:['物流'],disabled:true,content:'WB_OFF_382'},
    ...(!main ? [{entryId:'huge',keys:['物流'],content:'WB_OVER_540'+'汉'.repeat(12000),order:1}] : []),
  ]}, {baseVersionId:out.release.versionId});
  if (!result.ok) throw Error(result.code);
  return result.book.bookId;
}
it('默认双官方占满时，直接启用第三本失败且保留书籍', async () => {
  vi.stubGlobal('indexedDB',new IDBFactory());
  const lib = await library();
  try {
    const id = await book(lib,true);
    expect(await lib.setEnabled(id,true)).toMatchObject({ok:false,code:'slots_full'});
    expect(await lib.shelf()).toMatchObject({books:[{enabled:false}]});
  } finally { lib.close(); }
});
it('扫描与注入深度独立于即时记忆窗口', () => {
  const input = talentPromptInput('story','regular',undefined,8);
  input.settings.memory.immediateWindowSize = 1;
  const scan = storyTriggerInput(input,'normal');
  expect.soft(scan.contextTokens).toBe(128000);
  expect.soft(scan.messages.length).toBeGreaterThanOrEqual(6);
  expect.soft(DEFAULT_TRIGGER_SETTINGS).toMatchObject({scanDepth:6,budgetCap:16384,budgetPercent:25,recursive:false});
  expect(blankEntry('new').depth).toBe(6);
});
it('本地 HTTP 服务逐项核对四阶段和开局设定的最终请求，尾部命中、无漏发或重发', async () => {
  vi.stubGlobal('indexedDB',new IDBFactory());
  const lib = await library();
  const sent: string[] = [];
  const server = createServer(async (req,res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const part of req) body += part;
    sent.push(body);
    res.writeHead(400,{'content-type':'application/json'});
    res.end(JSON.stringify({error:{message:'captured'}}));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('listen');
    const config=defaultAiConfig(), channel={...newChannel('openai'),baseUrl:'http://127.0.0.1:'+address.port+'/v1',defaultModel:'wb-mock'};
    config.channels=[channel]; config.routes.story={channelId:channel.id,modelId:channel.defaultModel};
    const port={getItem:()=> 'fixture-only-secret',setItem(){},removeItem(){}};
    const vault=new CredentialVault(port,port); vault.set(channel.id,'fixture-only-secret');
    const client=new AiClient(fetch);
    await lib.setOfficial(officialIds[0],false);
    for(const main of [true,false]) expect(await lib.setEnabled(await book(lib,main),true)).toMatchObject({ok:true});
    const view=await lib.worldview();
    const verify=async (label:string, generate:Promise<unknown>)=>{
      const n=sent.length;
      await generate.catch(error=>{if(sent.length===n) throw error;});
      expect(sent.length,label).toBe(n+1);
      const body=sent[n];
      for(const marker of ['WB_BASE_830','WB_MAIN_KEY_219','WB_HIT_471'])
        expect.soft(body.split(marker).length-1,label+' '+marker).toBe(1);
      expect.soft(body,label).not.toMatch(/WB_(MISS|OFF|OVER)_/);
    };
    for(const stage of ['story','entities','variables','world'] as const){
      const input=talentPromptInput(stage,'regular');
      await verify(stage,runStageRequest({...input,worldview:view},config,vault,{presetSelection:null,stream:false},client));
    }
    const brief='资料'.repeat(1700)+'物流',person={name:'顾明',age:'29',gender:'男'};
    const tasks:CreationCompletionInput[]=[
      {kind:'city',person,cityName:'月港',cityRegion:'东陆',cityIntro:brief},
      {kind:'appearance',person,appearance:brief},{kind:'personality',person,personality:brief},
      {kind:'profession',person,profession:brief,professionDescription:'',professionSkills:'',professionLongTermImpact:''},
      {kind:'background',person,background:brief,profession:'',personality:''},
      {kind:'companion',person,brief,city:'',profession:'',background:'',companion:{name:'',age:'',identity:'',relationship:'',appearance:'',personality:'',skills:'',background:''}},
      {kind:'system',person,config:createSystemConfig('custom'),city:'',profession:'',background:'',idea:brief},
      {kind:'worldview',person,action:'expand',cityName:'月港',cityDescription:'',era:'',profession:'',background:'',opening:'',companion:'',brief},
    ];
    for(const input of tasks) await verify(input.kind,completeCreation(input,config,vault,{signal:new AbortController().signal},client));
  } finally {lib.close();server.closeAllConnections();server.close();}
});
