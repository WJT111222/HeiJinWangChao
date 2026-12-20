# 全球化三期 · 玩法时间消费者核查

基准提交为 `951907316f87489b61a5a5f553e92c81bf9863de`。下表补充[时间总表](time-rules.md)，重点说明哪些玩法使用所在地日历，哪些只比较实际经过时间，哪些沿用回合、身份和来源。目录相对 `src/`，测试名相对 `src/tests/`，省略扩展名。表中列出回归入口，实际执行范围及结果以验收记录为准。

这几类计算均不读取世界书默认选择。切换默认书只影响后续按原规则选用的资料，不能改变已绑定的内容、来源、时钟、资格或回执。币种、文学预设、设备时区也不参与日历选择。

## 当地日期与已结算身份

| 入口及原业务语义 | 原固定东八区依赖 | 处理及兼容边界 | 回归入口 |
| --- | --- | --- | --- |
| `domain/birthdays`、`commands`、`playerVariableEffects`，年龄、生日更正与手工编辑 | 日期有 | 在所在地过生日时更新周岁。过日期变更线返回生日前，保留已观察的周岁，包括零岁。完整日期按生日、年龄和原有更正规则处理。未知年龄不补数值，原确定性生日及迁移锚点继续使用 | `local-time-consumers`、`people-and-location-writes`、`player-variables` |
| `ui/phone/phoneView`、`prompts/context`，生日提醒和联系人 | 日期有 | 平年的闰日生日仍按 3 月 1 日。已过生日回到前一天时跳过重复预告。重回当天沿用同一存档实例、联系人、当地日期及生日构成的未读身份。今天与明天的提醒仍相互独立 | `birthday-presentation`、`local-time-consumers` |
| `ui/game/{CityNight,MobileCity,PlayerStatus,GameScreen,atmosphere,turnChanges}`、`ui/timeDisplay`、`ui/panels/playerView`，场景、星期、时段、人物、结算差异 | 展示有，经过时长无 | 读正式所在地钟面。章节读原场景，结算差值从两端偏移算出。普通紧凑显示保留东八区版式，其他偏移加标识以区分重复小时。历史纪事单独保留其精度和原始偏移。旧无时区的 Z 时刻按原东八区日历读取，新零偏移保存为 +00:00 | `city-night`、`city-night-followups`、`mobile-main`、`turn-changes`、`local-time-consumers` |
| `ui/phone/{GamePhone,PhoneAssets,phoneView}`，贷款倒数、到期日和未读 | 日期有 | 把原到期瞬间临时投影到当前地区，比较两端日历日期。纽约 23 小时也可跨一个当地日。地区规则不可用时提示当地到期日待确认。原合同时间、实际先后、余额和已读键不变 | `phone-readonly`、`local-time-consumers` |
| `ui/settings/{VariableManager,variableSections,PartnerRecordEditor}`，变量预览和范例 | 范例有 | 展示时区及当前游戏时间，未确认时明示偏移要求。手工编辑不越过既有权限与开局核验，合法等值表示不产生额外时长 | `variable-sections`、`player-variables`、`pure-love-variable-edits` |

**生日边界。** 既有档案只有生日、年龄和历史。出生年仍未决的闰日生日无法单靠当前日期区分第一次与再次过生日。比较前一钟面和近两天内已确认的场景即可识别日期回拨。两天是比较偏移的回看范围，ISO 允许的任意两个偏移之差都小于 48 小时。回合内先过零点再落地时，章节只有起点，还需看同一回合的中间时钟回执。只取确定性命令指纹的短字段，不解码正文或整条回执。同一状态和时钟的结果可供多位人物复用，不新增存档计数器或时间余额。没有可靠场景或时区证据时，不推测缺失的当地历史。

## 实际经过时间、回执与来源

| 入口及原业务语义 | 原固定东八区依赖 | 处理及兼容边界 | 回归入口 |
| --- | --- | --- | --- |
| `domain/systemFlow/{rules,openingClock,autonomous}`，任务间隔、补货、积分、关注度 | 无 | 按既有小时数计算已完成周期，商城和关注度仍按 24 小时。开局占位不产生间隔。旧周期游标保留不足一期的进度，新结算边界可按当前时区表示。无可用规则时内部游标沿用原 UTC 表示。好感档位继续按人物和档位去重 | `system-flow-rules`、`system-flow-sources`、`local-time-consumers` |
| `systemFlow/{visits,rules}`，签到、截止、任务结算和发货 | 无 | 普通路线保持命令原顺序。结构化抵达的地点和时钟为同一观察，即使文本先写目的地也不把在途时间算作两地停留。窗口按实际时刻相交，完成和失败沿用原终态、任务 ID 及发货记录。重复投影不能再入账 | `system-flow-settlement`、`system-template-settlement`、`local-time-consumers` |
| `domain/events/{schedule,stages,recordedTimes}`、`npc/lifecycle`、`services/validation/{variableWork,worldOutput}`，事件、任务、交接和入场回执 | 无，部分原串参与身份比较 | 截止、前序和排序用实际瞬间。同一身份下等值的起止、交接、结案、获知、排队时刻复用原串后再检查身份和终态，保留原始命令指纹。真实起点变动仍受原限制，过期本身不能替代完成证据 | `world-command-stability`、`world-task-identity`、`event-stages-v2`、`local-time-consumers` |
| `domain/pregnancy`、`harem/validation`、`pureLove/{validation,records,projection}`，伴侣段落、活动、妊娠与亲子关系 | 无 | 沿用实际时刻核对开始、确认、预产、结束、记录、关系段及更正的先后。当地日期回退不会改变妊娠阶段或生成分娩事件。保留原记录、子女和稳定身份、玩家知情范围及成年资格判断 | `pregnancy`、`harem`、`pure-love-records`、`local-time-consumers` |
| `pureLove/{diaryTask,diaryPage,diaryRequest,diaryAuthor}`，日记来源、作者、上篇时间及归档 | 无 | 保留来源回合和关系段的冻结快照，晚写入的早期日记不能成为最新日记。按实际时刻排序。切区不重建任务，不产生额外请求，不把日记内容写回人物或记忆 | `diary-workflow`、`diary-page`、`diary-author`、`local-time-consumers` |
| `domain/memories/{npcMemory,recall,compression,history}` 和 `npc/lifecycle`，已确认经历、人物记忆、来源和压缩 | 无 | 绝对时刻筛除未来内容，既有来源回合、可见性、原始条目和摘要身份保留。消息窗口与压缩批次仍按原回合规则计算 | `npc-memory`、`memory-compression`、`local-time-consumers` |
| `domain/phone*`、`blackbook`、`workflows/phoneChat` 及手机 UI，私聊、定时投递、话题与小黑书 | 展示有 | 消息 ID、投递、过期和排序以真实时刻及原来源为准。私聊沿用正式带偏移钟面。小黑书优先识别当前地点及其已确认的上级地区，避免已经抵达海外仍报开局城市。历史消息保留原时刻 | `phone-private-chat`、`phone-groups-book`、`phone-moments`、`local-time-consumers` |
| `domain/worldbook/timedEffects`，世界书冷却与黏附 | 无 | 此处原单位为消息数，继续按条目身份与消息窗口处理。跨午夜、跨区或切换默认书不会把消息换算成小时 | `worldbook-timed`、`worldbook-edition-turn` |

## 没有独立计时器的规则

- 主角与 NPC 的伤势保存在既有健康描述及相关事实中。单独移动时钟不会治愈、加重或重放伤势。恢复叙述依据实际经过时间，正式变化仍走原有证据和写入流程。等待、睡眠、旅行的日期目标与持续时间换算见[预检规则](time-rules.md)。
- 昼夜与天气视觉沿用既有时段和已确认的天气、环境文本。季节、节日、营业时间和每日安排由共享上下文提供现地与故事日期，结合已知事实叙述。没有引入气象查询、日出日落算法、地区节日日历或自动开店结算。
- 存档创建、修改、任务排队、运行日志和请求耗时仍按各自宿主时间管理。宿主时间不补全游戏日期。刷新、导入、撤销、历史场景与备份版本见[存储核查](time-storage.md)。

复查时从[时间总表的全仓检索](time-rules.md#复查入口)进入，分别追踪展示、写入、投影、恢复和幂等判断。下列命令在不同宿主时区重放同一组断言。

```sh
for zone in Pacific/Kiritimati America/Los_Angeles
do
  TZ="$zone" ./node_modules/.bin/vitest run --maxWorkers=1 --no-file-parallelism src/tests/local-time-consumers.test.tsx
done
```
