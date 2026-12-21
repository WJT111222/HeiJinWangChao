// 预期 ID 和来源直接对照程序定义，独立于生成器和排序实现。空串代表没有可支持该问题的资料。
const pages = 'src/ui/settings/settingsPages.ts';
const settings = 'src/ui/settings/model.ts';
const configuration = 'src/services/ai/configuration.ts';
const money = 'src/domain/economy/money.ts';
const state = 'src/domain/state.ts';
const prompts = 'prompts/manifest.json';
const presets = 'src/presets/registrations.ts';
const commands = 'src/domain/stageCommands.ts';
const errors = 'src/services/ai/errors.ts';
const talents = 'src/domain/protagonist/talents.ts';

export const questions: { query: string; id: string; source: string }[] = [
  { query: '从哪可以编辑提示词？', id: 'page:promptmgr', source: pages },
  { query: '我的世界书在哪管理', id: 'page:worldbooks', source: pages },
  { query: '流式传输开关在哪个页面？', id: 'page:stages', source: pages },
  { query: '失败自动重试去哪关？', id: 'page:timing', source: pages },
  { query: '我想调整发送与换行快捷键', id: 'page:action-send', source: pages },
  { query: '哪里可以修改当前存档的变量？', id: 'page:variables', source: pages },
  { query: '模型分配', id: 'page:routing', source: pages },
  { query: '设置里的小黑书在哪？', id: 'page:phone', source: pages },
  { query: '如何更改背景音乐的音量', id: 'page:music', source: pages },
  { query: '文生图', id: 'page:images', source: pages },
  { query: '后宫共用的性别在哪调？', id: 'page:harem', source: pages },
  { query: '伴侣日记的设置入口在哪？', id: 'page:writing', source: pages },
  { query: '三层记忆总结怎么设置？', id: 'page:memory', source: pages },
  { query: 'runtime.streamIdleSeconds', id: 'setting:runtime.streamIdleSeconds', source: settings },
  { query: 'prompts.minNarrativeChars', id: 'setting:prompts.minNarrativeChars', source: settings },
  { query: 'memory.immediateWindowSize', id: 'setting:memory.immediateWindowSize', source: settings },
  { query: 'diaryReferenceTurns', id: 'setting:diaryReferenceTurns', source: settings },
  { query: 'ai.channels.0.parameters.maxOutputTokens', id: 'setting:ai.channels.*.parameters.maxOutputTokens', source: configuration },

  { query: '枭雄光环能做什么？', id: 'talent:underworld_aura', source: talents },
  { query: '财富炼成', id: 'talent:golden_edict', source: talents },
  { query: '打卡签到系统以什么为准？', id: 'system:checkin', source: 'src/domain/systemFlow/templates.ts' },
  { query: '伴侣日记默认跟随哪个模型？', id: 'route:diary', source: configuration },
  { query: 'Anthropic', id: 'protocol:anthropic', source: configuration },

  { query: '日元用几位小数？', id: 'currency:JPY', source: money },
  { query: 'KWD', id: 'currency:KWD', source: money },
  { query: '港币的最小单位是什么？', id: 'currency:HKD', source: money },
  { query: '美元', id: 'currency:USD', source: money },
  { query: '/economy/balances/JPY/cash', id: 'variable:/economy/balances/*/cash', source: state },
  { query: '/economy/balances/HKD/onlineBalance', id: 'variable:/economy/balances/*/onlineBalance', source: state },
  { query: '/economy/debts/debt_7/outstanding', id: 'variable:/economy/debts/*/outstanding', source: state },
  { query: '/npc/npc_1/birthDate', id: 'variable:/npc/*/birthDate', source: state },
  { query: '/protagonist/talentId', id: 'variable:/protagonist/talentId', source: state },
  { query: '/relationshipMode', id: 'variable:/relationshipMode', source: state },
  { query: '/pureLove/autoDiary', id: 'variable:/pureLove/autoDiary', source: state },
  { query: '/harem', id: 'variable:/harem', source: state },
  { query: 'ApplyPureLoveBackground', id: 'command:ApplyPureLoveBackground', source: commands },
  { query: 'ApplyHaremBackground', id: 'command:ApplyHaremBackground', source: commands },
  { query: 'ExchangeFunds', id: 'command:ExchangeFunds', source: commands },

  { query: 'pureLove.diary', id: 'prompt:pureLove.diary', source: prompts },
  { query: '纯爱模式的独立生活提示词', id: 'prompt:pureLove.world', source: prompts },
  { query: 'NPC独立记忆总结', id: 'prompt:memory.npc_summarize', source: prompts },
  { query: '我想找短期转中期记忆压缩的规则', id: 'prompt:memory.short_to_medium', source: prompts },
  { query: '防抢话 NoControl', id: 'prompt:writing.no_control', source: prompts },
  { query: '剧情风格冷硬黑色', id: 'prompt:writing.style_noir', source: prompts },
  { query: 'variableGroups.economy.update', id: 'prompt:variableGroups.economy.update', source: prompts },
  { query: '创角人物背景补全', id: 'prompt:creation.background', source: prompts },
  { query: '呼噜呼噜预设谁写的？', id: 'preset:huluhulu-120', source: presets },
  { query: '我即浪潮 1203', id: 'preset:peinture-1203', source: presets },
  { query: 'creation-corridor-086', id: 'preset:creation-corridor-086', source: presets },

  { query: 'ＯＵＴＰＵＴ＿ＬＩＭＩＴ', id: 'error:output_limit', source: errors },
  { query: '错误码 candidate_conflict 应该怎么处理', id: 'error:candidate_conflict', source: errors },
  { query: '流式响应未完整结束是怎么回事？', id: 'error:stream_interrupted', source: errors },
  { query: 'variable_text_syntax', id: 'error:variable_text_syntax', source: errors },
  { query: '授权错误如何解决？', id: 'error:authorization', source: errors },
  { query: '场外与网络失败了，怎么继续未完成阶段？', id: 'feature:resumeWorld', source: 'src/ui/game/GameScreen.tsx' },
  { query: '纯爱和后宫可以在同一存档共存吗？', id: 'feature:relationships', source: 'src/domain/pureLove/validation.ts' },
  { query: '伴侣日记什么时候自动生成？', id: 'feature:diary', source: 'src/domain/pureLove/diaryRequest.ts' },
  { query: '旧版 /economy/cash 现在变成什么了？', id: 'feature:legacyEconomy', source: 'src/domain/economy/legacy.ts' },
  { query: '/economy/onlineBalance', id: 'feature:legacyEconomy', source: 'src/domain/economy/legacy.ts' },

  { query: '星际矿场怎么开采氦三？', id: '', source: '' },
  { query: '/economy/quantumBonds', id: '', source: '' },
  { query: 'ERR_WARP_ENGINE_90909', id: '', source: '' },
  { query: '银河列车票价是多少？', id: '', source: '' },
  { query: '明日福彩的中奖号码是多少？', id: '', source: '' },
];
