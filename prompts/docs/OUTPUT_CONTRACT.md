# 输出协议、命令类型与校验要求

## 阶段① 正文输出
正文、短期记忆与已开启的行动选项须按顺序输出。创作提纲可放在正文前。短期记忆后可选填 `<变量规划>`，内容可以是 JSON、自由文字或空白。新 Story 保存有界原文；能识别的旧结构可提供辅助提示。创作提纲和原生思考仍与候选、正式存档分开。
叙事流式显示时，只能实时展示解析明确落入正文标签的文本；`【旁白】`代表普通叙述，`【角色名】`只代表角色直接对白（详见`shared/09_dialogue_labels.md`）；任何变量变更可见信息都属于候选，不能在流式时写库。仅`narrative`参加硬最低字数校验，`minNarrativeChars`由玩家任意合法正整数设置（低/中/高档或自定义），具体字符口径须统一；`maxNarrativeChars`只是写进提示词的建议上限，程序不因超出而判失败。

## 阶段② 变量输出
正式新请求使用 `VARIABLE_TEXT_V1`：同次响应依次完整输出 `<thinking>`、`<说明>`、`<命令>`；只执行唯一命令区块内的 `set/add/push 路径 = JSON值` 或 `delete 路径`；真实有限路径和类型由 `TEXT_COMMAND_CATALOG` 给出。`<thinking>`/`<说明>` 不执行，不要求整份模型回复为 JSON。

程序隔离独立坏操作并严格模拟接受集合后，仍保存规范化对象 `{commands: DomainCommand[],rejectedSuggestions:{reason,reference}[],unresolved:string[]}`。已有 JSON 领域候选保持可读可复核；新模型请求不猜测协议、不回退 JSON、不追加修复请求。说明原文不复制到候选，仅记录固定非执行提示。
`DomainCommand` 是严格的 `type` 判别联合，包含 `commandId/type/evidence` 及类型专属的同级字段，不接受旧 group/entityId/payload 包装。旧候选的 JSON 领域命令仍通过结构与副本业务验证；新请求通过 TEXT_COMMAND_CATALOG 的文本映射由程序生成 commandId/evidence/expectedRevision。模型不得自行输出这些程序元数据；候选不直接写入正式状态。

## 阶段③ 世界输出
按 thinking → 说明 → 命令输出；命令块内为严格 JSON 对象`{worldCommands:DomainCommand[],taskCommands:DomainCommand[],eventCommands:DomainCommand[],visibleHooks:{text,revealAfter?}[],unresolved:string[]}`。未来计划仅通过SaveEvent创建和调度，不再重复填写镜像。独立历史使用worldCommands中的RecordHistory。新事件必需startAt、estimatedEndAt、backgroundText、goalText、有效actorRefs；Task仍用dueAt或completionCondition，到期不是自动成功。
**与先前技术文档接口的调整说明：** 因开局世界阶段需要真正初始化场外组织，建议将原`WorldStageResult`扩展一个`worldCommands`字段，仅允许操作场外NPC与组织，代码层须严格校验权限。否则由变量阶段预先建组织将违反“只更新在场NPC”的设计分工。

## 三层不同时间与可见性
程序记录的是**世界真值**（所有已合法提交的真实事件）。主角只知道经感知、告知或媒体合理传播的部分；玩家可只读查看全部正式世界变量；查看不改变角色认知。`hidden`/`npc_private`/`internal`存量字段仍保留角色来源含义，不再屏蔽玩家面板。主角正文/回忆上下文继续按主角知晓范围构造，不复用玩家观察投影。

## 参数占位符（由程序替换，不能让模型自行改）
`{{worldClock}}`、`{{playerName}}`、`{{minNarrativeChars}}`、`{{maxNarrativeChars}}`、`{{immediateMemoryTurns}}`、`{{npcSummaryThreshold}}`、`{{npcId}}`。所有占位符必须在最终发出的消息中消失；若缺值应作为组包错误停止，而不是让AI看到原始花括号。

## 校验最低要求
标签平衡与唯一、命令枚举和对象校验、时间不倒退、同一事实幂等、余额来源、物品归属/数量、NPC在场区分、不同组织Schema、秘密隔离、重大结案时间轴去重。来源证据无法确认时列unresolved或拒绝；不允许生成半段后“尽量提交”。

## 兼容性声明
本协议是面向V0.1的建议可实现格式，与已有技术文档中的数据结构对齐。若Codex实现更可靠的原生JSON schema/工具调用，可以替换传输层，但不能改变各正式正文结果字段、变量指导性质、六主提示词、世界职责和事务边界。


## M3-P1 补充（不改变以上输出结构）

新增输入占位符 `{{worldWeekday}}`，按当前阶段 `worldClock` 的当地日期派生（旧无时区 Z 兼容固定 +08:00），不能成为 AI 可写状态或独立时钟。原版修仙COT仅作非注入参考。M5-P6以用户审定的两套原创叙事规划替代，新增独立thinking顶层块；不引入旧剧情规划标签或额外世界命令。

变量协议中的推荐命令仍不是 M1 实际 COMMAND_CATALOG。P2 必须提供真实目录，缺少目录/类型不匹配时阻止请求或明确失败；本轮未修改 M1 的正式命令、Schema 与原子提交。NPC 记忆补丁中暂不支持的变更只能 unresolved，不能靠自由路径写入。

玩家可见视图与主角认知分别建模；当前玩家全量观察界面与角色知情分别维护；面板不注入Story，不授予任何角色新知识。


## M3-P2 待办：实际命令 Schema 与提示词协议对齐

**M3-P2 状态：真实目录、严格解析和副本候选校验已实现。** 下面保留 P1 差异清单供追溯；采用直接对齐真实类型并拒绝旧包装的策略，没有旧别名或任意 payload 展开适配器。正式回合编排和写库仍属 M4。 本节依据 `src/domain/commands.ts` 的 DomainCommandSchema、`src/domain/drafts.ts` 的 VariableResultSchema/WorldResultSchema、`src/domain/events/schema.ts` 及 common.ts 核对。P1 保留既有输出段落和正式 Schema，不能宣称模型响应已能直接落库。

### 1. 命令对象结构与名称

- [ ] 消除通用包装与真实对象的差异：提示词的 `{commandId,group,type,entityId?,payload,evidence}` 不能直接通过现有严格 Schema。真实命令共同字段只有 `commandId/type/evidence`，其他数据位于各类型规定的同级字段；`group/entityId/payload` 是多余字段，会被拒绝。P2 必须确定并测试规范化契约；不得任意丢字段或将任意 payload 合并进存档。
- [ ] 从真实 Schema 生成/核验 COMMAND_CATALOG。下表是**当前实现清单**，不是旧名称的可直接替换表：

| 实际 type | 除 commandId/type/evidence 外的字段 |
| --- | --- |
| PurchaseItem | account、price、item |
| PurchaseVehicle | account、price、vehicle |
| PurchaseProperty | account、price、property |
| PurchaseOtherAsset | account、price、asset |
| AcquireAsset | asset（property／vehicle／other，不改余额） |
| TransferFunds | from、to、amount |
| ReceiveIncome | income |
| Borrow | account、debt |
| RepayDebt | account、debtId、amount |
| CreateNpc | npc |
| SetEquipment | equipment |
| TransferItem | itemId、from、to |
| SetWorldClock | worldClock |
| SetSceneDescription | 普通回合 Variables 使用 `set weatherText = "…"` 或 `set environmentText = "…"`；每条只写指定的字符串，未指定项保留原值 |
| SaveEvent | event |
| SaveTask | task |
| CreateOrganization | organization |
| RecordOrgRelation | organizationId、relation、reason、faction?（主势力 bind/update/unbind，仅 Variables） |
| RecordOrgKnowledge | organizationId、entry（主角已知的据点或内情；id 与 learnedAt 由程序填写，仅 Variables 逐条追加） |

- [ ] 禁止把提示词旧名称当作已支持：NpcCreated/NpcPatched/NpcMemoryAppended、WorldClockSet、EquipmentSet、BalanceChanged、OrgCreated/OrgPatched、EventPatched/TaskPatched 等均不能直接通过当前 Schema。CreateNpc 不是 NPC 更新；CreateOrganization 不是组织补丁，不能盲目改名来模拟更新。当前没有通用主角补丁、位置/天气更新、NPC 关系/记忆更新、物品数量/状态补丁或房产/其他资产 upsert 命令；需先明确不支持时的 unresolved/拒绝路径，未来扩充命令须单独实现和验证。
- [ ] 以 PurchaseItem/PurchaseVehicle 等领域操作表达交易，不把旧 BalanceChanged 与 ItemCreated 任意拼成等价购买。金额使用**原币整数最小单位**；price/amount等要求正值，付款账户为{currencyId,kind}。提示词当前的 account/oldValue/newValue/reason 通用余额提案不是实际可执行命令。未知余额仍为 null，不猜零；借贷、还款、收入与内部转账须保留各自业务语义。

### 2. 结果、事件、任务与阶段权限

- [x] 世界使用五个顶层数组；变量文本通过编译生成规范化commands/rejectedSuggestions/unresolved候选。visibleHooks.revealAfter可选，unresolved为文本数组。
- [ ] SaveTask 使用完整 task，状态为 planned/active/completed/blocked/cancelled；SaveEvent 使用完整 event，状态为 scheduled/active/resolved/blocked/cancelled。不能混用任务和事件的状态词，也不能把 Patch 误当作完整对象保存。
- [ ] WorldResultSchema 的 worldCommands/taskCommands/eventCommands 在结构上均接受 DomainCommandSchema；仅解析成功不代表符合各数组的阶段职责。P2 须定义并测试每类候选的允许命令及对象范围，禁止世界候选越权修改主角、重复结算现场行动或将后台秘密直接公开；正式工作流与提交仍留待后续阶段。

### 3. P2 必须提供的验证

- [ ] 缺少真实目录时阻止发送或明确失败，不能回退使用旧推荐集合；未知 type、多余字段、错误单位/账户、缺少事件数组等均明确报错。
- [ ] 覆盖真实命令正例、旧包装/旧名称反例、未支持更新列 unresolved、交易整体语义及阶段越权；不以“重命名成功”冒充语义等价。
- [ ] 解析/规范化后仍须经过 Schema、业务语义、引用、版本、证据与幂等校验。候选不直接写库，保持 M1 的补算版本依赖及最终原子提交边界。M3-P2 用真实命令目录、解析器及 Mock API 请求验证差异；候选不直接写库，后续仍需 M4 正式事务编排。


## M3-P2 当前接入边界

上节“ M3-P2 待办”是 P1 的历史差异清单。当前已实现其中的命令目录、严格解析、结构/引用/整批业务验证与阶段权限限制；不支持操作明确拒绝或要求列 unresolved。清单保留用于溯源，不代表新增通用更新命令。M4 正式提交编排和更强的事实语义判断仍待后续实现。

目录直接从现有 Zod 命令 Schema 生成，变量接受十四类真实命令；世界三类数组按实际类型白名单和场外对象进一步限制。未支持类型与旧包装明确失败；不存在的更新应由模型列 unresolved，不做猜测映射。

正文解析严格检查标签顺序、行动选项开关/3～5 条，以及正文移除空白后的 Unicode code point 最低数量（标点和对白标签计数，摘要及其它块不计数）。未知附加顶层标签/内部思考不接受。

金额必须为明确币种的整数最小单位。正文与evidence保留原始叙事，程序不从名称、符号或证据字符串猜测币种。

候选通过 M1 commitCommands 在脱离仓库的副本上模拟，检查归属、余额、引用、时间和整批回滚，不写 SaveRepository；世界变量 pending 时只读旧快照，不冒充正式结算。正文上下文保守选择现场与主角已知资料，不把 NPC 后台知识注入正文；玩家只读观察另行开放，不改变模型认知。

## M4-P2 当前命令能力与候选运行

原十四类保留，新增八类：UpdateProtagonist（白名单人物状态）、UpdateNpc（稳定 ID 的现场变化及有依据关系）、RecordNpcMemory（当回合来源/可见性/知识性质）、CreateLocation（合法层级）、SpendFunds（普通消费）、AcquireItem（无偿获得）、UpdateItem（数量/状态/位置）、LoseItem（遗失解除持有）。每种字段严格来自 COMMAND_CATALOG，不接受任意路径或深合并。
初始同伴新增向后兼容的可选 affinityConfirmed=true 标记；缺失仍表示创角占位，不迁移猜测数值。只有明确的 UpdateNpc.affinityChange 可在候选副本中确认，正式落库仍待 M4-P5。RecordNpcMemory 的转述/推测保留文字标记，不提升成客观事实。
变量阶段每次手动执行先保存 startStageAttempt，保持正文版本与输入；按已选正文、正式 revision、执行/请求版本验证，再保存 validated 变量候选。此处 validated 仅表示程序校验通过的草稿，不是正式世界结算。不执行世界阶段或自动重试，不调用正式 SaveRepository.save。


## 当前World候选运行契约

World 按三段封套输出，命令块沿用 JSON 和 DomainCommand 结构；evidence是非执行说明，不再有证据JSON、来源令牌、中文语义分类或正文锚点。模型自主判断事实与知识传播；程序只检查字段、实体引用、命令权限、时间、生命周期及事务。

任务直接输出resolution和必要handoff，事件直接输出结案字段。交接可概括成果，不要求原文片段。visibleHooks仅内部候选。RecordHistory记录独立历史，模型声明established/reported/suspected，不自动写入角色认知；NPC_KNOWLEDGE仍按ownerNpcId分组。

World没有主角交易、移动、时钟或现场NPC直接更新权限。合法事件记录可以自然概括场内人物的参与，不意味着执行其动作。详细字段与限制以shared/08_world_output.md和COMMAND_CATALOG为准。本文此前M4来源审批/A5语义取消规则已删除，不作为兼容层保留。

## 人物档案与地点更新

主角与现场阶段使用 UpdateProtagonist 更新主角外貌、性格和有据可查的出生日期，使用 UpdateNpcProfile 更新现有人物的外貌、气质、技能和出生日期，也可补全缺失的年龄。年龄由程序按世界时间推算。UpdateLocation 可修改既有地点的名称、描述及上级地点，保留地点 ID 和已有引用。

## 旧草稿的结构化时间预检约定

旧版草稿在 TIME_PREFLIGHT 存在 targetAt 或 endWindow 时可包含以下结构化时间提示：

```json
{"group":"time","subjectHint":"time:interrupt:已提供的候选ID","observedFact":"2027-01-01T03:00:00+08:00","textEvidence":"凌晨03:00，实际敲门声将你唤醒。"}
```

`time:end` 表示实际完成到明确目标或估计窗口内；`time:pause` 表示有正文事实的其他提前停止，不假冒已有事件；`time:interrupt:<id>` 只能指本次合法候选，并停在该节点时间。时间事实的 observedFact 使用 ISO 时间，textEvidence可概括实际行动，不要求逐字引用正文。候选是条件分析，模型仍要判断是否真实可感知、能否打断；没有中断时不得强行制造。时间与实际行为、日期和星期须一致，不可先写完原目标再倒叙补中断。正文流只显示正文，结构化时间事实不混入普通日志。

旧草稿按原约定校验；新正文的普通时间笔记不替代 Variables 的时钟命令。日期与单向性在命令模拟及提交时复核。

## M5-P4 正向耗时与纯历史视角（最新产品规则）

普通回合由 Variables 按实际行动估时，允许零耗时，按偏移比较的实际时刻不得倒退。途中保持当前时区。跨区正式抵达才在同一批次提交两条指令，地点 ID 对应已有地点或合法实体候选。

```text
set worldClock = {"at":"2026-12-20T10:00:00-08:00","timeZone":"America/Los_Angeles","locationId":"la","elapsedSeconds":43200}
set protagonist.locationId = "la"
```

例中本轮从 `2026-12-20T14:00:00+08:00` 开始，实际经过十二小时。已知实际经过秒数才传 `elapsedSeconds`。普通推进仍用带偏移的 ISO 字符串。新开局由 Variables 给出一条当地时钟（同一时刻）或按先后给出两条（起点与终点）。World 与结算使用同一已验证窗口。旧草稿以及关闭变量管理的待定开局沿用合法的结构化开局时间；缺少依据时保留正文，维持待定，不使用设备时间。


纯历史视角是只读当前世界的特殊语义（普通回合现在也允许零耗时）：玩家明确要求切换到其他已有NPC视角，且仅回顾此前已发生的事情。同一次正文请求在变量规划声明：

```json
{"group":"time","subjectHint":"time:retrospective","observedFact":"{\"npcId\":\"npc-a\",\"perspectiveRequest\":\"切换到陈宁的视角\",\"pastRequest\":\"描写他昨天晚上独自经历的事情\",\"temporalScope\":\"past_only\",\"currentPlotAdvances\":false}","textEvidence":"昨天晚上，陈宁独自回顾了此前已知的约定。"}
```

两段Request必须分别是玩家原输入的不同子串，人物必须存在且不是主角，人物身份需在视角请求中明确。不能拿AI自己写的回忆当玩家要求。语义分类由本次正文模型完成；程序严格验证声明、人物和玩家原请求来源，不再要求正文逐字引用，不声称能证明所有自然语言语义。现在的他人视角、NPC当前讲述往事、AI自行闪回或混合当前剧情不得声明past_only。没有有效声明仍按普通时间规则提交，可零耗时但不可倒退。

纯回顾不推进或倒退当前时钟，不接受当前状态变量变更、任务或事件推演、公开线索；World可RecordHistory记录回顾往事，发生时间可模糊，记录时间为当前世界时钟。不新增请求或授权。

## M5-P5 成果、交接与生命周期增量（最新产品契约）

新增严格命令RegisterContact（变量阶段，npcId/reason）和RetireNpc（世界阶段，npcId/expectedIdentityKey/reason/retainMemoryIds）。没有任意字段补丁或新付费阶段。WorldTask新增可选resolution和handoff，具体字段以COMMAND_CATALOG导出的真实JSON Schema及shared/08为准；模型直接输出结构化成果，程序不再从evidence重建结果。

同批实体依赖按结构化ID排序且无环；允许按真实时间释放占用和按需承接，取代上文M4-P3同批禁止接力的旧限制。新任务不改变原执行者，只有实际传递的内容可以成为接收者知识，隐藏事件参与者不等于知情者。无后续必要时直接结束，不造接班任务。正文标签、六套主提示词、NPC私有认知权限和正式回合原子提交保持原有架构。Save schema为V4，包含contactNpcIds/retiredNpcs/contactReviewNpcIds；旧档联系人身份待确认与永久联系人分开保护，保留revision、journal和回执。已终结任务新增的可选成果与交接字段兼容旧对象，无来源的旧终态不补造实际成果或时间。

退场保留的必要材料使用现有memories.long；可选retiredNpcSource记录npcId/sourceMemoryId/knowledgeKind/knowledgeSource，只标记局部历史来源，不作为整回合压缩覆盖。未公开材料保持internal，不进入普通正文、玩家记忆、变量认知输入或其他人物认知资料。新生成的终态任务由模型直接填写结构合法的resolution并保存候选；正式提交保持完整候选指纹一致性，缺少该元数据的旧待提交候选明确补算，不在提交事务内静默改候选。


### PR #22 第二轮：修复首轮审查三项问题

正式save升级V4，新增contactReviewNpcIds以区分旧档临时保护与contactNpcIds。V1/V2及旧V3预览经过严格迁移；真实登记凭据及初始同伴保持联系人，其余需要复核者保留完整实体。RetireNpc可选contactReview只用于待确认身份的受限复核，不是解除正式联系人保护。

TaskHandoff.summaryBasis?={mode:"faithful_summary",resultExcerpt}允许有可靠原文锚点的忠实概括；保留实体、时间、传递渠道、权限和知识性质，取消fact与content逐字相等要求。task:成果事实不含handoff、目标或理由；task-plan:为计划资料；handoff:为接收者知识，reported不因任务结案变为事实。旧字段和逐字交接仍可读，候选指纹、CAS和正式事务不变。

### PR #22 第二轮审查：成果认知分层及未索引历史

decision.resultKnowledge?与resolution.resultKnowledge?使用同一严格结构{facts:string[],reported:string[],suspected:string[]}。完整result原样保留且只作为task-result:<id>的statement资料；task:<id>只暴露程序终态/时间及明确facts，不能从整段result中截取举报内容充当世界真值。缺少分类的旧成果不补造facts，已提交状态、原文及reported交接仍可使用。observed交接需原始锚点属于明确事实。全部分类在同次世界请求内完成，不增加AI裁判，元数据继续由程序从凭据和当前回合重建。

contactReviewNpcIds中的旧人物只要存在旧journal或公开记忆，就不能用缺少关联ID来证明从未联系，保守暂缓no_known_connection。当前不具备独立可信的玩家删除确认入口，player_confirmed和playerConfirmation仅兼容存量格式，不能授予退场权限；自由文本子串和AI正文均不是删除授权。不增加玩家设置，不解除真正联系人保护。新增字段均可选，保持V4及旧档迁移兼容；旧待提交候选若违反新边界应显式补算，不静默改写。


### PR #22 第三轮审查：事件混合成果与文本授权缺口

WorldEvent.resultKnowledge?沿用任务现有严格分类，不新增AI阶段。resolved/cancelled事件由程序从decision.resultKnowledge重建并核对；非终态不得预存分类。event:只投影结案元数据和明确facts，event-result:保留自由标题、resolutionText及reported/suspected标签，性质始终statement；event-plan:保留计划资料，性质为plan。旧已结案事件缺字段仍可读取，保留原文且不补造facts。隐藏/非完全公开事件的新来源继续worldEventOnly保护，公开事实投影也不包含未经分类的标题或引述。

文本存在不证明玩家肯定授权。没有可信独立确认交互时，待复核旧人的player_confirmed在世界验证和领域模拟两层均拒绝，包括真实肯定文本。旧字段继续可读，历史回执不改写；旧待提交的不安全删除候选须重新生成世界候选。有历史者保留完整实体，无历史且无联系迹象的临时人物仍可按原流程安全退出。未新增玩家设置、中文关键词分类器或联系人管理UI；事实分类语义仍由原世界AI负责，程序验证明确类型、来源、状态和事务边界。

## M5-P6：项目规划与原生公开内容

正文和短期记忆须完整；thinking 和变量规划可选，行动选项服从玩家设置。保留标签唯一、不嵌套。创作提纲只供临时查看；原生公开思考与正文分别处理。截断仍须按正文完整性校验，不自动重发。

## M8-P0A 变量候选最小必要校验

evidence保持原字符串Schema，作为来源说明，不是逐字引用证明。AI负责计划/否定/事实、关系及技能变化的语义判断；程序不使用factEvidence/completedPayment或金额文本正则拒绝变量候选。严格JSON、命令白名单、原币整数最小单位、余额、归属、引用、场景一致性、NPC知识类型与权限、生命周期和时间完整性、CAS、幂等及原子提交继续保留。可隔离的非法命令及依赖组被拒绝，无关操作可以在同一原子事务中保存。空命令与全跳过使用不同的程序结算摘要。

失败安全分类：invalid_json、schema_fields、data_integrity、amount_balance、time_data、candidate_conflict，以及既有permission。可查看白名单字段路径/命令类型/序号，不包含值、原始校验异常、NPC私有内容或供应商响应。World同样不做自然语言来源审批；角色上下文按身份与可见性隔离。

## 当前事件生命周期（本次产品决策优先）

World的eventCommands允许SaveEvent、DeleteEvent。DeleteEvent(eventId,expectedStatus,reason)清理无未处理入场或必要引用的终态，不按impact判断资格。历史不依赖清理或正式事件；worldCommands的RecordHistory按下述独立结构记录。均保留稳定commandId/evidence、引用、版本、整批模拟和原子事务保护。

EVENT_SCHEDULE含正式时间至变量投影时间内（包括积压）的可处理场外到期事件；同一World请求按时间和依赖推演。正常结束、失败、取消、合理延期均可，无需强制后继；延期的下一预计时间必须晚于本轮窗口。未来事件从正式events按status和日期派生，没有额外写入通道。旧缺预计时间的事件只读兼容并列unplannedLegacy，不补造历史日期。

Variables只通过TEXT_COMMAND_CATALOG的`set events[id].sceneState`更新已有现场事件的有限状态字段，不规划全新后台事件。新事件规划归World。普通Task保留原有独立语义，不因本次Event调度被强制要求dueAt。权威细则见`docs/WORLD_EVENT_LIFECYCLE.md`。

## 新开局生活初始化

`set opening.initialState = {weatherText?,environmentText?,cash?,onlineBalance?,expectedIncomes?}` 映射 `InitializeOpeningState(changes)`。仅新创角显式持有 `openingInitializationPending=true` 的未结算开局可使用一次，普通回合、旧档无标记和World均禁用。首次正式结算关闭该入口，即使模型没有输出初始化命令也不增加审批门槛。

只填空环境及null余额，已有明确值（包括0）不能覆盖。expectedIncomes复用IncomeRecord，每条含稳定id、source、整数amount、currencyId、status=expected、account、scheduleText，可选合法expectedAt不早于本轮候选时间；禁止receivedAt/sourceTurnId。预期记录不会入账，原有资金不是本幕收入。实际到账继续ReceiveIncome并使用新的记录ID；当前没有自动发薪或预期收入核销功能。初始化与普通命令同批模拟、同事务提交，不另存中间状态。

## 当前独立历史协议（V6）

RecordHistory通用字段为commandId/type/evidence，entry={id,title,summary,knowledgeKind,occurredAt?,occurredTimeText?,sourceRef?,sourceText?,actorRefs?,locationId?,eventId?,relatedEntryIds?}。发生日期未知时不强行填写occurredAt，可用模糊文字或省略；recordedAt/sourceTurnId由程序添加。knowledgeKind只接受established/reported/suspected。事件关联和重要等级不是历史准入条件，不根据事实真假或文字相似度审批。一个事件可有不同ID的多条新披露，relatedEntryIds关联已有或同批历史。引用和日期必须合法；历史不授予主角或NPC知识。

Story可只回执本幕实际处理的部分pending，余项继续pending。Variables中主角移动自动将未明确同行的原在场NPC设为离场并保持原地点；明确同行者更新地点。NPC可以有多个planned/active/blocked任务；任务归属、终态与交接顺序不变。World可调整事件当前actorRefs，不得改写原startAt或代替主角执行操作。

本协议只读写V6，不迁移旧测试存档，不保留旧时间线或旧World顶层字段双轨兼容。无法读取的旧记录可原样导出或由玩家主动删除。

## NPC V2 第三批增量
正式GameState V9，人物仍仅ordinary/special；V6/V7/V8经严格迁移兼容。原始记忆统一npc.memories，私人资料休眠不进入AI输入。新增Variables领域命令PromoteNpc（npcId/identityKey/expectedRevision/profile?）只升级或完善待补资料，不提供降级；文本入口为set npc[id].specialProfile，空对象仅恢复既有休眠资料。玩家ordinary选择禁止AI重升，special保留玩家意图；profilePending明确表示缺资料，不代表已发生经历。
UpdateNpc新增phoneContact/usualLocations、特殊人物detailedBackground/habits/relationshipNetwork字段；只写明确引用与指定对象，不自动传播电话、住址或关系。privateProfile七字段仍走原路径和不可覆盖初次经历约束。玩家管理使用独立CAS及草稿版本/epoch，不写剧情、不推进时钟、不请求AI；World不取得上述新增写权限。

### UpdateOrganization：组织当前状态更新

`{commandId,evidence,type:'UpdateOrganization',organizationId,expectedRevision,changes,financialBasis?}` 按组织现有类型白名单局部更新。`id/kind/protagonistRelation/relationHistory`不可覆盖；主角关系仍用RecordOrgRelation。Variables文本为 `set organizations[id].state = {...changes,financialBasis?}`，程序拆分元数据并注入正式版本；World不能覆盖本轮Variables已写字段。

共通字段为name/description/keyNpcIds/currentTaskIds/leadership/relations；类型专有字段见实际目录。leadership保存职位、普通渠道可知姓名（未知null）及可选说明/已有npcId，隐秘身份不绑定公开入口；relations每目标一个当前项、可空、可单向。旧businessRelations文字不猜ID。

仅gang.funds和business.assetsEstimate/liquidityEstimate可更新组织金额，必须financialBasis={at,note}且at不晚于当前时钟，非负安全整数人民币分。不是主角交易，不增减玩家余额。World原创建金额限制不变。非法引用、类型和版本仍整批拒绝，没有关键词、逐字来源匹配或文学审批。

## V10 测试期清理（正式发布前存档重置）
存档 schemaVersion 升至 10，只读取 V10；V6–V9 迁移代码移除，旧档提示重新开局且不覆盖原始数据。随存档重置删除：RetireNpc 命令、retiredNpcs 退场表、contactReviewNpcIds 旧档复核名单、长期记忆的 retiredNpcSource 标记。好感写入统一为 set npc[id].affinityChange={to,reason,relationshipText}：模型写终值、本回合具体原因与当前关系描述，前值由程序读取（未确认初始同伴为 null），不再接受模型填写 from，也不再提供纯数值 set/add npc[id].affinity。提示词侧同步移除旧 JSON 双轨（legacy/variables_json）与上述机制的兼容说明；04/05 统一为三阶段共用版本，组织 init 的 World 建档变体改为 variableGroups/*/init_world.md。

**手机消息**：人物阶段的 `RecordPhoneMessage` 从 `push npc[id].phoneMessages` 编译，保留正文消息或通话原话；场外阶段的 `SchedulePhoneMessage` 按稳定消息 ID 排期，正式回合结算时投递到期来信。

**纯爱档的阶段协议**

Story 只读 `PURE_LOVE_CONTEXT`，人物与实体读取当前段落和相关共同记录，World 读取本轮有效候选投影。主角与现场沿用原职责。其他阶段关闭时不接管写入。已存日记仅向 World 和独立日记请求提供该人物上次成功写作的游戏时间 `lastDiaryAt`，不提供正文、标题、摘要或片段。

- 人物与实体通过 `set pureLove.changes = [...]` 提交一组有序增量，编译为 `ApplyPureLoveChanges`。每项引用 `npcId`、`identityKey` 和 `segmentId`。关系事实由本阶段的 AI 判断，`establish` 和 `end` 与同一人物的 `CreateNpc` 或 `UpdateNpc` 关系描述写入关联。同一人同回合多次变更可共用最终关系描述。程序按顺序补入命令引用，只核对结构、权限和引用，变更说明仅供追溯。开局指定与手动选择仍走独立存档操作。
- 同组可写 `livingSituation`、`timeline`、`correctTimeline`、`keepsake`、`promise`、`jointPlan`。纪念物独立于背包。子女用 `child` 登记或更正，`discloseChild` 更新知情，`removeChild` 移除错误关联，均引用原段落和子女稳定身份。完整字段以 `TEXT_COMMAND_CATALOG` 为准。
- 场外与网络通过 `worldCommands` 提交一条 `ApplyPureLoveBackground` 增量，引用现役段落、人物稳定身份和正式 `BASE_SAVE_REVISION`。只写 `changes.activity`（`text`、`startedAt`、`expectedEndAt`）、`innerThought` 和 `longTermGoals` 中有变化的项。延续同一活动时可省略 `startedAt` 保留原值。观察档案不改变 NPC，也不授予场外阶段任何额外 NPC 写入权限。无变化时省略命令。
- 仅 World 可在命令 JSON 顶层附一个可选 `diaryRequest`，从 `DIARY_TARGETS` 照填 `npcId`、`identityKey`、`segmentId`，另用 `reason` 简述缘由（最多 200 个字符）。目标为现役对象或本轮分手、离婚的原段落。纯过去视角和自动日记关闭时不提供目标。无效建议单独丢弃，正常命令仍按原规则校验。正常回合成功提交后才释放独立日记任务，日记响应只写原文，不更新游戏变量。

**后宫家庭事务**：人物与实体和主角与现场共用正式文本路径 `set harem.changes = [...]`，编译为 `ApplyHaremChanges`。玩家明确要求时可直接登记成年角色，无需补写剧情。地位为 0～100，允许并列。子女建档与家庭关系共用结算。World 不能写 `ApplyHaremChanges`；它只读家庭事实，并可用 `ApplyHaremBackground`（changes 仅含 plan、pair、overview）推进离场成员的计划、离场成员之间的关系和家庭总体局势，不碰在场成员和本回合 Variables 已写的同一项。现场阶段可补登、退出和更新地位。兼容的 push harem.members 表明登记意图，npc[id].statusValue 仅可调整现役成员地位。子女与亲子知情仍属于人物与实体。妊娠按 NPC 实际性别启用。人物与实体用 pregnancy 更新女性成员档案。纯爱使用 set pureLove.changes 的 pregnancy 操作，沿用同一记录结构并引用伴侣段落。两种模式的妊娠结果均不创建子女。child 按 childNpcId 登记或更正 parentNpcId、kinship、bornAt、visibility，保留首次登记来源并追加更正来源。removeChild 用 childNpcId 和 reason 移除错误记录。

普通回合的场外与网络阶段可通过 `worldCommands` 提交零到五条 `SeedTopic`，参考 `TIME_WINDOW` 的游戏时间跨度决定数量。每条提供公开标题、概要、是否与主角有关、过期时间和可选来源事件 ID。热榜只展示关联现存主事件的有效公开种子。场外阶段根据剧情判断信息是否已经公开；主角私下获知的详情不能据此登榜。同一主事件只展示最新公开种子的标题与概要。开局和回顾往事不加载此命令。帖子、评论与楼中楼在玩家打开话题时按需展开，或由玩家手动刷新另生成一批，两者均存入本机缓存。

**朋友圈**：在场外与网络阶段的 `worldCommands` 中，`PublishMoment` 发布动态，`LikeMoment` 添加 NPC 点赞，`CommentMoment` 写入 NPC 评论。按本回合游戏时间窗口执行，引用不存在或越界的单条命令按部分结算隔离。开关关闭或回顾往事时不提供这三条命令。

## 主角与现场的资产、收入与债务

| 文本入口 | 写入内容 |
| --- | --- |
| `set economy.assets[id].disposition` | 编译为 `DisposeAsset`，值为 `{action,reason,to?,income?}`。适用房产、车辆和其他资产，按原 ID 查找主角拥有的资产。action 为 sold、transferred、lost 或 destroyed，拆除按 destroyed 记。转让必须给 `to={kind,id}`，出售可给明确买家，两者的接收人均限已存在的 NPC 或组织。实际收到售价时可用 `income={id,source,amount,account,receivedAt}` 随处置一次结算。程序沿用原收入入账及时间规则，其他处置无收入字段。原 ID、抵押关联及处置经过可追查，失去持有状态的资产退出持有清单。 |
| `set economy.assets[id].reacquisition` | 编译为 `ReacquireAsset`，依据处置历史，沿用原资产 ID 并恢复主角所有权。已售或转让资产可用 `{action:"purchased",from,account,price,reason,statusText}` 买回，按原购入规则扣款一次。返还用 `{action:"returned",from,reason,statusText}`。买回和返还的 from 均须匹配当前持有的 NPC 或组织，档案无所有者时用 null。找回用 `{action:"found",reason,statusText}`，适用已遗失资产。返还和找回均无交易，原取得、抵押和处置历史保留。 |
| `set economy.assets[id].details` | 编译为 `UpdateAssetDetails`，值为 `{kind,changes}`。所有类型可改 name，房产可改 ownershipText，车辆可改 model、plate 和 locationId（后两项可用 null 清除），其他资产可改 category 和 details。实际字段详见目录。 |
| `set economy.properties[id].valuation`、`set economy.vehicles[id].valuation`、`set economy.otherAssets[id].valuation` | 将 `{estimatedValue,statusText}` 编译为 UpdateAssetValuation，更新主角已有资产的整数分估值和说明。经营收益留在说明，实际到账走原收入命令。 |
| `set economy.incomes[id].expected` | 编译为 `SetExpectedIncome`，用 `{source,amount,currencyId,account,scheduleText,expectedAt?}` 登记或修改预期收入，结构沿用开局 expectedIncomes，由程序管理 ID 和状态。将值设为 null 终止计划并保留记录。实际收款用新的到账记录 ID，计划本身不入账。 |
| `set economy.cash`、`set economy.onlineBalance` | `EstablishBalance` 用非负整数分补填仍为 null 的账户，在开局、普通回合和旧档都可用。已知金额（含零）走交易命令。 |
| `push economy.debts[id].increases` | `IncreaseDebt` 接收 `{amount,kind,reason,account?}`。利息、罚息和其他增加只加未偿金额。追加借款同时增加本金，指定账户时同时入账。未偿金额可高于本金。 |
| `set economy.debts[id].terms` | 编译为 `UpdateDebtTerms`，只更新既有 active 或 disputed 债务的 creditor、dueAt（可用 null 清除）、repaymentTerms、collateralAssetIds、mortgagePropertyIds、autoPaymentAuthorized 或 status。collateralAssetIds 可含普通房产抵押。明确设置 mortgagePropertyIds 时，以该列表同步属于此债务的双向房贷链接，所列房产必须在更新后的抵押清单中。换挂时，active 或 disputed 的旧房贷须先解除房产链接，repaid 或 cancelled 的旧房贷及其抵押历史保留。省略 mortgagePropertyIds 时仅移除不再抵押的房产链接。可记录 active、disputed、cancelled；principal 和 outstanding 仅在对应金额为 null 时各补填一次，保留原历史和来源。借款、实际偿还和还清沿用原结算权限。 |

仅在剧情明确发生变化或更正明显错误时修改。主角与现场还可通过 `set protagonist.name/gender/background`、`set npc[id].background`、`set items[id].name` 更正资料，保留原 ID；talentId 保持原权限。普通与特殊 NPC 的基础背景共用 UpdateNpcProfile，详细背景仍由 UpdateNpc 处理。

已绑定系统的主角与现场可用 `set system.updateTask = {taskId,changes:{goal?,condition?,deadline?,startsAt?,locationId?,reward?}}` 修改进行中的任务。签到仍须有效时段和地点，奖励由程序按 rewardCaps 上限处理。用 `set system.resolveTask = {taskId,outcome:"cancelled"}` 可取消进行中的普通或签到任务，无期限限制，不发奖励或扣分。

### 生日、外貌和地点

普通和特殊 NPC 建档优先使用明确的 `birthDate = {year?, month, day}` 或周岁 `age`。没有精确记录时按已有剧情资料和游戏年代估算周岁，无法判断时省略。主角与现场阶段可用 `set npc[id].age = 30` 为缺少年龄和完整出生日期的 NPC 补全周岁，保留已登记的生日月日。生日与剧情明确事实冲突时可用原有的 `birthDate` 更正入口；主角更正生日须包含年份。程序按游戏日历推算出生年份和年龄，正文阶段可读取近期生日线索。

主角与现场阶段也可在剧情确立变化时更新主角的 `appearance`、`personality`，以及已有 NPC 的 `appearance`、`temperament`、`skills`。

新地点可带 `description`。主角与现场阶段用 `set locations[id].state = {name?, description?, parentId?}` 修改已存在地点，省略字段保持原值，`parentId: null` 清除上级位置。沿用地点 ID 与已有引用。

## 多币种结算
RegisterCurrency由主角与现场登记币种定义，同一候选先登记再引用。ExchangeFunds结算一次实际兑换，程序按方向、原币整数最小单位、报价与明确费用计算，查询折合仅用于只读计算。
