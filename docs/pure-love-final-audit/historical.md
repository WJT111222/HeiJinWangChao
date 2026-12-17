# I · 27 项历史浏览器失败复核

## 原始结果

从 [49984011187](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187) 逐个读取八个作业的 Playwright 日志和失败页面快照。作业外层均显示成功，`.github/workflows/ci.yml` 的 `continue-on-error` 允许测试失败后继续汇总。以下数字来自测试进程输出。

|分片与原始日志|通过|跳过|失败|
|---|---:|---:|---:|
|[第 1 组](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187/job/154071668779)|369|4|0|
|[第 2 组](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187/job/154071668677)|237|122|14|
|[第 3 组](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187/job/154071668871)|372|1|0|
|[第 4 组](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187/job/154071668637)|372|1|0|
|[第 5 组](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187/job/154071668658)|311|62|0|
|[第 6 组](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187/job/154071668786)|327|33|13|
|[第 7 组](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187/job/154071668782)|360|13|0|
|[第 8 组](https://github.com/WJT111222/HeiJinWangChao/actions/runs/49984011187/job/154071668691)|302|71|0|
|合计|2650|307|27|

## 跨版本复现

本地使用 Node 24.19.0、锁文件中的 Playwright 1.64.1 和系统 Chromium 154.0.8037.57。桌面为 1440 × 1000，手机为 Pixel 7 模拟，私密档案用例将视口设为 390 × 844。使用隔离源码副本、同一份锁定依赖和全新浏览器上下文。原始四个测试文件在 main、PR3、集成三版内容逐字节相同。

|版本|文学预设 24 项|手机档案|桌面 NPC 总结|桌面双标签|
|---|---|---|---|---|
|摘要定版 `4f829beb`|24 通过|未纳入对照|未纳入对照|未纳入对照|
|main `82d204d4`，其他任务并发|24 个旧摘要均失败|先在进入 NPC 超时，单 worker 复现 7 对 8|首轮在首页超时，单 worker 在第 56 行等待确认框超时|两轮分别在另存、导出时超时|
|main，低负载单 worker 补测|同一批 24 个字节样本|7 对 8|通过，19.1 秒|通过，16.9 秒|
|PR3 `2e7ba321`|24 个旧摘要均失败|7 对 8|通过，21.3 秒|通过，19.3 秒|
|集成 `4a28afbf`|24 个旧摘要均失败|7 对 8|通过，22.3 秒|通过，20.9 秒|
|修订 `4ca835c2`|24 通过|通过，10.5 秒|通过，14.7 秒|通过，18.5 秒|

**修订版选取原 27 个项目、模式和预设组合复测，27/27 通过，耗时 142.8 秒，没有跳过或重试。** 五份源码累计实抓 120 份模拟请求，修订版 24 份完整 HTTP 请求正文分别与 main、PR3、集成分支逐字节相同。

PR3 在同一台机器分两批运行，先跑桌面 12 个请求，再跑其余 15 项。核对原始请求时，main、PR3 和集成的 24 份 POST 在相同用例间逐字节一致。对 #414 另做了 24 项实抓，逆去下表指明的唯一字段后，字节与实抓的 #414 完整请求相同。未计入上述矩阵的早期试跑中，4 核容器一度接近 16 GiB 内存上限，PR3 的世界书数据库打开曾返回 `unavailable`，另有用例超时。让其他测量独占机器时中断的分批运行也没有作为通过项。

为复测 27 个原用例，可在对应版本按下列筛选执行。旁录请求时在摘要断言前将 `requests[0]` 按项目、模式和预设名写到各自的输出文件。旧版本的预设请求旁录以字节文件和文本日志为准，部分批次未保存该用例的界面 trace。

```sh
npm run test:e2e -- --project=desktop --workers=1 --retries=0 \
  e2e/native-story-pacing.spec.ts e2e/memory-summary-v2.spec.ts e2e/meowssiah.spec.ts \
  --grep '正文出站请求保留原始字节|NPC先失败也不阻断公共|双标签设置冲突、取消与方案回读'
npm run test:e2e -- --project=mobile --workers=1 --retries=0 \
  e2e/native-story-pacing.spec.ts e2e/mobile-archives.spec.ts \
  --grep '正文出站请求保留原始字节|NPC 原星标入口与私密档案'
```

## 1–24 · 两端文学预设 Story 请求

**判定为 #420 之后没有同步的测试断言，影响两端各 12 项。** 第 2 分片桌面序号 3–14 和第 6 分片手机序号 2–13 一一对应下表各行。原用例来自 [#414 的 4f829beb](https://github.com/WJT111222/HeiJinWangChao/commit/4f829beb9c5462fd5b4768d5320d7a41b3a9283d)。当时的 V15 请求还没有后宫性别偏好。

复现用 [native-story-pacing.spec.ts](../../e2e/native-story-pacing.spec.ts)。固定游戏时间、随机源、8192 输出上限、1000 世界书预算，真实浏览器分别启用六套文学预设，按探索和冒险构造旧档正文输入。走统一请求链，由本机 HTTP 服务收完 POST 原始字节后返回模拟 401。未使用玩家的渠道和密钥。审计副本将开发端口和测试服务器的 CORS 来源从 5174 同步改为 5914，并在原摘要断言前旁录请求 Buffer。对照时直接比较 Buffer，未翻译或重排 JSON。

**差异逐项定位。** [0ba17a0e](https://github.com/WJT111222/HeiJinWangChao/commit/0ba17a0e2ca557d00b744ef622a211950bec17f0) 已要求即使还没有后宫成员，也要传递真实偏好。[sharedContext.ts](../../src/prompts/sharedContext.ts) 负责注入，[schema.ts](../../src/domain/harem/schema.ts) 将缺省值解释为 `female`，已有 [harem-world-background.test.ts](../../src/tests/harem-world-background.test.ts) 覆盖空后宫及偏好变更。24 份 main 的实抓请求 SHA-256 与历史日志的 Received 逐项相同。和 #414 相比，差异只在 `SAVE_STATE` 的空 `tasks` 和 `timeline` 之间插入一次 `,"haremGenderPreference":"female"`，按所属预设的 JSON 嵌套层数多 37 或 45 字节。仅逆去这一处便逐项复得日志中的 Expected。

|模式|预设|#414 字节|main 字节|差值|main 原始请求 SHA-256（桌面与手机相同）|
|---|---|---:|---:|---:|---|
|探索|huluhulu-120|71377|71414|+37|`ffa93dcb6e94f4fed82a6e602f690613c97d240b21c2df3fda8a32aa5bff952d`|
|探索|meowssiah|70479|70516|+37|`062bfd2fc9b65fa735d26da78e23a1b1d96ef89151166c4e206c07bb2ce50c30`|
|探索|meowssiah-219|75362|75407|+45|`942343859d4031fd56ea2353a481ad50d0245b07d058e710eefaeb45a58a39bf`|
|探索|peinture-1118|101618|101663|+45|`e59264579fd6a33a4bca97187b27dcbe8c2c5779db75072d74c974b83f2e0ae5`|
|探索|peinture-1124|112850|112887|+37|`3f07c1032894cddd4dd05151ef41e5f68be6e619c1720c9e1a204233c8e0428a`|
|探索|peinture-1203|127234|127279|+45|`a3d6ba15eba54d9b2e204735edc6e4084c631d3974989a680a74b193c230cb21`|
|冒险|huluhulu-120|71857|71894|+37|`516f3cd16422b1783a521a27b3ae89fa5a8a03dc22fee37b595cee1fbcf500fa`|
|冒险|meowssiah|70961|70998|+37|`6f9bdaa614a83c4a65ce336d5ea553f69ebd5500d63bd9f771f0d6d186f2b51b`|
|冒险|meowssiah-219|75814|75859|+45|`2e1aaa1e8fe3e89378f2919fd779e6ad364173a7027c7515683d3368a992234d`|
|冒险|peinture-1118|102100|102145|+45|`346248564068b1a0cfbdc78eb4f6dd9c1f07ed718a27e72671a53344cb69c61c`|
|冒险|peinture-1124|113332|113369|+37|`19664ef5c21c02971ce525b247104ee4f4f069ef0d2a847424e2d9f98a242249`|
|冒险|peinture-1203|129732|129777|+45|`ebf5345d5a8374716f3f23d1b00bdab1c5353c22f49d561aeb556bb367edcda9`|

修订保留原有 12 个摘要。用例先断言 V15 的唯一快照、偏好出现次数、确切位置、值与同层引号转义，再对其余全部字节计算原摘要。原有角色自主性提示和禁止历史行动、原生节奏指令混入的断言仍执行。只调整测试，没有修改正文生成。

## 25 · 手机私密档案

**判定为旧档展示断言过期。** 第 6 分片序号 1。在 390 × 844 的人物详情选择许岸。主分支一轮并行测试先在打开 NPC 时耗尽 30 秒，在单 worker 下复现了原日志的 7 对 8。页面中新增的是“臀部”行，值为“未记录”。[c208a6f8](https://github.com/WJT111222/HeiJinWangChao/commit/c208a6f8ec2ed84031aaac1094e403d1038a7638) 有意让男女私密档案均展示该项。[PrivateProfile](../../src/ui/panels/NpcPanel.tsx) 对旧档缺项展示占位，[旧样本](../../src/tests/fixtures/npcUnified.ts) 没有 `assDescription`。调整 [mobile-archives.spec.ts](../../e2e/mobile-archives.spec.ts) 在首次打开、取消特殊身份再恢复、刷新重读时逐项断言八个名称和对应原文，含换行、尾空格、布尔显示和缺项占位。检查休眠副本与原记录相等、普通人物无两种私密区域、回合与记忆未变、零 POST。保留旧样本，不向存档补写占位文字。

## 26 · NPC 总结

**第 2 分片序号 1。** 首次游戏内刷新后，旧用例直接在 5 秒内等待“NPC 短期 → 中期总结待确认”。在 main 单 worker 重现同一用例第 56 行，跟踪记录 1669 个 GET，没有 POST。该次等待超时时连模拟的 NPC 401 都尚未收到。负载更高时首次进入存档前便能超时。[bootstrap.ts](../../src/bootstrap.ts) 异步导入应用，[memorySummaryQueue.ts](../../src/workflows/memorySummaryQueue.ts) 的 `wake` 需要顺序尝试 NPC 和两类公共任务，最后才发布失败状态。

修订 [memory-summary-v2.spec.ts](../../e2e/memory-summary-v2.spec.ts) 在进入存档前设置调度游标，使用实际首页读档，先观察目标请求的 401 并核对任务类型。再核对三次请求中 NPC 首发、IndexedDB 长记忆已落盘、可见确认框、密钥脱敏、一次重试、暂停和刷新后的开关。下一批同样先等 NPC 的 401。保留原 5 秒断言和 30 秒用例上限。

## 27 · 双标签创作菜单

**第 2 分片序号 2。** 旧日志显示 JSON 导入提示已出现，“创作菜单”按钮已定位，等候可交互时整个用例耗尽 30 秒。在 main 上复现同一用例总时限，较忙时失败位置提前到“另存方案”和导出下载。一次跟踪在“另存方案”前观察到 1315 个 GET、零 POST，第一次点击等待 10.7 秒。原用例给两页全部请求装了 `**/*` 路由，连开发服务器模块都要交回测试进程逐一放行，且 Playwright 只要使用路由就会关闭 HTTP 缓存。

修订 [meowssiah.spec.ts](../../e2e/meowssiah.spec.ts) 用浏览器上下文的请求事件监测两页全部 POST，保留零 POST 断言。新建的测试上下文没有模型渠道。双标签保存冲突、取消、重载、导出、恢复和导入后打开同一个菜单的步骤完整保留。未延长时限或增加重试。

历史作业的文本日志与页面快照可读，历史 trace 附件下载跳转返回 403。以上具体的请求计数和耗时来自独立复现的本地 trace。未能从历史日志还原当时机器的完整资源曲线，无法断言两次历史超时均由同一个原因引发。

## 修改后的复测与残余风险

在 `a3676f17` 上，三条界面用例单独运行 3/3 通过。再按下列范围分别固定执行三次，15/15 通过，耗时 252.8 秒，零跳过、零重试、零 flaky。三轮逐次计数，失败不会被下一轮抵消。手机私密档案沿用原有仅手机项目运行的约定。下表时间单位为秒。

|用例|项目|第 1 轮|第 2 轮|第 3 轮|
|---|---|---:|---:|---:|
|NPC 总结|桌面|16.7|16.4|19.0|
|双标签创作菜单|桌面|17.6|20.0|21.0|
|NPC 总结|手机|19.6|18.6|19.9|
|双标签创作菜单|手机|11.3|12.8|11.0|
|旧档私密资料|手机|11.8|14.1|11.8|

```sh
npm run test:e2e -- --workers=1 --retries=0 --repeat-each=3 \
  e2e/memory-summary-v2.spec.ts e2e/meowssiah.spec.ts e2e/mobile-archives.spec.ts \
  --grep 'desktop .*?(NPC先失败也不阻断公共|双标签设置冲突、取消与方案回读)|mobile .*?(NPC先失败也不阻断公共|双标签设置冲突、取消与方案回读|NPC 原星标入口与私密档案)'
```

**环境敏感性仍存在。** 修改后首次并发冒烟同时有其他长档浏览器和单测进程，1 通过、3 超时、1 个桌面项目按原端别跳过。NPC 已完成第一批三次请求及一次重试，第二次刷新时超时。双标签完成保存、导出和冲突处理后在重读阶段超时。手机完成八字段和恢复核对后，刷新等待底部导航时超时。三轮串行通过能证明这些操作完成时结果符合预期，不能证明超负载时绝不超时。完整八分片的结果另见总报告。
