# 03 · 源码重复、出站重复与维护成本

**实测。** 沿用 [docs/refactor-final-audit.md:327](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/docs/refactor-final-audit.md#L327) 的文件和长行口径，现为 **119 份 Markdown、83 组、47 份参与文件**。#371 的历史数字为 85 组。两个重点句仍跨 13 和 8 个文件。文件集合和内容都已变，净差两组不能说明具体消除了两项维护问题。

## 可复查的算法与证据

[逐组清单](evidence/duplicate-groups.csv) 以 L、P、F、N 分别标识完整行、段落、文件和近似行。含短摘录、全文指纹、行号、模式与阶段、长度、同发样本、适用域和归并条件。组之间可相互包含，四行数字不能累加。模式列用开局/普通表示时点，未限冒险的来源同时适用两种玩法，具体文本变体须对照 05。

|口径|结果|解释|
|---|---:|---|
|文件字节相同|1 组|全部 127 个资源只有 126 种内容。F124，短转中和中转长两个记忆文件各 249 码点，任务和设置仍独立|
|逐行去首尾空白后 ≥50 码点，至少两个不同文件|83 组|`prompts/` 中排除 docs 的 Markdown，共 906 次符合长度、760 个不同值。跨文件组计 229 次，首份外 **20,087 码点**，保留标点、内部空格和繁简差异。此数是源码复本体积上界|
|空行分隔的完整连续段落|40 组|按空白行切分，从非空白首字符的段首到本段末尾，保留内部换行，去文件尾换行，取 ≥50 码点并跨文件逐字相同。单行段落也可能已计 L|
|近似完整长行|8 对|对不同完整行的连续三码点集合取交集大小除以并集大小，≥0.70 且至少一组来源跨文件。阈值只用于离线找相似样本。右列匹配量为 SequenceMatcher 关闭 autojunk 的相同块长度和。不能当作可删除字数|
|两类静态文本交集|2 条|用 TypeScript AST 提取 src 和 experiments 非测试实现中字符串、模板文字片段，排除导入导出等，对切行后 ≥50 的 656 个不同值求完整行交集。范围和分支见 01b|
|内置文学相同词条|108 组|另按 [词条原文](evidence/literary-entries.csv) 内容哈希、≥50 码点、至少两个词条，含默认关闭，260 次、首份外 89,555 码点。[逐组位置](evidence/literary-duplicates.csv) 用词条名、ID 与指纹索引原文。上游版本独立保留，严禁据此去重|

**分布。** 按每组涉及的目录集合互斥计数。阶段 16、写作 7、记忆 3、变量组 57。变量组内有普通 NPC 独有 2、特殊独有 16、两类 NPC 共用 11、物品独有 9、主角独有 5、经济独有 1、仅组织各类 11、跨类别 2。N125 涉及初始化，N126 是资产回购，N127 为两种回合的文风预检，N128–130 是三类组织示例，N131 为城市推演，N132 为系统通知。近似行通常包含需要保留的例外。

## 分开看 A、B、C、D

- **A 源码重复维护候选。** 文件相同只证明存在复本。L011 的「主势力仅现场阶段写」在四份 update 第 5 行，已有 [scripts/prompt-fragments/faction-rule.md:1](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/prompt-fragments/faction-rule.md#L1) 作唯一来源，[scripts/sync-faction-prompt.mjs:9](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/scripts/sync-faction-prompt.mjs#L9) 同步并由专测约束，不能再算四处手工维护。相反，L001/002 的相同原句在对应 Markdown 中直接维护。
- **B 同一请求内重复。** 对 96 份原生、正式捕获 18 份 OpenAI、文学矩阵中 72 份 OpenAI 共 186 个样本，直接解析已序列化主体。逐条取字符串型 messages.content，拆完整长行，在每个请求内部计数。同一消息也可重复，后缀 @ 为一基消息号。工具嵌套、目录 JSON 子字段、改写后的近义规则不按换行强拆。90 个样本有至少一组，命中 **22 种**重复行，其中 20 种与 L 相交，另为 W003 和 W006。[逐体位置](evidence/wire-repeats.csv) 可复核。按完整空白段和近似对另有 8 组与 3 对同发。夹具有交集，不能外推玩家概率。未观测不说明永不重复。
- **C 独立调用需要自足。** F124 同文任务分两次调用，不能互相借用规则。L004–007 虽各有多份，样本里均未同发。开局/普通和风格开关常互斥。不同模型、不同会话也无法依赖上一次请求中的命令定义。
- **D 有依据的强调。** [src/prompts/formatTail.ts:4](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/formatTail.ts#L4) 注明在生成点附近再放格式骨架。W003 同时来自 [prompts/shared/08_world_output.md:5](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/shared/08_world_output.md#L5) 与 formatTail.ts:61。A、B、D 可同时成立。其余未有明确设计依据的重复均保留意图未定，尤其是同域内重复和跨层协议说明。

|组|原文定位和数量|同一请求内观察|维护判断与回归风险|
|---|---|---|---|
|L001|「共通校验」13 处，每份 115 码点，额外 1,380，见 [prompts/variableGroups/org_gang/offscreen.md:6](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/variableGroups/org_gang/offscreen.md#L6)|30 份样本重复，单体至多 10 次|NPC、场外、四类组织、未自然选中的域都存在。合源需保留每个域的独立命中和阶段可见性|
|L002|「只用TEXT_COMMAND_CATALOG列明」8 处，每份 156，额外 1,092，见 [prompts/variableGroups/protagonist/init.md:17](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/variableGroups/protagonist/init.md#L17)|60 份重复，单体至多 2 次|主角、物品、两类 NPC 的 init/update。不可错带到 World 的 JSON 命令|
|L003|「新组织用set organizations[id]」8 处，每份 55|23 份重复，单体至多 4 次|组织建档示例有类型差异，保留具体角色和路径|
|L011|四份势力段落，每份 368|20 份重复，单体至多 4 次|单源仍同发。是现成的反例|
|W006|[src/prompts/adventureText.ts:25](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/adventureText.ts#L25) 作用于普通和特殊 NPC 初始化第二行|冒险开局 Entities 中共同出现|来自展开结果，单看源码长行会漏列。原文匹配风险见 05|

第二条 TS 完整交集是 [prompts/shared/04_state_authority.md:5](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/shared/04_state_authority.md#L5) 与 adventureText.ts:33 的变量管理关闭说明。它在 TS 中承担源锚，不代表两条消息同时发送。

## 人工语义核对

以下是分层核对的代表组。它们可能与上表交叉，不给出全库语义重复率。相同字段名和条件例外不能折算为重复字符。出站判断依据当前夹具及目录分支，精确同句次数以 B 为准。这里的统一是让维护者同时找到对应位置。

|主题与代表原文|直接维护点及生效范围|同发、意图与统一边界|
|---|---|---|
|S1 联系人独立于现场|[prompts/shared/entity_output.md:26](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/shared/entity_output.md#L26)、[prompts/variableGroups/npc_ordinary/update.md:6](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/variableGroups/npc_ordinary/update.md#L6)、[prompts/shared/07_command_output.md:24](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/shared/07_command_output.md#L24)、[src/executors/variableText/catalog.ts:205](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/executors/variableText/catalog.ts#L205) 两条分支|两种玩法 Entities 有优先登记和建档，Variables 负责补漏。目录与提示可同发，跨阶段分工需保留。不能把建档许可写成所有阶段通用规则|
|S2 本幕起止与实际抵达|07_command_output.md:28–29、catalog.ts:97、217、[prompts/shared/03_time_events.md:1](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/shared/03_time_events.md#L1)|现场存在规则、路径、示例与时间上下文多种表达。顺序、偏移和开局/普通差异影响候选。合源只宜针对相同结构示例|
|S3 付款、物品参考价、兑换|07_command_output.md:30–32、catalog.ts:193、202–203、[prompts/variableGroups/economy/update.md:19](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/variableGroups/economy/update.md#L19)|现场同发，业务指导和机器可写路径互补，资产原币与成交额不可互换。重合字段可建立离线定位关系|
|S4 场外命令来源和字段|08_world_output.md:10–11、[src/services/validation/commandCatalog.ts:190](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/validation/commandCatalog.ts#L190)、context.ts:410|World 文字协议与生成目录同发，evidence 说明及结构示例分层。不能把生成 Schema 当成全部写作说明|
|S5 主角选择、知情范围|[prompts/shared/01_agency.md:1](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/shared/01_agency.md#L1)、[src/prompts/sharedContext.ts:121](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/sharedContext.ts#L121)、[src/prompts/literaryStory.ts:6](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/literaryStory.ts#L6)|共享说明、作者视角资料与文学投影对同一事实分层。适用模式和角色不同，真实发送可并存，明确属于文学投影的部分冻结|

**额外静态发现。** 生图转换开启且任务为居家照时，[queue.ts:78–105](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/images/queue.ts#L78) 将同一个非空 home 模板加入 user 原料及 system 说明。默认模板 43 码点，低于长行阈值。这是源路径推断，尚无该任务的 HTTP 实测。是否有意强调待确认，保持现状。

**结论。** 最适合先试的是两组相同原句的离线单源维护。按现状 21 个展开位置可由两个维护点生成，改动审阅仍必须展示全部展开文件和完整请求。此估算不承诺减少任何一次发送。
