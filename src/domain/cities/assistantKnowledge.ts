import type { Contribution } from '../../assistant/types';

export default {
  knowledge: [
    {
      id: 'feature:internationalOpening', domain: 'features', title: '中国开局、国际开局和全球行旅档案',
      aliases: ['自选城市', '全球城市搜索', '手填城市', '海外开局', '同名城市'],
      summary: '中国开局保留官方八城和国内自选城市。国际入口可按地区搜索目录或确认手填资料，默认选全球篇 V3.0。目录城市和手填城市使用不同稳定 ID，搜索目录和确认城市不调用模型。',
      sources: ['src/ui/creation/CityScope.tsx#CityScope', 'src/ui/creation/InternationalOpening.tsx#InternationalOpening', 'src/domain/openingCity.ts#openingCityScope'],
    },
    {
      id: 'feature:openingAndCurrentLocation', domain: 'features', title: '开局城市、当前所在地与当地时间',
      aliases: ['现在在哪', '开局地点', '当地时钟', '昨天', '日期变更线', '夏令时', '固定东八区'],
      summary: '开局身份以稳定城市 ID 和已确认快照为准。当前所在地沿正式存档主角地点和父级读取，不能用车票或背景替代。时区确认后的世界时钟含当地偏移。历史沿用记录时的偏移，旧无时区档案按东八区。跨区后的相对日期可能需要玩家选定参照地。',
      sources: ['src/assistant/saveTools.ts#saveTools', 'src/domain/localTime.ts#worldCalendarClock', 'src/domain/openingCity.ts#openingCityIdentity', 'src/assistant/story/recall.ts#recallDateScope'],
    },
    {
      id: 'feature:globalArrival', domain: 'features', title: '跨时区抵达与当地校时',
      aliases: ['国际旅行', '跨国旅行', '跨区抵达', '时间倒退', 'DST', '手工校时'],
      summary: '抵达用正式旅行命令原子更新地点、时区和时钟。钟面可能回拨，真正的抵达时刻仍向前。玩家校时沿变量管理校验，不直接写时区或改造旧历史。同一日遇到夏令时应保留实际偏移。',
      sources: ['src/domain/travelTime.ts', 'src/domain/localTime.ts#matchesTimeZone', 'src/domain/playerVariables.ts'],
    },
    {
      id: 'feature:internationalAccounts', domain: 'features', title: '国际档的原币账户、估值与换汇',
      aliases: ['日元余额', '币种歧义', '未知余额', '资产原币', '自定义货币'],
      summary: '开局币种建议取已确认地区和游戏日期；正式余额仍按真实登记币种独立保存。零、未知和未建立是三种状态。查询不换汇，支付和估值独立。修改金额需要明确目标和币种，多个候选或同符号时先澄清。',
      sources: ['src/domain/cities/currency.ts#internationalCurrencySuggestion', 'src/domain/economy/money.ts#formatAmount', 'src/assistant/moneyScope.ts#permitsMoney'],
    },
  ],
} satisfies Contribution;
