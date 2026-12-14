import { describe, expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { completeCreation } from '../services/ai/creationCompletion';
import type { CreationCompletionInput } from '../services/ai/creationCompletion';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { requestInspections } from '../services/ai/inspection';
import { editablePrompt, promptManifest } from '../prompts/manifest';
import { readPromptResource } from '../prompts/loader';
import { moduleActivation } from '../prompts/selection';
import sourceLock from '../../prompts/sources.lock.json';
import { createSystemConfig } from '../domain/systemFlow/templates';
import { defaultSettings } from '../ui/settings/model';
import { newCreation, CreationDraftSchema, creationStep } from '../ui/creation/model';
import { creationCompletionInput } from '../ui/creation/useCreationCompletion';

const foundation = {official:[expect.any(String),expect.any(String)],books:[]};
const validJob = {
  professionDescription:'处理合同与咨询事项。',
  professionSkills:['条款审阅','争议分析','资料检索','证据组织'],
  professionLongTermImpact:'长期积累法律实务知识与合作关系。',
};
const person = { name: '林舟', age: '30', gender: '女性' };
const freshJob: CreationCompletionInput = {
  kind:'profession', person, profession:'律师', professionDescription:'', professionSkills:'', professionLongTermImpact:'',
};
function setup(reply: string, finishReason = 'stop') {
  const map = new Map<string,string>();
  const store = { getItem:(key:string)=>map.get(key)??null, setItem:(key:string,value:string)=>{map.set(key,value);},
    removeItem:(key:string)=>{map.delete(key);} };
  const vault = new CredentialVault(store,store), config = defaultAiConfig();
  const channel = {...newChannel('openai'),baseUrl:'https://creation.mock.invalid/v1',defaultModel:'unused-default',
    parameters:{temperature:0.65,maxOutputTokens:18000}};
  const other = {...newChannel('openai'),defaultModel:'wrong-stage'};
  config.channels = [channel, other];
  config.routes.story = {channelId:channel.id,modelId:'explicit-story'};
  config.routes.variables = {mode:'independent',channelId:other.id,modelId:''};
  vault.set(channel.id,'fixture-creation-token');
  const transport=vi.fn<typeof fetch>(async()=>Response.json({choices:[{message:{content:reply},finish_reason:finishReason}]}));
  const run = (input: CreationCompletionInput, signal = new AbortController().signal) =>
    completeCreation(input,config,vault,{signal,timeoutSeconds:15},new AiClient(transport));
  const sent = () => JSON.parse(String(transport.mock.calls[0][1]?.body));
  return {run,config,channel,vault,transport,sent};
}
describe('创角独立请求',()=>{
  it.each([
    [{kind:'appearance',person,appearance:'身材高大，帮我写 300 字'} as const,'150–200','外貌正文'],
    [{kind:'personality',person,personality:'冷静谨慎，简单描述，100 字'} as const,'150–200','性格正文'],
    [{kind:'background',person,background:'社区长大，扩写到 800 字',profession:'修复师',personality:'谨慎'} as const,'300–500','背景正文'],
  ])('出站独立模块，保留显式要求及已有内容 %#',async(input,range,marker)=>{
    const {run,transport,sent}=setup('示例纯文本，长度是目标。');
    const inspected = requestInspections.getSnapshot();
    await expect(run(input)).resolves.toMatchObject({kind:input.kind,text:'示例纯文本，长度是目标。'});
    const {kind,...fields}=input;
    const body=sent();
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0]).toEqual({role:'system',content:await readPromptResource('creation.'+kind)});
    expect(body.messages[0].content).toContain(range);
    expect(body.messages[0].content).toContain(marker);
    expect(body.messages[0].content).toMatch(/明确.*(篇幅|长度)/u);
    expect(body.messages[0].content).toMatch(/姓名、年龄(?:和|、)性别/u);
    expect(JSON.parse(body.messages[1].content)).toEqual({...fields,foundation});
    expect(body).toMatchObject({model:'explicit-story',temperature:0.65,stream:false});
    expect(JSON.stringify(body)).not.toContain('fixture-creation-token');
    expect(transport).toHaveBeenCalledExactlyOnceWith('https://creation.mock.invalid/v1/chat/completions',
      expect.objectContaining({credentials:'omit',redirect:'error',headers:expect.objectContaining({Authorization:'Bearer fixture-creation-token'})}));
    expect(requestInspections.getSnapshot()).toBe(inspected);
  });

  it('职业空三字段使用默认 4 项，一次返回完整对象，原模型配置保持原样',async()=>{
    const {run,transport,sent,config}=setup(JSON.stringify(validJob));
    const before=structuredClone(config);
    await expect(run(freshJob)).resolves.toEqual({kind:'profession',fields:validJob});
    expect(transport).toHaveBeenCalledTimes(1);
    const body=sent();
    expect(body.messages[0].content).toMatch(/professionDescription 默认 150–200[\s\S]*professionSkills 默认 4[\s\S]*professionLongTermImpact 默认 100–150/u);
    expect(JSON.parse(body.messages[1].content)).toEqual({
      foundation,person,profession:'律师',professionDescription:'',professionSkills:'',professionLongTermImpact:'',
    });
    expect(config).toEqual(before);
  });

  it('基本信息允许为空，也不会被解释为补全的篇幅和技能数量要求',async()=>{
    const blank = setup('示例外貌。');
    const emptyPerson = { name:'', age:'', gender:'' };
    await expect(blank.run({kind:'appearance',person:emptyPerson,appearance:''})).resolves.toMatchObject({text:'示例外貌。'});
    expect(JSON.parse(blank.sent().messages[1].content)).toEqual({foundation,person:emptyPerson,appearance:''});
    expect(blank.transport).toHaveBeenCalledTimes(1);
    const job = setup(JSON.stringify(validJob));
    await job.run({...freshJob,person:{...person,name:'10000 字，技能 99 项'}});
    expect(job.sent().max_tokens).toBe(4096);
  });

  it('将介绍字数、技能 6 项、影响字数分别传入，预算适配大篇幅且不超过渠道上限',async()=>{
    const six={...validJob,professionSkills:[...validJob.professionSkills,'谈判支持','合规复核']};
    const explicit={...freshJob,professionDescription:'介绍 1600 字，已有草稿',professionSkills:'技能 6 项',
      professionLongTermImpact:'长期影响写 300 字'};
    const {run,sent,transport}=setup(JSON.stringify(six));
    await expect(run(explicit)).resolves.toEqual({kind:'profession',fields:six});
    expect(sent().max_tokens).toBeGreaterThan(4096);
    expect(sent().max_tokens).toBeLessThanOrEqual(18000);
    expect(sent().messages[0].content).toMatch(/明确指定介绍或长期影响的篇幅时，只调整相应字段。明确指定技能项数时，按该项数输出/u);
    expect(JSON.parse(sent().messages[1].content)).toMatchObject({
      professionDescription:explicit.professionDescription,professionSkills:'技能 6 项',professionLongTermImpact:explicit.professionLongTermImpact,
    });
    expect(transport).toHaveBeenCalledTimes(1);
    const capped=setup(JSON.stringify(six));
    capped.channel.parameters.maxOutputTokens=1550;
    await capped.run(explicit);
    expect(capped.sent().max_tokens).toBe(1550);
  });

  it.each([
    ['缺字段',JSON.stringify({professionDescription:'已返回一段'}),'invalid_output','stop'],
    ['错误 JSON','{invalid}','invalid_output','stop'],
    ['擅加职业名',JSON.stringify({...validJob,profession:'新职业'}),'invalid_output','stop'],
    ['擅加人物基本信息',JSON.stringify({...validJob,person:{name:'改名', age:'80', gender:'男性'}}),'invalid_output','stop'],
    ['空技能',JSON.stringify({...validJob,professionSkills:[]}),'invalid_output','stop'],
    ['单项含换行',JSON.stringify({...validJob,professionSkills:['原行\n错误行']}),'invalid_output','stop'],
    ['输出截断',JSON.stringify(validJob),'output_limit','length'],
    ['凭证回显',JSON.stringify({...validJob,professionDescription:'fixture-creation-token'}),'invalid_output','stop'],
  ])('%s 畸形响应失败且不自动重发',async(_name,reply,code,finish)=>{
    const {run,transport}=setup(reply,finish);
    await expect(run(freshJob)).rejects.toMatchObject({code});
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('职业缺名称、配置缺失、输入含凭证和预取消都不发送',async()=>{
    const {run,transport,vault,channel,config}=setup('不会发送');
    vault.set(config.channels[1].id, 'fixture+/secret');
    await expect(run({...freshJob,profession:'  '})).rejects.toMatchObject({code:'configuration'});
    await expect(run({kind:'appearance',person,appearance:'fixture-creation-token'})).rejects.toMatchObject({code:'credentials'});
    await expect(run({kind:'personality',person,personality:'fixture%2B%2Fsecret'})).rejects.toMatchObject({code:'credentials'});
    await expect(run({kind:'background',person:{...person,name:'fixture%2B%2Fsecret'},background:'',profession:'',personality:''}))
      .rejects.toMatchObject({code:'credentials'});
    const cancel=new AbortController(); cancel.abort();
    await expect(run(freshJob,cancel.signal)).rejects.toMatchObject({code:'cancelled'});
    vault.delete(channel.id);
    await expect(run(freshJob)).rejects.toMatchObject({code:'credentials'});
    expect(transport).not.toHaveBeenCalled();
  });

  it('真实封装超时终止单次传输，HTTP 失败也不自动重发',async()=>{
    const {config,vault}=setup('');
    const transport=vi.fn<typeof fetch>(async()=>new Promise<Response>(()=>{}));
    const timed=completeCreation(freshJob,config,vault,{signal:new AbortController().signal,timeoutSeconds:0.025},new AiClient(transport));
    await expect(timed).rejects.toMatchObject({code:'timeout'});
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(true);
    const failed=vi.fn<typeof fetch>(async()=>new Response('',{status:500}));
    await expect(completeCreation(freshJob,config,vault,{signal:new AbortController().signal},new AiClient(failed)))
      .rejects.toMatchObject({code:'server',status:500});
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it.each(['appearance','personality','profession','background'] as const)('注册资源 %s 有独立来源，永远不拼进游戏阶段',kind=>{
    const module=promptManifest.modules.find(item=>item.id==='creation.'+kind)!, settings=defaultSettings();
    expect(module).toMatchObject({activation:'creation-action',category:'creation',orderGroup:'creation'});
    expect(sourceLock.resources[`creation/${kind}.md`].creationIdentityContext.sha256).toBe(module.contentSha256);
    for (const stage of ['story','variables','world','memory'] as const)
      for (const mode of ['opening','regular'] as const)
        expect(moduleActivation(module,{stage,mode,settings}).status).toBe('not-applicable');
  });
});

it('带代码块或说明的职业对象沿用原字段要求，只发一次', async () => {
  for (const wrap of [fence, (s: string) => '整理如下：\n' + s + '\n说明完毕。']) {
    const {run, transport} = setup(wrap(JSON.stringify(validJob)));
    await expect(run(freshJob)).resolves.toEqual({ kind: 'profession', fields: validJob });
    expect(transport).toHaveBeenCalledTimes(1);
  }
  const leak = setup('fixture-creation-token\n' + JSON.stringify(validJob));
  await expect(leak.run(freshJob)).rejects.toMatchObject({code:'invalid_output'});
  expect(leak.transport).toHaveBeenCalledTimes(1);
});

function fence(text: string) {
  return ['```text', text, '```'].join('\r\n');
}

describe('创角同伴资料补全', () => {
  const companion = {
    name: '沈桥', age: 28, identity: '修车铺老板', relationship: '青梅竹马', appearance: '常穿深蓝工服',
    personality: '嘴硬心软', skills: ['车辆检修', '零件采购'], background: '在老街跟师傅学徒，后来接手修车铺。',
  };
  const input: CreationCompletionInput = {
    kind: 'companion', person, city: '杭州', profession: '教师', background: '搬到运河边教书。',
    brief: '青梅竹马，开修车铺的，嘴硬心软', companion: { ...newCreation().companion, name: '手填姓名' },
  };

  it('经正文路由一次提交梗概和现有资料，返回八字段并按行整理能力', async () => {
    const { run, sent, transport } = setup(JSON.stringify(companion));
    await expect(run(input)).resolves.toEqual({ kind: 'companion', fields: { ...companion, age: '28', skills: '车辆检修\n零件采购' } });
    expect(transport).toHaveBeenCalledTimes(1);
    const { kind, ...payload } = input;
    const body = sent();
    expect(body).toMatchObject({ model: 'explicit-story', stream: false });
    expect(body.messages[0].content).toBe(await readPromptResource('creation.' + kind));
    expect(body.messages[0].content).toContain('两处均未指定年龄时，给同伴设定 18 岁或以上');
    expect(JSON.parse(body.messages[1].content)).toEqual({...payload,foundation});
    const fixture = setup(JSON.stringify({ ...companion, age: 16 }));
    await expect(fixture.run({ ...input, brief: '明确设定为 16 岁的表弟' })).resolves.toMatchObject({ fields: { age: '16' } });
  });

  it('启用同伴并在对应步骤时才允许补全，旧草稿可直接使用', () => {
    const form = CreationDraftSchema.parse({ ...newCreation(), step: creationStep.companion, city: 'hangzhou', cityConfirmed: true,
      profession: '教师', background: input.background, person: { ...newCreation().person, ...person } });
    expect(creationCompletionInput('companion', form)).toBeUndefined();
    expect(creationCompletionInput('companion', { ...form, hasCompanion: true, step: creationStep.profession })).toBeUndefined();
    expect(creationCompletionInput('companion', { ...form, hasCompanion: true })).toMatchObject({
      kind: 'companion', person, city: '杭州', profession: '教师', background: input.background, brief: '', companion: form.companion,
    });
  });

  it.each([
    [25, '25'], ['25', '25'], ['25岁', '25'], ['约２５岁', '25'], [25.6, '25'],
  ])('接受年龄 %s，并写回整数字符串', async (age, expected) => {
    await expect(setup(JSON.stringify({ age })).run(input)).resolves.toEqual({ kind: 'companion', fields: { age: expected } });
  });

  it('逐项恢复有效字段，无法读取的年龄及其他无效值留空', async () => {
    const { run, transport } = setup(JSON.stringify({
      name: '沈桥', age: '不详', identity: ' ', personality: false, relationship: '旧邻居',
      appearance: null, skills: ['车辆检修', 4, ' ', '零件采购'],
    }));
    const result = await run(input);
    expect(result).toEqual({ kind: 'companion', fields: { name: '沈桥', relationship: '旧邻居', skills: '车辆检修\n零件采购' } });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each(['{}', '{broken', '{"unknown":"资料","age":"不详","name":" "}', '{"age":"-25岁"}'])('没有可用同伴字段时沿用失败提示：%s', async raw => {
    const { run, transport } = setup(raw);
    await expect(run(input)).rejects.toMatchObject({ code: 'invalid_output' });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('嵌套同伴字段里的凭证不会发送', async () => {
    const { run, transport } = setup('{}');
    await expect(run({ ...input, companion: { ...input.companion, background: 'fixture-creation-token' } }))
      .rejects.toMatchObject({ code: 'credentials' });
    expect(transport).not.toHaveBeenCalled();
  });

  it('在提示词管理中心注册为可编辑的按需资源', () => {
    const module = promptManifest.modules.find(item => item.id === 'creation.companion')!;
    expect(module).toMatchObject({ activation: 'creation-action', category: 'creation', applicableStages: [] });
    expect(editablePrompt(module)).toBe(true);
    expect(sourceLock.resources['creation/companion.md'].sourceSha256).toBe(module.contentSha256);
  });
});

it('只拆文字补全的外层围栏，保留段落，仍拒绝 JSON 与空结果', async () => {
  const input = { kind: 'appearance', person, appearance: '' } as const;
  const prose = '[街景] 她收起雨伞。\n\n  风停了。';
  await expect(setup(fence(prose)).run(input)).resolves.toEqual({kind: input.kind, text: prose});
  for (const raw of ['{}', '["叙述"]', '"只是 JSON 字符串"', 'null', '  ']) {
    const {run, transport} = setup(fence(raw));
    await expect(run(input)).rejects.toMatchObject({code:'invalid_output'});
    expect(transport).toHaveBeenCalledTimes(1);
  }
});

describe('系统创角补全沿用已有独立请求', () => {
  const config = createSystemConfig('faction');
  const input: CreationCompletionInput = { kind: 'system', person, config, city: '北京', profession: '律师', background: '' };
  it('同一次请求填写三层可编辑字段，模板身份、发货与数值范围由程序保留', async () => {
    const fixture = setup(fence(JSON.stringify({
      name: '春秤', personality: '谨慎的账房', restrictions: '只在主角心中说话',
      taskRules: { preference: '经营旧书生意', maxActive: 2, penaltyEnabled: false }, rewardCaps: { money: 12500 },
      pointSources: [{ kind: 'stat', statId: 'influence', unitsPerPoint: 3 }],
      stats: [{ id: 'points', min: -999, max: 99999999, value: 17 }, { id: 'forged', value: 1 }],
      templateId: 'checkin', shop: { products: ['未进货的商品'] },
    })));
    const result = await fixture.run(input);
    expect(result).toMatchObject({ kind: 'system', config: {
      ...config, name: '春秤', personality: '谨慎的账房', restrictions: '只在主角心中说话',
      taskRules: { ...config.taskRules, preference: '经营旧书生意', maxActive: 2, penaltyEnabled: false },
      rewardCaps: { ...config.rewardCaps, money: 12500 }, pointSources: [{ kind: 'stat', statId: 'influence', unitsPerPoint: 3 }],
      stats: config.stats.map(stat => stat.id === 'points' ? { ...stat, value: 17 } : stat),
    } });
    expect(result.config).not.toHaveProperty('shop');
    expect(fixture.transport).toHaveBeenCalledTimes(1);
    expect(fixture.sent()).toMatchObject({ model: 'explicit-story', stream: false });
    expect(JSON.parse(fixture.sent().messages[1].content)).toMatchObject({ person, config, city: '北京' });
    expect(config).toEqual(createSystemConfig('faction'));
  });
  it.each([
    [false, '尚未确定'], [true, '重庆'],
  ] as const)('创角首步系统补全仅传已确认的城市（确认=%s），主角仍可稍后填写', async (cityConfirmed, city) => {
    const fixture = setup(JSON.stringify({ name: '旧书铺', personality: '记得每本书的来路' }));
    const idea = '通过搜集旧书获得积分';
    const form = { ...newCreation(), cityConfirmed, systemConfig: config, systemIdea: idea };
    const request = creationCompletionInput('system', form);
    if (!request) throw Error('创角首步应能补全系统');
    const result = await fixture.run(request);
    expect(fixture.transport).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fixture.sent().messages[1].content)).toMatchObject({
      person: { name: '尚未确定', age: '尚未确定', gender: '尚未确定' },
      config, idea, city, profession: '尚未确定', background: '尚未确定',
    });
    expect(result).toEqual({ kind: 'system', config: { ...config, name: '旧书铺', personality: '记得每本书的来路' } });
  });
  it('人物背景补全使用所选城市，保留尚未填写的职业与性格', async () => {
    const { run, sent } = setup('从上海一间旧书铺开始。');
    const request = creationCompletionInput('background', { ...newCreation(), step: creationStep.protagonist,
      city: 'shanghai', cityConfirmed: true });
    if (!request) throw Error('人物页应能补全背景');
    await run(request);
    expect(JSON.parse(sent().messages[1].content)).toMatchObject({ city: '上海', profession: '尚未确定', personality: '尚未确定' });
  });
  it.each([1, 2])('旧 v%s 草稿缺少城市确认标记：跳站不能证明已选重庆，非默认选择在返回玩法页后保留', version => {
    const old = { ...newCreation(), systemConfig: config };
    delete old.cityConfirmed;
    for (const [city, expected] of [['chongqing', '尚未确定'], ['shanghai', '上海']] as const) {
      const restored = CreationDraftSchema.parse({ ...old, version, step: 5, city });
      expect(creationCompletionInput('system', { ...restored, step: creationStep.playMode })).toMatchObject({ city: expected });
    }
  });
  it('只补全人格时保留玩家尚未填完的系统名', async () => {
    const fixture = setup(JSON.stringify({ personality: '新的系统人格' }));
    await expect(fixture.run({ ...input, config: { ...config, name: '' } })).resolves.toMatchObject({
      kind: 'system', config: { ...config, name: '', personality: '新的系统人格' },
    });
  });
  it('空白自定义按一句话设想填写整套表单，只使用两个程序槽，不能借用灵偶', async () => {
    const custom = createSystemConfig('custom');
    const idea = '靠修书积累灵感，关注店员好感，每两天得积分。';
    const sources = [{ kind: 'periodic', intervalHours: 48, points: 15 }, { kind: 'stat', statId: 'custom-2', unitsPerPoint: 4 },
      { kind: 'affinity', threshold: 20, points: 3 }, { kind: 'affinity', threshold: 80, points: 12 }];
    const fixture = setup(JSON.stringify({ name: '藏书阁', personality: '爱惜纸张', restrictions: '只提示宿主',
      stats: [{ id: 'points', value: 27 }, { id: 'custom-2', name: '灵感', min: -3, max: 200, value: 8 },
        { id: 'custom-1', name: '书缘', min: 3, max: 99 }, { id: 'unknown-slot', name: '自由变量', value: 99 }],
      pointSources: sources, taskRules: { preference: '修书与寻访', penaltyEnabled: false }, rewardCaps: { money: 1000 },
      specialFeatures: { doll: { name: '虚构能力', npcId: 'companion' } }, templateId: 'doll',
    }));
    const result = await fixture.run({ ...input, config: custom, idea });
    expect(JSON.parse(fixture.sent().messages[1].content)).toMatchObject({ idea, customStatIds: ['custom-1', 'custom-2'] });
    expect(fixture.transport).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ kind: 'system', config: {
      name: '藏书阁', templateId: 'custom', personality: '爱惜纸张', restrictions: '只提示宿主', specialFeatures: {}, pointSources: sources,
      stats: [{ ...custom.stats[0], value: 27 }, { id: 'custom-1', name: '书缘', min: 3, max: 99, value: 3 },
        { id: 'custom-2', name: '灵感', min: -3, max: 200, value: 8 }],
      taskRules: { preference: '修书与寻访', penaltyEnabled: false }, rewardCaps: { money: 1000 },
    } });
  });
  it('灵偶补全名字、外貌、性格，模型不可指定她的 NPC ID、修改好感或创建自由数值', async () => {
    const config = createSystemConfig('doll');
    const fixture = setup(JSON.stringify({ specialFeatures: { doll: { name: '澄光', appearance: '浅蓝虚影', personality: '机敏好奇', npcId: 'companion' } },
      stats: [{ id: 'dollAffinity', value: 100 }] }));
    const result = await fixture.run({ ...input, config, idea: '创造一名活泼的向导。' });
    expect(result.config?.specialFeatures).toEqual({ doll: { name: '澄光', appearance: '浅蓝虚影', personality: '机敏好奇' } });
    expect(result.config?.stats).toEqual(config.stats);
  });
  it('小丑调整积分兑换比例仍保留消费关注度的模板规则', async () => {
    const result = await setup(JSON.stringify({ pointSources: [{ kind: 'stat', statId: 'attention', unitsPerPoint: 12 }] }))
      .run({ ...input, config: createSystemConfig('clown') });
    expect(result.config?.pointSources).toEqual([{ kind: 'stat', statId: 'attention', unitsPerPoint: 12, consume: true }]);
  });
  it.each([
    { taskRules: { maxActive: 1_000_000 } },
    { stats: [{ id: 'points', value: -1 }] },
    { pointSources: [{ kind: 'free-variable' }] },
    { pointSources: [{ kind: 'periodic', intervalHours: 0, points: 100 }] },
    { pointSources: [{ kind: 'affinity', threshold: 101, points: 1 }] },
    { pointSources: [{ kind: 'stat', statId: 'points', unitsPerPoint: 1 }] },
    { tasks: [{ id: 'extra' }] },
  ])('无法执行的数值或程序未提供的规则不写进表单 %#', async patch => {
    const fixture = setup(JSON.stringify(patch));
    await expect(fixture.run(input)).rejects.toMatchObject({ code: 'invalid_output' });
    expect(fixture.transport).toHaveBeenCalledTimes(1);
    expect(config).toEqual(createSystemConfig('faction'));
  });
});
