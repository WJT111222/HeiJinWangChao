# 当地时间在模型请求中的含义

模型看到哪一刻，取决于本阶段可以读取的存档快照。原生请求的 `CURRENT_TIME` 和文学预设的 `scenario` 取同一套投影。时钟、星期、时区和偏移必须一起取值。地点与时钟在正式结算时一起提交。开局城市仍表示故事起点，不能用它判断旅行后的当前时区。

下表以第二阶段合入点 `951907316f87489b61a5a5f553e92c81bf9863de` 为基准。领域细节见[当地时钟](time-rules.md)、[开局](time-opening.md)和[存档兼容](time-storage.md)。测试文件除特别注明外均位于 `src/tests/`。

## 提示词与消费者影响矩阵

| 原消费者与语义 | 原有中国假定 | 适配与历史兼容 | 对应验证 | 风险和边界 |
| --- | --- | --- | --- | --- |
| `src/prompts/context.ts` 的星期、`TIME_PREFLIGHT`、临近生日 | 星期按固定东八区，跨日可能错一天 | 用已存钟面求星期。新目标由预检按所在地计算，候选按各自时刻显示。生日查询带入本档已发生记录。仅旧档无区的 Z 形式沿用原东八区日历显示，原串留在存档 | `global-time-wire.test.ts`、`local-time-consumers.test.tsx`、`time-preflight.test.ts` | 明确 UTC 的 Z 与旧档无区的 Z 有不同语义。超出已知资料的日程仍是候选 |
| `sharedContext.ts` 和 `composer.ts` 的 `SAVE_STATE`、首个动态字段 `CURRENT_TIME` | 旧星期固定，当前时间还可取到投影前的起点 | 从当前阶段快照取 `worldClock`、`worldWeekday`、`timeZone` 和 `utcOffset`。无区旧档不编造 IANA 名称。开局待定保留 null 和待确认提示，已知时区可见，暂不产生偏移 | `global-time-wire.test.ts`、`prompt-cache-ordering.test.ts`、`prompt-request-baseline.test.ts` | World 可见候选停止点，玩家撤回或生成失败时不得预写正式档。无可靠国际开局区时须更正地理资料 |
| `src/presets/storyMaterials.ts` 的文学场景 | 原星期沿用固定算法，未识别城市会回填开局地 | 复用时间投影，沿用原 `weekday` 字段及场景槽。按当前地点树找城市，只有地点名时保留 `location`。不重写过去的正文、玩家书或预设脚本 | `preset-story.test.ts`、`e2e/global-worldbook-literary.spec.ts` | 开局背景可以出现原城市。脚本可能二次转义或插入字符，须取脚本执行后的实际请求检查 |
| `shared/03_time_events.md`、`06_story_output.md` 和 `src/prompts/formatTail.ts` 的开局、星期、季节和正文时间 | 明示过中国标准时间和固定偏移 | 按当地日期、半球、气候及作息叙述，区分自然日和实际耗时。保留北京示例和原 `time:opening` 骨架。启用变量管理时正文窗口作参考，关闭时正文负责给合法窗口 | `format-tail-wire.test.ts`、`opening-time.test.ts`、`global-time-wire.test.ts` | 日期未定不能拿设备日期补。天气为叙事依据，无新增天气数据源或请求 |
| `shared/07_command_output.md`、命令目录和 `clockRepair.ts` 的写时与纠错 | 开局写时曾固定中国，修复需要知道所在地 | 普通推进和途中仍用带偏移字符串。普通回合跨区实际抵达时由 Variables 配对写结构化时钟与主角地点，已知时填自回合起点算起的实际秒数。修复沿用原路径，携带故事时区。旧草稿确立的唯一窗口沿用原契约 | `travel-clock.test.ts`、`global-opening-time.test.ts`、`global-time-wire.test.ts` | 未正式抵达、预计时间和历史回顾不授权换区。不能只凭目的地文字或墙上时钟大小判断先后 |
| `shared/08_world_output.md`、World 的 `TIME_WINDOW` 和事件样例 | 样例用 +08:00，属于示例 | 保留原示例及阶段权限，按本轮已核验的起止窗口推进。旅行两端可有不同偏移。历史事件、回执和模糊日期不在投影层改写 | `global-time-wire.test.ts`、`event-lifecycle-runtime.test.ts`、`history-time.test.ts` | 日期回拨不代表事件回退。World 不能独立改变主角时钟或地点 |
| `variableGroups/economy/init.md` 与开局币种 | CNY 示例，原建议依赖已知日期 | 已知时沿用 `currencySuggestion`。日期待定时仅给 Variables 该国可用的 `currencyWindows`，按开局起点当地日期匹配，含首尾、缺止日表示继续。按精度填最小单位及明确币种。玩家设定优先 | `global-opening-time.test.ts`、`global-time-wire.test.ts` | 无唯一依据不得猜币。定义冲突不覆盖，非自动登记币种须先登记。旅行不兑换余额 |
| `writing/real_world.md`、`adventure/entities.md`、`variableGroups/org_government/init_world.md` 的地域约束 | 强化当代中国，使用公安机关名称 | 依据故事年代、所在地和机构职权，保留公安作为中国例子。经济更新、系统商店内置币种及写作技法参考保留 | `global-time-wire.test.ts`、`prompts.test.ts` | 国别信息只给适用事实。模型的现实推断仍有误差，未新增百科资料或地理目录注入 |
| `creation/city.md` 与 `src/services/ai/creationCompletion.ts` | 城市任务描述原先限定现代中国 | 使用已选城市与地区区分同名地点。外貌、背景、同行者、性格、职业、系统、天赋和世界观沿用既有字段及模板。已保存自定义文本保持原文 | `creation-completion.test.ts`、`global-time-wire.test.ts` | 城市补全只写简介，不选择时区、日期或币种。未提供可靠地理资料时不通过补全来推断 |
| 官方双本、玩家世界书和历史预设 | V2.0 保留中国背景，V3.0 保留全球背景 | 两版四本、玩家条目和文学预设原文均不改，继续按回合快照装配。旧 `shared/00_world.md` 是兼容记录 | `prompts.test.ts`、`worldbook-story-runtime.test.ts`、`e2e/global-worldbook-literary.spec.ts` | 保留中国背景的书、人物和历史仍会提到中国，不能将所有中国文字视为错误指令 |

## 原生出站核对

`global-time-wire.test.ts` 使用合成账户、独立 IndexedDB 和真实回合协调器。分别经过 OpenAI、Gemini、Vertex、Anthropic 和 DeepSeek 的协议适配，从本地传输替身的 `RequestInit.body` 读取序列化请求，再按各协议回送成功结果。每种协议同一存档连续三个回合，各有一次 Story、Entities、Variables 和 World，另有一次独立的悉尼城市补全。共 65 个请求，未访问付费模型。

| 场景 | Story、Entities、Variables 看到的时钟 | World 看到的停止点及星期 | 结算交叉检查 |
| --- | --- | --- | --- |
| 东京待定开局 | 仅 `Asia/Tokyo`，无真实日期、星期或偏移 | `2026-12-21T00:30:00+09:00` 星期一 | Variables 得到 JPY 精度 0。正式提交后现金 9,700 日元 |
| 11 小时后抵达洛杉矶 | 东京星期一 00:30 | `2026-12-20T18:30:00-08:00` 星期日 | 窗口从东京到洛杉矶，相隔 39,600 秒。正式地点与时区同步切换，开局城市及余额不变 |
| 当地再等六小时 | 洛杉矶星期日 18:30，预检目标为星期一 | `2026-12-21T00:30:00-08:00` 星期一 | 继续使用 `America/Los_Angeles`，日期跨日，余额仍为 JPY |

两次主机时区分别取 `America/Chicago` 和 `Pacific/Auckland`。逐次比对协议、阶段、时钟、时区、星期、偏移、地点、窗口和开局城市，65 项请求投影一致。请求标识和长度不要求跨运行相等。可用下列命令在临时目录记录合成样本。

```sh
TZ=America/Chicago GLOBAL_TIME_CAPTURE=/tmp/time-chicago.json.gz npx vitest run --maxWorkers=1 src/tests/global-time-wire.test.ts
TZ=Pacific/Auckland GLOBAL_TIME_CAPTURE=/tmp/time-auckland.json.gz npx vitest run --maxWorkers=1 src/tests/global-time-wire.test.ts
```

## 文学预设与资源核对

浏览器专项沿用原世界书用例，另设七个独立跨区用例。覆盖 `peinture-1118`、`peinture-1124`、`peinture-1203`、`meowssiah`、`meowssiah-219`、`huluhulu-120` 和 `creation-corridor-086`。每套预设分别组装五种协议与两版官方双本，单端每轮共 70 个 Story 请求。保留重庆开局，V2.0 样本当前在洛杉矶，取星期日 23:40 和 −08:00。V3.0 样本当前在加德满都，取星期五 00:15 和 +05:45。核对脚本初始化、两本各一次且顺序不变、玩家条目一次、场景唯一且当地日期与地点匹配。传输替身在拿到请求体后返回 401，据此验证单次发送边界，不据此评价正文生成质量。

```sh
npx playwright test e2e/global-worldbook-literary.spec.ts --grep '跨区后五协议' --repeat-each=5 --retries=0
```

资源复查以 manifest 127 项为底册，排除主世界书和不启用项后逐项读取 114 个提示词模块。修改的资源在 `prompts/sources.lock.json` 的 `globalizationLocalTime` 节点记录基准提交、用途和最新摘要，保留旧来源。使用 `npm run prompts:refresh` 更新元数据，并以 `node scripts/measure-variable-prompts.mjs` 检查三阶段专属预算。专属字符数与完整协议请求字节数是两种口径，阶段长度差异警告应随预算结果保留。
