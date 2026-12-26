# 02 · 一条规则如何到达模型

以下第一图画依赖，第二图画请求运行顺序。方框为职责或数据，不表示增加了请求。原生实测对应 [四阶段数据](evidence/wire-summary.csv)，预设脚本的真实浏览器分支见 [06](06-literary-compatibility.md)。错误和恢复分支主要据源码及已有测试，不把 Mock 401 当作成功回合。

## 静态依赖图

```mermaid
flowchart LR
  R["Markdown / TXT / JSON"] --> L["loader · ID / 路径 / 哈希 / 码点"]
  M["manifest · 角色、阶段、槽、条件"] --> L
  M --> S["selection + order"]
  A["设置、开局/普通、玩法、关系、系统、任务"] --> S
  D["变量域选择 / 候选投影"] --> S
  D --> C["contextFor + sharedContext"]
  B["世界书版本 / 主槽 / 冻结视图"] --> S
  B --> W["worldbook injection"]
  F["阶段命令、Schema、目录生成器"] --> C
  X["存档、草稿、记忆、时间和手机投影"] --> C
  L --> P["composer"]
  S --> P
  C --> P
  O["玩家模块覆盖 / 世界书覆盖"] --> P
  T["文学投影、纯爱、冒险、占位、系统流"] --> P
  U["预设原包、词条、设置、脚本"] --> Y["storyMaterials / assemblePreset / 宿主"]
  Y <--> P
  P --> V["preview + 管理中心"]
  W --> V
  P --> G["runtime / 续写 / 阶段反馈"]
  W --> G
  G --> I["AiClient"]
  L --> N["独立任务组装器"]
  N --> I
  I --> Z["协议 / 工具 / 传输"]
  Y --> Z
```

**读取顺序。** [src/prompts/context.ts:84](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/context.ts#L84) 先确定阶段输入。[src/prompts/composer.ts:77](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L77) 用 [src/prompts/selection.ts:13](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/selection.ts#L13) 的范围、设置、世界书、域和任务条件选模块。重排只允许在允许组内保留既有槽集合，按覆盖或 defaultOrder 数字升序，同序按 ID。正文写作开关、可编辑、可重排彼此独立。[src/prompts/manifest.ts:238](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/manifest.ts#L238) 的锁定前缀还涉及两版官方书。实际消息位置另受稳定块和脚本影响。

## 运行时流程图

```mermaid
flowchart TD
  A["阶段入口 runStageRequest"] --> B["捕获路由、设置、版本、草稿和写作选择"]
  B --> C["按阶段选域并使用上游投影"]
  C --> D["compose · 选择、排序、上下文"]
  D --> E["取官方书覆盖或普通覆盖，缺省读取官方资源"]
  E --> F["文学跳过 / 投影 → 纯爱行 → 冒险替换 → 占位 → 系统流"]
  F --> G{"Story 分支"}
  G -->|普通原生或其余三阶段| H["系统前缀 → 稳定 user → 随回合规则 → 动态 user"]
  G -->|原生防截断| J["deliveryContext 与交付参考"]
  G -->|文学| K["预设材料、宏、消息和世界观插槽"]
  H --> M["末尾格式、确认历史、适用时长期指令"]
  J --> M
  K --> M
  M --> R["暂取出玩家主书与天赋，按条件追加续写或重试反馈"]
  R --> Q["脚本路径 promptReady 或原消息"]
  Q --> W["prepareWorldbookRequest · 扫描与插入计划"]
  W --> I{"AiClient.generate"}
  I -->|原生| P["插入玩家材料，wireRequest"]
  I -->|酒馆| T["sendTavern · 事件、脚本、工具适配"]
  I -->|独立沙箱| U["LiterarySession.wire"]
  P --> S["最终序列化体 → 观察副本 → transport"]
  T --> S
  U --> S
  S --> X["响应读取、原有解析或恢复 → 阶段候选"]
```

图中的「选域」由调用方传入，和已选模块在组装器中的筛选是两步。开局取创建资料、时间来源、初始人物与初始化域，普通回合取玩家行动、正式历史与更新域。阶段开关影响后续输入，开局候选时间和跨时区事实沿用现有投影，不能靠提示词静态选择还原。

|实际路径|输入边界与隐性依赖|
|---|---|
|Story|[src/prompts/context.ts:183](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/context.ts#L183) 使用玩家行动、可读状态、时间候选、已知事件和近期历史。仅非文学分支额外补 pacing。文学通过 [src/presets/storyMaterials.ts:12](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/storyMaterials.ts#L12) 分离主角、世界、长记忆、时间、历史和当前行动|
|Entities|[src/prompts/context.ts:240](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/context.ts#L240) 读正式状态、已选正文、规划、人物和地点，组织依据 [src/prompts/variableDomains.ts:7](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/variableDomains.ts#L7)。冒险全域与城市规划另见 04。`TEXT_COMMAND_CATALOG` 按 entities 与关系模式生成|
|Variables|同一入口在已有实体候选时带入结构投影，城市规划区分来源。按 scene 生成文本命令目录。[src/prompts/composer.ts:72](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L72) 复用 compose，另包裹变量上下文错误位置。相同文件在开局与普通回合可得到不同目录和时钟材料|
|World|[src/prompts/worldDomains.ts:8](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/worldDomains.ts#L8) 读取投影后的组织。[src/prompts/context.ts:359](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/context.ts#L359) 同时有共享快照、场外视图、受保护现场、时间窗、任务、事件、手机和按阶段筛选的 `COMMAND_CATALOG`。同一事实可进入多个视图，字段重现不直接证明冗余|
|独立请求|记忆维护实际在 [src/workflows/memoryMaintenance.ts:124](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/workflows/memoryMaintenance.ts#L124) 选任务、分层说明和 user 数据，不能拿主链 memory 分支代表所有维护请求。创角、日记、小剧场、助手、手机等详见 [01b](01b-code-inventory.md)，有的只借用加载器或协议层|

## 官方原文、玩家编辑和次序

1. [src/prompts/overrides.ts:12](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/overrides.ts#L12) 读取本地覆盖表。[src/prompts/composer.ts:126](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L126) 对绑定书走 worldview.officialOverrides，其余取普通覆盖。保存空白与删除键不同。独立入口可能再用旧设置兜底，见 [src/prompts/loader.ts:27](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/loader.ts#L27)。
2. [src/prompts/literaryStory.ts:22](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/literaryStory.ts#L22) 先跳过文学接管模块，再判断自定义文本，最后对官方正文协议剥离指定标记或做游戏投影。纯爱查找原始 NPC 规则行并替换当前内容中的对应原句，冒险仅对无覆盖的模块替换。相同原文另存为覆盖也会改变结果。纯爱、冒险、脚本顺序证据见 [05](05-adventure-replacements.md)。
3. 模板哈希在占位和系统流展开前计算。占位按字符串 JSON 转义并转义尖括号。已有自定义值中的未知占位留存。系统流先封装规则及实时数据，再进入消息，不能把普通空白省略推到它之前。[src/prompts/systemFlow.ts:17](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/systemFlow.ts#L17) 正文取通知，现场取可用命令、任务及发货信息。模块记录的摘要无法单独证明最终请求。
4. [src/prompts/composer.ts:44](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L44) 稳定 user 依次取 COMMAND_CATALOG、TEXT_COMMAND_CATALOG、OPENING_CITY、PROTAGONIST_TALENT、PROTAGONIST_FACTION、HAREM_WORLD_POLICY、NPC_KNOWLEDGE_POLICY、TURN_TIME_POLICY 和 PROMPT_SETTINGS 中实际存在者。动态对象先 CURRENT_TIME，余项沿原键序。[src/prompts/contextMessage.ts:40](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/contextMessage.ts#L40) 在内层 JSON 转义容器字符，外层协议再编码。移动键或换行会影响后续全部公共前缀。
5. [src/prompts/composer.ts:185](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L185) 一般原生把稳定块和延后的朋友圈、历史及变量域规则放到第一条非 system 之前，再附动态块。预设、原生防截断与记忆各有分支。确认 assistant 消息暂存后与 user 结尾配对。最终格式来自 [src/prompts/formatTail.ts:15](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/formatTail.ts#L15)，玩家长期指令在普通原生 Story 的模板处理之后附加。难度按模块出站，非正文的风格投影为 general。不要将浏览器设置的持久对象直接等同于出站字段。

## 两层世界书和预览

- [src/domain/worldbook/mainWorldbook.ts:13](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/domain/worldbook/mainWorldbook.ts#L13) 选版与固定槽映射分离。V2 键仍可映射 V3 文件，槽为 true 时取官方、字符串取对应玩家书、null 空置。版本、覆盖和本轮来源摘要见 [src/services/worldbook/mainWorldview.ts:24](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/worldbook/mainWorldview.ts#L24) 与 [src/services/storage/worldbookLibrary.ts:488](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/storage/worldbookLibrary.ts#L488)。旧档与已有 Story 的冻结世界观不可按最新编辑重新构造。
- 官方正文模块在普通路径为消息，文学路径以双换行连接交给 charDescription。[src/services/worldbook/injection.ts:132](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/worldbook/injection.ts#L132) 再读取官方文本用于预算、按当前偏好和主书关键词扫描其他书。预算读取不等于再次发送。小剧场已有冻结基础资料，创角另用相应输入。
- [src/prompts/playerWorldbook.ts:61](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/playerWorldbook.ts#L61) 在序列化边界按最后 system 或稳定块、历史深度及原始角色定位。天赋、玩家主书、触发书分别插入，无法定位唯一历史时回到通用位置。[src/services/ai/runtime.ts:171](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L171) 先移出已组成的 foundation 和 talent，避免脚本处理后重复附加。容量、来源和历史位置仍需独立验证。
- [src/prompts/preview.ts:87](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/preview.ts#L87) 复用选择器、组装器、预览事件与世界书计划，并为分离 system 的协议调整显示顺序。缺前置候选时只给原因。管理中心展示、实际发送记录与脚本最终实体是不同观测点。动态词条、工具、采样、续写反馈和传输包装不能仅凭预览一致下结论。

## 序列化和再次请求

[src/services/ai/runtime.ts:110](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L110) 捕获设置与写作版本，区分 normal、regenerate 和 continue。[src/services/ai/runtime.ts:230](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L230) 先按脚本分支调用 promptReady，准备世界书再调用 generate。[src/services/ai/client.ts:525](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/client.ts#L525) 分普通、沙箱及酒馆路径，发送处在 499 行附近读取实际 body 并记观察信息。工具的参数、顺序、标记甚至承载世界书的位置必须按协议比较。

|分支|最终形状和缓存风险|
|---|---|
|OpenAI、DeepSeek|[src/services/ai/protocols.ts:131](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/protocols.ts#L131) 保留 ordered 消息，依能力切换输出上限字段、思考与采样。memory、phone 的结构化参数有专用路径。Variables 文本命令不能套普通 JSON 模式|
|Gemini、Vertex|同文件 141–157，system 合入 systemInstruction，assistant 变 model，其余进入 contents，配置进入 generationConfig。Vertex 另有模型路径和身份处理|
|Anthropic|同文件 159–176，官方端点用固定段和稳定上下文标记，其他端点有字符串 system 分支。缓存标记与逐字节公共前缀、服务端命中量需分别判断|
|工具与预设|[src/services/ai/client.ts:539](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/client.ts#L539) 按会话和脚本分支发送。普通路径见 protocols.ts:178–222，附参数和工具再序列化。脚本可能合并消息、嵌套 JSON 或将资料转入工具。预设实际对照见 06|

**重试也有不同输入。** [src/services/ai/runtime.ts:69](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L69) 仅已授权的特定候选重试可附固定 user 提示，包括场外命令块、文本语法及接触名单缺档。续写在 167–180 行使用已有部分加续写要求，再由合并函数还原。已完整接收时的原文恢复走响应解析，见 350 行以后，不等同于再发修复请求。另有独立时钟补算与提供方兼容分支，详见 01b。本次不改变重试条件、预算、超时、调度及候选行为。
