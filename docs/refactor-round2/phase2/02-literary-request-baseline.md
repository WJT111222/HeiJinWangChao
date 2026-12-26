# 第二轮重构 · 第二阶段 2/8 · 七套文学预设完整出站请求基线

Refs #371

## 复核入口

- 采集自 [#471 合并后的 main](https://github.com/WJT111222/HeiJinWangChao/commit/1f13381319db8a97a2e0e89ca9eb1fb7d9254a80)，完整 SHA 为 `1f13381319db8a97a2e0e89ca9eb1fb7d9254a80`。应用仍为 V1.5.0。提交本身的 SHA、最新远程核对和 GitHub 检查链接附在本 PR 的验收记录中，档案里的 `source` 始终指向生产代码采集基准。
- [逐次 POST 索引](literary-index.tsv)含 1,182 行请求。按档案、场景、序号定位。第 1 次从 1 开始，字节偏移从 0 开始。[档案清单](literary-archives.tsv)逐文件列出来源、样本数、请求数、压缩前后大小及完整 SHA-256。[自然运行逐项对照](literary-natural.tsv)列出相同项、首差异字节和所有变化字段。路径均相对 `src/tests/fixtures/`。
- [第一阶段文学审计](../phase1/06-literary-compatibility.md)的源文件和运行包分别核对。[#469](https://github.com/WJT111222/HeiJinWangChao/pull/469) 的助手故障诊断与恢复已在主线，未改变本次主线文学预设、AI 发送实现、提示词或依赖。[#471](01-native-request-baseline.md) 新增的 231 份原生请求继续在原入口执行。
- 两份独立检出的生产文件与基准逐文件一致。先在主线副本安装同锁依赖和新增夹具，`git diff --exit-code HEAD` 核对跟踪文件，再将两个新输出目录一一比较。正式文件仅从主线第一轮目录复制。开发副本加载自己的生产模块，桌面、手机分别新建环境，现场重新采集对照。

|组别|场景数|模型 POST|原始请求合计 B|档案 JSON B|Brotli B|
|---|---:|---:|---:|---:|---:|
|固定输入 Story|360|360|34,782,936|145,542,223|567,747|
|自然输入 Story 两轮|720|720|69,634,723|291,151,652|1,976,074|
|扩展与多请求|64|81|7,635,233|27,349,944|786,460|
|游戏 UI|4|21|2,321,012|2,565,025|344,138|
|合计|1,148|1,182|114,373,904|466,608,844|3,674,419|

38 个独立分片中最大解压 JSON 为 23,388,025 B。按分片读取。档案包含逻辑消息和阶段元数据等冗余证据，同一请求不会因为被多处记录而计为多次调用。基础矩阵的 360 个组合全部可以发送，包括文学预设 280 组和原生对照 80 组。每种路径含探索、冒险 × 开局、普通 × V2、V3 × 五协议。默认写作和采样偏好均保留。合成渠道用模型名 `story`，接收模拟 HTTP 401 后终止。基础组只验证实际发送到传输层的内容。独立的成功及恢复用例另验交付和结算。

## 注册表与实际加载

通过 `src/presets/registrations.ts` 注册的 `read`、`captureAssistantPreferences`、`resolveStoryPreset` 和宿主状态确认当前选择。下表为原文件与加载后运行包的 SHA-256 前十位，完整值见[第一阶段清单](../phase1/evidence/literary-packages.csv)及运行档 `registration.resource`。全部七套源文件与运行包均与第一阶段相符。1203、呼噜和回廊加载时已有宿主适配，两个摘要不同。小猫 2.1.7 的内部版本沿用其正式定义。

|写作方式|ID|实际版本|源文件|源 / 运行|
|---|---|---|---|---|
|我即浪潮 1118 peinture|`peinture-1118`|`heijin.1`|[resources/peinture-1118.json](../../../src/presets/resources/peinture-1118.json)|`f9b459222b` / `f9b459222b`|
|我即浪潮 1124 anime|`peinture-1124`|`heijin.1`|[resources/peinture-1124.json](../../../src/presets/resources/peinture-1124.json)|`5b7793455b` / `5b7793455b`|
|我即浪潮 1203 Éclaircissement|`peinture-1203`|`1203-heijin.1`|[resources/peinture-1203.json](../../../src/presets/resources/peinture-1203.json)|`b57d21fd1d` / `b8b1c8fc65`|
|小猫之神 2.1.7|`meowssiah`|`3.0-Preview-01.301-694da4858898712482670b68d220ccedcdd8d748203c355af381b068d44b0d16`|[meowssiah/literature.json](../../../src/presets/meowssiah/literature.json)|`6426bb3fd7` / `6426bb3fd7`|
|小猫之神 2.1.9-3|`meowssiah-219`|`2.1.9-3-3e81c4a4cab3420b01dbb04cc8349b282ec3cfee68bef8693a78018f5c5d422e`|[meowssiah219/literature.json](../../../src/presets/meowssiah219/literature.json)|`d9809db5da` / `d9809db5da`|
|呼噜呼噜 v1.2.0|`huluhulu-120`|`1.2.0-heijin.1`|[huluhulu/v1.2.0.json](../../../src/presets/huluhulu/v1.2.0.json)|`74432068d5` / `8d3cf28894`|
|创世回廊 v0.86-2|`creation-corridor-086`|`0.86-2-heijin.1`|[corridor/v0.86-2.json](../../../src/presets/corridor/v0.86-2.json)|`fd592165a0` / `ce9c8ad3b6`|

原生正文以 `native` 标识无文学包的选择。原生防截断实际选中 `heijin-native-story-delivery` 版本 `1`，由 `loadNativeDeliveryScript` 加载。独立控制台脚本状态、有效词条顺序及角色一并保存在各样本。小猫走独立隔离宿主，不要求它发出浪潮的 Tavern 事件。

## 如何读取请求

1. `literaryRequestScenarios.ts` 负责独立浏览器页面和上下文。常规矩阵按预设分片，CLI 每条路径用一页，Playwright 进一步按开局、普通分组。设置专项每例单独建页，写入一次性存储并重载。页面只允许访问本地服务。夹具页调用与 `main.tsx` 相同的 `installTavernFetch` 和 `startAssistant`。完整交互测试另从游戏 UI 启动。
2. `literaryRuntime.ts` 调用 `runStageRequest`。`events` 保存可观察到的宿主事件输入，`generations` 是进入 `AiClient.generate` 的消息、模型与真实模块记录，`calls` 为发出顺序、所属 generation、路径、方法、完整 body、模拟响应、缓存路径、书目及字节位置。消息和工具的最终形态直接读取 `calls[i].body`。多次发送可属于同一次 generate。模型目录 GET 独立记为 `probes.beforeCall`，数值是之前已发的模型 POST 数。基础矩阵每轮另有 112 次探测，扩展 33 次。未记录鉴权头、凭据和 URL 查询串。
3. `literaryRequestBytes.ts` 调用 #471 的 `wireStats` 和 `compareNative`。比较原始 UTF-8 的 Buffer，同时核对请求序列及观测记录。JSON 只用于定位和字段说明。书目匹配可以识别嵌套转义、比对呼噜插入分隔符的文本，位置指向未改写原体。档案及比对保留所有 U+2800、转义、空格和键序。UI 另存原始正文、回包、可用的检查器记录、候选和提交证据。UI 行在索引中以 `UI` 标记，可直接按序号导出。
4. 失败报告包含组合、版本、第几次请求、字段路径、工具、首差异字节、字节和码点数量变化及附近片段。结构同值但编码不同也会报 `serialization`。新增 20 个反向用例分别修改汉字、标点、空格、换行、U+2800、角色、消息顺序、宏结果、历史、书目位置、条目、工具说明嵌套文字、参数、选择方式、采样、缓存、等价 JSON 转义，另外增加一次请求、删除一次工具往返、调换两轮发送。只改内存副本。

### 五协议实发结构

|协议|最终形态与重点|
|---|---|
|OpenAI|`messages` 与按需出现的 `tools[].function`、`tool_choice`，保留参数字串与 `tool_call_id`|
|DeepSeek|同属消息式，独立比较其序列化、采样和连续工具交互中的 `reasoning_content`|
|Anthropic|`system`、分块 `messages`、工具 `input_schema` 与 `tool_choice.type`，按实际块记录 `cache_control`|
|Gemini|`systemInstruction`、`contents[].parts`、`generationConfig`、`functionDeclarations`、`functionCallingConfig` 及函数返回|
|Vertex AI|独立项目路径和 Gemini 兼容块，独立记录函数历史及回传的 `thoughtSignature`。使用合成项目 ID|

下面取探索普通 V3 的 OpenAI 样本。位置是最终 HTTP JSON 路径，数字从 0 开始。其他组合按索引查询。两本官方书在每份基础请求中各命中一次。

|写作路径|OpenAI 原体 B|进入客户端的逻辑消息数|官方书落位|默认工具与选择|
|---|---:|---:|---|---|
|1118|101,968|29|`tools.0.function.description`|参考、正文工具，auto|
|1124|113,350|29|`messages.20.content`|同名两工具，auto，说明内容不同|
|1203|127,626|35|`tools.0.function.description`|同名两工具，auto，保留动态注释|
|小猫 2.1.7|70,979|36|`messages.20.content`|`soliumbra_reply`，auto|
|小猫 2.1.9-3|75,694|47|`messages.4.content` 工具结果|`soliumbra_reply`、`context`，required|
|呼噜|71,872|47|`messages.37.content`|无工具声明|
|回廊|107,334|42|`messages.25.content`|默认无工具声明|
|原生正文|102,003|28|`messages.1.content`|无工具声明|
|原生防截断|104,977|31|`messages.1.content`|`wave_context_reference`、`actual_content`，auto|

小猫 2.1.9-3 在 DeepSeek 也使用 required，Anthropic 使用 any，Gemini 与 Vertex 使用 ANY。Anthropic 的原生两路径每份两处缓存标记，小猫 2.1.9-3 为零，其余每份一处。未补写不存在的标记。

## 自然随机与确定性

自然运行使用浏览器实际时间、Math.random、UUID 和 Web Crypto。两轮实测 320 组相同、40 组不同，变化都在 1203。数量由逐条比较得出，测试不把 320 当预期常数。观察到消息正文、system 和 contents 对应字段、参考工具说明、温度及 top-p 改变。以 `peinture-1203_exploration_regular_v2_openai` 为例，首个差异在 byte 62，开头注释不同。

|运行|请求字节|温度|top-p|
|---|---:|---:|---:|
|自然 1|129,485|0.9989|0.9985|
|自然 2|129,477|0.9991|1|
|受控|128,448|1.0007|0.9987|

现有 `wave1203/compat.ts` 保留原脚本 `waveShieldRandom` 和注释、采样处理。默认 deep 分支持续开启。固定输入用 `2026-10-18T00:00:00Z`、`Asia/Shanghai`、`zh-CN`，由 Playwright 在页面及 frame 初始化时安装同一确定性序列。主页面及存活的 Tavern 脚本在每个独立场景前重置，短生命周期隔离页按创建时注入。LCG 初始值 17，依次驱动 Math.random、UUID 和 getRandomValues。另取 0、1、4294967295，实测得到 129,482、129,201、128,435 B 三个不同的 V3 请求。没有移除注释或过滤任何动态字段。受控两轮相同，未观察到仍无法解释的请求差异。自然运行无法穷举随机空间。

## 64 个扩展场景与四条 UI 场景

|档案|场景 / POST|选择依据与验证结果|
|---|---:|---|
|`menus`|17 / 17|1118 自定义文风、1234 至 1678 字及输出偏好。1124 自定义顺序和消息，当前导入与原布局一致，缺布局旧版及版本不匹配均保留选项、未写入新布局。1203 独立测试标准与关闭两组玩家显式选择，后一组 Gemini 保留 0.73 和 0.84，均不参与默认矩阵替代。|
|`edits`|8 / 8|以小猫 2.1.7 对照同值保存、局部改写、清空、移序、复位和游戏提示词覆盖，并联动冒险、纯爱。原文与复位均与默认逐字节相等。局部改写在实发中从 1000 变为 1456，纯爱样本包含沈知微。|
|`books`|7 / 7|每套各测一次。第一官方槽局部覆盖，第二槽换成玩家主书，另启用普通书。主书常驻、主书关键词、普通书常驻、普通书关键词各一次，停用项和被替换的第二官书均零次。|
|`history`|7 / 7|24 轮合成历史、16 轮参考窗口、短中长三层记忆。七套均有 16 个历史行动，六套各有第 8 至 23 页正文、24 个摘要标记，回廊保留第 19 至 23 页正文，较早 11 页进入摘要，总计 35 个标记。|
|`contexts`|9 / 9|势力模板、自定义江岸笔记、家庭成员、V16 迁移档、跨时区、冒险蓝图、三种补充种子。洛杉矶样本执行实际地点与时钟命令后显示 2026-12-20 10:00。旧档续写存储中途正文和 V2 覆盖，改变实时书目与覆盖后重读草稿，仍带此前的码头档案和蓝色钥匙。|
|`replies`|15 / 29|七套成功交付，另测 1203 跨回合、原生 EOF、小猫新版取消、缓存及五协议各两次 context。|
|`handoff`|1 / 4|通过 TurnCoordinator 在 V3 冒险开局使用 1118。Story 不提前看到城市原稿，Entities 接收原稿与规模并生成规划，Variables 和 World 接收规划及 structural、effective 依据，落库为第一回合。|
|`literary-ui/stream-switch`|1 / 8|1118 两段工具参数 SSE，提交后更换 1124 和世界书覆盖，下一回合 JSON 含上轮正文与新覆盖。两回合各四次、各一次提交。|
|`literary-ui/continue`|1 / 5|1118 返回 length，首段只写断点。改变世界书后刷新，续写沿用原覆盖和原文，随后执行其余三阶段。提交一次，状态摘要与正常首回合相同。|
|`literary-ui/regenerate`|1 / 5|首段中断后切到 1124 并更新世界书覆盖，刷新后显式重新生成并使用新覆盖。点击继续实体阶段，完成后续三阶段，只提交一次。|
|`literary-ui/hulu-heal`|1 / 3|空回复 → 诊断副请求 → 自愈重发。切到 V3 后仍用冻结的 V2，第一与第三份请求相同。止于开局正文候选，未声称该样本已提交回合。|

- 小猫两个版本分别执行独立宿主。2.1.7 另有角色、人称、篇幅、附注、留言与场外纸条样本。2.1.9-3 的旧菜单与当前配置实发一致，历史材料进入工具上下文，观察到 `call_init_context_00` 和 `call_sync_final`。跨回合实读 `catgod_oracle` 缓存，第二次请求含首轮真实交付的合成正文和历史行动。五协议逐次归档首发、第一次工具结果回传、第二次结果回传和每次模拟回复。主动取消样本只进行一次 context 即停，显式重新发起后两次完成，合计三次。
- 1203 另有两次独立的成功回合，第二次含前一回合正文。呼噜单独验证人称、分段、篇幅、两个历史深度与特殊空白。回廊默认系统槽关闭、行动槽 0 开启，另用系统槽 1、行动槽 2 和传输菜单。OpenAI、DeepSeek 可指定 `output_everything_here`，Anthropic 实发 auto，Gemini AUTO，Vertex ANY。各路径按实际输出断言。
- 玩家主书常驻与普通条目落位分别为 1118 的 messages 18/19、1124 的 23/24、1203 的 24/25、小猫旧版的 34/35、新版的 4/4、呼噜的 39/40、回廊的 39/40。新版小猫两类都在同一工具结果。具体字段和偏移按索引复核。
- 原生 EOF 用完整 Story 内容、无 `[DONE]` 和 finish_reason 的 SSE，既有恢复一次交付。实际 socket 异常另由旧浏览器专项验证。多轮成功、取消和上下文测试止于阶段结果。UI 以本机 HTTP 服务器或 Playwright 路由接收请求，监听合成库已完成的写事务。正常回合的七行候选轨迹来自一次 Story 和后三阶段各一次规划、一次候选。每回合只新增一笔交易回执和一个 revision。刷新后比较完整存档、草稿和回执。不同布局分配的本地租约 ID 数量可不同，UI 自愈测试在各自页面核对真实租约是否延续，原始 HTTP 逐字节保留。

## 复跑与导出

Node 24、锁文件、Playwright 自带 Chromium 或设 `CHROMIUM_PATH` 指向现有可执行文件。本次本机使用 Node 24.19.0、npm 11.9.0、Linux Chromium 154.0.8037.57 和 Pixel 7 模拟。浏览器测试由现有 Playwright 入口发现，不在 `@core` 新增耗时作业。只在开发副本复跑即可，不必写入基准。

```bash
npm ci
npm run test -- src/tests/literary-request-baseline.test.ts src/tests/literary-request-differences.test.ts
npm run test:e2e -- e2e/literary-request-baseline.spec.ts --retries=0 --forbid-only
npm run test:e2e -- e2e/literary-request-baseline.spec.ts --grep @literary-key --repeat-each=5 --retries=0
npm run test:e2e -- e2e/literary-turn-baseline.spec.ts e2e/literary-hulu-baseline.spec.ts --repeat-each=5 --workers=1 --retries=0
```

独立采集时，在每份独立副本运行同一套新夹具。正式基准只用指定主线，先核实 `git rev-parse HEAD` 和 `git diff --exit-code HEAD`，只把本 PR 新增采集器和夹具复制到未跟踪路径。检查 `git status --short` 排除其他改动。目录须为系统临时目录下此前不存在的路径。下面的命令创建新文件，不支持更新已有档案。每次执行重新建立 Vite、浏览器和存储。若本机端口 5176 占用，可设置 `LITERARY_PORT`。可在目录参数后增加用于筛选样本名的正则参数，筛选结果仅用于诊断。

```bash
d=$(mktemp -d)
for pass in 1 2
do
  node scripts/capture-literary-requests.mjs matrix "$d/matrix-$pass"
  node scripts/capture-literary-requests.mjs extensions "$d/extensions-$pass"
  node scripts/capture-literary-requests.mjs natural "$d/natural-$pass"
  LITERARY_UI_CAPTURE=1 npm run test:e2e -- e2e/literary-turn-baseline.spec.ts e2e/literary-hulu-baseline.spec.ts --workers=1 --retries=0 --output="$d/ui-$pass"
done
node scripts/pack-literary-ui.mjs "$d/ui" "$d/ui-1" "$d/ui-2"
for part in matrix extensions
do
  for path in "$d/$part-1/"*.json.br
  do
    node scripts/inspect-literary-requests.mjs diff "$path" "$d/$part-2/${path##*/}" || exit 1
  done
done
```

`LITERARY_UI_CAPTURE=1` 仅用于采集未持有正式档案的主线。平时运行去掉此变量，UI 同时产生 Playwright 候选并读取正式基线。`pack-literary-ui.mjs` 要求两轮双端完整一致。自然运行不能套用“全部相同”的判断。以下例子直接读已提交档案，导出不追加换行。

```bash
d=$(mktemp -d)
p=src/tests/fixtures/literary-requests
node scripts/inspect-literary-requests.mjs unpack "$p/replies.json.br" > "$d/replies.json"
node scripts/inspect-literary-requests.mjs body "$p/replies.json.br" reply-219-context-openai 3 > "$d/post.json"
node scripts/inspect-literary-requests.mjs index > "$d/index.tsv"
node scripts/inspect-literary-requests.mjs sizes > "$d/archives.tsv"
node scripts/inspect-literary-requests.mjs natural > "$d/natural.tsv"
cmp "$d/index.tsv" docs/refactor-round2/phase2/literary-index.tsv
cmp "$d/archives.tsv" docs/refactor-round2/phase2/literary-archives.tsv
cmp "$d/natural.tsv" docs/refactor-round2/phase2/literary-natural.tsv
```

## 新增文件与证据边界

|目录|文件与职责|
|---|---|
|`src/tests/fixtures/`|`literaryRequestScenarios.ts` 组合、设置、页面隔离与确定性序列。`literaryRuntime.ts` 浏览器入口、事件、真实客户端和 Mock 边界。`literaryRequestBytes.ts` 档案读取、书目定位、原体与顺序比较。|
|同上|`literaryContexts.ts` 书库、历史、到达、模板与冻结草稿。`literaryOptions.ts` 设置、编辑及出站断言。`literaryReplies.ts` 成功回包、分片、工具往返、取消、缓存及城市交接。`literaryUi.ts` 游戏交互证据与原始请求比对。|
|同上|`literary-requests/` 下 34 份请求档案，`literary-ui/` 下四份交互档案，完整文件名逐一见[清单](literary-archives.tsv)。|
|`src/tests/`|`literary-request-baseline.test.ts` 静态完整性和档案内行为核对。`literary-request-differences.test.ts` 20 类反向测试。|
|`e2e/`|`literary-request-baseline.spec.ts` 实际生产模块重新组装与实发比对。`literary-turn-baseline.spec.ts` 实际游戏两回合、续写及重生成。`literary-hulu-baseline.spec.ts` 自愈重发与冻结证据。|
|`scripts/`|`capture-literary-requests.mjs` 采集到新目录。`pack-literary-ui.mjs` 双端独立比对后打包。`inspect-literary-requests.mjs` 查看、导出和定位差异。|
|本目录|本报告、`literary-index.tsv`、`literary-archives.tsv` 和 `literary-natural.tsv`。|

## 首次试跑和处理

- 脚本原型被 Vite SSR 改写了页面内的动态导入。改成浏览器直接求值的 ESM 表达式。早期同时改动夹具触发开发热更新，另一次复位时访问了上次请求已销毁的沙箱。改用隔离服务器、创建时注入和仅复位持久脚本。正式两轮重新从空目录开始，未从失败样本拼装预期。
- 设置探针最初在首页启动后才写配置，触发刷新提示。现在真实启动前预置并重载。早期探针还把 GET 模型列表误作 POST，已记录为独立探测。呼噜用无行动的空白开局时没有得到目标诊断副请求，已改用带玩家行动的场景。实际三次调用均保存。
- 主线 1118 关闭正文工具仍可能保留参考工具，续写时则无工具。显式重生成后需点击继续生成实体。界面调试初期曾错误预期工具和自动推进，另有端口占用及并发冷启动造成的 30 秒超时。按实际阶段操作，使用独立缓存、回环 HTTP 与单 worker，不改变任何测试时限。初期诊断和失败 trace 保留在临时测试结果目录，不作为正式基线。
- 跨区初样本的草稿 revision 与初始状态不符，按合成存档实际 revision 创建草稿。原生 EOF 最初回复短于默认 1000 字，按既有恢复测试提供足够的合成正文，未修改生产长度要求。首次 TypeScript 指出事件联合签名的参数个数，改为解构原参数元组。打包脚本首次 ESLint 缺少 Node console 导入，首次 Playwright 发现测试时缺少 JSON 模块导入属性，均仅修正新增工具。

## 实测与成本

主线和开发版使用同一采集逻辑。主线的浏览器控制进程从开发副本读取新测试，游戏页面由指向主线根目录的独立 Vite 服务提供。CLI 在主线副本直接加载新增夹具。桌面、手机两端的独立开发回放分别重新组装 360 + 64 个场景，各比对 441 次 HTTP POST，并核对实际生成和执行顺序。每份 UI 预期由两个独立结果目录下四份双端证据逐字节一致后写出。另在临时副本改动手机首个 POST，打包器在第 99,438 字节拒绝差异。添加 JSON 导入属性后，CLI 重采城市交接分片仍与主线档案相同。

|主线采集|首轮 / 次轮秒数|首轮 / 次轮峰值 KiB|
|---|---:|---:|
|固定输入 360|76.272 / 76.326|657668 / 663540|
|自然输入 360|75.747 / 83.056|680064 / 677576|
|六组扩展 63|176.632 / 215.209|601044 / 602916|
|开局交接 1|6.156 / 7.086|542212 / 520716|
|双端交互各 4|118.196 / 121.644|485804 / 419848|

前四行是采集器从启动浏览器后至写出最后一片的时间及 Linux Node 进程 `process.resourceUsage().maxRSS`。最后一行是 Playwright 命令墙钟时间与 Linux `RUSAGE_CHILDREN.ru_maxrss`。峰值未将全部浏览器子进程物理内存相加，不能当成整机峰值。基础采集不在应用运行时执行。Vitest 默认发现新增的 44 项静态检查与 20 项差异测试，单独运行 64/64，单 worker 的 Vitest 用时 11.37 秒。浏览器现场组两端共 164/164，用时 349.422 秒。真实游戏 UI 四场景各端连续五轮 40/40，用时 598.283 秒。无自动重试。

`npm run prompts:check` 六文件 141 项通过，`npm run prompts:budget` 通过。30 文件定向 Vitest 717/717，含上述 64 项，覆盖原生请求、冒险、纯爱、书目、历史、五协议、缓存、续写、重试与协调器。`npm run check` 用时 407.196 秒，438 文件 9,514 项通过，含 ESLint、命令目录、类型检查及生产构建。构建目录未发现新增档案或测试夹具特征文本。词条局改、复位、1118 流式工具、小猫新版多轮工具和书目覆盖在两端连续五轮 50/50，零重试，用时 87.357 秒。PR 验收记录另列原有专项、核心关卡和 GitHub 结果，分组有交集，不将通过数相加。四类证据分别是存量档案检查、真实组装的重采、游戏页面操作和有事务回执的正式提交。所有上游模型均为 Mock，未访问玩家渠道或真实供应商。

### 既有基线及边界

与主线比对了 `src/tests/fixtures` 原有 12 份基线的 SHA-256，均一致。可用以下命令在基准和本分支分别计算。原有的 72 份请求与 6 组前缀、新增于 #471 的 229 份多阶段原生样本和 2 份防截断请求仍由原测试读取。

```bash
git ls-files 'src/tests/fixtures/*baseline.json' 'src/tests/fixtures/*baseline.json.br' | xargs sha256sum
git diff --name-status 1f13381319db8a97a2e0e89ca9eb1fb7d9254a80...HEAD
```

|原有文件|SHA-256|
|---|---|
|`prompt-request-baseline.json.br`|`cbc0ea428f3553b11050bce51a64c2eff43d9be1ede0ece3fc58f895120bc2e0`|
|`native-request-baseline.json.br`|`0bb602d5fbe5eb723f8284011c947a25f9bad2e783c925e9d1a8e3203d10b3bb`|
|`native-delivery-baseline.json.br`|`baf2fa818c23e3e0f0a8533bf93d0f9cbc667a722769c5807c56d41e49bba413`|

- 只加入测试、工具、合成档案和说明。未改生产代码、预设资源、世界书、提示词、存档、模型策略、依赖、CI 或版本。没有新增面向玩家的请求、检查或操作步骤。
- 默认组合全覆盖。玩家自定义内容、历史和异常恢复按宿主支持情况抽样。未全排列菜单、未测试真实付费鉴权、供应商限流、物理真机或真实模型遵循程度。传输边界的请求证据不包含浏览器或中转追加的请求头、压缩帧与 TLS 数据。
- 1124 的旧布局恢复、1118 的参考工具、主动重生成时使用当前配置、呼噜的独立副请求和回廊的早期历史摘要均为本次主线观察值。不能把它们推广为其他宿主的承诺。未为这些差异改产品。若要变更上述行为，需要负责人单独确认。
- 本机 Playwright 官方 WebKit 下载返回 HTTP 403，常规与提升权限后均失败。WebKit 以仓库已有 iPhone 定向用例的独立结果为准，不把 Chromium 手机模拟或其它 WebKit 用例计为整个 360 组合在 Safari 通过。

## PR 3 至 PR 8 的复核要求

1. 从本 PR 的主线来源和现有档案开始。先跑 `npm run prompts:check`、`npm run prompts:budget` 和 `npm run check`，再跑上方两组新增浏览器入口、关键场景五轮和 `npm run test:e2e:core`。原有直接相关的浏览器组可这样单独执行。

```bash
npm run test:e2e -- e2e/{native-request-baseline,native-delivery-baseline,native-story-pacing,global-worldbook-literary,literary-entries,story-literary-ownership,story-stream-recovery,deepseek-script-tools,registered-preset,story-continuation-transport}.spec.ts --retries=0 --forbid-only
```

2. PR 3 的命令目录文案会进入多个阶段。重点核对原生全阶段、冒险开局的城市交接，以及文学 UI 中正文成功后的 Entities、Variables、World 原始 body 和顺序。对变化报告首差异字节、模块、角色、工具路径和前后片段。不要用开发侧新输出刷新预期。
3. PR 4 至 PR 8 同样保留两套原生对照及七套文学基线。按改动复跑自然双采和 1203 多种子、词条覆盖与复位、V2/V3、历史冻结、纯爱联动、真实工具往返、续写与 UI 结算。自然差异逐字段确认，任何无法解释的实际请求变化需单独报告。
