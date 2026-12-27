# 第二轮重构第二阶段 · 从完整请求基线到冒险显式版本

[Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371) 继续开放。正式版本 V1.5.0。本阶段将历史上的 15 条冒险差异、20 个模块、25 个绑定全部改为离线维护、运行时选择整稿。最后五处随本次 PR 提交，等待独立复审。[第八项验收](08-adventure-shared-explicit.md) 给出原文摘要、真实请求对照、故障注入和测试记录。

## 八项交付

|步骤|PR 和验收记录|主要成果|
|---|---|---|
|1|[#471](https://github.com/WJT111222/HeiJinWangChao/pull/471) · [原生](01-native-request-baseline.md)|五协议四阶段 229 份请求和 20 对前缀，浏览器另测两份原生防截断|
|2|[#474](https://github.com/WJT111222/HeiJinWangChao/pull/474) · [文学](02-literary-request-baseline.md)|七预设与两条原生对照、360 个基础组合、64 个扩展场景、自然运行和 UI 档案|
|3|[#477](https://github.com/WJT111222/HeiJinWangChao/pull/477) · [L002](03-command-catalog-fragment.md)|文本命令目录共用段，八个默认位置，空白拒绝与单文件原子写入|
|4|[#478](https://github.com/WJT111222/HeiJinWangChao/pull/478) · [L001](04-offscene-shared-fragment.md)|World 场外共通段十三处，独立定位与摘要|
|5|[#479](https://github.com/WJT111222/HeiJinWangChao/pull/479) · [正文规划](05-adventure-story-explicit.md)|A01、A02，2 个模块、2 个绑定|
|6|[#480](https://github.com/WJT111222/HeiJinWangChao/pull/480) · [阶段稿](06-adventure-stages-explicit.md)|A03、A04、A07 至 A09，3 个模块、6 个绑定|
|7|[#481](https://github.com/WJT111222/HeiJinWangChao/pull/481) · [变量组](07-adventure-variable-groups-explicit.md)|A10 至 A12，12 个模块、12 个绑定。处理 L002 重叠和纯爱普通 NPC 叠加|
|8|[本分支 PR](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+head%3Arefactor%2Fphase2-08-adventure-shared-protocols) · [共享协议](08-adventure-shared-explicit.md)|A05、A06、A13 至 A15，3 个模块、5 个绑定。删除运行时冒险原句表和替换循环|

另有独立维护 [#476](https://github.com/WJT111222/HeiJinWangChao/pull/476)，只调整 `e2e/native-story-pacing.spec.ts` 的联系人历史比对。原有旧哈希和正式请求档案全部保留。它不占上述八项的编号。

## 从绑定追到源文件

[第一阶段 CSV](../phase1/evidence/replacement-adventure.csv) 的“规则位置”列保留原 `src/prompts/adventureText.ts` 行段，“原文”和“目标”列分别给出当时的探索和冒险全文差异。下表每格的 `Axx@行` 对应一条绑定，行号仅用于复核。核对时以 CSV、原主线和历史档案为独立对照。

共同模板相对 `scripts/prompt-fragments/`，同一组的参数在该组根目录 `modes.json` 中，键为规则号下的 `exploration` 与 `adventure`。探索成品相对 `prompts/`，冒险成品相对 `src/prompts/`。同一参数供多个 ID 引用时只维护一次。

|原模块 ID|规则及原文行|共同模板|探索成品|冒险成品|
|---|---|---|---|---|
|`planning.opening`|`A01@106`|`planning/opening.md`|`planning/opening.md`|`adventurePlanning/opening.md`|
|`planning.regular`|`A02@120`|`planning/regular.md`|`planning/regular.md`|`adventurePlanning/regular.md`|
|`stages.opening.entities`|`A03@44、A04@45`|`stages/opening/entities.md`|`stages/opening/entities.md`|`adventureStages/opening/entities.md`|
|`stages.regular.entities`|`A03@44`|`stages/regular/entities.md`|`stages/regular/entities.md`|`adventureStages/regular/entities.md`|
|`shared.04_state_authority`|`A05@2、A15@5`|`shared/04_state_authority.md`|`shared/04_state_authority.md`|`adventureShared/04_state_authority.md`|
|`shared.entity_output`|`A06@23、A14@23`|`shared/entity_output.md`|`shared/entity_output.md`|`adventureShared/entity_output.md`|
|`stages.opening.world`|`A07@44、A08@47、A09@52`|`stages/opening/world.md`|`stages/opening/world.md`|`adventureStages/opening/world.md`|
|`variableGroups.org_gang.init`|`A10@2`|`variables/org_gang/init.md`|`variableGroups/org_gang/init.md`|`adventureVariables/org_gang/init.md`|
|`variableGroups.org_government.init`|`A10@2`|`variables/org_government/init.md`|`variableGroups/org_government/init.md`|`adventureVariables/org_government/init.md`|
|`variableGroups.org_civil.init`|`A10@2`|`variables/org_civil/init.md`|`variableGroups/org_civil/init.md`|`adventureVariables/org_civil/init.md`|
|`variableGroups.org_business.init`|`A10@2`|`variables/org_business/init.md`|`variableGroups/org_business/init.md`|`adventureVariables/org_business/init.md`|
|`variableGroups.npc_ordinary.init`|`A11@2`|`variables/npc_ordinary/init.md`|`variableGroups/npc_ordinary/init.md`|`adventureVariables/npc_ordinary/init.md`|
|`variableGroups.npc_special.init`|`A11@2`|`variables/npc_special/init.md`|`variableGroups/npc_special/init.md`|`adventureVariables/npc_special/init.md`|
|`variableGroups.items.init`|`A11@2`|`variables/items/init.md`|`variableGroups/items/init.md`|`adventureVariables/items/init.md`|
|`variableGroups.protagonist.update`|`A12@2`|`variables/protagonist/update.md`|`variableGroups/protagonist/update.md`|`adventureVariables/protagonist/update.md`|
|`variableGroups.npc_ordinary.update`|`A12@2`|`variables/npc_ordinary/update.md`|`variableGroups/npc_ordinary/update.md`|`adventureVariables/npc_ordinary/update.md`|
|`variableGroups.npc_special.update`|`A12@2`|`variables/npc_special/update.md`|`variableGroups/npc_special/update.md`|`adventureVariables/npc_special/update.md`|
|`variableGroups.items.update`|`A12@2`|`variables/items/update.md`|`variableGroups/items/update.md`|`adventureVariables/items/update.md`|
|`variableGroups.economy.update`|`A12@2`|`variables/economy/update.md`|`variableGroups/economy/update.md`|`adventureVariables/economy/update.md`|
|`shared.01_agency`|`A13@5`|`shared/01_agency.md`|`shared/01_agency.md`|`adventureShared/01_agency.md`|

[正文参数](../../../scripts/prompt-fragments/planning/modes.json) · [阶段参数](../../../scripts/prompt-fragments/stages/modes.json) · [变量参数](../../../scripts/prompt-fragments/variables/modes.json) · [共享参数](../../../scripts/prompt-fragments/shared/modes.json)

所有行共用 [adventureText](../../../src/prompts/adventureText.ts) 一个显式选择入口。[组装器](../../../src/prompts/composer.ts) 和 [浮生](../../../src/assistant/settingsTools.ts) 仅对无玩家覆盖的官方冒险稿作选择。其他 ID 原样返回。编辑器仍用原注册 ID 和探索默认成品。存档未声明玩法时沿用原路径。等值覆盖仍属于玩家，空串及纯空白按原行为省略。文学正文保留原有排除及投影，纯爱普通 NPC 的独立处理仍在选稿后进行。未改加载器、清单、消息边界、占位符、系统流或冻结世界书。

[历史夹具](../../../src/tests/fixtures/adventureContracts.ts) 由四组离线参数组织为 A01 至 A15，保留等值覆盖的原始分组。[原生测试](../../../src/tests/native-request-baseline.test.ts) 逐行对照 CSV 并核对真实消息，[整稿测试](../../../src/tests/adventure-text.test.ts) 验证每个 ID，故意删掉、重复或修改基础句也不会触发搜索替换。[玩家覆盖](../../../src/tests/prompt-overrides.test.ts) 另走实际保存和组装入口。共 127 个原有清单条目，内部成品没有重复注册。

## 六组离线维护

在根目录运行 `node scripts/sync-command-catalog-fragment.mjs [组参数] --list` 查看映射，用 `--check` 只读核对，用 `--sync` 写入实际变化，再复核差异、清单和完整请求。编辑共同源或模式参数后，提交同步产生的成品。若另行获准变更默认正文，按仓库已有流程维护清单。本次没有改动默认正文、清单或请求预期。

|组参数|维护来源，相对 `scripts/prompt-fragments/`|输出关系|
|---|---|---|
|省略|`command-catalog.md` 和 `command-catalog.sha256`|L002，八份默认稿及七份冒险稿|
|`--offscene`|`offscene.md` 和 `offscene.sha256`|L001，五个非组织域的 offscreen 与四个组织域各自的 init_world、offscreen|
|`--planning`|`planning/`|正文规划两对|
|`--stages`|`stages/`|阶段稿三对，不含普通场外|
|`--variables`|`variables/` 与 L002|变量组十二对，同时处理 L002|
|`--shared`|`shared/`|共享协议三对|

L001 与 L002 各自只有一份可编辑共用原文，摘要记录上次同步的共享行。七个变量模板用 `[[L002]]` 引用，另一个主角初始化仍属独立默认稿。L001 对应实际 World 文件，和这八个位置没有交集。维护来源不进入运行时。多次发送同一句的历史行为保留。

同步先核对整组来源和目标，逐文件在同目录完整写入、核读并原子替换。强制退出可能留下临时文件或部分已完成的整稿。核对来源后重跑该组同步和检查即可。单个摘要或成品不会被半写稿覆盖。六组交错及反序同步、双槽、短写和中断见 [共享协议离线测试](../../../src/tests/adventure-shared-sync.test.ts)。

## 证据边界和后续决定

- [原生索引](native-index.tsv)、[文学索引](literary-index.tsv)、[自然样本](literary-natural.tsv) 与 [收官专项](08-adventure-shared-explicit.md) 共同记录对照。使用固定输入的真实序列化 HTTP 字节。自然运行单列，按协议定位浪潮 1203 的动态字段。出站采集与能成功结算的模拟 UI 回合分别计数。
- 本次六组离线检查、原生和文学受控请求、454 文件 10,252 项测试、生产构建、桌面和手机各 85 项关键操作通过。480 份四阶段请求原始字节与主线逐份一致，120 次正式结算和刷新读档均符合预期。适用的真实供应商、真机及自然随机覆盖限制与最终远端结果见第八项报告和 PR 验收附表。
- 保留纯爱投影、文学宿主及原生正文裁剪、模板变量、系统流和输出解析等既有处理。清理范围止于这 25 个冒险绑定。其他重复组、历史阶段编号、三段预算分布提示和与本轮无关的产品问题均未改动。
- 单项回退时，对 8、7、6、5 各按对应报告恢复本组旧选择方式和测试夹具，其他组仍选整稿。回退 7 时同时恢复两处纯爱处理顺序及旧 L002 同步关系。对 4 和 3 可独立撤掉各自来源、摘要、工具入口及专项，保留完整默认稿，3 要先解除变量模板的 L002 引用。1 和 2 只涉及测试和证据，移除前先解除后续依赖，历史档案仍可保留。整阶段回退按 8 到 1 逆序逐项核对共用工具、夹具和最终请求，保留期间其他 PR。无需存档迁移。
- 进入第三阶段前须由负责人确认本轮差异、全部必需检查、完整回归及剩余风险，另行批准范围。当前未开始第三阶段。
