import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { goToCreationStep, mobileCreation, showCreationReview } from './helpers/creation';
import { settingsCategory } from './helpers/aiSettings';

const url = 'https://creation-completion.mock.invalid/v1';
const appearanceText = '身形高大，站姿挺拔。方形眼镜下目光专注，衣着素净，偏爱深色外套和轻便皮鞋。';
const personalityText = '她冷静谨慎，处理争议时先核实事实，再列出计划。对自己认定的方向有野心，也愿意调整手段。';
const backgroundText = '她在社区长大，常随家人整理旧报和文书。学生时代参加社区服务，后来学习法律并开始在事务所工作。';
const defaultJob = {
  professionDescription:'整理来访咨询、审核合同并向客户解释风险。需要熟悉程序，准确区分事实与假设。',
  professionSkills:['合同审阅','法律检索','证据梳理','咨询访谈'],
  professionLongTermImpact:'长期工作会积累专业判断、同行协作经验和稳定的信息检索习惯。事务高峰期也会带来时间安排压力。',
};
const longJob = {...defaultJob,professionSkills:[...defaultJob.professionSkills,'谈判支持','合规复核']};
const foundation = {official:[expect.any(String),expect.any(String)],books:[]};
const basicInfo = {name:'林舟',age:'30',gender:'女性'};
const person = (page:Page,label:string)=>page.getByLabel(label,{exact:true});
const button = (page:Page,label:string)=>page.getByRole('button',{name:'AI补全'+label.replace('（可选）',''),exact:true});
const next = (page:Page)=>page.getByRole('button',{name:/下一步/}).click();

async function configure(page: Page, maxOutputTokens = 9000) {
  await page.addInitScript(({ baseUrl, maxOutputTokens })=>{
    const channel={id:'creation-story',name:'正文测试渠道',baseUrl,protocol:'openai',defaultModel:'wrong-default',
      parameters:{temperature:0.68,maxOutputTokens},compatibility:{temperature:true,maxOutputTokens:true,jsonMode:true,cotMode:'confirmation',cotModels:[]}};
    localStorage.setItem('heijin.ai.v1',JSON.stringify({version:1,channels:[channel],
      routes:{story:{channelId:channel.id,modelId:'story-creation-mock'},variables:{mode:'follow-story'},world:{mode:'follow-story'},memory:{mode:'follow-story'}}}));
    sessionStorage.setItem('heijin.credential.v1:'+channel.id,'fixture-browser-creation-key');
  },{ baseUrl: url, maxOutputTokens });
}

async function start(page:Page, fillBasics = true, maxOutputTokens = 9000) {
  await configure(page, maxOutputTokens);
  await page.goto('/');
  await page.getByRole('button',{name:/开始新游戏/}).click();
  await goToCreationStep(page, 3);
  if (fillBasics) {
    await person(page,'姓名').fill(basicInfo.name);
    await person(page,'年龄').fill(basicInfo.age);
    await page.getByRole('radio',{name:basicInfo.gender,exact:true}).check();
  }
}

async function checkPlacement(page:Page,label:string) {
  await expect(button(page,label)).toBeVisible();
  const inputBounds=await person(page,label).boundingBox(), buttonBounds=await button(page,label).boundingBox();
  expect(inputBounds).not.toBeNull(); expect(buttonBounds).not.toBeNull();
  const input=inputBounds!, action=buttonBounds!;
  expect(action.x).toBeGreaterThan(input.x+input.width/2);
  expect(Math.abs(action.x+action.width-input.x-input.width)).toBeLessThan(4);
  expect(action.y).toBeGreaterThanOrEqual(input.y+input.height-1);
  expect(action.y-(input.y+input.height)).toBeLessThan(18);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
}

function reply(content:string) {
  return {choices:[{message:{content},finish_reason:'stop'}]};
}

test('创角思考耗尽保留背景，按渠道预算重做并查看和关闭临时记录', { tag: ['@core', '@ui-webkit'] }, async ({ page }) => {
  const budgets: number[] = [];
  await page.route(url + '/**', async route => {
    const body = route.request().postDataJSON();
    expect(body.stream).toBe(false);
    budgets.push(body.max_tokens);
    if (budgets.length === 1) {
      await route.fulfill({ json: {
        choices: [{ finish_reason: 'length', message: { content: null, reasoning_content: '供应商公开思考 fixture-browser-creation-key' } }],
        usage: { completion_tokens: 4096, completion_tokens_details: { reasoning_tokens: 4096 } },
      } });
    } else {
      await route.fulfill({ json: { ...reply(backgroundText), usage: {
        completion_tokens: 5170, completion_tokens_details: { reasoning_tokens: 5000 },
      } } });
    }
  });
  await start(page, true, 4096);
  const field = '人物背景（可选）';
  await person(page, field).fill('原有背景，扩写到 2000 字。');
  await button(page, field).click();
  await expect(page.getByRole('alert').filter({ hasText: '模型思考耗尽了输出预算' })).toBeVisible();
  await expect(person(page, field)).toHaveValue('原有背景，扩写到 2000 字。');
  await page.evaluate(() => {
    const key = 'heijin.ai.v1';
    const config = JSON.parse(localStorage.getItem(key)!);
    config.channels[0].parameters.maxOutputTokens = 8192;
    localStorage.setItem(key, JSON.stringify(config));
  });
  await button(page, field).click();
  await expect(person(page, field)).toHaveValue(backgroundText);

  async function records() {
    await page.getByRole('button', { name: mobileCreation(page) ? '设置快捷入口' : '设置', exact: true }).click();
    await settingsCategory(page, '提示词管理');
    const panel = page.getByRole('dialog', { name: '设置', exact: true });
    await panel.getByRole('button', { name: '高级', exact: true }).click();
    await panel.getByLabel('数据来源').selectOption('actual');
    return panel;
  }
  const panel = await records();
  const selection = panel.getByLabel('选择请求');
  await expect(selection.locator('option').filter({ hasText: /创角补全 · 人物背景/ })).toHaveCount(2);
  await panel.getByRole('button', { name: '主动查看完整内部上下文' }).click();
  await panel.getByLabel('内部内容视图').selectOption('body');
  await expect(panel.getByLabel('完整内部上下文')).toContainText('"max_tokens": 8192');
  await panel.getByText('查看创角补全响应', { exact: true }).click();
  await expect(panel.getByLabel('人物背景模型完整原文')).toHaveValue(backgroundText);
  const failed = selection.locator('option').filter({ hasText: /创角补全 · 人物背景.*failed/ });
  await selection.selectOption(await failed.getAttribute('value') ?? '');
  await panel.getByText('查看创角补全响应', { exact: true }).click();
  await panel.getByLabel('人物背景原文内容').selectOption('reasoning');
  await expect(panel.getByLabel('人物背景公开思考原文')).toHaveValue('供应商公开思考 [密钥已隐藏]');
  await panel.getByLabel('人物背景原文内容').selectOption('diagnostics');
  await expect(panel.getByLabel('人物背景安全响应诊断')).toHaveValue(/creation\.reasoning_output_limit/);

  await panel.getByRole('checkbox', { name: '记录创角补全请求与响应' }).uncheck();
  await expect(selection.locator('option').filter({ hasText: /创角补全/ })).toHaveCount(0);
  await panel.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await person(page, field).fill('关闭记录后补全。');
  await button(page, field).click();
  await expect(person(page, field)).toHaveValue(backgroundText);
  const disabled = await records();
  await expect(disabled.getByRole('checkbox', { name: '记录创角补全请求与响应' })).not.toBeChecked();
  await expect(disabled.getByLabel('选择请求').locator('option').filter({ hasText: /创角补全/ })).toHaveCount(0);
  expect(budgets).toEqual([4096, 8192, 8192]);
});

test('同伴梗概逐项补全、保留已填值并沿用失败反馈', { tag: '@core' }, async ({ page }) => {
  const profile = {
    name: '模型姓名', age: '28岁', identity: '其他身份', relationship: '青梅竹马', appearance: '常穿深蓝工服',
    personality: '嘴硬心软', skills: ['车辆检修', '零件采购'], background: '在运河边的修车铺做过学徒。师傅说："先听发动机的声音"。',
  };
  const requests: { system: string; input: Record<string, unknown> }[] = [];
  let resume!: () => void;
  const holdSecond = new Promise<void>(resolve => { resume = resolve; });
  await page.route(url + '/**', async route => {
    const body = route.request().postDataJSON();
    const [system, user] = body.messages;
    expect(body).toMatchObject({ model: 'story-creation-mock', stream: false });
    requests.push({ system: system.content, input: JSON.parse(user.content) });
    const index = requests.length;
    if (index === 2) await holdSecond;
    const response = index === 1 ? {} : index === 2 ? { name: profile.name, identity: '修车铺老板', age: '不详' } : profile;
    const content = index === 3 ? JSON.stringify(response).replaceAll(String.raw`\"`, '"').replace(/\}$/u, ',}') : JSON.stringify(response);
    await route.fulfill({ json: reply(content) });
  });

  await start(page);
  await person(page, '人物背景（可选）').fill('搬到运河边教书。');
  await goToCreationStep(page, 2);
  await page.getByRole('radio', { name: /杭州/ }).check();
  await goToCreationStep(page, 4);
  await person(page, '职业名称').fill('教师');
  await next(page);
  const brief = person(page, '同伴梗概');
  await expect(brief).toHaveCount(0);
  await page.getByRole('button', { name: '新增同伴', exact: true }).click();
  await brief.fill('青梅竹马，开修车铺的，嘴硬心软');
  await person(page, '同伴姓名').fill('  沈桥  ');
  const complete = button(page, '同伴梗概');
  const briefBounds = (await brief.boundingBox())!;
  expect((await complete.boundingBox())!.x).toBeGreaterThanOrEqual(briefBounds.x + briefBounds.width);
  await complete.click();
  await expect(page.getByRole('alert').filter({ hasText: '返回内容格式不正确' })).toBeVisible();
  await expect(person(page, '同伴姓名')).toHaveValue('  沈桥  ');
  await expect(person(page, '同伴年龄（可选）')).toHaveValue('');
  try {
    await complete.click();
    await expect(complete).toHaveText('生成中…');
    await expect(complete).toBeDisabled();
    await expect.poll(() => requests.length).toBe(2);
  } finally { resume(); }
  await expect(person(page, '同伴身份')).toHaveValue('修车铺老板');
  await expect(person(page, '与主角的关系')).toHaveValue('');
  await expect(person(page, '同伴年龄（可选）')).toHaveValue('');
  await expect(page.getByRole('alert').filter({ hasText: '返回内容格式不正确' })).toHaveCount(0);
  await complete.click();
  const fields = {
    同伴姓名: '  沈桥  ', 同伴身份: '修车铺老板', 与主角的关系: profile.relationship,
    同伴外貌: profile.appearance, 同伴性格: profile.personality, '同伴能力（一行一项）': profile.skills.join('\n'), 同伴个人经历: profile.background,
  };
  for (const [name, value] of Object.entries(fields)) {
    await expect(page.getByRole('textbox', { name, exact: true })).toHaveValue(value);
  }
  await expect(person(page, '同伴年龄（可选）')).toHaveValue('28');
  expect(requests[1].system).toContain('两处均未指定年龄时，给同伴设定 18 岁或以上');
  expect(requests[1].input).toMatchObject({ person: basicInfo, city: '杭州', profession: '教师', background: '搬到运河边教书。',
    brief: '青梅竹马，开修车铺的，嘴硬心软', companion: { name: '  沈桥  ', age: '' } });
  await page.reload();
  await expect(brief).toHaveValue('青梅竹马，开修车铺的，嘴硬心软');
  await expect(person(page, '同伴姓名')).toHaveValue('  沈桥  ');
  await expect(page.getByRole('textbox', { name: '同伴能力（一行一项）', exact: true })).toHaveValue(profile.skills.join('\n'));
  expect(requests).toHaveLength(3);
});

test('三张同伴卡片独立编辑、补全、删除和预览', async ({ page }) => {
  const briefs: string[] = [];
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  await page.route(url + '/**', async route => {
    const [, user] = route.request().postDataJSON().messages;
    const input = JSON.parse(user.content);
    briefs.push(input.brief);
    if (input.brief === '木工') await held;
    await route.fulfill({ json: reply(JSON.stringify({
      identity: input.brief + '身份', relationship: input.brief + '关系', background: input.brief + '经历',
    })) });
  });
  await start(page);
  await goToCreationStep(page, 4);
  await person(page, '职业名称').fill('教师');
  await next(page);
  const add = page.getByRole('button', { name: '新增同伴', exact: true });
  const cards = page.locator('.creation-companion-card');
  const card = (index: number) => page.getByRole('group', { name: '同伴 ' + index, exact: true });
  const complete = (index: number) => card(index).getByRole('button', { name: 'AI补全同伴梗概', exact: true });
  await expect(cards).toHaveCount(0);
  for (const count of [1, 2, 3]) {
    await add.click();
    await expect(cards).toHaveCount(count);
    await card(count).getByLabel('同伴姓名').fill(['陈宁', '许宁', '沈宁'][count - 1]);
  }
  await expect(add).toBeDisabled();
  await card(1).getByRole('textbox', { name: '同伴梗概', exact: true }).fill('木工');
  await card(2).getByRole('textbox', { name: '同伴梗概', exact: true }).fill('记者');
  await card(3).getByLabel('与主角的关系').fill('街坊');
  try {
    await complete(1).click();
    await expect(complete(1)).toHaveText('生成中…');
    await complete(2).click();
    await expect(card(2).getByLabel('同伴个人经历')).toHaveValue('记者经历');
    await expect(complete(1)).toHaveText('生成中…');
    await expect(card(3).getByLabel('同伴个人经历')).toHaveValue('');
    await card(1).getByRole('button', { name: '删除同伴 1' }).click();
    await add.click();
    await card(3).getByLabel('同伴姓名').fill('周宁');
    await card(3).getByLabel('与主角的关系').fill('同事');
  } finally { finish(); }
  await card(1).locator('summary').click();
  await expect(card(1).getByLabel('同伴姓名')).toBeHidden();
  await card(1).locator('summary').click();
  await expect(card(1).getByLabel('同伴姓名')).toHaveValue('许宁');
  await expect(card(1).getByLabel('同伴个人经历')).toHaveValue('记者经历');
  await expect(card(2).getByLabel('与主角的关系')).toHaveValue('街坊');
  await expect(card(3).getByLabel('同伴个人经历')).toHaveValue('');
  expect(briefs).toEqual(['木工', '记者']);
  await page.reload();
  await expect(card(3).getByLabel('同伴姓名')).toHaveValue('周宁');
  await expect(card(3).getByLabel('同伴个人经历')).toHaveValue('');
  await next(page);
  await showCreationReview(page);
  await expect(page.locator('.creation-review').getByRole('heading', { name: /^同伴 \d/ })).toHaveText([
    '同伴 1 · 许宁', '同伴 2 · 沈宁', '同伴 3 · 周宁',
  ]);
  if (mobileCreation(page)) {
    await page.getByRole('button', { name: '展开完整车票预览' }).click();
    const preview = page.getByRole('dialog', { name: '车票预览' });
    await expect(preview.getByRole('article', { name: '人生车票' })).toContainText('许宁、沈宁、周宁');
    await preview.getByRole('button', { name: '关闭资料界面' }).click();
  } else {
    for (const name of ['许宁', '沈宁', '周宁']) await expect(page.locator('.creation-dossier')).toContainText(name);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('四个独立入口，原样传入已有要求，职业默认与显式技能数量一次补齐',async({page},info)=>{
  const requests: {system:string;input:Record<string,unknown>}[]=[];
  let resumeAppearance!:()=>void;
  const holdAppearance=new Promise<void>(resolve=>{resumeAppearance=resolve;});
  await page.route(url+'/**',async route=>{
    const body=route.request().postDataJSON();
    expect(route.request().headers().authorization).toBe('Bearer fixture-browser-creation-key');
    expect(JSON.stringify(body)).not.toContain('fixture-browser-creation-key');
    expect(body).toMatchObject({model:'story-creation-mock',temperature:0.68,stream:false});
    const [system,user]=body.messages, input=JSON.parse(user.content) as Record<string,unknown>;
    requests.push({system:system.content,input});
    let text: string;
    if ('appearance' in input) { await holdAppearance; text=appearanceText; }
    else if ('background' in input) text=backgroundText;
    else if (typeof input.professionSkills === 'string') text=JSON.stringify(input.professionSkills.includes('6 项')?longJob:defaultJob);
    else text=personalityText;
    await route.fulfill({json:reply(text)});
  });
  await start(page);
  const appearances=person(page,'外貌'), personality=person(page,'性格');
  await appearances.fill('身材高大，戴眼镜，帮我写 300 字。');
  await personality.fill('冷静谨慎、有野心，简单描述，100 字。');
  await checkPlacement(page,'外貌');
  await checkPlacement(page,'性格');
  expect(requests).toHaveLength(0);
  try {
    await button(page,'外貌').evaluate((element:HTMLButtonElement)=>{element.click();element.click();});
    await expect(button(page,'外貌')).toBeDisabled();
    await expect(button(page,'外貌')).toHaveText('生成中…');
    await expect(button(page,'性格')).toBeEnabled();
    await expect.poll(()=>requests.length).toBe(1);
    await button(page,'性格').click();
    await expect(personality).toHaveValue(personalityText);
    await expect(appearances).toHaveValue('身材高大，戴眼镜，帮我写 300 字。');
  } finally { resumeAppearance(); }
  await expect(appearances).toHaveValue(appearanceText);
  await expect(personality).toHaveValue(personalityText);
  expect(requests[0].system).toContain('150–200');
  expect(requests[0].input).toEqual({foundation,person:basicInfo,appearance:'身材高大，戴眼镜，帮我写 300 字。'});
  expect(requests[1].system).toContain('性格补全');
  expect(requests[1].input).toEqual({foundation,person:basicInfo,personality:'冷静谨慎、有野心，简单描述，100 字。'});
  await button(page,'外貌').scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('basic.png')});

  await next(page);
  const job=person(page,'职业名称'), description=person(page,'职业介绍');
  const skills=person(page,'内置职业技能'), impact=person(page,'长期影响');
  await expect(button(page,'职业介绍')).toBeDisabled();
  await job.fill('社区律师');
  await expect(description).toHaveValue(''); await expect(skills).toHaveValue(''); await expect(impact).toHaveValue('');
  await checkPlacement(page,'职业介绍');
  await button(page,'职业介绍').click();
  await expect(description).toHaveValue(defaultJob.professionDescription);
  await expect(skills).toHaveValue(defaultJob.professionSkills.join('\n'));
  await expect(impact).toHaveValue(defaultJob.professionLongTermImpact);
  await expect(job).toHaveValue('社区律师');
  expect(requests[2].system).toMatch(/150–200[\s\S]*4 项[\s\S]*100–150/u);
  expect(requests[2].input).toEqual({foundation,person:basicInfo,profession:'社区律师',professionDescription:'',professionSkills:'',professionLongTermImpact:''});
  await description.fill('保留合同工作，介绍写 200 字。');
  await skills.fill('技能 6 项');
  await impact.fill('保留客户沟通，长期影响写 180 字。');
  await button(page,'职业介绍').click();
  await expect(skills).toHaveValue(longJob.professionSkills.join('\n'));
  await expect(job).toHaveValue('社区律师');
  expect(requests[3].input).toEqual({foundation,person:basicInfo,profession:'社区律师',professionDescription:'保留合同工作，介绍写 200 字。',
    professionSkills:'技能 6 项',professionLongTermImpact:'保留客户沟通，长期影响写 180 字。'});
  await button(page,'职业介绍').scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('profession.png')});

  await page.getByRole('button',{name:'上一步',exact:true}).click();
  const backgroundLabel='人物背景（可选）';
  await person(page,backgroundLabel).fill('社区长大，扩写到 800 字。');
  await checkPlacement(page,backgroundLabel);
  await button(page,backgroundLabel).click();
  await expect(person(page,backgroundLabel)).toHaveValue(backgroundText);
  expect(requests[4].system).toContain('300–500');
  expect(requests[4].input).toEqual({foundation,person:basicInfo,city:'尚未确定',background:'社区长大，扩写到 800 字。',profession:'社区律师',personality:personalityText});
  await button(page,backgroundLabel).scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('background.png')});
  await page.reload();
  await expect(person(page,backgroundLabel)).toHaveValue(backgroundText);
  await next(page);
  await expect(job).toHaveValue('社区律师');
  await page.getByRole('button',{name:'上一步',exact:true}).click();
  await expect(person(page,'姓名')).toHaveValue(basicInfo.name);
  await expect(person(page,'年龄')).toHaveValue(basicInfo.age);
  await expect(page.getByRole('radio',{name:basicInfo.gender,exact:true})).toBeChecked();
  expect(requests).toHaveLength(5);
});

test('基本资料和补全文本可以留空，随后的姓名、年龄、性别编辑逐项丢弃迟到响应',async({page})=>{
  const requestBodies: unknown[]=[];
  let resume!:()=>void;
  let finished:Promise<void>|undefined;
  await page.route(url+'/**',async route=>{
    const body=route.request().postDataJSON();
    requestBodies.push(JSON.parse(body.messages[1].content));
    if (requestBodies.length === 1) {
      await route.fulfill({json:reply(appearanceText)});
      return;
    }
    await new Promise<void>(resolve=>{resume=resolve;});
    finished=route.fulfill({json:reply('迟到的旧设定')}).catch(()=>{ /* 编辑基本资料已中止请求。 */ });
    await finished;
  });
  await start(page,false);
  const appearances=person(page,'外貌'), buttonAppearance=button(page,'外貌');
  await expect(appearances).toHaveValue('');
  await buttonAppearance.click();
  await expect(appearances).toHaveValue(appearanceText);
  const current={name:'尚未确定',age:'尚未确定',gender:'尚未确定'};
  expect(requestBodies).toEqual([{foundation,person:current,appearance:''}]);
  const changes=[
    ['name','林舟',()=>person(page,'姓名').fill('林舟')],
    ['age','30',()=>person(page,'年龄').fill('30')],
    ['gender','女性',()=>page.getByRole('radio',{name:'女性',exact:true}).check()],
  ] as const;
  for (const [index,[key,value,edit]] of changes.entries()) {
    finished=undefined;
    await buttonAppearance.click();
    await expect.poll(()=>requestBodies.length).toBe(index+2);
    expect(requestBodies[index+1]).toEqual({foundation,person:current,appearance:appearanceText});
    try {
      await expect(buttonAppearance).toBeDisabled();
      await edit();
      await expect(buttonAppearance).toBeEnabled();
    } finally { resume(); }
    await expect.poll(()=>finished !== undefined).toBe(true);
    await finished;
    current[key]=value;
    await expect(appearances).toHaveValue(appearanceText);
  }
  await expect(person(page,'姓名')).toHaveValue(basicInfo.name);
  await expect(person(page,'年龄')).toHaveValue(basicInfo.age);
  await expect(page.getByRole('radio',{name:basicInfo.gender,exact:true})).toBeChecked();
  expect(requestBodies).toHaveLength(4);
});

test('失败保留数据，编辑和跨步骤的迟到响应失效，普通建档不多发请求',async({page})=>{
  let resume!:()=>void;
  const responses:Promise<void>[]=[];
  let requests=0;
  await page.route(url+'/**',async route=>{
    const index=++requests;
    if(index<=2) await new Promise<void>(resolve=>{resume=resolve;});
    const response=index===3?{json:reply(JSON.stringify({professionDescription:'不得局部写入'}))}:
      index===4?{status:500,body:''}:{json:reply('本段迟到文字绝不能覆盖表单。')};
    const completion=route.fulfill(response).catch(()=>{ /* 本测试故意取消早期请求。 */ });
    responses.push(completion);
    await completion;
  });
  await start(page);
  const appearances=person(page,'外貌'), personality=person(page,'性格');
  await appearances.fill('原简短外貌');
  await button(page,'外貌').click();
  await expect.poll(()=>requests).toBe(1);
  await appearances.fill('手动编辑后要保留');
  resume();
  await expect.poll(()=>responses.length).toBe(1);
  await expect(appearances).toHaveValue('手动编辑后要保留');
  await expect(button(page,'外貌')).toBeEnabled();

  await personality.fill('原简短性格');
  await button(page,'性格').click();
  await expect.poll(()=>requests).toBe(2);
  await next(page);
  resume();
  await expect.poll(()=>responses.length).toBe(2);
  await page.getByRole('button',{name:'上一步',exact:true}).click();
  await expect(personality).toHaveValue('原简短性格');
  await next(page);

  await person(page,'职业名称').fill('手动职业');
  await person(page,'职业介绍').fill('原介绍');
  await person(page,'内置职业技能').fill('原技能一\n原技能二');
  await person(page,'长期影响').fill('原影响');
  await button(page,'职业介绍').click();
  await expect(page.getByRole('alert').filter({hasText:'返回内容格式不正确'})).toBeVisible();
  await expect(person(page,'职业名称')).toHaveValue('手动职业');
  await expect(person(page,'职业介绍')).toHaveValue('原介绍');
  await expect(person(page,'内置职业技能')).toHaveValue('原技能一\n原技能二');
  await expect(person(page,'长期影响')).toHaveValue('原影响');

  await page.getByRole('button',{name:'上一步',exact:true}).click();
  const backgroundLabel='人物背景（可选）';
  await person(page,backgroundLabel).fill('保留的短背景');
  await button(page,backgroundLabel).click();
  await expect(page.getByRole('alert').filter({hasText:'AI 补全失败'})).toBeVisible();
  await expect(person(page,backgroundLabel)).toHaveValue('保留的短背景');
  await page.getByRole('button',{name:'跳过背景，继续'}).click();
  await next(page);
  await page.getByRole('button',{name:'跳过同伴，继续'}).click();
  // Remove only the Mock credential. Creating a save without an available model
  // follows the existing manual creation path and cannot reach the mock endpoint.
  await page.evaluate(()=>sessionStorage.removeItem('heijin.credential.v1:creation-story'));
  await page.getByRole('button',{name:'确认并创建存档',exact:true}).click();
  await expect(page.locator('.game-layout')).toBeVisible();
  expect(requests).toBe(4);
});

test('冒险城市设定手填、AI 起草与扩写、清空及刷新恢复', async ({page}) => {
  let calls = 0;
  const drafted = '两家物流企业以旧港为中心发展，市监局审查市场准入。';
  await page.route(url+'/**', async route => {
    const body = route.request().postDataJSON(), data = JSON.parse(body.messages.at(-1).content);
    expect(data.cityName).toBe(calls ? '重庆' : '尚未确定');
    if (!calls) expect(data.cityDescription).toBe('尚未确定');
    expect(data.person.name).toBe('林禾');
    expect(data.foundation.official.length).toBeGreaterThan(0);
    expect(data.initialScale).toEqual({business:2,gang:0});
    expect(data.action).toBe(['draft','draft','expand','regenerate'][calls]);
    expect(data.brief).toBe(calls < 2 ? '' : calls === 2 ? '手动补入行业协会' : drafted+'3');
    calls++;
    await route.fulfill({json:reply(calls === 1 ? '' : drafted + calls)});
  });
  await start(page,false);
  await page.evaluate(async () => {
    const path='/src/ui/creation/model.ts', {newCreation,creationKey}=await import(path);
    const form=newCreation();
    Object.assign(form,{customProfession:'研究员',person:{...form.person,name:'林禾',age:'25',gender:'女性'}});
    localStorage.setItem(creationKey,JSON.stringify(form));
  });
  await page.goto('/#create'); await page.reload();
  await expect(page.getByRole('radio',{name:/探索模式/})).toBeChecked();
  await expect(page.getByRole('group',{name:'初始世界规模'})).toHaveCount(0);
  await page.getByRole('radio',{name:/冒险模式/}).check();
  await expect(page.getByText(/关闭「场外与网络」会暂停/)).toBeVisible();
  await next(page);
  await expect(page.getByRole('radio',{name:/探索模式/})).toHaveCount(0);
  const business = page.getByRole('spinbutton',{name:'商业势力'});
  await expect(business).toHaveValue('');
  await page.getByRole('spinbutton',{name:'地下势力'}).fill('0');
  await business.fill('2');
  const city=page.getByRole('textbox',{name:'城市世界观',exact:true});
  const advance=page.getByRole('button',{name:/下一步/});
  await expect(advance).toBeEnabled();
  await button(page,'城市世界观').click(); await expect(page.getByRole('alert')).toBeVisible();
  await expect(city).toHaveValue(''); await expect(advance).toBeEnabled();
  await page.locator('label.city-card').filter({ has: page.getByRole('radio', { name: '重庆', exact:true }) }).click();
  await button(page,'城市世界观').click(); await expect(city).toHaveValue(drafted+'2');
  await city.fill('手动补入行业协会');
  await button(page,'城市世界观').click(); await expect(city).toHaveValue(drafted+'3');
  await page.getByRole('button',{name:'重新生成城市世界观'}).click(); await expect(city).toHaveValue(drafted+'4');
  await page.getByRole('button',{name:'清空重写'}).click();
  await expect(city).toHaveValue(''); await expect(advance).toBeEnabled();
  await city.fill('  手工保留的城市原稿。\n另一行。');
  await page.reload(); await expect(advance).toBeEnabled();
  await expect(city).toHaveValue('  手工保留的城市原稿。\n另一行。');
  await expect(business).toHaveValue('2');
  await business.fill('80'); await expect(advance).toBeEnabled();
  await expect(page.getByText(/较大规模的首次建城/)).toBeVisible();
  await city.fill('改稿'); await expect(advance).toBeEnabled();
  await goToCreationStep(page, 6);
  await expect(page.getByRole('button',{name:'确认并创建存档',exact:true})).toBeEnabled();
  expect(calls).toBe(4);
});

test('规模改变时旧回包不覆盖新草稿，数量与原稿有差异时仍能建档', async ({page}) => {
  await start(page,false);
  await page.evaluate(async () => {
    const path = '/src/ui/creation/model.ts', {newCreation,creationKey} = await import(path);
    const form = newCreation();
    Object.assign(form,{step:2,playMode:'adventure',cityWorldview:'保留我的港区企业设定。',customProfession:'研究员',
      person:{...form.person,name:'林禾',age:'25',gender:'女性'}});
    localStorage.setItem(creationKey,JSON.stringify(form));
  });
  await page.goto('/#create'); await page.reload();
  const business = page.getByRole('spinbutton',{name:'商业势力'}), city = person(page,'城市世界观');
  const create = page.getByRole('button',{name:'确认并创建存档',exact:true});
  let release!: () => void;
  let attempts = 0;
  await page.route(url+'/**', async route => {
    const data = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
    attempts++;
    if (attempts === 1) {
      expect(data.initialScale).toEqual({});
      await new Promise<void>(done => { release = done; });
      await route.fulfill({json:reply('迟到的旧规模')}).catch(()=>{});
    } else {
      expect(data.initialScale).toEqual({business:0});
      await route.fulfill({json:reply('CITY_SCALE_CONFLICT business\n需要协调原设定。')});
    }
  });
  await button(page,'城市世界观').click();
  await expect.poll(() => attempts).toBe(1);
  await business.fill('0'); release();
  await expect(button(page,'城市世界观')).toBeEnabled();
  await button(page,'城市世界观').click();
  await expect(city).toHaveValue('CITY_SCALE_CONFLICT business\n需要协调原设定。');
  await city.fill('商业势力数量：3家。');
  await expect(business).toHaveValue('0');
  await goToCreationStep(page, 6);
  await expect(create).toBeEnabled();
  await page.evaluate(()=>sessionStorage.removeItem('heijin.credential.v1:creation-story'));
  await create.click();
  await expect(page.locator('.game-layout')).toBeVisible();
  const playMode=await page.evaluate(async () => {
    const path='/src/services/storage/saveRepository.ts', {SaveRepository}=await import(path);
    const repo=await SaveRepository.open();
    try { return (await repo.load(location.hash.slice('#game/'.length))).playMode; }
    finally { repo.close(); }
  });
  expect(playMode).toMatchObject({kind:'adventure',initialScale:{business:0},cityWorldview:'商业势力数量：3家。'});
  expect(attempts).toBe(2);
});

async function openSystemStep(page: Page) {
  await configure(page);
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(page.getByRole('heading', { name: '玩法', exact: true, level: 2 })).toBeVisible();
}

test('玩法步骤系统补全只写当前模板，修改数值时丢弃迟到回包，刷新保留手工设置', async ({page}) => {
  await openSystemStep(page);
  const picker = page.getByRole('group', { name: '系统（可选）', exact: true });
  const expand = picker.getByText('编辑系统设定', { exact: true });
  const complete = button(page, '系统设定');
  const points = page.getByRole('spinbutton', { name: '初始积分', exact: true });
  await expect(picker.getByRole('radio', { name: '不绑定系统' })).toBeChecked();
  await picker.getByRole('radio', { name: '打卡签到系统' }).check(); await expand.click();
  let release!: () => void;
  const first = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  await page.route(url + '/**', async route => {
    const request = route.request().postDataJSON();
    const input = JSON.parse(request.messages[1].content);
    expect(request.model).toBe('story-creation-mock');
    expect(input).toMatchObject({ person: { name: '尚未确定', age: '尚未确定', gender: '尚未确定' },
      city: calls < 2 ? '尚未确定' : '上海', profession: '尚未确定', config: { templateId: 'checkin' } });
    if (++calls === 1) {
      await first;
      await route.fulfill({ json: reply('{"name":"迟到的名称"}') }).catch(() => {});
    } else await route.fulfill({ json: reply(JSON.stringify({
      name: calls === 2 ? '城市邮差' : '上海邮差', taskRules: { preference: '在旧街区签到' },
    })) });
  });
  await complete.click();
  await expect.poll(() => calls).toBe(1);
  await points.fill('71');
  release();
  await expect(complete).toBeEnabled();
  await expect(person(page, '系统名称')).toHaveValue('打卡签到系统');
  await complete.click();
  await expect(person(page, '系统名称')).toHaveValue('城市邮差');
  await expect(picker.getByRole('textbox', { name: '任务偏好', exact: true })).toHaveValue('在旧街区签到');
  await page.reload(); await expand.click();
  await expect(picker.getByRole('radio', { name: '打卡签到系统' })).toBeChecked();
  await expect(points).toHaveValue('71');
  await expect(person(page, '系统名称')).toHaveValue('城市邮差');
  expect(calls).toBe(2);
  await next(page);
  await page.getByRole('radio', { name: '上海', exact:true }).check();
  await page.getByRole('button',{ name:'上一步', exact:true }).click();
  await page.reload();
  await expand.click();
  expect(calls).toBe(2);
  await complete.click();
  await expect(person(page, '系统名称')).toHaveValue('上海邮差');
  expect(calls).toBe(3);
});

test('一句话补全自定义规则，刷新可继续编辑，删除数值同时移除对应换算规则', async ({ page }) => {
  await openSystemStep(page);
  const picker = page.getByRole('group', { name: '系统（可选）', exact: true });
  const expand = picker.getByText('编辑系统设定', { exact: true });
  await picker.getByRole('radio', { name: '自定义系统', exact: true }).check();
  await expand.click();
  const idea = '靠修好旧书获得灵感，认识朋友加分，每两天收到奖励。';
  await picker.getByRole('textbox', { name: '一句话设想', exact: true }).fill(idea);
  let calls = 0;
  await page.route(url + '/**', async route => {
    calls++;
    const body = route.request().postDataJSON(), request = JSON.parse(body.messages.at(-1).content);
    expect(request).toMatchObject({ idea, config: { templateId: 'custom' }, customStatIds: ['custom-1', 'custom-2'] });
    await route.fulfill({ json: reply(JSON.stringify({
      name: '旧书馆', taskRules: { preference: '修复旧书' },
      stats: [{ id: 'custom-1', name: '灵感', min: -10, max: 75, value: 12 },
        { id: 'custom-2', name: '书缘', min: 0, max: 20, value: 7 }],
      pointSources: [{ kind: 'affinity', threshold: 35, points: 2 }, { kind: 'periodic', intervalHours: 48, points: 8 },
        { kind: 'stat', statId: 'custom-1', unitsPerPoint: 5 }],
      specialFeatures: { doll: { name: '无权添加' } },
    })) });
  });
  await button(page, '系统设定').click();
  await expect(picker.getByRole('textbox', { name: '系统名称', exact: true })).toHaveValue('旧书馆');
  await expect(picker.getByRole('button', { name: '添加自定义数值' })).toHaveCount(0);
  await expect(picker.getByRole('spinbutton', { name: '自定义数值 1 初始值' })).toHaveValue('12');
  await expect(picker.getByRole('spinbutton', { name: '发放间隔（游戏小时）' })).toHaveValue('48');
  await expect(picker.getByRole('textbox', { name: '灵偶名字' })).toHaveCount(0);
  await picker.getByRole('button', { name: '添加好感档位' }).click();
  await expect(picker.getByRole('spinbutton', { name: '好感档位', exact: true })).toHaveCount(2);
  await picker.getByRole('button', { name: '移除自定义数值 1' }).click();
  await expect(picker.getByRole('checkbox', { name: '按灵感增长换算积分' })).toHaveCount(0);
  await page.reload(); await expand.click();
  await expect(picker.getByRole('textbox', { name: '一句话设想' })).toHaveValue(idea);
  await expect(picker.getByRole('textbox', { name: '自定义数值 1 名称' })).toHaveValue('书缘');
  await expect(picker.getByRole('spinbutton', { name: '每次发放积分' })).toHaveValue('8');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.creation.v2')!).systemConfig);
  expect(saved.stats.map((row: { id: string }) => row.id)).toEqual(['points', 'custom-2']);
  expect(saved.pointSources.some((row: { kind: string }) => row.kind === 'stat')).toBe(false);
  expect(saved.specialFeatures).toEqual({});
  expect(calls).toBe(1);
});
