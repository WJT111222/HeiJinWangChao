# 全球化三期 · 当地时间与日历

审计基准为集成分支 `951907316f87489b61a5a5f553e92c81bf9863de`。本表覆盖游戏时钟、历史及宿主运行时间的边界。表中测试名用于定位断言，实际执行结果、浏览器版本与未通过项以本次 PR 验收记录为准。

## 正式时钟与读取规则

- `GameState.worldClock` 保存当地 ISO 8601 日期、钟面和当时的偏移，`timeZone` 保存已确认的 IANA 区域标识。只有一个正式时钟。地点和章节可各自保留确认时的时区，开局地理快照独立保留。所有时间差用带偏移的 `Date.parse` 临时计算，沿用原有毫秒精度。既有回执、来源指纹、历史原串不随新地点重写。
- `localCalendar(time)` 直接从已保存的钟面取年、月、日、时、分、秒和星期。`wallDate` 把同一组日历数字放在 UTC 字段中做民用日历运算，该对象的数值不能用于真实耗时或存档。旧档没有 `timeZone`，原来的 `+08:00` 保持不变。旧世界时钟的任意合法 ISO 偏移由 `worldCalendarClock` 在读取日历时投影到固定东八区，原串保留。单独的纪事与业务记录按其明确偏移处理，`calendarClock` 只对旧 `Z` 作东八区投影。新档零偏移写 `+00:00`，明确 UTC 时读 `Z` 也不会套用旧日历。历史纪事按其原始偏移单独展示。
- 开局占位 `0001-01-01T00:00:00+08:00` 不参与预检。新开局从确认的城市身份或地理快照取时区。没有可信时区的国际地点可保留草稿，须先确认时区。旧国际测试档已有正式时间的，保留原基准。旧国际待定开局可以从原快照取得时区。大陆沿用全国统一钟面依据，港、澳、台分别用 `Asia/Hong_Kong`、`Asia/Macau`、`Asia/Taipei`。有新时区的开局按故事日期查规则。旧 1988 年夏天的 `+08:00` 事实不套用上海当时的 `+09:00`。
- 普通回合 `SetWorldClock` 可以给出当地带偏移的 ISO 时间，兼容输入的 `Z` 明示绝对时刻，已知时区时按该时刻投影。抵达命令中的 `at` 是目的地当地时间，`locationId` 必须与正式移动结果一致，`timeZone` 须受支持。给出 `elapsedSeconds` 时需与真实时间差一致。途中继续使用已确认的时区。声明地点、提及目的地和预计抵达时间本身不能切换时区。
- 例中北京 `2026-12-20T14:00:00+08:00` 对应 06:00 UTC。洛杉矶同日 `10:00:00-08:00` 对应 18:00 UTC。实际经过 43,200 秒，钟面早 4 小时。再经过 43,200 秒返回北京时，当地为 12 月 21 日 14:00。例子仅用于比较，不用于推算航程。

## 时区规则、历史覆盖与兼容性

采用运行环境的 [ECMA-402 Intl.DateTimeFormat](https://tc39.es/ecma402/#datetimeformat-objects) 和 [IANA tzdb](https://www.iana.org/time-zones)。一期 [GeoNames 目录](catalog.md) 提供城市与标识的关联，不提供各年代的有效偏移。明确传入区域、`en-US` 和 `timeZoneName: 'longOffset'`，只读 `formatToParts` 的时区部分，统一 GMT/UTC 零偏移和减号。只缓存最近使用的格式化器，每次按具体故事时刻重新查询。无需下载额外规则表、联网查询或增加生成请求。

| 方案 | 对本项目的影响 |
| --- | --- |
| 原生 Intl，显式传入 IANA 标识 | 可离线查询历史规则，适配现有构建目标。各系统更新 tzdb 的时间不同，需要检测支持情况。 |
| 原生 Temporal | 能表达重复时间的消歧策略，但现有 iOS 16 等目标不能统一依赖原生实现。 |
| 内置时区库或 polyfill | 单独分发完整 tzdb 需承担体积、许可和持续更新。依赖宿主 Intl 的 polyfill 仍受同一份规则限制。 |
| 固定偏移 | 只保留原东八区兼容语义。无法处理夏令时、历史政策或跳过的当地日期。 |

按锁文件中的 [MDN 浏览器兼容数据](https://github.com/mdn/browser-compat-data/blob/v6.1.5/javascript/builtins/Intl/DateTimeFormat.json) 6.1.5，`longOffset` 自 Chrome/Edge 95、Firefox 91、Safari/iOS Safari 15.4 支持，`formatToParts` 和具名区域更早可用。仓库构建目标为 Chrome/Edge 111、Firefox 114、Safari/iOS 16。API 支持不保证每个设备包含同版区域规则。浏览器没有统一接口公开 tzdb 版本，不能以 Node 的版本替代浏览器实测。

[tzdb 历史覆盖说明](https://data.iana.org/time-zones/theory.html) 以 1970 年以来的民用时间为主要范围。更早年份的地方平太阳时、地区边界和未来立法可能不完整。现有 `GameTimeSchema` 只接受分钟级偏移，部分早期时区的秒数无法无损写入。不能舍入或改写为相邻时刻。遇到此情况保留原档，核对故事年代、城市和运行环境。若当地历史偏移确实含秒，当前契约无法确认这个新钟面。

在 Node 24.19.0、ICU 78.3、tzdata 2026b 上遍历 `public/geography/v1` 的 411 个地区页，从 218,438 行的第 5 列去重得到 390 个时区标识，全部可构造格式化器。每个标识分别取样当年 1 月 1 日及 7 月 1 日 00:00:00.123 UTC，调用 `formatInstant`、`matchesTimeZone`，再核对解析后的毫秒值。每组 780 次，只说明两个采样点的可表示性，未逐项验证地名归属和历史资料准确性。

| 年份 | 无损往返 | 秒级偏移无法表示 | 涉及标识数 | 其他失败 |
| --- | ---: | ---: | ---: | ---: |
| 1890 | 140 | 640 | 322 | 0 |
| 1970 | 778 | 2 | 1 | 0 |
| 2026 | 780 | 0 | 0 | 0 |

## 夏令时与预检

1. 对已带偏移的新候选，先验证日期，再以该偏移确定唯一时刻，查所在地在此刻的合法偏移。两者一致才匹配。纽约 2026 年 3 月 8 日 02:30 无论附 `-05:00` 还是 `-04:00` 都不匹配。11 月 1 日 01:30 的两个偏移都匹配，且后一个标准时刻晚一小时。核对顺序和中断上界始终使用实际时刻。
2. 对未指定偏移的当地目标，预检在钟面对应的 UTC 数值及前后一天采样候选偏移，再逐个回查，恰有一个有效解释才建议该时刻。此方法只用于预检，依赖转换前后偏移能在采样窗口观察到，无法保证穷举任意短暂的历史变更。缺口、整天跳过、重复小时和无可用规则均保留 `unknown`，不擅自推进。月末按目标月最后一天截取，日期窗口首尾分别查偏移。若边界本身不唯一，窗口也保持未知。
3. 原有明确经过时长的分钟、小时、天和周按持续时间计算。指定“明早八点”按当地日期计算。纽约从切换前一天 08:00 到次日 08:00，春季经过 23 小时，秋季经过 25 小时。“等待二十四小时”分别到次日 09:00 和 07:00。自然月和年只给出建议日期窗口。普通回合仍可零耗时，预检不推断事件已经发生。
4. 未知、不支持的区域、仅有数字偏移或含混缩写无法作为新区域使用。`isSupportedTimeZone` 识别运行时支持，`matchesTimeZone` 检查具体时刻。无法投影时只读预检不给出确定目标，正式转换产生 `TIME_ZONE`，钟面冲突走原有开局或时间候选错误处理。保留当前正式状态，核对时区、补足明确偏移或升级运行环境后重试。不会为了纠正时区新增一次常规调用。

## 时间消费者影响矩阵

下表路径相对 `src/`，测试名省略 `tests/` 和扩展名，浏览器用例标注 `e2e/`。世界书默认选择、文学预设和币种选择都不决定日历。原始字符串用于来源、精确快照或幂等身份时保留原值。民用日期码可按 `YYYY-MM-DD` 比较，实际先后只比较带偏移时间解析值。

| 入口及原语义 | 基准依赖固定中国时间 | 三期处理 | 历史兼容 | 对应测试 | 风险边界 |
| --- | --- | --- | --- | --- | --- |
| `domain/common`、`state`、`localTime` 的时间形状与日历 | 通用 ISO 否，原日历是 | 唯一带偏移时钟，确认后的可选时区，暂算毫秒 | 不按新规则复核旧偏移 | `local-time`、`local-time-storage` | 秒级偏移及宿主规则差异 |
| `ui/creation/model`、`domain/openingCity`、`openingTime`、`storyDiagnostics` 的首次窗口 | 是 | 按城市快照校验起止、星期与正式投影 | 未定占位只作结构兼容，旧国内窗口保留 +08 | `global-opening-time`、`opening-time`、`e2e/opening-time-recovery` | 缺时区和无效候选须可恢复 |
| `cities/currency`、`economy/opening`、`openingInitialization` 的币种建议 | 依赖已知日期 | 按开局当地日期和 CLDR 有效区间确定唯一建议，初始化时复用原命令 | 明确币种、旧定义及余额优先 | `global-opening-time`、`globalization-currency`、`multi-currency-settlement` | 历史重叠、未覆盖或精度冲突不猜测 |
| `domain/timePreflight` 的睡眠、等待、旅行、自然月年及中断 | 钟面是，事件比较否 | 日历目标与实际时长分开，事件按真实时刻排序 | 沿用中断回执、历史视角与零耗时 | `local-time`、`time-preflight`、`story-event-arbitration`、`turn-time-policy`、`e2e/time-preflight` | 模糊目标、DST 不可确定时不给出精确值 |
| `services/validation/clockCandidate`、`partialOutputs`、`ai/clockRepair` 的单字段恢复 | 修复上下文原无时区 | 传入当前时区，回填后重走同一候选校验 | 保留唯一错误、预算、固定暂停及纯回顾规则 | `variable-recovery-boundaries`、`variable-availability`、`time-runtime` | 不能凭修复切换地点或丢配套写入 |
| `executors/variableText/compile`、`domain/commands`、`travelTime`、`turnProjection`、`turnCommit`、`sceneTransitions` | 先后否，以前无跨区事实 | 同批核对抵达、实际移动、已知地点及可选耗时，私有副本先投影 | 旧字符串时钟、原始命令和章节快照保留 | `global-travel-turn`、`turn-commit`、`e2e/global-travel` | 计划、途中、无效地点、部分命令及回执失败不能发生半次抵达 |
| `playerVariableEffects`、`bridges/variableText`、`ui/settings/VariableManager` 的手工校时与预览 | 示例是 | 走正式时间及开局校验，原串改动可用于预览 | 保留编辑权限与历史来源 | `player-variables`、`variable-text-bridge`、`e2e/player-variables` | 等价时刻不产生额外耗时 |
| `events/{schedule,stages,narration,nearby,interactions,lifecycle}` 和 `validation/{worldOutput,variableWork,worldTaskIdentity,stageEntryHandoff}` | 否，部分直接比较字符串 | 按实际窗口处理到期及前序，等价表示沿用已存原值 | 任务身份、旧预计时刻、固定终点、入场回执与终态不变 | `event-lifecycle-runtime`、`event-stages-v2`、`world-task-identity`、`local-time-consumers` | 截止不等于已完成，已结束事件不得再激活 |
| `systemFlow/{autonomous,rules,openingClock,visits}` 的发放、衰减、补货、任务与签到 | 否 | 按实际间隔和已付周期游标计算，抵达只证明终点观察 | 旧游标保留剩余进度，原终态和发货回执继续有效 | `system-flow-sources`、`system-flow-settlement`、`global-travel-turn`、`local-time-consumers` | 重历当地日不重发，旅途不算停留 |
| `domain/commands`、`economy/exchange`、`ui/panels/ValuationPanel` 的收入、报价及组织事实 | 否 | 按已发生时刻筛选可用事实与最近报价 | 原币分账、入账、精度与凭据不变 | `economy-lifecycle`、`multi-currency`、`organization-runtime`、`global-travel-turn` | 切区不兑换资产或提前确认应收款 |
| `birthdays`、`storage/migrations`、`ui/phone/phoneView` 的年龄与生日提醒 | 是 | 当地日期、已观察的周年及原提醒身份，保留闰日规则 | 原岁数、生日和迁移锚点不重抽 | `birthday-presentation`、`people-and-location-writes`、`local-time-consumers` | 跨年回拨、出生年待定和重历生日 |
| `pregnancy`、`harem`、`pureLove/{records,validation,projection,background}` 的妊娠、子女、活动与关系段 | 否 | 开始、确认、预产、结束和来源窗口按实际先后 | 保留家庭身份、已知事实、可见性与原始偏移 | `pregnancy`、`harem`、`pure-love-records`、`local-time-consumers` | 不据当地日倒退改状态，不自动触发分娩 |
| `pureLove/diary*`、`storage/diaryRepository` 的伴侣日记 | 否 | 按发生时刻选最新页，保留关系与冻结任务窗口 | 原任务、归档和重试来源不换算 | `diary-workflow`、`diary-page`、`local-time-consumers` | 补写较早日记不覆盖最新判断 |
| `history/{time,projection,validation}`、`ui/panels` 的纪事、区间、分组 | 是 | 精确时刻按实际先后，显示其发生地原始钟面、偏移和年份。混合精度按归档顺序展示 | 旧偏移、日期、月、季、年、区间、未知精度保留 | `history-time`、`history-chronicle`、`archive-reading` | 无地区的模糊日期只能判断可能区间，不据季节生成时刻 |
| `memories/{compression,npcMemory,recall}`、`npc/lifecycle`、`prompts/storyPacing` 的记忆和经历 | 否 | 按绝对时刻过滤可见窗口和最近经历，压缩仍按来源回合 | 原条目、身份及摘要时间不变 | `memory-compression`、`npc-memory`、`recall-v2`、`local-time-consumers` | 已知事实不能因回拨重新隐藏或重复召回结算 |
| `phone*`、`blackbook`、`ui/phone` 的通信、话题与还款提醒 | 展示和还款日是 | 投递、排序、过期按实际时刻，贷款倒数按所在地日历 | 原消息和到期时刻、已读身份、待发聊天保留 | `phone-private-chat`、`phone-moments`、`phone-readonly`、`local-time-consumers` | 23 小时也可跨一个当地日，无规则时标记到期日待确认 |
| `ui/timeDisplay`、`game/{CityNight,MobileCity,atmosphere,turnChanges}`、`panels/playerView`、配图历史 | 是 | 现地星期、昼夜及天气文本，原章节读取原快照，经过时间按差值 | 开局景观种子、历史场景与资源来源不变 | `city-night`、`turn-changes`、`image-generation`、`local-time-consumers` | 昼夜为原视觉规则，未新增天文计算或天气服务 |
| `prompts/{context,composer,sharedContext,formatTail}`、`presets/storyMaterials` 和共享规则 | 是 | 注入当地日期、星期、时区和偏移，候选与正式阶段分明。营业、节假日、气候、伤势根据已知当地情境与实际经过叙述 | 保留玩家文本、两版主书和预设原文 | `global-time-wire`、`prompt-request-baseline`、`e2e/global-worldbook-literary` | 不增地区百科、天气请求或独立伤势计时器 |
| `worldbook/timedEffects`、`services/worldbook` 的黏附、冷却和来源快照 | 否 | 原消息计数及条目身份继续生效 | 书籍版本与回合快照独立 | `worldbook-timed`、`worldbook-edition-turn` | 消息计数不能改成游戏小时，跨区不自动切书 |
| `services/storage/{saveRepository,backup,turnUndo,history}` 的刷新、导入、撤回与回执 | 无固定日历，部分使用原串见证 | 时区随状态和场景一起存取，回执失败回滚，撤回恢复原地点与时钟 | 存档 V17，主库 V21→V22 隔离旧客户端，不批量重写。新时间字段及待抵达候选用备份 V10，旧格式仍可读，世界书库 V5 不变 | `local-time-storage`、`storage-history`、`turn-undo`、`global-travel-turn` | 不可降级原库。回退应使用升级前独立备份，旧客户端不能读新时间备份 |
| 宿主 `createdAt/updatedAt`、备份文件名、请求诊断、运行日志、音乐及通知、`feedback/digest` | 反馈报告固定北京时间，其他按宿主业务 | 维持宿主计时、超时与报告边界，不参与故事钟面计算 | 原实例、日志与导出日期不变 | `save-backup`、`runtime-log`、`anonymous-feedback` | 禁止使用设备当前时间补全故事日期 |

## 复查入口

用完整 SHA 在仓库根目录初筛，再区分原版主书、玩家预设、测试夹具、系统时间和游戏语义。两个 `TZ` 下的五个单元及集成文件分别运行，单进程、默认时限、无真实渠道请求。

```sh
base=951907316f87489b61a5a5f553e92c81bf9863de
git grep -nIE '\+08:00|Asia/Shanghai|UTC\+8|北京时间|中国标准时间|chinaCalendar|Etc/GMT-8|8 ?\* ?3_?600_?000|8 ?\* ?60 ?\* ?60|chinaOffset|\bchina\b.*\bhour\b' "$base" -- .
git grep -nIE 'worldClock|Date\.|new Date\(|Intl\.|\.getUTC|\.toISOString|\.localeCompare\(|(At|[Tt]ime|[Dd]ate) [<>=]+ ' "$base" -- .
for zone in Pacific/Honolulu Asia/Kathmandu
do
  TZ="$zone" npm run test -- --maxWorkers=1 src/tests/local-time.test.ts src/tests/time-preflight.test.ts src/tests/turn-time-policy.test.ts src/tests/time-runtime.test.ts src/tests/story-event-arbitration.test.ts
done
```
