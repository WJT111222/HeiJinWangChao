# 04　探索与冒险的四阶段差异

**原生冒险在同一套四阶段流程上多出四个专属模块，同时改写共享语句、选择组织域、传递城市规划、投影档案。** 所以只按模块 ID 做集合差，既会漏掉同 ID 不同内容，也容易把不同存档的组织数量当成模式差异。探索同样有场外任务、事件推进和新建组织能力。[路线图 #140](https://github.com/WJT111222/HeiJinWangChao/issues/140) 将双游玩模式列为 1.1.0 的既有能力。[#371](https://github.com/WJT111222/HeiJinWangChao/issues/371) 要求复核三个变量阶段。此处同时覆盖正文，比较依据为 `bf6616b485c2dc80fec48b6ead4672a9063bf7c3`。

## 1　实测方法与边界

[逐请求明细](evidence/mode-requests.csv)记录 56 份合成出站的有序消息来源、角色数量、变量域、变化字段、完整请求体字节及 SHA-256。没有提交请求原文。表中「探／冒」表示游玩模式，「开／普」为回合类型，「文／人／现／外」依次表示 Story、Entities、Variables、World。空白对照列表示参照组，空白变化列表示该项无差异。

- **空、全**。使用 [organizationDomainFixture](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/fixtures/organizationDomainScenarios.ts#L20-L42)，已结算 0 或 2 轮，正式组织分别为空或四类各一，无上游组织候选。每对只换 `playMode` 及其内置原稿。两类组织存量 × 两种玩法 × 两个回合类型 × 四阶段，共 32 份。使用默认设置、原生 Story、官方世界书、同一主角与重庆开局、固定行动与已选正文。每阶段单独构造输入，沿用夹具时钟，不模拟创角从待定时间到落库的全过程。
- **覆、纯**。另取冒全分别为冒险替换涉及的 20 个模块写入等值原文覆盖，或将情感模式设为纯爱并使用 `emptyPureLove()`，共 16 份。参照为冒全。未写真实浏览器存储。
- **交**。从冒空构造 8 份交接样本。开局加目标 `gang=1、business=2`。现场、场外的实体候选给定 `cityPlan = 本次城市计划，涉及公共登记。`、空命令和修订号 1。场外再给已校验的同一时刻时钟候选，命令 ID 为 `clock`，说明为「核对登记」。用于观察实际投影，表中变化同时含候选差异。仅这一组的 World 为 `variablePending=false`，其余 World 均为预览请求。
- **测量**。固定夹具时刻和 UUID，按 [现有捕获入口](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/fixtures/promptRequestScenarios.ts#L50-L90) 注入本地 Mock，OpenAI 非流式，原序列化器产生字符串后返回合成 401，断言每个样本调用一次生成且仅发出一份请求。直接计量 `init.body` UTF-8，不计头部。按 [runtime.ts:164–165](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L164-L165) 对齐格式确认开关，再用 `composePrompt().messageSources` 对应出站消息。逐一核实重组消息、捕获消息与请求体内 `messages` 一致。将稳定、动态两份 JSON 容器解码后逐字段比较。单独请求之和不能推断实际玩家每轮调用次数、生成质量或 Token 消耗。与[第 07 章](07-request-composition.md)不同夹具的绝对体积不混用。

**采集纠正记录**。初次临时采集漏设纯爱档案，构造到首份纯爱输入时得到 `configuration`。独立调用组装器时还漏传了渠道的格式确认开关，导致 Story 消息对不上实际捕获。改用仓库夹具的空档案并按真实配置对齐开关后，从头采集上述 56 份，未修改仓库夹具和断言。

### 八组对照

每格顺序为探索 → 冒险。字节计完整请求体，模块数不含两个上下文容器及最终提醒。A 编号对应[逐条原文与替换目标](evidence/replacement-adventure.csv)。八行都发生 A05、A13、A15，表内只写此外的替换。四类组织顺序为 gang、government、civil、business。

| 回合阶段 | 空组织模块数 | 空组织字节 | 四类齐全字节 | 增量模块与改写 |
|---|---:|---:|---:|---|
| 开局正文 | 25 → 26 | 95,517 → 96,200 | 96,790 → 97,473 | + adventure.story，A01 |
| 开局人物 | 11 → 16 | 114,309 → 122,503 | 120,885 → 123,776 | + adventure.entities，空档另加 4 个组织 init，A03/04/06/10/11/14 |
| 开局现场 | 12 → 13 | 123,182 → 124,117 | 129,758 → 130,801 | + adventure.variables，A11 物品，选到组织 init 时另有 A10 |
| 开局场外 | 13 → 22 | 131,710 → 144,621 | 144,691 → 145,976 | + adventure.world，空档另加 4 组 init.world 和 offscreen，A07/08/09 |
| 普通正文 | 25 → 26 | 102,405 → 103,106 | 103,678 → 104,379 | + adventure.story，A02 |
| 普通人物 | 11 → 16 | 114,519 → 123,990 | 122,440 → 125,263 | + adventure.entities，空档另加 4 个组织 update，A03/06/12/14 |
| 普通现场 | 12 → 13 | 123,186 → 123,989 | 131,107 → 131,910 | + adventure.variables，A12 主角、物品、经济 |
| 普通场外 | 13 → 18 | 135,620 → 144,519 | 144,646 → 145,874 | + adventure.world，空档另加 4 个组织 offscreen |

**运行观察**。16 对空／全模式对照都保留了共同来源的相对顺序、角色和消息以外的请求字段，未移除探索来源。空档开局场外增量为 12,911 字节，四类齐全时为 1,285 字节。后者已扣入两边场外状态表示的差异，不能直接用二者相减推算组织模块净体积。

## 2　逐阶段归属与规则

以下用 **设计** 表示历史资料和当前源码共同支持的产品区别，**机制** 表示由候选、上下文或指令权属产生的技术差别，兼容和待定项单列在第 3 节。相同项保留共同约束。下表中的各阶段文件均相对于 `prompts/`。

### 全部阶段适用

| 比较维度 | 共同部分 | 冒险差异与分类 |
|---|---|---|
| 模块选择、系统消息与 Role | [manifest.json:316–476、2745–2796](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/manifest.json#L316-L476) 区分开局／普通。Story 用 `identity/fusheng.md:1–7` 的叙事官。两套 `stages/{opening,regular}/{entities,variables,world}.md:1–42` 分别为档案维护者、现场结算者、场外调度者，Role 本文在两玩法间不变。 | **设计** [四模块](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/manifest.json#L2873-L2980) 分阶段进入 system，均为 305，紧随 300 的本阶段模块。A03/04/07–09 发生在 Role 之后。开关见 [selection.ts:23–36](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/selection.ts#L23-L36)，末尾 `comparePromptModes` 比的是回合类型。 |
| 世界规则、人物认知 | 相同输入下两条官方世界书消息及 shared.02 知情、03 时间事件、05 上下文保持相同。两边都区分作者可读和主角已知。 | **设计** `shared/01_agency.md:5`、`04_state_authority.md:2,5` 的现场依据和场外客观因果分别表达。引入投影与时间窗口，未切换另一套世界书。 |
| 变量权属、输出协议 | [stageCommands.ts:9–48](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/stageCommands.ts#L9-L48) 按阶段、回合类型、历史、系统及情感模式筛选。同一阶段的两个玩法使用同一 [formatTail.ts](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/formatTail.ts#L1-L67) 骨架。实测模式对照中尾部格式提醒和各自命令目录均相同。 | **机制** 创建场外人物的资格存在差异。实体阶段利用原 `<说明>` 交接规划。组织域变化也会影响 World 的域覆盖，权限仍按原阶段执行。 |
| 消息与上下文 | 实测每份原生请求均有 3 个 user 消息，即稳定、动态容器及收尾提醒，Story 另有 assistant 格式确认。域规则可在稳定 user 后出现，不能把逻辑排序直接当成传输顺序。 | **机制** 冒险开局三个变量阶段读 `CITY_WORLDVIEW`，可附 `CITY_INITIAL_SCALE`。Story 无此二字段。普通四阶段不再传这两个字段。已结束档案的投影和场外状态详见下文。 |

### 开局

| 阶段 | 探索处理 | 冒险增加或改变的规则 | 机制与出站证据 |
|---|---|---|---|
| 正文 | `stages/opening/story.md:1–5` 从创角资料、城市、同伴、经历和经济基础展开。以正文已发生变化规划，见 `planning/opening.md:106`。 | **设计** [adventure/story.md:1](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/adventure/story.md#L1) 和 A01 增加城市格局、可感知交汇与角色知识分界。可写影响，不直接确认场外任务、资产交易或 NPC 秘密。 | 稳定、动态 JSON 两边一致。共用 `shared/06_story_output.md` 和 Story 时间选择分支，规划、短期记忆、行动选项沿用现有启用条件。 |
| 人物与实体 | `stages/opening/entities.md:44–48` 以实际接触、既有同伴和地点为主，已有联系人、开局势力等独立例外。按共享协议建 NPC 和组织。 | **设计** [adventure/entities.md:1–4](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/adventure/entities.md#L1-L4) 将客观建档与实际接触分离，建立有职责的机构和社会格局，按时间、资源、阻碍规划行动。无须杜撰接触。 | **机制** 城市原稿可附 formal 数量。空组织也选齐四域。新建未在场客观人物可不列接触名单。接触者数组、文本命令及目录仍在，输出说明中可带城市方案。 |
| 主角与现场 | 按正文、时钟和上游候选初始化主角、物品、经济与现场变化，组织依现有资料选择。 | **设计** [adventure/variables.md:1–2](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/adventure/variables.md#L1-L2) 分清客观机构资源和个人资产，城市背景不自动授予相识、入会或财产。A11 覆盖物品，主角与经济 init 无对应 A11。 | **机制** 接收原稿、可选 structural 计数与规划。组织域不强开。按 `shared/07_command_output.md` 使用文本指令，时钟和初始化权限不变。 |
| 场外与网络 | `stages/opening/world.md:44–52` 从开局矛盾、必要的场外任务和事件建立后台。已有组织可选类型规则，未知类型有共享建档协议。 | **设计** [adventure/world.md:1–5](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/prompts/adventure/world.md#L1-L5) 和 A07–09 引入蓝图矛盾、独立人物目标、组织行动、主角未参与的事件。按实际时间和资源执行。 | **机制** 原稿、可选规划和计数随场外状态标为 preview 或 effective。改传场外 ID 索引，四类组织各有开局及场外规则。命令仍为五数组 JSON，计划不产生正式实体。 |

### 普通回合

| 阶段 | 探索处理 | 冒险增加或改变的规则 | 机制与出站证据 |
|---|---|---|---|
| 正文 | `stages/regular/story.md:1–5` 延续行动、历史、知情、环境和时间预检。日常和机会均可发生。 | **设计** `planning/regular.md:120` 从「场外可能性」转向区分已发生但尚未知晓的事实与待执行发展。原生冒险结合最近节奏安排附近事件、余波或日常。 | 两边都用 `TIME_PREFLIGHT` 和角色认知投影，消息不带城市原稿。近期以外的已结束档案可有下述索引差异。 |
| 人物与实体 | `stages/regular/entities.md:44–46` 侧重本回合接触者，保留联系人和指定势力的单独规则。 | **设计** 允许补充基于已有状态的城市人物、组织与地点，关注未完事项和独立目标，不重建同名实体。现有离场人物的后台发展仍交给 World。 | **机制** 增加 `CITY_TIME_BASIS`，含正式起点、可选意向终点与条件规划提示。四组织 update 仍可主动选齐。与开局相同地借用说明区。 |
| 主角与现场 | 现场时间、经济、物品、事件和组织归属依正文及有效投影更新。 | **设计** 读取方案分工，现场收益、损失和交易与世界独立变化分账。主角、物品、经济的 update 都引用 A12。 | **机制** 有方案时传 structural 参考，空候选配对的上下文实测相同。文本目录、实际时钟及物品权限不随新文案扩大。 |
| 场外与网络 | `stages/regular/world.md:44–53` 也会推进未被正文提及的目标、任务和到期事件，允许平稳。 | **设计** 以当前变量为准，继续利益、协议、组织盛衰和连续事件。缺少方案仍可独立规划，旧蓝图不复活已失效组织。 | **机制** 两边都按 `TIME_WINDOW`、`EVENT_SCHEDULE` 处理，回顾维持只读。冒险强选四个 offscreen 域，无 init.world。场外 ID 引用与索引化改变动态消息。 |

### 关键差异的实际生效条件

1. **客观建档**。见 [entityCandidate.ts:29–72](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/entityCandidate.ts#L29-L72)、`src/services/validation/partialOutputs.ts:434–458`。冒险允许未在场的新人物独立建档，单凭这次创建不自动标为故事出场。两边均有联系人登记例外。更新已有人物仍受原有接触者与命令类型约束。不能把冒险建档等同于所有 NPC 均可任意更新。
2. **组织**。[variableDomains.ts:7–27](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/variableDomains.ts#L7-L27) 暂列五个基础域，最后按 manifest 和阶段筛选。人物留普通、特殊 NPC，现场留主角、物品、经济，两边再叠加正式组织或上游建档候选。只有冒险人物主动选齐四类。[worldDomains.ts:8–43](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/worldDomains.ts#L8-L43) 的输入按场外投影，冒险也选齐四类。缺少某类型域不阻止该类首次创建，更新与关系仍按域核对。
3. **规划与投影**。[aiOutputs.ts:79–93](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/validation/aiOutputs.ts#L79-L93) 仅对冒险解析非空说明。[context.ts:151–167、241–253、285–332、378–406](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/context.ts#L151-L167) 按人物阶段是否启用及当前候选传递 `CITY_PLAN_BASIS`，权属为 `planning_only`。交接组现场和场外分别实测 structural、effective。未就绪的场外预览路径依据源码与既有测试，空档对照自身没有规划。场外两边都列可用人物 ID，冒险以 organizationIds、taskIds 和来源说明替代在 `OFFSCREEN_STATE` 重复放置组织、任务、事件、历史、归档及地点。
4. **档案**。[sharedContext.ts:37–81、104](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/sharedContext.ts#L37-L81) 从共享快照排除原始 playMode。冒险普通档按当前输入、正文、规划、已验现场结果中的 ID 或标题，以及近期／召回来源回合选择详情。无关且终结的事件、已归档事件及历史条目转索引。该判断来自源码，空组织对照没有构造大量结案档案。玩家存档不因投影被改写。上述原稿生命周期限于主回合，独立小剧场另见 `src/domain/theater/background.ts:145`。

## 3　历史依据与待定项

| 分类 | 依据及判断 |
|---|---|
| 明确设计 | [a1585d3d](https://github.com/WJT111222/HeiJinWangChao/commit/a1585d3d41061426a3cb8b60232c7549a887c31a) 引入游玩模式。[5e448910](https://github.com/WJT111222/HeiJinWangChao/commit/5e448910e04b9d0a7a6e5b3d0a31da9d177e3364) 及 [整改记录第 9–24 行](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/docs/adventure-world/VALIDATION-RECTIFICATION.md#L9-L24) 明确城市数量为目标，开启阶段服从已有开关，城市方案可供参考。[f8fbe463](https://github.com/WJT111222/HeiJinWangChao/commit/f8fbe4635b4a5ddc3caa16e27bd5941376a0bba8) 同时修改原生冒险正文并为文学预设保留原段，两版差异有直接依据。 |
| 机制必需 | 有效实体引用、规划的版本及权限、时钟窗口和任务边界必须随原路径保留。[548a2888](https://github.com/WJT111222/HeiJinWangChao/commit/548a288875e688a03600d00d52cb3e063c7d3169) 统一组织域映射，[f3568222](https://github.com/WJT111222/HeiJinWangChao/commit/f3568222b66b48f5db3fbe0a85d904ea6dd79f55) 已增加场外联系人例外。仅用早期人物规则描述两种玩法会漏此边界。 |
| 历史兼容 | [playMode.ts:7–17](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/playMode.ts#L7-L17) 缺字段按探索处理，保留同档模式。早期 `docs/adventure-world/ROUND-2.md:9,16,18,35` 所述强制框架、关系文字限制、扣留规划与强开阶段已被上述整改撤销。只保留历史证据。 |
| 重复维护与漂移风险 | [023130d5](https://github.com/WJT111222/HeiJinWangChao/commit/023130d56f48d0ac2787bac159b2001eac35d485) 联动节奏规则。`shared/08_world_output.md:69`、`stages/regular/world.md:47`、`adventure/entities.md:2`、`adventure/world.md:2` 都含「同时进行中的独立事件全局建议不超过 8 件」。空档实测开局 World 探索 1 次、冒险 2 次，普通 World 分别 2、3 次，冒险人物另各 1 次。正文依据和场外排程各有不同输入，未发现这句数字漂移。是否要求维持每次强调须交负责人，不能据重复直接删除。 |
| 疑似历史遗留 | `shared/04_state_authority.md:2` 中①②③写法可追溯至 [25b8c691](https://github.com/WJT111222/HeiJinWangChao/commit/25b8c691d86b491b6abbd076a0e088eb74421a76)，早于 [独立候选流程](https://github.com/WJT111222/HeiJinWangChao/commit/0c7d1eddc6b190616ea54ae7cdb7d8eb2edf7501)。冒险 A05 改写阶段②依据但保留编号，`adventure/variables.md:1` 的「第三段」也可能只数三个变量阶段。编号口径待定。 |
| 意图未明 | `variableGroups/org_business/init_world.md:4` 仍写「只初始化与故事发生有实际关系的组织」，`org_gang/init_world.md:4` 也限定开局事件。这些独立 World 模块与冒险全城自主建立组织的说明可以同场发送。可能用于约束场外阶段补建范围。A12 对经济、物品和主角也写到新人物，原目录并未因此扩大。两项均只记录表述差异，缺少证据判定是否无意漂移或模型实际受影响。 |

**对应测试**。[adventure-mode.test.ts:46–116](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/adventure-mode.test.ts#L46-L116) 覆盖旧档、关闭阶段、附近事件段落、两种规模和候选交接，199–223、233–306、323–355 行另查客观建档、重做、失效引用与历史诊断。[organization-domains.test.ts:11–48](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/organization-domains.test.ts#L11-L48) 固定选择及域覆盖，不能证明提示词正文不变。预设与模板的实测另见[第 05 章](05-adventure-replacements.md)和[第 06 章](06-literary-compatibility.md)。以上建议不改变任何文字、权限或运行规则。
