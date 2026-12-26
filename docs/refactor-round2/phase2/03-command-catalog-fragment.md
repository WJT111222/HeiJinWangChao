# 第二阶段 3/8 · L002 文本命令目录共用规则

[Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371) 保持开放。版本 V1.5.0，目标 `main`，开发分支 `refactor/phase2-03-command-catalog-fragment`。开发基准为 [4095e727785ab22610774f6ff2a14585fe9af3d3](https://github.com/WJT111222/HeiJinWangChao/commit/4095e727785ab22610774f6ff2a14585fe9af3d3)。验收期间本地开发分支快进到新主线 [b8b9b726bd830c9aa6d668309349722610eab99a](https://github.com/WJT111222/HeiJinWangChao/commit/b8b9b726bd830c9aa6d668309349722610eab99a)，它是本次提交的直接父提交。最终提交可用 `git log -1 --format=%H -- docs/refactor-round2/phase2/03-command-catalog-fragment.md` 在本次检出中复核。完整 SHA、对应 Actions 作业和结果随同[本分支的 PR](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase2-03-command-catalog-fragment) 一起记录，避免在提交内引用自身哈希。

## 为什么只在开发时展开

对照[审计方案甲](../phase1/09-architecture-proposal.md)和[路线图](../phase1/10-implementation-roadmap.md)。从审计基准 `bf6616b4` 到本次主线，#468、#469、#473 涉及配置或诊断，#470 为审计，#471 和 #474 建立了原生和文学请求档案。#476 只改了历史联系人断言，保留历史请求哈希。上述区间的 `prompts/`、`src/prompts/` 和 `src/executors/variableText/` 没有差异。以本次主线实际重新采样为准。

随后合入主线的 #475 改动开局时间校验、错误诊断及相关测试。原取证的 232 项中，仅 `src/executors/variableText/aggregateDiagnostics.ts` 和同目录 `diagnostics.ts` 因这次上游变更出现差异。命令目录本体、依赖、模块和预期均未变。本地的完整实验先在开发基准进行，另以 #475 的干净副本分别在加入本次文件前后验证八份成品、全部 232 项摘要、三次同步、预算、229 条原生请求及前缀、冒险城市交接四次 POST。两次采样完全一致，跨主线比较实际请求也一致。带新来源 SHA 的原生候选压缩档 SHA-256 为 `53b112db1e89d321c56d86383ffd7b56be91aee2ba2625689411ddb4c9ec44b8`。

L002 原来要分别编辑八个文件。现在维护者只编辑[这一行](../../../scripts/prompt-fragments/command-catalog.md)，八份完整 Markdown 仍由原加载器读取。片段位于 `scripts/`，不在加载器的 `prompts/` 匹配范围内。没有在模块里留下标记，不改变编辑原文、模块顺序或发送频次。每次命中这两个变量组的请求仍带两份规则，节省的是维护工作，不节省模型输入。

## 维护与回退

从仓库根目录使用 Node 24。第一条命令显示来源、原文、模块 ID 和当前文件行号。修改源后可先只读比较，再显式同步并复核。

```bash
tool=scripts/sync-command-catalog-fragment.mjs
node "$tool" --list
# 仅编辑 scripts/prompt-fragments/command-catalog.md，保留单行 UTF-8 和末尾 LF
node "$tool" --check
node "$tool" --sync
node "$tool" --check
git diff -- scripts/prompt-fragments/command-catalog.* prompts/variableGroups
npm test -- src/tests/command-catalog-fragment.test.ts
```

- 源文件中规则有 156 个 Unicode 码点、314 字节，不计行尾 LF。旁边的 `.sha256` 是最后一次展开的行摘要，由同步器维护，不能据此还原规则文字。它使工具即使在八行一起被误改时也能识别漂移。初值为 `c3f772bc0b5728dceccceefccebc5a6aab670c8d24e0416807d19a31bed07a36`。
- 只枚举下表四个域各两个阶段。文件内必须唯一找到上次展开的整行或本次新行，并与下一个非空行的命令位置相符。三类定位符为 `push protagonist.skills`、`set items[id].quantity` 和 `set npc[id].affinityChange`。不依赖行号、上段措辞或整个模块的哈希。位置变化需人工审查映射。
- `--check` 不写入，未同步时退出非零。同步先检查全部位置和写入权限，只替换目标行内容，保留原换行、编码和其余字节，最后更新一个摘要。已同步时不落盘。中途 I/O 故障没有跨文件事务保证，保持新来源不变，修复故障后重新同步。缺行、冲突、漂移时先核查本地差异，不要用摘要覆盖异常。
- 将来若获批修改文案，预期产物为八份模块的各一行和一个同步摘要。仍按 [DEVELOPMENT.md](../../../DEVELOPMENT.md) 单独复核、更新官方元数据及评审请求影响。工具不生成元数据、命令目录、请求预期或历史哈希。本次原文不变，没有运行刷新命令。
- 可单独撤销本 PR 的新增文件，直接恢复八份原文独立维护。无需回滚存档或修改玩家配置。今后若已另行调整过文案，应保留届时有效的成品。L001 可复用“显式位置、单行摘要、写入前预检”的思路，须另核对十三处位置、场外选域和组织同步边界。本次没有实施。

## 修改前取证及逐字节对照

开发前在独立干净副本中记录原件并采集预算、原生、文学受控与自然样本、冒险城市交接。开发副本从同一 SHA 独立安装锁定依赖。下表路径均相对于 `prompts/variableGroups/`。模块 ID 为 `variableGroups.<域>.<init|update>`。位置为 1 起算行号与 0 起算 UTF-8 字节偏移。每份均单次命中，UTF-8 无 BOM，全部 LF，末尾一个 LF。开发前、首次同步、再同步及最终复核的字节相同，最后一列同时列出两端的唯一摘要。

|模块文件|阶段 · 回合|原槽位|行 / 偏移|字节 / 码点|LF|修改前 = 修改后 SHA-256|
|---|---|---:|---:|---:|---:|---|
|`protagonist/init.md`|variables · opening|500|17 / 1537|2774 / 1586|21|`ec3afeedee0521579ba2bff692b9f6ab818f416e97fa798a71ed7d3e93f01366`|
|`protagonist/update.md`|variables · regular|501|16 / 1206|2443 / 1433|20|`4cf9747957b2f2c42e5b653d1a4902e6cbc84c17807c5c5358c200c066406b13`|
|`npc_ordinary/init.md`|entities · opening|510|15 / 2235|4431 / 2141|22|`77f1fb33b438f9c75ec41a03c30f7d99622dda1fe0418fca7e2cdbaf89f9cffe`|
|`npc_ordinary/update.md`|entities · regular|511|15 / 2184|4380 / 2124|22|`3ff8606836a8ec0d418d940fec58b7557c5b9562fc39fb173be2fced1de971ef`|
|`npc_special/init.md`|entities · opening|520|40 / 6291|7468 / 3680|45|`a2a8da73b22348d3e8ddf12f8a481ebe0fabbe253519d7e2bc636b5554d8287c`|
|`npc_special/update.md`|entities · regular|521|40 / 6240|7417 / 3663|45|`3d674b6eea25a8eee6a840894b0b1ca2d8c4aab8fe853ba6dbdaec9be0ae6b79`|
|`items/init.md`|variables · opening|530|14 / 1855|3485 / 1979|20|`8bb6c63dee3e58e1a67300112eb9448e518c4ed456770f673dbefa235f0445fe`|
|`items/update.md`|variables · regular|531|14 / 1828|3458 / 1970|20|`6063747201d366c310f3e4b7291bb563d74c13bbc9c3116af3ec5f95b711153e`|

清单共 127 个模块。八项均为 `system`、`relevant-domain`、固定顺序。以 `git show 4095e727:prompts/variableGroups/…` 取出任一原件可直接用 `cmp` 对照。整组摘要按 Git 路径顺序，对 `sha256sum` 带路径输出的原始字节再做一次 SHA-256。

|取证对象|两端一致的 SHA-256|
|---|---|
|`prompts/manifest.json`|`dddfa9443762423253b090c1b30d7449c551a8cfbbec09f721bd56938144e94b`|
|`prompts/sources.lock.json`|`e2646cfe2836d6708ffc61d05f694b90f5fb22a5818742b81d2f1ea93cedef19`|
|全部 129 个 prompts 文件|`e42a412eda665651a9592a537b94a95878bf31e4f2c7f167801480f856bc53d9`|
|命令目录及变量文本 17 份¹，开发基准两端|`c6f1f5296391471a01231b499a3eed10318ec55457fd836db0e6cf1c9922cf06`|
|同一组 17 份，#475 两端|`9c53322b95b3eaf38ec5732516bb81504016f711df1f700709b99f4fe284b33c`|
|fixtures 下 12 份既有 `*baseline.json` 及其 .br 档案|`edb1821560abdde7f4d529149b93c22fbc78089d52865f1bec45020da69ebe3a`|
|literary-requests 和 literary-ui 档案|`9a393b297270c0b1275167ab3d501c607ab57deec62dddf1048eb1e3fc48f10e`|
|#476 的 native-story-pacing.spec.ts|`ace214435ca368cc31d4f8a45e9551f630fa41d0f66737ed80ad52bb9f94f4ef`|

¹ 包括 `scripts/refresh-command-catalog.mjs`、`src/executors/variableText/`、`src/services/validation/{catalogCompaction.ts,commandCatalog.ts,commandCatalogSchemas.json}`。

## 定向验证

1. 三次同步每次都写入 0 个文件。测试在临时目录仅将首字「只」改为「仅」，八份文件只变这一个字，独立的组织提示词不变。另复制全部 129 份提示词资源做同一实验，8 份命中上述字节偏移，121 份未动，连同维护工具目录共 133 个文件完整还原。还原来源后全套文件和摘要恢复。预先在主角初始化文件中加独立段落、空行、BOM、混合换行并移除末尾 LF，编辑仍完整保留。对最后一份成品分别模拟缺行、重复、新旧行共存、改字、后继命令重复和错位，检查和同步均在写入前停止。
2. 探索与冒险、八个模块各验证九种状态，共 144 次真实组装和 Mock HTTP 序列化。使用 #471 的原始 OpenAI V2 body 作对照。默认、恢复与合法写作排序使用整份原档。等值保存、修改共享句、修改独立段落、删除共享句、空白和旧方案导入仅调整预期中的单个系统消息槽，按 UTF-8 比较整个请求。空白覆盖仍省略该消息，删除句子保留其余内容。每次同时对照管理中心预览与出站前消息、定制标志及一次发送。八项本来不可换位，验证其限制及可排序组换位互不干扰。
3. 冒险默认继续使用原有专用替换。等值保存依然是玩家原文，恢复后重新走官方替换。未触及的模块保留原版发送内容。浏览器另在实际模块库打开原文、编辑、保存、导出并分别恢复，检查另一个模块的内容。

## 出站证据和复跑方式

本地 Node 24.19.0、npm 11.9.0，按锁文件 `npm ci --offline`，Chromium 154，Desktop Chrome 与 Pixel 7 模拟视口。测试目录使用独立检出，省略了 docs 中的历史截图等大型附件。使用合成存档和 Mock HTTP/SSE。保存的是客户端序列化的完整 HTTP body，不能据此推断供应商行为、计费、代理追加请求头或真机表现。

- [原生复跑入口](01-native-request-baseline.md)。基准与开发副本各两次独立采集。四个候选压缩档均为 204,800 B，SHA-256 均为 `1e1f1ff04bb9ac2d536cf4633e82ae78fd35f9c355fb9205c4104279e6a2131b`。来源为提交前同一基准 SHA，开发副本含本次新增工具。另与 #471 只读原档比较 229 条记录和 20 组缓存前缀，原始 UTF-8、参数、消息、顺序与发送次数相同。含 OpenAI、DeepSeek、Anthropic、Gemini、Vertex，开局与常规、两种玩法、两版世界书、纯爱与后宫、组织选择与玩家覆盖。另核原生防截断工具。
- 按阶段计数，Story 74、Entities 51、Variables 53、World 51。Entities 与 Variables 每份都保留两次 L002，共 208 次。Story 与 World 均为零。Entities 的人物目录、Variables 的现场目录及 World 的原有目录分别随完整请求核对。冒险开局保留城市原稿、规划到下游阶段的交接。
- [文学复跑入口](02-literary-request-baseline.md)。七套文学预设及两条原生对照，360 个基础组合和 64 个扩展场景，含多轮工具、词条编辑和复位、自定义菜单、历史恢复、流式、取消与继续。受控输入直接比较发出的字节，不重写字段。保留自然随机，基准对开发、开发两轮互比均为 320/360 相同、40/360 不同，均在 peinture-1203。五协议的差异字段集合与 #474 自然双采相同，包含随机注释所在的文本和工具字段、温度和 top-p。没有以自然随机差异替代受控比较。
- 独立 CLI 各两轮，先逐条比较 #474，再交叉 `cmp` 全部 16 份本次受控分片。四轮均相同。各采集目录内 `sha256sum *.br | sha256sum`，基础九片为 `4ccfdb0aafcd30e12b76305168317869258362a7a6ac2bbc6e23034f728cc7a3`，扩展七片为 `e4ae06da8696237ecff3163d6f8db60bcbce814f9e10d544bef49d8fe2088c2c`。不对自然随机样本作同值承诺。

### 回合与持久化

桌面、手机各五轮。下表为每次场景的观测值，S、E、V、W 分别为 Story、Entities、Variables、World。

|场景|实际出站顺序|正式提交|证据|
|---|---|---:|---|
|原生冒险等值覆盖|S → E → V → W|1|十次的 POST 摘要、写入轨迹及存档摘要均相同|
|文学流式后切换预设|连续两次 S → E → V → W|2|下一回合带前一回合正文和新覆盖|
|文学断点续写|S → S → E → V → W|1|首段只写断点，刷新后沿用原冻结版本|
|文学重新生成|S → S → E → V → W|1|玩家重生成及继续，旧断点未提交|
|呼噜自愈|首发 → 自带诊断 → 重发|0|三份请求全量核对，止于开局正文候选|

原生四份请求为 99,950 / 122,950 / 122,973 / 144,555 B。十次存档 SHA-256 为 `ad6941ee79f8fdd648f7a3d57aeaf182e799cd84725ff01e3494ff5d5edaae71`。文学 UI 四种场景共 210 次 POST 和 40 次提交，同场景十份请求与证据一致。正常每回合四份完成候选，后台三阶段各另有一次计划写入，合计七行写入轨迹。只新增一笔回执、一次 revision，刷新后对照完整状态、草稿和回执。不将开局候选算作完成的回合。

## 工程验收及首次失败

|入口|结果|
|---|---|
|`npm run prompts:check`、`npm run catalog:check`|141/141，目录与实际 Schema 相同|
|`npm run prompts:budget`|变量 78 行、系统流 48 行，输出与主线一致。原有 18 条三段专属字数差异超过 20% 的提示保留|
|#471、#474 三文件 Vitest 专项|298/298，含正式档案与反向差异检测|
|`npm run check`（开发基准加本次变更）|441 文件、9,577/9,577，含文件名、ESLint、类型、命令目录与生产构建，534.95 秒。保留原有 Vite 配置和分块提示，产物未发现维护工具路径|
|#475 合流复核|本次两文件和两套请求专项共 323/323，预算输出与最初基准相同|
|本次两文件 Vitest 专项|25/25，含八个离线用例、请求重复计数及十六组覆盖|
|[原十文件浏览器组](02-literary-request-baseline.md#pr-3-至-pr-8-的复核要求)|首轮 123/124，失败项独立复核 1/1。含 #476 的 24/24 历史请求及原始 SHA-256|
|文学矩阵现场重采及关键场景五轮|164/164，每端 441 次 POST。关键场景 50/50|
|文学 UI 四场景五轮、原生回合和防截断五轮|40/40、20/20|
|原有 prompt-inspector 和 prompt-manager-v2|38/38|
|新增模块库编辑、导出、恢复五轮|40/40，桌面和手机各 20 项|

首轮桌面 `registered-preset.spec.ts:6` 的 `route.fetch()` 报 `ECONNRESET`。trace 显示本机 Vite 的 `GET /src/presets/registrations.ts` 前三次 200，第四次断开，未发生模型 POST。保留了失败上下文与 trace（SHA-256 `0c1fbe3283439af639296ca4e220cb703e2148daac999a66f143fe5fb0a65947`）。移动端首轮通过，桌面原断言和时限单独复核 1/1，无法确定本机连接重置的更深原因。所有浏览器组零自动重试。既有管理中心测试自动在临时副本 `docs/pr124-review/screenshots/` 生成 18 张图片，已隔离，未带入提交或改动历史证据。

定向复核入口另见前两份基线说明。新增专项可单独执行。

```bash
npm test -- src/tests/command-catalog-fragment*.test.ts
npm run test:e2e -- e2e/command-catalog-fragment.spec.ts --repeat-each=5 --workers=1 --retries=0 --forbid-only
npm run test:e2e -- e2e/prompt-{manager-v2,inspector}.spec.ts --retries=0 --forbid-only
npm run test:e2e -- e2e/registered-preset.spec.ts --project=desktop --retries=0 --forbid-only
```

### 提交关联结果

本地 `npm run test:e2e:core` 与 PR 必需检查分别记录。合流后的 GitHub 工作流按最终提交检出。最终 SHA、各作业链接、核心关卡计数和复核结论在本 PR 正文的验收结果中一同提供，避免为回填 CI 结果再推送一次触发新的门禁。按仓库调度，PR 阶段执行定向回归与自动检查。

## 提交边界

|新增文件|用途|
|---|---|
|`scripts/prompt-fragments/command-catalog.md`|唯一维护原文|
|`scripts/prompt-fragments/command-catalog.sha256`|上次同步的行摘要|
|`scripts/sync-command-catalog-fragment.mjs`|映射、列出、只读比较与显式同步|
|`src/tests/command-catalog-fragment.test.ts`|临时目录读写与异常保护|
|`src/tests/command-catalog-fragment-wire.test.ts`|八模块覆盖、预览与完整 HTTP 对照|
|`e2e/command-catalog-fragment.spec.ts`|双端模块库交互|
|`docs/refactor-round2/phase2/03-command-catalog-fragment.md`|本报告|

没有修改、删除或改名任何原文件。默认资源、命令目录和 Schema、运行时组装和替换、世界书与预设、校验、重试、存档、CI、依赖、预算上限及正式版本均不变。无额外运行时步骤。排查范围限于本组及其出站路径。玩家自定义、协议和动态场景为代表性组合，未穷举。
