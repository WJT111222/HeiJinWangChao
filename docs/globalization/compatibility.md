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
| `src/ui/settings/OfficialWorldbooks.tsx`、`WorldbookLibrary.tsx`、`PromptInspector.tsx` | 槽位控件区分官方、关闭、玩家书，支持复制、编辑和替换。即使导入书 ID 恰好与官方资源同名，字符串也指向玩家书。 | 国内八城与自选含港澳台默认 V2，国际新档默认 V3。按存档实例双向选择，逐槽保留玩家书及关闭状态。复验预览和实际请求一致，两个版本各自组装，逐本比较字数偏差不超过 10%。 |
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

### 到达、快照与撤回的边界

1. `domain/stageCommands.ts` 允许人物和场外登记地点。主角与现场阶段负责 UpdateProtagonist 的 locationId、UpdateLocation、SetWorldClock、SetSceneDescription 及开局初始化。允许正文提供开局时间窗口的兼容路径由 `domain/turnProjection.ts` 处理。创建地点、更新 NPC 去向、正文提及目的地均不足以迁移主角。
2. 第三阶段从有效主角地点 ID 沿父链读取已确认的地理身份与时区。子地点不要求重复登记城市。无唯一匹配、虚构地点或在途时保留最近已确认的依据。仅在投影通过后，随主角地点与时间一起写入新依据。相同城市名称、开局背景种子及书籍偏好均不能充当到达凭据。
3. `executors/variableText/compile.ts` 可能将时钟命令提前。准入与隔离还涉及 `services/validation/partialOutputs.ts` 和 `domain/entityCandidate.ts`。`domain/systemFlow/visits.ts` 按有效命令的稳定来源序号还原沿途次序，旧候选按执行顺序。复验同回合多地点、失效候选、在场迁移与限时到访，防止途经或失效地点重复结算。
4. `domain/locationRemoval.ts` 禁删主角当前地点、涉及待结算操作的地点，普通删除也保护当前位置祖先，玩家编辑可移除祖先。子地点按原规则重新挂接，历史场景可保留 locationAtTurn，附近评估和伴侣观察地点引用失效。需复验父链断开或改变后仍保留已确认的开局和当时的到达依据。
5. `ui/game/atmosphere.ts` 的地点路径遇到 china 截止，开局景观按 openingCityIdentity 派生。`domain/blackbook.ts` 的 bookCity 找不到可识别的上级城市时优先回退开局名。这些显示结果不能反向用于判断所在地。另查 `services/images/model.ts` 与 `queue.ts` 的历史配图场景、`services/music/catalog.ts` 的城市配乐路径，旅行后保留原场景和资源回退。

### 时间消费者与测试边界

世界书的默认版本、玩家手选版本和货币选择均不改变下列时间语义。第三阶段只让已确定的开局或到达地点影响当地日历。已存档的历史偏移与当时事实保持原值。下表为静态审计与待复验项。

| 类型及路径 | 当前依赖 | 迁移与测试关注点 |
| --- | --- | --- |
| 时间候选和纠错 · `domain/timePreflight.ts`、`domain/storyDiagnostics.ts`、`services/ai/clockRepair.ts`、`ui/settings/{VariableManager,PartnerRecordEditor}.tsx` | 预检用固定 8 小时与 UTC 运算构造当地午夜、月末及偏移字符串，开局诊断和编辑示例写明 +08。时钟修复有唯一错误、普通回合和证据限制。 | 保留已有合法候选、历史视角冻结及单字段修复边界。复验月末、跨年、DST、提前中断、缺少依据和修复失败。 |
| 身份与时长 · `domain/playerVariableEffects.ts`、`bridges/variableText/index.ts`、`services/storage/turnUndo.ts`、`ui/game/turnChanges.ts` | 玩家编辑和变量预览用时钟原串识别变化，撤回核场景原串。经过时间以真实时刻差计算。 | 区分同一时刻的不同偏移、不同地点和快照失配。原串变化可以影响展示，不能凭空延长活动时间。保持旧指纹、回执和损坏检测。 |
| 出生日期与手机 · `domain/birthdays.ts`、`services/storage/migrations.ts`、`ui/phone/{phoneView,usePhoneReminders}.ts` | civilDate 单独加 8 小时，2 月 29 日在平年过完 2 月才增龄。手机还款提醒另有固定偏移 gameDay，截止时间键按真实时刻，生日提醒键含日期和联系人。 | 保留出生年月日和旧档年龄基准。复验跨日、闰日、还款日和日期重复时的提醒去重，不把相差一个当地日等同经过 24 小时。 |
| 等待与到期 · `domain/systemFlow/{autonomous,rules,openingClock,visits}.ts`、`domain/events/{schedule,stages,lifecycle,nearby,narration,interactions}.ts` | 衰减、发布间隔和商城补货按实际经过时长，任务、附近事件和到期窗口引用绝对时刻，开局需替换占位时间。 | 复验超过和未满 24 小时、边界恰好到期、开局占位替换、奖励幂等及任务交接。另核 `services/validation/{stageEntryHandoff,worldEventContinuation,worldOutput,worldTaskIdentity,variableWork}.ts`。 |
| 社交与记忆 · `domain/{phone,phoneChat,phoneMoments,phoneTopic,blackbook,legacyNotificationRecovery}.ts`、`domain/memories/{compression,npcMemory,recall}.ts` | 消息、话题、通知恢复、记忆按发生时刻和可见窗口组织。 | 复验跨日期变更线后的待发送、已读、排序、召回和压缩，不重写已发消息及记忆。 |
| 关系与档案 · `domain/harem/{apply,schema,validation}.ts`、`domain/pureLove/{background,records,projection,validation,diaryTask,diaryRequest,diaryPage}.ts`、`domain/pregnancy.ts` | 活动起止、关系段落与归档校验涉及真实先后和时刻范围。 | 复验异地活动、预产期、历史段落、冻结任务、重试与归档。沿用原写入权和日记隔离，不引入独立 NPC 时钟。 |
| 展示和运维 · `ui/panels/playerView.ts` 的 dateTime、`ui/SaveCard.tsx`、`ui/home/ticketView.ts`、`feedback/digest.ts` | dateTime 固定 Etc/GMT-8，游戏面板、历史、经济、伙伴档案与存档更新时间共用。反馈摘要也有北京时间。 | 按调用点区分所在地、历史发生地、真实系统时间。核对桌面与手机日期、昼夜。保留存档更新时间、备份记录、运行日志和 API 超时的原语义。 |

审计环境为 Node 24.19.0、ICU 78.3、tzdata 2026b。该版本只描述本次检查工具。第三阶段需记录实际采用的规则来源、历史覆盖、不同浏览器对同一时区的解析及失败策略。规则缺失时不得默套东八区，也不能用设备当前偏移替换原存档偏移。

## 配套资源和组合验证

- 第二阶段保持官方 V2 文件及旧见证。第三阶段共同复核 `prompts/shared/03_time_events.md`、`06_story_output.md`、`07_command_output.md`、`08_world_output.md`、`src/prompts/formatTail.ts`、`src/services/validation/catalogCompaction.ts` 和命令目录中的地域规则与时间示例。第四阶段接入 `prompts/creation/city.md` 的地域适配，保留写作语言和玩家原文。
- `src/prompts/sharedContext.ts` 从 SAVE_STATE 排除 openingCityProfile，开局地只通过 OPENING_CITY 提供。`src/prompts/composer.ts` 将其列入稳定上下文。当期星期和时间窗口还经 `src/prompts/context.ts` 的 TIME_PREFLIGHT、CITY_TIME_BASIS、TIME_WINDOW 传递，并影响 `src/presets/storyMaterials.ts`。第三阶段需按阶段的正式或候选时刻派生当地星期，复验 `src/prompts/{storyPacing,npcContext,phoneContext}.ts` 的先后关系、历史和缓存前缀。只投影必要字段。
- 地域文字分开处理。`prompts/shared/00_world.md` 留作兼容记录。`prompts/adventure/entities.md`、`prompts/variableGroups/org_government/init_world.md` 中的公安称谓以及 `src/ui/creation/useCreationCompletion.ts` 的默认现代中国背景需按地域复核。旧人民币指令、CNY 定义、既有组织称谓、玩家文本和原版书保持原语义。后续同步检查 `prompts/docs/{ASSEMBLY,OUTPUT_CONTRACT}.md` 和生成目录。
- 智能助手开发线 `integration/ai-assistant` 初查为 `bff1113d04ed715a30b322a16f82d705c1689703`，PR #448 合入该线后复查为 `cd4394cffdf54b9349cf8faf51d9c397fc569ee2`，main 仍为本次基准。智能助手未合入本次基准，未实测组合行为。最终合流时需按实际合入的助手功能重建知识注册和检索清单，实测地理身份、目录故障解释、世界书选择、币种和时区。
- [助手分支与基准的文件对照](https://github.com/WJT111222/HeiJinWangChao/compare/a4ab99fa33a904587c5493ea39c051164453a56e...cd4394cffdf54b9349cf8faf51d9c397fc569ee2) 共 18 个提交、191 个文件。交集重点是 `src/services/storage/saveRepository.ts` 的编辑与撤回中止信号、存档实例和管理版本检查，以及 `src/ui/home/MobileHomeScreen.tsx`、`mobile-home.css` 的助手按钮和标题布局。合流时将这些能力与新版库保护、国际长名同时复验。知识检索从 `src/assistant/knowledgeTools.ts` 和 `e2e/assistant-knowledge.spec.ts` 复查。本期不接入助手分支。

复核命令在仓库根目录运行，先覆盖全仓，再按源码、生成文件、历史文档和测试夹具区分用途。

```sh
git grep -nIE '\+08:00|Asia/Shanghai|北京时间|chinaCalendar|Etc/GMT-8|chinaOffsetMs|8 \* 3_600_000' a4ab99fa -- .
git grep -nIE 'worldClock|Date\.|new Date\(|Intl\.|\.getUTC|\.toISOString|localeCompare' a4ab99fa -- .
git grep -nIE '现代中国|中国大陆|公安|人民币|北京时间|openingCityIdentity|locationId' a4ab99fa -- .
git show a4ab99fa:prompts/worldbooks/heijin/01_worldview.md | sha256sum
git show a4ab99fa:prompts/worldbooks/heijin/02_modern_underworld.md | sha256sum
```

## 分支复核

在本期功能实现后，用 `git merge-tree --write-tree` 对比，不检出或合并其他分支。基准 main 可直接包含本期改动。与独立助手集成线 `cd4394cf` 比较时，`src/ui/home/MobileHomeScreen.tsx` 存在一处相邻行文本冲突。助手更改 mh-hero 的标题和 AssistantEntry，地理分支更改下一行 mh-board 的长目的地展示。最终合流应同时保留两行各自的功能，并复验小屏排版、设置、助手入口与国内外目的地。其余交集（主库、手机样式）在此对照中可自动合成文本，仍需组合测试。本期没有把助手代码引入全球化，也没有修改助手分支。
