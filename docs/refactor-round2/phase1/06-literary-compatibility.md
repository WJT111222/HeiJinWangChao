# 06 文学预设的保护范围与兼容风险

[基准提交 bf6616b4](https://github.com/WJT111222/HeiJinWangChao/tree/bf6616b485c2dc80fec48b6ead4672a9063bf7c3) · [Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371)

**建议先补完整请求对照，再动共享正文规则。** 当前七套预设共用游戏提示词筛选，但脚本可把整本世界书移入工具说明，也可把同一段历史改写成工具往返记录。只对比 Markdown、词条或 `messages`，都会漏掉已发送的内容。

本次用 Chromium 和本地合成存档检查了 360 组出站请求，复测同样的 360 组。自由随机条件下 320 组逐字节相同，差异集中在浪潮 1203。固定测试时钟与随机源、保持默认护盾开启后，1203 的 40 组对照也全部逐字节相同。这验证了在同一提交上取得稳定对照的可行性。现有正式测试仍不能证明任意重构前后所有预设的请求相同。

## 1. 实际注册的资源

以 [registrations.ts:26–42](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/registrations.ts#L26-L42) 的读取函数为准，用 [families.ts:12–32](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/families.ts#L12-L32) 核对玩家看到的名称。下表均为 `src/presets/` 下的资源。计数取原始 `prompts` 数、适配后 `100001` 顺序表行数、无覆盖时实际启用行数。独立文本按启用行中非材料槽、非历史槽的 `content` 统计 Unicode 码点，包含空行和宏源码，尚未展开或经过脚本。

| 选择器版本与 ID | 实际加载文件 | 原始 / 顺序 / 启用 | 独立文本行 / 码点 | 默认世界书槽 / 历史槽序号 |
|---|---|---:|---:|---:|
| 我即浪潮 1118 peinture · `peinture-1118` | `resources/peinture-1118.json` | 164 / 163 / 81 | 73 / 21,531 | 145 / 151 |
| 我即浪潮 1124 anime · `peinture-1124` | `resources/peinture-1124.json` | 168 / 168 / 85 | 77 / 26,628 | 149 / 156 |
| 我即浪潮 1203 Éclaircissement · `peinture-1203` | `resources/peinture-1203.json` | 168 / 168 / 91 | 83 / 159,906 | 150 / 156 |
| 小猫之神 2.1.7 · `meowssiah` | `meowssiah/literature.json` | 36 / 36 / 21 | 13 / 2,158 | 5 / 10 |
| 小猫之神 2.1.9-3 · `meowssiah-219` | `meowssiah219/literature.json` | 52 / 52 / 36 | 27 / 3,327 | 11 / 18 |
| 呼噜呼噜 v1.2.0 · `huluhulu-120` | `huluhulu/v1.2.0.json` | 71 / 71 / 31 | 23 / 7,944 | 56 / 63 |
| 创世回廊 v0.86-2 · `creation-corridor-086` | `corridor/v0.86-2.json` | 104 / 104 / 48 | 39 / 10,158 | 48 / 53 |

- [包清单](evidence/literary-packages.csv)列出内部版本、原件和适配后文本的 SHA-256。小猫 2.1.7 的内部版本以 `3.0-Preview-01.301-` 开头，必须以注册 ID 和版本联合识别。`meowssiah219/v2.1.9-3.json` 是构建附带的上游原件，正常加载使用同目录的 `literature.json` 和独立处理器，见 [build.mjs:7–35](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/experiments/meowssiah219/build.mjs#L7-L35)。
- [词条清单](evidence/literary-entries.csv)逐条列出 763 个源对象的文件、起始行、标识、名称、角色、内容长度和摘要、宏、深度、顺序与默认状态。393 条启用，318 条默认关闭，51 条列入顺序表但锁定关闭。1118 的 `wave-thinking-tail` 另占 1 条，既在 `lockedOff` 中又未进入顺序表，单独归类。回廊有 23 条由适配器补到表尾，默认关闭。所有序号从 1 起算，计入关闭项。
- 清单中的“逐字片段”和“二次转义片段”表示在探索普通 V2 OpenAI 原始请求体中检出了完整源文本经一次或两次 JSON 字符串转义后的片段。该列不推断唯一归属。启用的 335 个独立文本行中，123 个为空，44 个匹配，168 个未直接匹配。宏赋值、脚本改写或多段组合均可能影响匹配，不能据此删除任何词条。其余 58 个启用行是材料或历史槽。
- [脚本清单](evidence/literary-scripts.csv)核对 12 个包内脚本的源文本、运行文本摘要与挂载状态。[发送历史规则](evidence/literary-history.csv)覆盖 61 个原始规则，22 个符合发送角色、开关和类型条件，具体命中还取决于深度和历史原文。[补充资源](evidence/literary-support.csv)列出独立处理器、回廊文本槽与工具等。CSV 仅保留元数据，名称列对可能被表格软件当成公式的首字符加单引号，摘要以未改写的内容计算。
- `heijin-native-story-delivery` 属于原生防截断。`spreset-c2` 仅在开发环境本机显式传入 `spreset=prototype` 时可启用，`safe=1` 会停用预设。两者均不增加正式预设数量，见 [library.ts:105–151](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/library.ts#L105-L151) 和 [spreset/definition.ts:1–24](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/spreset/definition.ts#L1-L24)。

## 2. 七套共用的游戏规则与覆盖次序

**源码追踪。** [composer.ts:65–174](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L65-L174) 先走 [selection.ts:13–96](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/selection.ts#L13-L96) 的阶段、开局或普通、存档条件和设置筛选，再按配置排序。`Story` 选择了文学包才执行以下投影。后续人物、变量、场外、记忆请求没有套用文学包。小剧场另有独立入口。

| 处理 | 实际范围及边界 |
|---|---|
| 沿用游戏规则 | `shared.01_agency`、`.02_knowledge`、`.03_time_events`、`.04_state_authority`、`.05_context_protocol`，以及 `writing.no_control`、`writing.real_world`、`writing.intimacy_boundaries`。官方双本进入材料槽。难度、纯爱、系统流及其他条件模块仍由原激活条件选择。冒险分支仍可改变未自定义的文本。 |
| 改用游戏规则投影 | [literaryStory.ts:5–15](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/literaryStory.ts#L5-L15) 为 `identity.fusheng`、`adventure.story`、`stages.opening.story`、`stages.regular.story`、`writing.conflict_pacing`、`writing.emotion_guard`、`writing.action_feasibility`、`shared.09_dialogue_labels`、`compatibility.cot_format_ack` 提供 9 段替代文本。只投影已选中的模块，分别保留身份与边界、冒险知情、开局保护或普通承接、状态延续、关系与可行性、对白知情和格式确认。 |
| 排除原生创作要求 | [literaryStory.ts:17–27](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/literaryStory.ts#L17-L27) 跳过 `writing.perspective_*`、`writing.style_*`、`writing.min_length`、`writing.natural_prose`、`writing.nsfw`、`planning.opening` 和 `planning.regular`。此判断在自定义文本优先分支之前。`storyPacing` 也不加入文学上下文。 |
| 保留协议和退出位置 | 默认 `shared.06_story_output` 去掉 `native-length` 标记及其内部长度段，原生只去标记。其余协议保留。`formatTailMessage` 不向文学包传原生最小字数，仍按行动选项和开局时间状态生成尾部。允许格式确认时，在预设内容后加 assistant 确认及 user 收尾，否则用 user 尾部。原生长期指令块仅在未选文学且未开防截断时追加。见 [composer.ts:207–239](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L207-L239)、[formatTail.ts:15–39](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/formatTail.ts#L15-L39)。 |
| 玩家改写 | 先读官方世界书快照覆盖或玩家模块覆盖。除上文先排除的原生项，存在覆盖时跳过游戏投影、长度标记处理和 `adventureText`。后续仍有占位符处理、系统流包装及空文本分支。不能把“未配置”与“明确留空”合并。 |

**运行核对。** [游戏模块记录](evidence/literary-game-modules.csv)来自同夹具的 `composePrompt`，按顺序记录模板摘要、渲染码点、角色和配置顺序。七套在每种玩法、回合和世界书条件下的模块记录相同，五协议也相同，故合并为文学、原生、防截断三类各 8 种配置，共 516 行。探索开局及普通回合均为文学 17 项、两种原生各 23 项。冒险各多出 `adventure.story` 一项。该夹具关闭格式确认、行动选项和自动记忆任务。模块记录不能代表脚本改写后的消息次序或完整输出长度。

## 3. 如何进入请求

1. **游戏规则在包外，资料在指定槽内。** [composer.ts:163–190](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/composer.ts#L163-L190) 按序放入游戏消息，暂存 assistant 确认。对文学包，官方世界书以两个换行连接，交给 [storyMaterials.ts:7–80](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/storyMaterials.ts#L7-L80) 的 `charDescription`。`personaDescription` 放主角，`scenario` 放当地钟、星期、城市与实际地点，`worldInfoBefore` 放余下状态、非长期记忆、召回及同伴，`worldInfoAfter` 放长期记忆。`charPersonality`、`dialogueExamples` 和 `enhanceDefinitions` 默认给空材料。`chatHistory` 承接历史动作映射、历史正文和本次行动。原生上下文中的 `PLAYER_ACTION` 等已分拆，不能再机械复制完整上下文。玩家可停用动态槽，默认启用结果不保证任意修改后仍有官方双本。
2. **加载和编辑。** [settings.ts:7–63](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/settings.ts#L7-L63) 分包保存版本、选中项及偏好。`readPresetSettings` 兼容两代小猫的旧偏好。[package.ts:62–154](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/package.ts#L62-L154) 处理 `entryOrder` 完整替换、内容、启停、采样和脚本偏好。[LiteraryEntries.tsx:80–129](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/ui/settings/LiteraryEntries.tsx#L80-L129) 可插入、删除、移动、重命名、恢复词条，原生槽改前缀，自定义行可选角色。移动深度条目本身才切换列表位置。`lockedOff` 优先于个人启用。页面脚本的 [runtimePreset.ts:15–55](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/tavern/runtimePreset.ts#L15-L55) 另有可写字段限制，不能替换词条集合或任意调整顺序。`hostState.ts:192–205` 将尚未保存的编辑复制到本次请求，保存偏好另走显式操作。
3. **历史与宏。** [messages.ts:36–90](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/messages.ts#L36-L90) 调用 [history.ts:33–64](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/history.ts#L33-L64) 处理发送副本，再执行回廊专属文本槽。一般历史规则只处理符合深度条件的 assistant 内容，回廊还可处理 user。宏按词条次序共享本次组装的变量表，`setvar` 可不产生文本但影响后续 `getvar`，`random` 每次求值，见 [macros.ts:87–108](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/macros.ts#L87-L108)。材料前缀与实际材料分开。历史缺槽时兜底保留当前 user 行动。深度注入以倒序历史为基准，深度升序、同深次序降序、按 system / user / assistant 分组并换行合并，插入后再整体反转。只按最终角色排序会改变语义。
4. **脚本处理。** [runtime.ts:140–176](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L140-L176) 区分正常、重新生成、续写。页面酒馆路径在 [scriptOrder.ts:7–13](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/scriptOrder.ts#L7-L13) 继承文件夹开关并按脚本 ID 排序，[scriptHost.ts:275–299](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/tavern/scriptHost.ts#L275-L299) 顺次挂载启用脚本。随后 `generation_started → GENERATION_AFTER_COMMANDS → 组装 → chat_completion_prompt_ready → generate_after_data`，再准备世界书、应用工具和 `chat_completion_settings_ready`，经 `fetchGeneration` 拿到脚本实际处理过的请求。来源为 [events.ts:104–163](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/tavern/events.ts#L104-L163)、[runtime.ts:227–263](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L227-L263)、[backend.ts:19–50](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/tavern/backend.ts#L19-L50)。两个小猫版本走隔离处理器，详见下表。
5. **玩家世界书和天赋。** 常驻玩家主书和冻结自定义天赋先从组装消息中分离。一般路径在脚本之后由 [playerWorldbook.ts:56–93](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/prompts/playerWorldbook.ts#L56-L93) 按原角色找到最后一个 system 或稳定资料之后的位置，依次插入天赋、常驻主书、触发条目的 user 容器。深度锚点须能在发送历史中唯一按序找回，否则回到统一位置。2.1.9-3 需要在原处理器前安排位置，启用预算适配时只给可选容器临时槽，处理后按索引与转义层级回填，见 [meowssiah219/worldbook.ts:7–38](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/meowssiah219/worldbook.ts#L7-L38)。这与官方双本所在的文学材料槽独立。
6. **协议编码。** [tavern/wire.ts:26–83](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/tavern/wire.ts#L26-L83) 对 OpenAI 和 DeepSeek 保留函数声明，对 Gemini、Vertex 使用 `functionDeclarations` 和 `parametersJsonSchema`，对 Anthropic 使用 `input_schema`。非 OpenAI 兼容协议中，会话开始后出现的 system 消息转为带 `[system]` 前缀的 user 消息。小猫 2.1.9-3 单独编码工具历史。最后以 [client.ts:493–545](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/client.ts#L493-L545) 交给 transport 的 `init.body` 为准，界面预览不能代替该结果。

## 4. 逐套独有行为

各行均继承第 2 节游戏规则与第 3 节编辑、槽位及投影机制。工具列描述下节夹具的正常首发，续写、关闭脚本或改动工具偏好时可不同。

| 版本 | 独立写作内容和覆盖入口 | 页面脚本或隔离会话执行次序 | 正常首发工具及官方双本位置 |
|---|---|---|---|
| 1118 | 角色动机、知识边界、推进速度、篇幅与写作风格。`peintureSettings.ts:14–45,92–167` 支持固定篇幅、自定义槽和输出偏好。 | 潮汐控制台 → 我即浪潮主脚本。按 ID 装载，与包内排列不同。控制台只负责打开设置。 | `wave_context_reference` 携带参考数组，`actual_content` 必填 `content`，选择 auto。双本在参考工具说明。 |
| 1124 | 人物约束与 anime 风格入口扩展，含增补的写作选项。与 1118 共用编辑逻辑，方案可按同 ID 复用，布局只在预设和内部版本相符时恢复，见 `peintureScheme.ts:30–70`。 | 潮汐控制台 → 我即浪潮主脚本 → 主线时序校对。前后两个脚本仅转发按钮事件。 | 同名两工具及 auto，双本保留在消息。不能根据工具名认定参考资料位置。 |
| 1203 | 独立噪声锚点、文学规则、角色和时序选项。`wave1203/editor.ts:6–24` 关闭旧版固定篇幅和专用自定义槽入口，保留通用编辑。`wave1203/settings.ts:4–26` 区分 deep、standard、off。 | [compat.ts:79–90](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/wave1203/compat.ts#L79-L90) 停用原控制台 → 适配主脚本 → 适配时序校对。`hostAdapter.ts:10–21` 连接并行页偏好、历史校对和回包转换。 | 同名两工具及 auto，双本在参考工具说明。默认 deep 会让消息、工具和采样值变化。 |
| 小猫 2.1.7 | 角色、情绪、文风、字数、视角和可选留言。`meowssiah/config.ts:13–31` 按菜单互斥组选择，禁止把脚本变量等额外设置塞入方案。两代均可在预设之后追加本次场外小纸条。 | 跳过页面酒馆事件，由独立 iframe 和 Worker 执行 `pipeline.mjs → worker.mjs` 的 prepare，返回后再 finish。只允许增加获准的工具声明和选择。 | `soliumbra_reply`，auto，`game_content` 必填，`think_nya` 与启用的 `comment` 可选。双本在消息。 |
| 小猫 2.1.9-3 | 新的上下文构造、用户角色、文风和作者要求。`meowssiah219/config.ts:7–20` 有本版本菜单和覆盖版本检查。 | 包内菜单和 SPreset 脚本均未挂载。隔离 Worker 的 prepare 调用 `originalRequest.mjs`，结束时使用 `originalOutput.mjs`。原请求缓存按存档、修订和历史前缀限制，见 `meowssiah219/cache.ts:7–18`。 | `soliumbra_reply` 必填 `think_nya`、`game_content`，另声明 `context`。OpenAI / DeepSeek 为 required，Anthropic 为 any，Gemini / Vertex 为 ANY 并限定回复工具。官方双本及本次玩家条目在工具历史消息，OpenAI 实测为 tool 角色。 |
| 呼噜呼噜 | 中文叙述、人称、分段、篇幅、对白、缝合槽和采样。默认含一项 user 历史深度 1 注入。 | [compat.ts:2–75](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/huluhulu/compat.ts#L2-L75) 适配单个生命周期脚本。`huluhulu/hostAdapter.ts:18–36` 接入副请求、重试归属和回包恢复。 | 无 tools，双本在消息。脚本可插入 U+2800，字节对照必须保留。 |
| 创世回廊 | 角色独立、叙事人称、推进与对白。另有四个系统槽和四个行动槽。默认系统槽关闭，行动槽 0 开启。`corridor/request.ts:6–16` 把前者放预设序列首部，把后者加在最后一个 user 行动之后。`corridor/regex.ts:15–50` 可把摘要和历史正文组合送入历史规则。 | [compat.ts:14–25](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/corridor/compat.ts#L14-L25) 将原脚本换成打开控制台的适配脚本。设置就绪事件由 `corridor/hostAdapter.ts:13–27` 处理。 | 默认无 tools，双本在消息。开启工具传输且允许函数调用时才声明 `output_everything_here(content)`，选择 named、required 或 auto，Anthropic 固定 auto。 |

**请求次数边界。** 两代小猫见 [literarySession.ts:94–165](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/spreset/literarySession.ts#L94-L165)。2.1.9-3 走 [独立编码](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/meowssiah219/wire.ts#L8-L95)，Story 收到 `context` 调用可按 [client.ts:556–571](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/client.ts#L556-L571) 发送后续请求。呼噜呼噜有 [副请求路径](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/huluhulu/secondary.ts#L7-L38)。下节单次 Mock 只计量首发，不能由此推断所有情形都只发送一次。

**续写与版本。** [library.ts:35–113](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/library.ts#L35-L113) 对启用词条、宏语法树、脚本及生效变量取写作配置摘要，当前配置版本为 4。小猫含采样，浪潮和回廊由各自的脚本输入投影决定哪些偏好参与。旧摘要需要匹配历史表示或同版本出厂条件。[runtime.ts:121–140](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/services/ai/runtime.ts#L121-L140) 在续写前比对所有权，续写及旧通知恢复不启用原生防截断。页面脚本的工具注册还受本次生成类型和工具开关控制。

**另两条共享路径。** 原生防截断只提取 1118 主脚本，清空脚本数据并关闭按钮，沿用原生写作设置和频道采样。`nativeDelivery.ts:16–62` 把存档资料及本次行动转入参考工具，官方双本仍在消息，保留末尾行动提示的专用处理。小剧场 [theater.ts:18–28,80–126](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/presets/theater.ts#L80-L126) 单独冻结选择和覆盖，传入创作单历史、空材料槽与小说交付要求。页面脚本另由 `theaterHost.ts:29–55` 隔离，小猫仍走专用处理器。小剧场不允许 `context` 触发追加请求，不能用主线 Story 请求代替小剧场验收。

## 5. 实际出站测量

**方法与范围。** 在基准目录的本地 Vite 服务上，按 [e2e/global-worldbook-literary.spec.ts:14–95](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/e2e/global-worldbook-literary.spec.ts#L14-L95) 的流程，用临时脚本在 Chromium 中按写作模式创建独立浏览器上下文，启用真实注册资源，调用 `startAssistant` 和 `runStageRequest`。复用 [talentPromptInput](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/fixtures/talentPrompt.ts#L15-L51) 和 [talentAi](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/fixtures/talentAi.ts#L6-L22)，国内合成短档，普通回合保留 1 条历史，开局无历史，冒险使用夹具城市背景。每次重建草稿，选用正式 V2 或 V3 双本并启用一个命中物流场景的玩家普通书条目，条目含字面宏。关闭流式，Mock transport 只接收实际序列化后的请求体，并固定返回 401 结束。未请求真实模型，未验证正文生成、真实供应商接收或模型行为。

- 9 种写作方式 × 探索和冒险 × 开局和普通 × 两版世界书 × OpenAI、DeepSeek、Anthropic、Gemini、Vertex 共 360 组。[首发及复测证据](evidence/literary-wire.csv) 列出完整体摘要及分项测量。每组每轮一次发送，终点均为预期的 `authorization`。另在 1203 上做了 [40 组固定熵复核](evidence/literary-controlled.csv)，每组两轮。合计 800 次本地 Mock 调用。
- 每份请求匹配到对应版本的两本官方原文，各 1 次且顺序正确，玩家标记各 1 次。1118、1203、2.1.9-3 按双重 JSON 转义查找官方正文。呼噜呼噜仅在查找副本中移除 U+2800。原生防截断的双本按单层转义核对。所有摘要和长度均直接取实际原始体。页面酒馆路径的 `generate_after_data` 观察点没有玩家普通书标记，小猫和纯原生未经过该事件。
- 字符按 Unicode 码点，字节按 UTF-8，未转换 Token。先确认紧凑 JSON 重新编码与原体一致。消息值统计 `messages`、`contents`、`system`、`systemInstruction` 中实际存在的值，工具值只统计 `tools` 的完整数组，其余字段、键名和外层标点归“其他”。各行三类字节之和等于完整请求。工具中的资料已算入工具值，不能再和世界书或历史直接相加。

**同一组对照。** 下表为探索、普通、V2、OpenAI 的首次到达值，消息数按最终 `messages.length` 计算。

| 写作方式 | 消息数 | 完整码点 | 完整字节 | 工具值字节 | 工具占比 |
|---|---:|---:|---:|---:|---:|
| 原生 | 27 | 44,295 | 100,971 | 0 | 0% |
| 原生防截断 | 27 | 46,635 | 103,945 | 7,885 | 7.59% |
| 1118 | 20 | 43,208 | 101,248 | 32,891 | 32.49% |
| 1124 | 25 | 46,427 | 112,636 | 1,440 | 1.28% |
| 1203 默认 deep | 26 | 64,023 | 127,084 | 34,037 | 26.78% |
| 小猫 2.1.7 | 35 | 30,944 | 70,265 | 507 | 0.72% |
| 小猫 2.1.9-3 | 8 | 34,223 | 75,016 | 1,009 | 1.35% |
| 呼噜呼噜 | 46 | 35,779 | 71,163 | 0 | 0% |
| 创世回廊 | 41 | 45,345 | 106,620 | 0 | 0% |

**可复核的差异。** 1203 的 `wave-noise-anchor`（`resources/peinture-1203.json:42`）单个源词条有 131,776 码点，首次 40 组完整请求却只有 61,383–65,200 码点。回廊的 `slots.json:3,9` 另存 28,539 码点的系统文本和 7,282 码点的行动文本，默认 40 组均匹配到后者，均未匹配到前者。直接统计资源文件或 `prompts` 数组会同时产生高估和漏计。

**可重复性。** 1203 两次自然捕获的 40 组均不同，探索普通 V2 OpenAI 中 `temperature` 分别为 0.9986 和 1.0018，`top_p` 分别为 0.9985 和 1，消息及工具值也改变。参考 [现有浏览器测试的固定方法](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/e2e/native-story-pacing.spec.ts#L47-L80)，固定页面时间为 `2026-10-18T00:00:00Z`，页面及已挂载脚本各自固定 `Math.random` 为 0.42、`getRandomValues` 使用相同的初始种子 17，保持默认 deep 和原协议，独立启动两轮。逐份比较未经替换的请求体，40/40 相同。该实验只说明这组条件下可以复现，不能把随机输出差异直接判为重构回归，也不能在正式验收中忽略这些字段。

## 6. 已有测试可以证明什么

以下为基准提交上的断言审阅。上节的临时捕获与仓库正式测试运行结果分开记录，汇总见[测试覆盖](08-test-coverage.md)。

| 证据 | 实际比较对象 | 不能据此推断 |
|---|---|---|
| [literary-entries.test.ts:11–72](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/literary-entries.test.ts#L11-L72) | 七套固定简化材料和随机源下的 `JSON.stringify(assemblePreset(...).messages)` 哈希，另有编辑、复位、宏、角色与顺序断言。 | 未经过完整游戏规则、页面脚本、Worker、玩家书回填与供应商编码。 |
| [native-story-pacing.spec.ts:6–154](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/e2e/native-story-pacing.spec.ts#L6-L154) | 实际 HTTP 请求，6 套 × 两种玩法，普通回合 OpenAI 非流式。逐项约束批准的字段变化，再还原旧表示并核对剩余字节的历史哈希。1203 单独选用关闭护盾的摘要。 | 缺创世回廊、开局、默认 deep、其他协议。经过历史转换，不能称作当前未经变换的整包哈希矩阵。 |
| [global-worldbook-literary.spec.ts:77–115](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/e2e/global-worldbook-literary.spec.ts#L77-L115) | 七套五协议、两版官方双本出现次数与顺序、玩家标记、跨区时钟、脚本状态及请求次数。 | 附件的字节数、顺序和标记无法排除其他字段、空白或角色变化。 |
| `e2e/peinture-settings.spec.ts:906,1132,1272`、`e2e/meowssiah.spec.ts:287–288` | 生成请求摘要作报告或附件。`src/tests/meowssiah219.test.ts:35–48,102–119` 另锁源资源并检查协议字段和内容。 | 记录摘要和将摘要与独立固定期望值断言是两种不同强度的证据。 |
| `e2e/creation-corridor.spec.ts:6–57`、`huluhulu-settings.spec.ts:113–164,250`、`meowssiah219-request.spec.ts:3–70`、`theater-literary.spec.ts:167–238` | 覆盖回廊槽位及工具、呼噜副请求、2.1.9-3 工具往返与取消、小剧场单次发送和独立结果。 | 分支功能断言没有固定所有请求字节。 |
| [prompt-request-baseline.test.ts:7–40](https://github.com/WJT111222/HeiJinWangChao/blob/bf6616b485c2dc80fec48b6ead4672a9063bf7c3/src/tests/prompt-request-baseline.test.ts#L7-L40)、`src/tests/pure-love-request-baseline.test.ts:20–59` | 前者对现有变量三阶段场景进行完整请求比较，后者有情感模式及原生正文的请求体长度和摘要。 | 两者都没有覆盖七套文学包经脚本后的最终请求。 |

## 7. 第二阶段建议保护边界

下表是基于上述依赖提出的分工建议，尚未实施。需要负责人确认是否先独立补齐出站证据，再允许改动共享组装代码。

| 类别 | 源码范围 | 后续验收建议 |
|---|---|---|
| 可直接整理内部组织 | `src/prompts/selection.ts:13–96` 的纯选择分支、`composer.ts:79–100` 的顺序计算、仅非 Story 生效的独立规则维护来源。 | 只移动职责或提取数据，保留 ID、条件、顺序、默认值和现有失败行为。凡变更共享产物仍按下一行核对。 |
| 输出必须逐字节一致 | `src/prompts/literaryStory.ts`、`composer.ts:101–255`、`formatTail.ts`、`adventureText.ts`、`playerWorldbook.ts` 以及 `prompts/` 中投影后仍送达文学包的共享文案。 | 对每个固定输入分别比较基准和候选的完整原始 body、协议参数、消息角色与顺序、换行空格、工具声明和参数、请求次数。不可只比较语义或把差异归一化。 |
| 间接依赖，保留当前行为 | `src/presets/library.ts:35–104` 的写作配置摘要及历史版本恢复、`tavern/hostState.ts` 的当前偏好、`src/prompts/sharedContext.ts`、历史动作投影、世界书触发与预算、天赋、时间、纯爱、系统流、脚本变量、续写和小剧场。 | 比较旧配置恢复与默认、编辑、复位路径，覆盖槽位关闭、双本版本、深度锚点、常驻主书与可选条目。写作摘要只覆盖选定配置，不能替代出站字节。 |
| 本轮提示词统一应禁止改动 | 七包原件、菜单与控制台、预设脚本、`src/presets/` 下的宏、历史、槽位、兼容适配器、宿主、原生防截断、工具声明、协议转换和回包路径，`experiments/meowssiah*/`、`experiments/spreset/`、渠道与请求重试机制、玩家资源和现用基线。 | 以文件无差异和原始请求实测双重核对。不能用更新旧哈希、更改护盾默认值或禁用脚本消除差异。 |

**待补证据。** 建议先在相同夹具和熵源下覆盖七套默认包、原生及防截断的完整体，再独立覆盖流式与非流式、续写和重新生成、玩家编辑和脚本开关、2.1.9-3 的多轮工具往返、呼噜自愈、回廊非默认文本槽、小剧场及跨设备差异。每个分支应比较实际发送序列，只有记录长度、抽查几个标记或固定脚本前消息都不够。本阶段未新增或修改正式测试，未更新基线。
