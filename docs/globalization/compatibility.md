# 全球化一期 · 世界书、时钟与移动兼容审计

审计基准为 `a4ab99fa33a904587c5493ea39c051164453a56e`。下表的交接项和复验向量属于后续阶段设计，当前国际地理快照只提供开局来源。第一阶段的内部测试档沿用原有时间和世界书路径。

## 官方资源与回合来源

在基准提交直接对 UTF-8 文件使用 `sha256sum` 及 UTF-8 环境的 `wc -m`，保留 Markdown、标签和换行。两本书共 7,038 个 Unicode 字符。

| V2.0 原文件及资源 ID | 字符数 | SHA-256 |
| --- | ---: | --- |
| `prompts/worldbooks/heijin/01_worldview.md` · `worldbooks.heijin.worldview` | 2,670 | `e7df81630ac6a085ef46bae9daeb47bb316f0ccf0594e8b410969498b781b4b1` |
| `prompts/worldbooks/heijin/02_modern_underworld.md` · `worldbooks.heijin.modern_underworld` | 4,368 | `6654a1c2aba68aef34789e4b9934130e81703c63a46688e7f9ad8252619b011f` |

| 主线入口 | 现有行为 | 第二阶段交接及复验 |
| --- | --- | --- |
| `src/domain/worldbook/mainWorldbook.ts`、`src/services/storage/worldbookLibrary.ts` | 独立库 `heijinwangchao-worldbooks` V5。两个槽位中 true 取对应官方资源，字符串取玩家书 ID，null 关闭。旧的无槽主书顺次填空，冲突另报。读取时核对已启用玩家书版本、摘要和正文，还可携带官方文本覆盖。 | 保存旧档的有效选择。新档确认时按开局身份推荐版本，显式选择、覆盖、关停、玩家书和普通触发书各自保留。只解析一套官方资源，旅行和浏览草稿不触发版本切换。 |
| `src/services/worldbook/mainWorldview.ts`、`src/services/storage/saveRepository.ts` | 当前存档格式 V17，主库 V19。首次捕获独立书库的回合快照。正文来源摘要涵盖存档、回合、基础版本、输入、正文修订、结果、部分响应及相关失败。世界书摘要涵盖冻结文档和所用未覆盖官方资源的 manifest 哈希。恢复按存档、库名、代次取回并核验。 | 保留旧摘要的字节输入及显式缺失恢复。新增版本身份随快照冻结。续写、下游、提交和恢复沿用已绑定来源，只有新生成切换。分别复验跨标签、跨库导入、缺失版本和相同 ID 的玩家书。 |
| `src/services/ai/runtime.ts`、`src/services/ai/creationCompletion.ts`、`src/prompts/preview.ts` | 运行时、创角和预览都存在读取当前全局选择的入口。 | 区分无存档设置、已确认开局和已绑定回合。五协议及预设逐一比较最终请求、字符和 Token，验证既有九类补全路由、预算及取消。 |
| `SaveRepository.undoTurn`、`src/services/storage/turnUndo.ts` | 从游戏库恢复旧状态、待发聊天等，重建下一草稿并退役旧分支回执。当前全局书库设置在此事务之外。 | 历史内容按原来源恢复，当前偏好按最近一次明确选择处理。新增存档级偏好前须审查继承、撤回、替换及跨库失败语义。 |

## 地点与时钟影响矩阵

下列路径均相对 `src/`。既有开局地、主角当前位置、历史场景是三类独立事实。后续到达以结构化地点和有效时间窗口共同提交为准。

| 入口 | 现有语义 | 第三阶段交接及复验 |
| --- | --- | --- |
| `domain/state.ts`、`domain/variableCommands.ts`、`executors/variableText/catalog.ts` | 开局由 openingCityId / openingCityProfile 标识。主角 locationId 引用地点表，地点有 ID、名称、说明及父级。CreateLocation、UpdateLocation 和 UpdateProtagonist 分别登记、修订与移动，当前没有国家边界字段。 | 通过稳定地点引用连接确认后的地理快照和 IANA 标识，保留局部地点原 ID。计划、途中、提及和同名地点不更改确定的当前位置时区。移动不得改写开局地和历史场景。 |
| `domain/entityCandidate.ts`、`domain/sceneTransitions.ts`、`domain/turnProjection.ts`、`domain/turnCommit.ts`、`services/storage/saveRepository.ts` | 先复核时间和地点关联，隔离失效候选，投影后提交。正式事务核对实例、草稿指纹、版本、正文来源和回执，重放不再结算。 | 地点、当地时钟和事件在同次成功结算生效。复验到达失败、重 Roll、切档、撤回、重复提交、人物在场及地点删除。 |
| `domain/common.ts`、`domain/openingTime.ts`、`domain/commands.ts` | 通用时间允许带偏移的 ISO 时间。待定开局占位为 0001 年元旦 +08，正式开局起止单独要求 +08。Variables 或 Story 提供窗口，SetWorldClock 用 Date.parse 判真实先后并刷新生日。 | 旧值原样保留，新国际开局依据确认的地域与日期解释当地时间。明确 DST 缺口、重复小时和未知时区。只持久化一套带偏移当地时间和时区身份。 |
| `domain/timePreflight.ts`、`services/validation/clockCandidate.ts`、`services/ai/clockRepair.ts` | 时刻构造及日历窗口固定东八区，预检还处理睡眠、等待、旅行、实际停止与历史视角。 | 保留原证据和恢复规则。实际耗时临时比较绝对时刻，日期窗口按所在地日历。北京 14:00 +08 到洛杉矶同日 10:00 −08 实际经过 12 小时。复验反向、日期变更线和 30/45 分偏移。 |
| `domain/history/time.ts`、`domain/history/projection.ts`、`domain/history/validation.ts` | 精确身份按真实时刻，展示、年份分组和模糊时间边界含东八区换算，日/月/季/年、区间、未知各有精度。 | 比较精确时刻，显示发生时当地日期。模糊历史延续原精度，旧记录和回执不因时区资料更新重算。 |
| `domain/birthdays.ts`、`domain/pregnancy.ts`、`domain/pureLove/` | 生日按东八区民用日期派生。亲密关系、活动、妊娠及日记还引用既有时间记录。 | 区分当地生日与实际时长。复验闰日、往返跨年、重复当地日期、归档原文和历史段落。 |
| `domain/events/`、`domain/systemFlow/`、`domain/phone.ts`、`domain/economy/exchange.ts` | 到期、事件窗口、商城间隔、定时消息和汇兑报价已有绝对时间比较。 | 延续原周期、资格和回执，跨境不重复奖励或扣款。核对冻结报价、历史余额和发信时间。 |
| `ui/game/atmosphere.ts`、`ui/game/CityNight.tsx`、`ui/game/MobileCity.tsx`、`ui/phone/`、`prompts/context.ts` | 时间、星期、昼夜与手机展示依赖 chinaCalendar。游戏地点与开局景观分开。 | 统一按当地日期派生，旧历史按原事实展示。复验南北半球、当地跨午夜、手机日期和天气。 |

## 配套资源和组合验证

- 第二阶段保持官方 V2 文件及旧见证。第三阶段共同复核 `prompts/shared/03_time_events.md`、`06_story_output.md`、`07_command_output.md`、`08_world_output.md`、`src/prompts/formatTail.ts`、`src/services/validation/catalogCompaction.ts` 和命令目录中的地域规则与时间示例。第四阶段接入 `prompts/creation/city.md` 的地域适配，保留写作语言和玩家原文。
- 智能助手开发线 `integration/ai-assistant` 本次核对为 `bff1113d04ed715a30b322a16f82d705c1689703`，另有面向该集成线的 PR #448。当前主线已有酒馆预设辅助逻辑。最终合流时需按实际合入的助手功能重建知识注册和检索清单，实测地理身份、目录故障解释、世界书选择、币种和时区。
