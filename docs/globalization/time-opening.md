# 第三阶段开局时间与初始资产

基准为 `951907316f87489b61a5a5f553e92c81bf9863de`。本页覆盖创角到首次正式结算，以及变量管理中的手工改时。城市和货币数据继续使用第一阶段的[离线目录](./catalog.md)与[币种索引](./currency.md)。本阶段未开放国际创角界面。

## 时间依据与兼容

- 新创角从 `pendingOpeningClock` 和 `openingTimePending=true` 开始。此时只保存可信时区，模型看到的 `SAVE_STATE.worldClock` 为 `null`。不根据占位值计算年龄、星期或开局币种。创角表单中的时间偏好、人物设定按原路径交给模型。程序不从小说文字、人物履历或设备时间推断开局年代。
- 八座官方城市及大陆自选采用 `Asia/Shanghai`。现有区划身份 `cn-810000`、`cn-820000` 与台湾地区目录分别使用 `Asia/Hong_Kong`、`Asia/Macau`、`Asia/Taipei`。国际开局读取已确认 ID 对应的地理快照，手填城市采用玩家确认的 IANA 标识。城市名称相似、国家代码相同均不提供时区依据。
- `version: 2` 只描述创角导航。二期已定日期的草稿没有 `clockMode`，接受原有 ISO 时间，含 `Z`、`+08:00` 及其他合法偏移。保存时保持原串，国际币种建议仍使用原串日期。确认页、年龄、生日、开局伴侣资格以及无时区旧档的当前日历按二期固定东八区取值。原偏移或 `Z` 可继续推进，首回合也接受旧日历预检给出的 `+08:00`。首次确认跨区抵达后沿用新地点的时区规则。
- `newCreation()` 和恢复的待定草稿使用 `clockMode: 'local'`。新开局即使给出 `+08:00` 也必须与城市和当时的时区规则一致。已定东京草稿带 `+09:00` 与旧东京草稿带同一个后缀时，日历依据由标记区分。创角标记不进入正式存档或开局包。二期开局包原本就不保存时钟和存档 ID，套用时按新建待定档处理，保留人物、城市和世界书选择。
- 复核样本见 `src/tests/fixtures/phase2Creation.json`。二期界面默认待定，测试通过二期创角接口提供已定时间后执行真实序列化。旧重庆 `2025-12-31T16:30:00.000Z` 按 2026 年元旦 00:30 计算。旧东京 `2026-01-01T00:30:00+09:00` 在旧日历仍为 2025 年 12 月 31 日 23:30。对照同一生日和城市，当前当地日历已是元旦。分别由 `global-creation-compat.test.ts` 和 `e2e/global-compat.spec.ts` 覆盖。
- 读档、重试、导入及旅行后不从开局地补写当前时区。旧档**尚待开局**时，国际快照有可信时区则供首回合使用，只在投影成功提交时落盘。旧国内档无当前时区时保持固定 `+08:00`，含 1988 年中国夏令时期间的历史时刻。新档依 IANA 查询故事日的规则。
- 缺时区的国际城市可以保留在创角草稿及开局包中。正式创建前需确认时区。对已存在的待定国际测试档，若快照缺时区或与当前时区冲突，保留原档与候选，提示核对开局地。环境不支持该区时提示更新浏览器或检查地区。不能把未知时区降为中国时间。
- 正文的结构化 `time:opening` 和 Variables 的显式时钟使用相同验证。按各自时刻分别核对偏移，起点和终点可跨夏令时分界。纽约 2026-11-01 01:55 -04:00 至 01:05 -05:00 是 10 分钟，逆序无效。春季跳过的一小时不能用任一侧偏移伪造。当地零偏移的开局候选可写 `Z`，新时钟保存为 `+00:00`。已确认历史时刻不重排或重写。

## 开局初始化顺序

1. 已知日期沿用建档时按当地日期查询建议的路径。待定时的国际账户初始为空，只保留原内置币种表。
2. 正文有时只提供自由笔记。Variables 在同一请求里确定日期并建立账户，不能预先假定正文日期一定有效。仅对待初始化的国际 Variables 请求，`OPENING_CITY.currencyWindows` 提供**当前地区**可用的条件区间 `{from, to?, id, precision}`。首尾均含，缺 `to` 表示没有已知截止日。区间由 CLDR 的起始日和截止次日分段得到。未支持的旧币也参与重叠判断，重叠期无唯一建议。条件区间不写入存档。
3. Variables 自行给出起止时间时用其第一条时钟。若沿用经核验的正文窗口，则取窗口起点。只有一个时钟时起止相同。关闭 Variables 时按原有规则从正文确定窗口。以上路径都在 `openingTimeBase` 的临时副本中按**起点当地日期**调用 `internationalCurrencySuggestion`。玩家在变量管理中直接确定开局时间时也复用同一查询。
4. 唯一可用的建议通过既有 `registerCurrency` 登记，并写入本次开局的 `openingCityProfile.geography.currencySuggestion`。同 ID 已有定义不一致，或当批明确登记了不同定义时，自动建议让位。不变更既有定义、余额、估值、精度、兑换或历史凭据。已有定义与后续新命令冲突时继续按原命令规则处理。
5. 建议本身不会创建余额或收入。新模型命令沿用 `set opening.initialState` 的 `balances[].account.{currencyId,kind}`、`expectedIncomes[].currencyId` 及资产独立的 `currencyId`，金额为整数最小单位。原有的缺失、未知和零值语义保留。旧人民币简写只按原协议回放，不能拿来表达新国际开局未指定的币种。无唯一建议时可显式指定其他货币，非内置币种按原协议先登记，不自动填 CNY 或 USD。
6. 首回合的正式存档、账本、时钟、地点及回执沿用同一提交事务。失败、重选或重试不会将模拟结果写到原状态。原子提交后关闭初始化入口，后续旅行不重跑币种建议，也不进行换汇。已确认资产始终按原币保存。

**实际验证向量。** 索非亚开局从 `2025-12-31T23:55:00+02:00` 到 `2026-01-01T00:05:00+02:00`。起点匹配 BGN，终点已进入 BGN/EUR 并行期。请求只包含该国 BGN 和 EUR 的两个单币适用区间。正式结算后保留 77 个 BGN 最小单位现金、890 个 EUR 最小单位存款和价值 3000 JPY 的怀表。正常 Mock 分别验证了正文时间复用、无结构化正文时间两种路径，各发 Story、Variables、World 三次请求。另测下游失败后只补 World，首次命令回执仍然幂等。

## 消费者影响矩阵

| 消费者及原语义 | 原固定中国时间依赖 | 三期适配与历史兼容 | 对应测试 | 主要边界 |
| --- | --- | --- | --- | --- |
| `ui/creation/model.ts` 建档、年龄、同伴与重复建档 | 待定占位符和旧表单固定偏移 | 从城市身份写时区，已定 V2 旧表单不改日期。重复建档与缺省时区旧档比较时保留原档 | `global-opening-time`、`global-geography-storage`、`birthday-presentation`、`pure-love-opening` | 手填缺时区需要确认，旧日期与新结构化输入应分流 |
| `openingTime.ts`、`storyGuide.ts`、`aiOutputs.ts`、`runtime.ts` 的正文解析、截断恢复与复用 | 原先仅认可 +08 | 正文对象、字符串和误包引号的恢复共用起止验证。旧无区国内窗口继续 +08 | `opening-time`、`story-guide-recovery`、`story-diagnostics-runtime`、`global-opening-time` | 无效正文窗口不冒充有效时钟，保留已有下游补时与重选路径 |
| `executors/variableText/compile.ts`、`timePreflight.ts`、`validation/turnCommit.ts` | 复用固定偏移的开局解析 | 传入同一时区依据，正式提交复核，区分缺失、日期非法、偏移冲突和真实倒退 | `disabled-stage-turns`、`opening-time`、`global-opening-time` | 夏令时两个同名钟点必须附偏移 |
| `openingTimeBase`、`resolveOpeningShopClock`、`resolvePartnerOpeningClock` | 起点取决于旧开局窗口 | 用已选当地起点推导人物生日、伴侣记录和指定的开局前商城回执。不批量改历史记录 | `pure-love-opening`、`pregnancy`、`opening-time` | 仅现有待定回执可归入开局 |
| `openingCityContext`、`cities/currency.ts`、`economy/opening.ts` | 国际建议原本只在已知开局日产生 | 只给本国条件区间，正式选日后在投影登记。已登记或明示的币种保留优先权 | `global-opening-time`、`globalization-currency`、`city-expansion` | 离线索引不覆盖所有历史币制。测试逐项核对全部地区区间端点及前后各一天 |
| `openingInitialization.ts`、`turnProjection.ts`、`turnCommit.ts` | 预期收入相对于正式时钟，原有原币账户 | 命令执行前完成投影，按绝对时刻核对收入期限，首回合关闭标记。无新余额结构 | `opening-initialization`、`opening-life-workflow`、`global-opening-time` | 每笔仍需明确币种。自然语言中的资产意图由既有模型提取 |
| `playerVariableEffects.ts` 玩家手工改时 | 旧待定仅排除占位值 | 首次用开局规则并解析建议币种，常规先确定时区表示再更新人物年龄 | `player-variables`、`global-opening-time` | 不能把人工校时用作到达或换汇 |

测试名称对应 `src/tests/*.test.ts`。本页记录模块级语义与用例，整体验收状态以三期 PR 报告为准。

## 第四阶段接口

- 选项使用 `InternationalCitySchema` 与 `confirmManualCity`，保留稳定 ID。用 `creationCustomCity`、`creationCityChoice` 生成已确认身份和必要快照。修改手填城市的时区时继续使用已确认的同一身份。
- 使用 `openingCityTimeZone(id, profile)` 读取开局地时区，用 `isSupportedTimeZone` 判断环境支持。无值时展示未确认。保持待定状态，提供可编辑的确认路径后再调用 `createProfileSave`。读档和旅行后显示当前时间时以正式存档为准。
- 对明确填入的当地窗口使用 `parseOpeningTimeFact({startAt, endAt}, zone)`。待定时不预填设备日期。开局包还原、年龄推导、正式保存走 `newCreation`、`creationBirthday`、`buildCreationState`、`createProfileSave`。恢复已有待定国际档可使用 `openingTimeZone(state)` 核对快照。
- 界面只在已知游戏日期时调用 `internationalCurrencySuggestion(code, date, currencies)` 展示当地建议。国际未定日显示待确认。国内继续使用 `openingCurrencySuggestion(id)`。条件区间供变量请求内部使用，不能代替玩家明确选择。界面无需维护第二份国家货币表或增发请求。
- 继续沿用二期 `officialEdition` 选择和既有开局包、草稿接口。智能助手合流时需重验待定标记、时区只读范围、手工改时、币种建议与正式账户的区别、错误恢复和存档实例归属。此阶段没有合入助手代码。
