# 第二轮重构 · 第二阶段 1/8 · 原生完整请求基线

Refs #371

## 比较对象

基准为 [#470 合并后的 main](https://github.com/WJT111222/HeiJinWangChao/commit/5c408da4584f481e4212388a4a92d9baea9d7c30)（`5c408da4584f481e4212388a4a92d9baea9d7c30`）。开发分支 `refactor/phase2-01-native-request-baseline`。最终提交与远程验收链接见提交此文的 PR 说明。版本保持 1.5.0。

- [#467](https://github.com/WJT111222/HeiJinWangChao/pull/467) 已含开局时钟兼容。[#468](https://github.com/WJT111222/HeiJinWangChao/pull/468) 已合并，涉及配置、凭据、Vertex、快照、错误诊断及阶段恢复。新样本使用合并后的配置校验、独立阶段路由和 Vertex 凭据键。`protocols.ts`、原有请求夹具与提示词在该 PR 未改。
- [#469](https://github.com/WJT111222/HeiJinWangChao/pull/469) 在基准核对时仍开放，助手诊断、恢复与反馈分支未引入。已核对 [第一阶段审计](../phase1/README.md)、[原请求说明](../../prompt-request-baseline.md)、仓库开发规范与 Issue。
- 原 `prompt-request-baseline.json.br` 有 18 组阶段记录 × 4 协议，共 72 份请求，另有 6 组前缀。覆盖 Entities、Variables、World，含原来的头部与请求参数，继续由原测试读取。未执行原捕获器。文件 577,764 B，SHA-256 为 `cbc0ea428f3553b11050bce51a64c2eff43d9be1ede0ece3fc58f895120bc2e0`，Git blob 为 `f351805c2deae6a180158f8b4f9141e57a2cc89a`。
- 新增 231 份完整请求。两个无损 Brotli 档案分开存放，前者在 Vitest 中逐项对照，后者需要浏览器的脚本宿主。两者均从干净主线的生产代码取证，开发侧另采，未用开发产物填充预期。[逐条索引](native-index.tsv) 列出全部场景、大小、摘要与相邻前缀，正文、工具及模块信息在档案内。

|新档案（`src/tests/fixtures/`）|请求数|解压 JSON / B|压缩 / B|压缩文件 SHA-256|
|---|---:|---:|---:|---|
|`native-request-baseline.json.br`|229|58,465,985|204,683|`0bb602d5fbe5eb723f8284011c947a25f9bad2e783c925e9d1a8e3203d10b3bb`|
|`native-delivery-baseline.json.br`|2|229,499|51,386|`baf2fa818c23e3e0f0a8533bf93d0f9cbc667a722769c5807c56d41e49bba413`|

总计 58,695,484 B，压缩后 256,069 B。JSON 包含模块、消息与采集索引，实际 231 份 HTTP body 共 27,358,422 B。摘要仅便于定位和分发校对。

## 样本如何产生

1. Node 24.19.0，npm 11.9.0，两份独立检出均按原锁文件 `npm ci --offline --cache /tmp/hj-opening-cache`。生产文件无差异。主线副本仅拷入测试采集工具和夹具。沿用 `promptRequestClock`、`promptRequestUUID`、`organizationDomainFixture`、`talentAi` 与 `requestFixtureStage`，在临时存储和 fake-indexeddb 中构造存档。没有读入玩家文件或渠道。
2. 生产 `selectVariableDomains`、`projectTurn`、`selectWorldDomains` 计算实际域和理由。各阶段使用对应上游草稿与候选。`runStageRequest` → 生产加载器和组装器 → `AiClient.generate` → 原协议序列化 → 注入的 Mock transport。每个独立样本只接受一次发送，取 `RequestInit.body` 原始字符串，在边界返回合成 401。这里验证出站，不将 401 算作成功生成。完整结算另用成功响应验证。
3. `modules` 取自该次真实检查记录，包含模块 ID、角色、顺序、模板摘要及定制标记。`activation` 列出当前阶段和回合适用的规则、启用状态及原因，`selection` 为选域。`messages` 记录客户端入口的逻辑消息。协议合并、动态上下文、目录、系统消息、工具、采样参数及最终插书以 `body` 为准。如玩家书场景入口 27 条消息，OpenAI 最终 29 条。`books.offsets` 是匹配资源文本在原始请求中的零基 UTF-8 字节位置，数组长度即次数。防截断档案使用最终 OpenAI 消息，`books.message` 为消息下标，`offset` 为 JS 字符串位置，另记次数。
4. 229 份样本的路由信息仅存合成模型名、方法与不带查询串的协议路径。防截断两份记录模型、协议和实际工具请求，不存路由路径。无请求头、真实凭据或真实外发。防截断由真实浏览器脚本启用原生交付，固定合成时钟、UUID 序列及随机源。OpenAI 探索开局 V2 非流式 97,178 B，冒险普通 V3 流式 103,506 B。两者均保留 `wave_context_reference`、`actual_content`、工具选择、完整参数及两本世界书各一次（消息 1、2）。
5. 两份副本分别独立采集两轮。四份 229 条档案逐字节相同，防截断两份副本各由桌面、手机独立采集，四份两条档案也逐字节相同。普通测试只读。`compareNative` 先比较未经 JSON 处理的原始 UTF-8 序列，再核对完整记录。差异报告给出场景、模式、回合、阶段、协议、字段、首个不同字节、变更前后字节数、Unicode 码点数与片段。仅在能定位到原消息且角色和长度唯一匹配时提示候选模块。合并消息或动态数据无法唯一归属时，可结合记录里的模块顺序复核。
6. 反向测试只改内存副本。改一个汉字、原始 JSON 增一个空格、换行改为 CRLF、调换消息、改角色、改温度、删除实际工具参数 `content`、改 Anthropic 缓存标记、删模块消息、移动世界书，这十种变化均触发预期差异。即使解析后 JSON 等价，原始空格也不能通过。

## 真实覆盖与边界

|分组|数量|取样与目的|
|---|---:|---|
|`core`|160|探索 / 冒险 × 开局 / 普通 × V2 / V3 × Story / Entities / Variables / World × OpenAI / DeepSeek / Anthropic / Gemini / Vertex。全部可发送，每格一份。基础使用无组织存档，普通回合有 3 条既往记录。|
|`adjacent`|20|同一探索 V2 条件，已有 4 条记录。与 `core` 中 3 条记录的普通回合配对，覆盖五协议四阶段。保存两端原始内容、公共前缀长度和摘要。|
|`stream`|5|五协议各一条普通原生 Story，和基础非流式成对。Gemini、Vertex 的流式路径为 `:streamGenerateContent`，请求体本身可与非流式相同。|
|`equal`|8|冒险 V2 OpenAI 开局 / 普通 × 四阶段，一次保存 20 个原文覆盖，与无覆盖逐模块配对。|
|`player`|11|逐字相同两类、局部改动、清空、恢复、重排、未知占位、导入导出重载、旧版、纯爱、系统。无覆盖直接用对应基础请求。|
|组织|3|全四类已存组织进入 Entities，候选 business 与 civil 进入 Variables，已存与重复候选混合后 World 去重为三域。|
|关系|5|有伴侣与日记的纯爱四阶段，以及真实家庭夹具的后宫 World。按当前生产行为，纯爱 Variables 不发独立 `PURE_LOVE_CONTEXT`。|
|系统|6|faction、clown、doll 的 Story，checkin、red、custom 的 Variables。保留各自模板与实际激活模块。|
|开局|2|走创角存档与读取绑定。上海 V2（Asia/Shanghai），东京 V3（Asia/Tokyo），验证当地日期。|
|开关|4|仅正文、关人物后取现场、关现场后取场外、关场外后取人物。记录草稿的 skipped 状态，只采启用阶段。仅正文及关场外的目标请求与对应基础请求同字节，另两项不同。不能将单次采集推算为整轮请求数。|
|记忆与重新生成|3|短上下文 102,809 B，24 回合长正文及三层记忆 136,763 B，重生成 102,809 B。短上下文与重生成等长，但修订和字节有别。|
|玩家书与续写|2|一条组合主书、普通书、关键词、常驻与停用项。另一条用 V16 合成档迁移、无版号备份导入后默认 V2，冻结自定义官方书与原生断点，清除覆盖并切至 V3 后仍用已冻结 V2 续写。|
|防截断|2|浏览器真实脚本与 Mock transport，分别覆盖开局普通、流式非流式及两版世界书。|

按阶段计 Story 76、Entities 51、Variables 53、World 51。基础矩阵共 19,185,158 B。下表选同一探索普通 V2 Story，协议数量含扩展与防截断。完整摘要可在索引查到。最后一列是相邻回合请求体相同的起始字节数，按 Story、Entities、Variables、World 排列。

|协议|份数|B / 码点|SHA-256 前 16 位|关键差异|四阶段公共前缀 / B|
|---|---:|---:|---|---|---|
|OpenAI|71|102,943 / 45,212|`dab2305ff227ae75`|messages、max_completion_tokens|93872 / 107958 / 116720 / 126971|
|DeepSeek|41|102,932 / 45,201|`5c96dfb36de73dcf`|messages、max_tokens|93872 / 107958 / 116720 / 126971|
|Anthropic|38|102,416 / 44,685|`18ef888d66e3f75b`|独立 system，Story 样例在 system[0] 与 messages[0].content[0] 上有 cache_control|93356 / 107856 / 116591 / 126815|
|Gemini|40|102,351 / 44,620|`b9e2ac2db087f644`|systemInstruction、contents、generationConfig|93264 / 107698 / 116432 / 126660|
|Vertex AI|41|102,351 / 44,620|`b9e2ac2db087f644`|此样本 body 与 Gemini 相同，使用独立项目、区域与发布者路径|93264 / 107698 / 116432 / 126660|

每组还分别核对客户端消息和供应商消息投影的前缀。38 份 Anthropic 请求共 104 处缓存标记。这里没有推定供应商的缓存命中率或计费。

## 玩家覆盖和冒险替换

- 无覆盖的探索普通 V2 OpenAI Story 为 102,943 B。将 `stages.regular.story` 保存为官方原文，同样 102,943 B 且字节相等，但有 `customized`。将 `shared.06_story_output` 保存为原文，现有分支保留 `<!--native-length-->` 等标记，变为 103,025 B（+82）。玩家保存相同文本仍可能改变请求，沿用此行为。
- 局部追加含留白的内容后 102,966 B，按 UI 方案格式导出、清空、导入和重读后逐字节相同。清空 `identity.fusheng` 后该模块省略，100,487 B。恢复默认回到基础请求。重排后长度相同，顺序有差异。未知占位符保留，旧版 v1 方案已知 ID 继续使用，已移除 ID 的文本不发送。纯爱 NPC 保留玩家附注，系统模板和覆盖同时生效。
- [第一阶段逐绑定清单](../phase1/evidence/replacement-adventure.csv) 的 A01–A15、20 个唯一模块、25 个绑定均逐行核对规则 ID、模块、原句和目标句。对八组真实 OpenAI 消息按当前模块顺序定位。每个绑定在无覆盖时出现目标句，等值覆盖时保留原句。没有修正历史差异。

|冒险 V2 OpenAI|Story|Entities|Variables|World|
|---|---:|---:|---:|---:|
|开局无覆盖 / B|96210|122516|124155|145040|
|开局等值 / B|96138|122296|124122|145037|
|普通无覆盖 / B|103644|124368|124392|145301|
|普通等值 / B|103554|124340|124422|145286|

## 查看、独立采集与比较

在完整检出中使用 Node 24 和原锁文件。新命令不写入已有文件。原档案只读，候选应写到仓库外的新路径。仅 `body` 子命令原样输出请求体且不追加换行，`show` 便于查看结构。索引和 `show` 中的元数据不代替原始请求。

```bash
npm ci
npx playwright install chromium
tool=scripts/capture-native-request-baseline.mjs
archive=src/tests/fixtures/native-request-baseline.json.br
delivery=src/tests/fixtures/native-delivery-baseline.json.br
key=core/exploration/regular/v2/story/vertex
out=$(mktemp -d)
node "$tool" list "$archive"
node "$tool" show "$archive" "$key"
node "$tool" body "$archive" "$key" > "$out/vertex.json"
node "$tool" capture "$out/new.json.br"
node "$tool" diff "$archive" "$out/new.json.br"
NATIVE_DELIVERY_CANDIDATE="$out/tools.json.br" npx playwright test e2e/native-delivery-baseline.spec.ts --project=desktop
node "$tool" diff "$delivery" "$out/tools.json.br"
npm run test -- src/tests/native-request-baseline.test.ts
npm run test:e2e -- e2e/native-request-baseline.spec.ts --workers=1 --repeat-each=5
npm run test:e2e -- e2e/native-delivery-baseline.spec.ts --repeat-each=5
```

复查两版时分别准备独立目录。对没有新测试的基准检出，只拷入本 PR 的新增 TS、spec 与采集脚本，各自执行采集命令两次并使用不同文件名。确保基准 `git diff HEAD` 为空，记录各自 `git rev-parse HEAD`。两轮先比较同版，再跨版比较。工具报告两端来源 SHA，允许来源不同，比较所有键、完整记录和前缀。开启 `NATIVE_DELIVERY_CANDIDATE` 时必须指定仓库外的绝对路径和单个项目，正常回归不设置该变量。两种工具均使用排他创建，验收通过也不会自动刷新预期。

## 双端回合与文件清单

Chromium 桌面 1440×1000、Pixel 7 模拟端使用同一份上海存档。通过真实页面发送行动，OpenAI HTTP Mock 验证等值 `planning.regular` 保留原句，同时 `stages.regular.entities` 未覆盖，仍采用冒险替换。取基准第四次双端都成功的两份及开发版双端各五轮，12 份 `native-round.json` 证据逐字节相同，SHA-256 为 `cdf5eb1283e57d5c5bef2e08ba825b02a5bfe7584aa0eb33ec5b2219e87c9300`。

|阶段|基准 / 开发请求次数|每次 body / B|SHA-256|
|---|---:|---:|---|
|Story|1 / 1|99,950|`fb834584a19fa4a33518e28605cf43127779bc38c8d1b3615efdfec931264e79`|
|Entities|1 / 1|122,950|`bc506e827057621030c9ebfc60f2d9aca5778953630fba0b0f5b82e2ff6a1a26`|
|Variables|1 / 1|122,973|`b781d292d0beb7bd91e7efbc07eeb536c10d914069ea96c5937f59dc203c1089`|
|World|1 / 1|144,555|`c20d2707f7488f3a06143c3b0674223a44aae6147006eb11f33d86fc571eba50`|

两版每轮各 4 次生成，候选各保存一次，另有三次后续阶段执行计划写入，候选修订依次为 1、1、2、3。一次正式提交、回合与 revision 各增一、一份回执。页面刷新后逐字段核对正式存档、下一回合草稿及回执。正式状态 SHA-256 为 `ad6941ee79f8fdd648f7a3d57aeaf182e799cd84725ff01e3494ff5d5edaae71`。模型列表探测不计作生成。

|新增文件|用途|
|---|---|
|`src/tests/fixtures/nativeScenarios.ts`|基础矩阵、相邻回合、流式对照、玩家覆盖与独立模拟存储|
|`src/tests/fixtures/nativeExtensions.ts`|25 个扩展场景，准备分阶段候选、建档、迁移、书库和续写|
|`src/tests/fixtures/nativeCapture.ts`|复用生产请求，采集客户端与传输层、模块、缓存和书籍位置|
|`src/tests/fixtures/nativeBytes.ts`|UTF-8 逐字节比较、摘要和差异定位|
|`src/tests/fixtures/native-request-baseline.json.br`|229 份请求与 20 对前缀|
|`src/tests/fixtures/native-delivery-baseline.json.br`|两份真实脚本防截断请求|
|`src/tests/native-request-baseline.test.ts`|全量测试自动发现，按样本比对并核对覆盖、替换和反向变化|
|`scripts/capture-native-request-baseline.mjs`|独立采集、列表、查看、原样导出与双档比较|
|`e2e/native-request-baseline.spec.ts`|页面发送、四阶段、候选、提交与刷新对照|
|`e2e/native-delivery-baseline.spec.ts`|浏览器内防截断脚本与最终工具请求比对，独立候选导出|
|`docs/refactor-round2/phase2/native-index.tsv`|两档逐样本索引，前缀列仅在相邻样本有值|
|`docs/refactor-round2/phase2/01-native-request-baseline.md`|本验收记录和复核说明|

## 首轮问题与处理

- 默认 npm 缓存目录不可写，`npm ci` 报 ENOENT。改用临时可写缓存离线安装，两份各 163 包。Playwright CDN 下载 Chromium 156 返回 403，沙箱外同样返回 403。本地使用仓库支持的 `CHROMIUM_PATH=/usr/bin/chromium` 指向系统 Chromium 154.0.8037.57。
- 干净主线全量 Vitest 首轮与浏览器采集并行，9,104 通过、1 失败。`organization-runtime.test.ts:36` 用时 5,025 ms 触及 5,000 ms 限制。保留原限时，单独复核该文件 9/9 通过（4.17 s）。首轮耗时 531.45 s，不作无干扰性能基准。
- 新增回合测试最初假定只有四次草稿写入且修订均为 1。主线双端均反证。对照 `drafts.ts`、`variableStage.ts` 与 `worldStage.ts` 后按上表逐行核对七次保存。基准第二次双端及第三次桌面在刷新等模块响应时超出 30 s，第三次手机通过。隔离并行负载后基准双端通过，开发版单 worker 一次执行 10/10 通过（3.3 min），零重试。
- 防截断首轮导出把仓库直接父目录误判为仓内。改为按真实目录相对路径的首段判断，仍禁止覆盖和仓内输出。初次局部 ESLint 报新增脚本 `EventTarget` 未声明，改用 `globalThis.EventTarget`。两者仅涉及新测试工具。
- 本地核心首轮中途并发执行独立比对，Vite 临时服务与浏览器共用优化缓存。四个助手用例的 trace 都有 `marked.js` 的 504 Outdated Optimize Dep。另有 `ai-configuration-diagnostics.spec.ts:99` 等待场外失败状态 5 s 后仍为 pending，页面显示第 4 阶段生成中。确认共享缓存失效后主动停止此轮，16 通过、5 失败、2 中断、197 未执行。新增脚本改用 `node_modules/.vite-native-baseline` 独立缓存目录，保留原失败追踪，再独立运行完整核心组。未改 Vite 项目配置、断言、超时或重试。

- 隔离工具缓存后的本地核心完整一轮耗时 25 分 41 秒。桌面 110/110，含首轮故障的五项。移动 109/110，夜间草稿修复用例在 `ai-configuration-diagnostics.spec.ts:96` 等待诊断弹窗 5 秒超时。trace 显示前三次 Mock 已返回，页面仍在保存，约第 5.09 秒才开始加载 World 资源，无 504。同一文件第 224 行的移动端日间、夜间用例以 `--workers=1` 定向复核 2/2 通过（34.7 s）。完整轮计作 219 通过、1 超时、0 跳过，不把复核合并为单轮全绿。

## 工程结果与复核边界

|检查|本地结果|
|---|---|
|`npm run prompts:check`、`npm run prompts:budget`|原六个文件 141/141，含原四协议三阶段完整请求逐字节对照。派系同步、变量与系统流预算通过。|
|`npm run test -- src/tests/native-request-baseline.test.ts`|234/234，单独运行 15.59 s。160 份基础、69 份扩展，另有索引、组合、玩家、冒险和反向五组核查。|
|`npm run check`|412.117 s。文件名、ESLint 零告警、派系、预算、432 文件 9,339/9,339、命令目录、TypeScript、Vite 构建通过。Vitest 266.83 s，构建 7.17 s。保留 Vite 配置加载、manifest 动静态导入与大分块提示。|
|定向回归|26 文件 410/410，30.27 s。涵盖组织运行与选域、冒险、纯爱、世界书、时区、变量模板、覆盖、格式尾注、缓存、协议可靠性、续写与重试。文学相关包括预设系列、正文、走廊、浪潮 1203、词条、宏、交付兼容与 Vertex。|
|采集复核|隔离缓存后再跑两轮 × 两副本。主线 14.251 / 11.319 s，开发 11.760 / 12.922 s。四次均与档案 `cmp` 相等，CLI `diff` 通过，`body` 导出 Vertex 示例摘要与索引一致。防截断以独立 Vite 端口 5179 再取两端各一份，四份均与对应档案 `cmp` 相等。|

双端定向运行 `global-worldbook-literary.spec.ts` 与 `prompt-manager-v2.spec.ts` 共 36/36 通过，覆盖七套文学预设真实脚本、双本及玩家书、跨区后的五协议时间与编辑器操作。未关闭浪潮 1203 默认随机行为。原生防截断专项两端各连续五轮，10/10 通过，20 次请求均与基准逐字节一致。两个新增专项均零重试、零跳过。

新增一个 Vitest 文件和 234 项，现有全量入口自动发现。全量运行的 Vitest 文件时长缓存记录该文件 7.745 s。单独运行还包含独立启动、导入、解压等成本。干净主线首次计时受并行负载与超时干扰，不能拿两次总时长之差作为性能改善。两个新增浏览器 spec 单独运行，不加 `@core`，不改变既有 CI 选测规则。

生产导入核对覆盖 `src` 的非测试路径和 `dist` 共 905 个产物。未发现新增工具、测试文件名、基线、合成专用标记或凭据。生产入口仍为原有两个 HTML。最终差异只允许上表所列新增文件。未改提示词、资源清单与摘要、七套预设、书库、系统模板、玩家编辑路径、生成与游戏逻辑、校验重试、协议与路由、存档和版本，未改原测试预期、配置、CI、依赖或锁文件。

### 未覆盖与后续建议

- 样本使用合成数据与 Mock，未连接真实模型、测量供应商计费、验证服务端缓存命中、执行真机或覆盖所有玩家输入。浏览器验收限 Chromium 两种视口和本轮选定路径。未手动启动八分片全量浏览器工作流。
- 每个扩展组针对不同风险选取代表实例，不推断所有组织、世界书、阶段、系统和五协议的每种排列。防截断仅固定两个 OpenAI 工具场景。等值保存与未保存的历史差异保留，未裁决设计优先级。
- PR 2 建议把文学预设脚本运行前后、宏和历史注入、最终工具请求分别保留证据。对浪潮 1203 记录默认随机分支与可重放的输入序列，避免用关脚本或改默认选项换取一致。本轮无文学完整基线或生产重构。
