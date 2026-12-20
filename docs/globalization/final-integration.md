# 国际创角的请求核查与智能助手合流清单

## 分支快照

| 远端分支 | 本次只读核对的提交 | 结果 |
| --- | --- | --- |
| `main` | [a4ab99fa33a904587c5493ea39c051164453a56e](https://github.com/WJT111222/HeiJinWangChao/commit/a4ab99fa33a904587c5493ea39c051164453a56e) | 与三期报告相同，也是两条集成线的共同祖先 |
| `integration/globalization` | [e28745f01d85c9f8c9539372286df3497bc251fa](https://github.com/WJT111222/HeiJinWangChao/commit/e28745f01d85c9f8c9539372286df3497bc251fa) | 第四阶段基准，已包含主线全部提交，主线独有提交为 0，无须同步 |
| `integration/ai-assistant` | [0cd1b80a1dbdc9d5aa99184a2b70731522e7671f](https://github.com/WJT111222/HeiJinWangChao/commit/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f) | 较[三期清单](time-assistant.md)多了 [#452 自定义助手](https://github.com/WJT111222/HeiJinWangChao/pull/452)，需要额外核对助手身份与会话归属 |

本次只读取助手源码和差异，未检出、合并或运行助手。以下合流建议均留待两线开发完毕后，用当时的实际提交做独立联合验收。

## 需要人工处理的文件

对三期基准用 `git merge-tree --trivial-merge` 预演，出现两处产品代码冲突。再以共同祖先为基底，将四期工作树和助手分支共同修改的文件逐一用 `git merge-file -p --diff3` 送到标准输出。四期候选共有 22 个共同修改的文件。11 个存在文本冲突，其中 3 个为业务界面与生成逻辑，2 个为开发和验收配置，6 个为浏览器测试。预演未写入仓库对象、索引、分支或工作树，没有替任一侧选择冲突版本。

| 路径 | 差异和建议处理 |
| --- | --- |
| `src/ui/game/useStoryGeneration.ts` | 保留 `generate` 的第二参数 `openingTime / worldview / presetRetry` 和助手第三参数 `receipt?: GenerationReceipt`。自动自愈要恢复失败时的来源。明确重写才重新捕获。分别核对取消信号、失败、草稿和正式提交的回执。 |
| `src/ui/home/MobileHomeScreen.tsx` | 保留助手的标题换行、`AssistantEntry` 及打开回调，同时保留长地名的 `longDestination` 分支与无障碍完整名称。复验 320px、两种主题、存档切换和长地名车票。 |
| `src/ui/home/HomeScreen.tsx` | 合并桌面首页 `onOpenAssistant` 与 `AssistantEntry`，保留 `CoverSkyline` 按需绘制、渐隐和减少动态效果。分别检查首页和存档馆来回切换。 |
| `vite.config.ts` | 同时保留 `assistantKnowledge`、开发期 `externalDevMaps` 及预热入口。核对助手虚拟模块、知识构建、调试映射与热更新，生产不加载开发插件。 |
| `.github/workflows/interface-webkit.yml` | 保留 `assistant_only` 和 `globalization` 两个可选输入，分别验证助手单跑、公共 WebKit 和双端五轮矩阵。保留两套产物和失败日志。 |
| `e2e/helpers/actionRecovery.ts`、`e2e/action-recovery.spec.ts` | 两线均区分完整正文后 EOF 和半段断流。统一夹具和断点原文，保留完整正文仅结算一次、上次行动、请求归属、刷新不重发及半段可恢复的断言。WebKit 初始化脚本中的动态导入须依据当前页面地址解析。 |
| `e2e/city-night.spec.ts`、`e2e/pc-reading-layout.spec.ts` | 助手侧按阅读区单独留白计算。四期已修正输入区对齐。按[布局复核](final-legacy.md)保留两区同宽、导航间距、贴图边界及粗指针尺寸，补入助手按钮、侧栏可见性与焦点顺序断言。 |
| `e2e/story-runtime.spec.ts`、`e2e/story-stream-reading.spec.ts` | 两线都替换了旧跟随按钮。只保留一套按滚动信号释放 SSE 帧的夹具。合并滚轮、键盘、触摸及「回到底部」操作，核对暂停、恢复、下一帧继续跟随和正文原文。 |

`src/ui/game/city-night.css` 也在两边改动。桌面当前位置和手机入口的空间分配与助手入口不在同一段，自动合并文本后仍需验证较窄桌面、长地名和粗指针下的可读性。

可在四期提交后从仓库根目录复核冲突文件。命令读取本地已有的助手提交，最后一行只列文本冲突。若任一分支更新，应重新核对共同祖先、改名、增删和同路径差异。

```sh
assistant=0cd1b80a1dbdc9d5aa99184a2b70731522e7671f
base=$(git merge-base HEAD "$assistant")
git rev-list --left-right --count origin/main...HEAD
git diff --name-status "$base" "$assistant"
git merge-tree --trivial-merge "$base" HEAD "$assistant" | awk '$1=="our" {file=$4} /^\+<<<<<<< / {print file}' | sort -u
```

## 即使没有文本冲突也需要复验的行为

| 入口 | 现状和联合验收重点 |
| --- | --- |
| 创角和首页 | 助手的 [App.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f/src/app/App.tsx) 在 `#create` 下关闭首页助手。首页作用域为空，不能借用最近玩过的存档。检查打开、关闭、取消、更换档案、从双入口恢复以及返回首页时的会话隔离。搜索、切换和确认城市不触发 AI。首次开局草稿写入失败后重试，应比对实际存档绑定和创角显示的版本，二者不一致时只读入存档并提醒玩家。 |
| 城市和地点 | `cityDraft`、未确认的手填字段及 `clockMode` 只在创角表单使用。已建档后，`save_query`、`save_find` 要区分 `openingCityId`、`openingCityProfile.geography`、`protagonist.locationId` 和对应地点树。用同名目录城市与 UUID 手填地点、东京抵达纽约、旧国内档和途中场景核对。开局背景与当前所在地可不同。 |
| 世界书及冻结来源 | [worldbookTools.ts](https://github.com/WJT111222/HeiJinWangChao/blob/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f/src/assistant/worldbookTools.ts) 的 `officialIds` 只列 V2 两个槽位键。合流后分别说明首页书架、`readOfficialEdition(saveId, instance)` 及 `officialResources` 选出的本档原文、玩家覆盖和已冻结的 Story 来源。[workflowBasis.ts](https://github.com/WJT111222/HeiJinWangChao/blob/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f/src/assistant/workflowBasis.ts) 未单独读取本档版本。复核切版、玩家书替换、关闭一槽、跨标签、续写、重试与遗失快照。查询用 `WorldbookLibrary.openExisting`，不初始化或升级书库。 |
| 日期、旅行及校时 | [recall.ts](https://github.com/WJT111222/HeiJinWangChao/blob/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f/src/assistant/story/recall.ts) 的纯日期过滤仍拼接固定 `+08:00`。按用户指定地区或发生地日历区分当地日期和带偏移时刻，覆盖旧 Z、跨年、重复小时和 23/25 小时日。保留旧已定草稿的东八区语义。手工校时复用 `editableViewPath` 和 `preparePlayerVariableSave`，检查待定、错偏移及原有时间规则。时区、章节和地点的受管字段不能由上层覆盖绕开权限。跨区抵达在正式提交后共同确认地点、时区与时间。 |
| 余额及凭据 | [moneyScope.ts](https://github.com/WJT111222/HeiJinWangChao/blob/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f/src/assistant/moneyScope.ts) 的 `currencyIn` 在缺少明确币种时存在 CNY 回退。核对国际档空余额、同符号、多账户和指定路径的委托，不能把查询或含混币种解释为同意修改人民币账户。按本档定义显示 JPY、KWD 和自定义精度，区分未建、未知、零。核对授权修订前后原币、整数最小单位、操作回执及撤回，旅行不自动兑换。 |
| 生成及诊断 | 在 `GameScreen`、`runtime`、`clockRepair`、`storyStage`、`composer` 和酒馆 `hostState` 复核实际发送内容、冻结快照、`repairOf`、检查器与模型请求数。区分阶段候选、已结算、重放、中止和归属未知。[workflow.ts](https://github.com/WJT111222/HeiJinWangChao/blob/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f/src/assistant/actions/workflow.ts) 的变更摘要主要列回合和阶段，回答地点和余额要重新读取对应实例的正式结果。 |
| 知识生成与工具发现 | 合流时由 [assistantKnowledge.ts](https://github.com/WJT111222/HeiJinWangChao/blob/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f/scripts/assistantKnowledge.ts) 的 Vite 插件重新生成目录及分片。`src/assistant/official.ts` 汇总 `schema.ts`、`definitions.ts` 及各模块 `assistantKnowledge.ts`。自动收录的存档路径和提示词元数据不能代替创角流程说明。补核地域入口、时区纠错、四本资源、币种候选、抵达命令及故障解释。用 `knowledge_search`、`knowledge_read`、`tools_list` 实证构建 ID、来源、失效分片、首页与游戏内的 `available` 和 `declaredOnly`。保持按需加载，避免导入整个城市目录。 |
| 实例归属和权限 | [threads.ts](https://github.com/WJT111222/HeiJinWangChao/blob/0cd1b80a1dbdc9d5aa99184a2b70731522e7671f/src/assistant/threads.ts) 使用 `saveId / createdAt / instance` 和自定义助手 UUID。保留 `session.ts` 的读写前后复核、`saveRepository.ts` 的锁、时间线、撤回依据和取消信号。覆盖默认与自定义助手互换、同名、删除、切档、同 ID 覆盖、跨库恢复、迟到回执。人格设定、历史描述和地名都不授予写入权限，助手会话不进入游戏备份或游戏请求。 |

联合验收还要保留国际界面和助手各自的 WebKit 作业。按组合提交重新运行 `npm run check`、助手单测及双端 `assistant-*.spec.ts`、`playwright.assistant-webkit.config.ts`、国际创角与旅行专项、数据库升级和全量八分片。核对两种情感模式、妊娠、子女、存档与实际出站。当前分支没有运行这些助手测试。

## 本期创角及请求证据

- [创角补全](../../src/ui/creation/useCreationCompletion.ts)按当前入口及明确选择解析版本。国际待定年代不再写「默认现代中国」。城市介绍只带城市名、地区、介绍与书籍资料。手填资料尚不产生 ID。国际人物背景、职业、同行者、系统和天赋可用已确认城市及所属地区区分同名地点。外貌与性格仍使用原有字段。切换同名城市、手填草稿或版本时沿用现有取消机制，归属依据只留在本地。
- 30 个预设职业中，刑警预设的机构名会影响建档。国际预设采用当地警务机构，国内预设和自填履历保留。详见[五协议创角用例](../../src/tests/international-creation-completion.test.ts)。
- [资源清单](../../prompts/manifest.json)全部 127 项原文的 SHA-256 与清单匹配。排除四本总世界书和停用资源后，剩余 114 个提示词模块，包括 9 项创角补全。复核[共享模块](time-prompts.md)内的北京时区、东八区、CNY 和公安机关等用法，均用于示例或列举可用币种。城市补全的「国内」说明省份等地域字段的格式。与基准对比，`prompts/`、`src/prompts/` 和 `src/presets/` 无内容差异。
- [四本原文](worldbook-chapters.md)的 SHA-256 与四期基准逐一相同。[五协议测试](../../src/tests/global-worldbook-wire.test.ts)逐本锁定哈希，核对探索后宫开局、冒险纯爱系统普通回合的四阶段及九类补全。170 份实际序列化请求组成 85 对。每对固定其余输入，只替换两个官方正文后完整字节一致。传输替身收到请求后模拟 401。
- [当地时间测试](../../src/tests/global-time-wire.test.ts)另以五协议成功模拟三回合和一次城市补全，共 65 份。每回合 Story、Entities、Variables、World 各一次。[预算测试](../../src/tests/creation-output-budget.test.ts)检查五协议九类补全的实际输出上限、诊断和失败边界。历史四协议基线重新抓取 24 条记录，含 18 组共 72 份请求和 6 组前缀。压缩文件 SHA-256 为 `a446735e2519a98223b1b10d015d1fbd2579ecfeb8704be1969211bc1770fc36`，与三期合并提交逐字节一致。
- [七套文学预设](../../e2e/global-worldbook-literary.spec.ts)在浏览器脚本执行后核对五协议、两版本、普通和跨区场景。每端每轮 14 例，每例 10 份请求。报告按实际执行结果计数。所有出站核对均为本地模拟，仅验证协议、组装、数量及模拟结算，未访问付费模型。

以下命令将合成请求写入独立临时目录，保留受版本控制的基线。

```bash
out=$(mktemp -d)
sha256sum prompts/worldbooks/heijin/*.md
GLOBAL_TIME_CAPTURE="$out/time.json.gz" GLOBAL_WORLDBOOK_CAPTURE="$out/worldbook.json.gz" npm run test -- --maxWorkers=1 src/tests/{global-worldbook-wire,global-time-wire,international-creation-completion,global-geography-storage,creation-completion,creation-output-budget,custom-talent-completion,prompt-request-baseline}.test.ts
npm run prompts:baseline:capture -- "$out/candidate.json.br"
cmp "$out/candidate.json.br" src/tests/fixtures/prompt-request-baseline.json.br
npx playwright test e2e/global-worldbook-literary.spec.ts --retries=0
```
