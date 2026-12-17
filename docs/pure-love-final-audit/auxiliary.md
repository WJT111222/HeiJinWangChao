# 历史日记与辅助模型请求的隔离

## 结论和复查方法

在 `a3676f175dd25a952714cfc7fb4f1418ebed84f3` 的独立源码副本中，检查模型客户端、图片接口、文学脚本桥接和辅助工作流。以两个已结算 101 回合的纯爱档作对照，分别包含 0 和 100 篇日记。每篇原文带独立首尾标记和重复中段，另查日记 ID、`diaries`、`lastDiaryAt`、`DIARY_TARGETS` 和 `diaryRequest`。两组各 20 份 POST 请求体逐字节相同，各 2 次 GET 路径相同且均无请求体。未在请求或本次运行的请求诊断快照中发现上述信息。辅助请求连上次写作时间也没有读取。

定向探针在 HTTP 边界记录实际序列化结果，不记录头。使用 OpenAI 兼容格式、独立内存凭据、模拟传输和 fake-indexeddb。对部分请求返回 401 以结束本次发送。群聊用正常回复完成建群、调度和分人作答。图片转词和副请求等返回合成结果。没有接入玩家渠道，未向第三方发送图片或生成真实作品。五协议及千篇日记的其他对照见[出站和长档专项](requests.md)。

## 辅助入口及实测结果

表中数字为每组实际 POST 的 UTF-8 字节数。不同功能可能沿用同一渠道，资料仍由各自的调用点选择。路由默认关系见 [configuration.ts](../../src/services/ai/configuration.ts#L18)，实际选用见 [snapshot.ts](../../src/services/ai/snapshot.ts#L52)。

| 入口 | 实际数据来源与隔离边界 | 每组实测 |
|---|---|---:|
| [私聊](../../src/workflows/phoneChat.ts#L25) | `sendPrivateChat` 重读存档，`phonePersona` 取本人字段、近期记忆及本人可用总结，再加双方对话、当轮可见聊天和新消息。接口使用 `phone`。 | 3,403 |
| [群聊](../../src/workflows/groupChat.ts#L123) | `phoneGroup` 先用群名、成员公开职位和共同可见记录作调度。邀请、单人回复使用该成员的资料与已读记录，可见前序答复。两名成员模拟接受并各回复一次。 | 邀请 3,407、3,381，调度 1,210，回复 4,310、4,074 |
| [小黑书](../../src/workflows/blackbook.ts#L19) | `blackbook` 刷新只带时钟、城市和最多 5 个公开话题的标题与摘要。展开帖子时重查来源及缓存，只提供缺失话题的索引、标题、摘要和时间。这里的标题和摘要来自[公开话题](../../src/domain/blackbook.ts)。 | 刷新 706，帖子 734 |
| [系统商城](../../src/workflows/systemShop.ts#L22) | `refreshSystemShop` 调用 `composeSystemShop`，向 Variables 路由提供系统名称、性格、限制、时间、积分、价格参考、奖励上限、商品名与地点。商城和小黑书共用[辅助请求记录](../../src/workflows/auxiliaryModelResponse.ts#L29)。 | 897 |
| [分层记忆](../../src/workflows/memoryMaintenance.ts#L114) | `MemoryMaintenance.run` 对真实存储加载的来源批次复核后使用 `memory`。短转中、中转长仅投递 [compressionInput](../../src/domain/memories/compression.ts) 的批次，NPC 总结使用 [npcSummaryInput](../../src/domain/memories/npcMemory.ts) 分组。原文没有写进这些来源。 | 短转中 4,103，中转长 3,972，NPC 8,054 |
| [时钟补算](../../src/services/ai/clockRepair.ts#L41) | 提交无法解析的时间候选「半小时后」，在原重试设置允许时沿用 Variables 快照。实际仅含起始时间、尝试值、当前正文、规划和本次行动。 | 618 |
| [小剧场](../../src/workflows/theater.ts#L58) | 经 `prepareTheater → theaterMessages → AiClient` 直接捕获首次和续写。冻结的[背景](../../src/domain/theater/background.ts#L125)包含主角、人物、物件、组织、事件、主线历史正文及摘要。续写提供小剧场已写正文。预设另经[独立组装](../../src/presets/theater.ts#L80)。 | 首次 15,427，续写 15,546 |
| [呼噜呼噜副请求](../../src/presets/huluhulu/secondary.ts#L8) | 用 `huluhulu-120` 的 Story 组装结果作为输入，交给 [hostAdapter](../../src/presets/huluhulu/hostAdapter.ts) 所用的 `huluSecondaryRequest`。桥接只保留所给消息的角色和内容。实测含当前段落引用，不含归档日记。 | 74,858 |
| [创角补全](../../src/services/ai/creationCompletion.ts#L95) | [创角表单](../../src/ui/creation/useCreationCompletion.ts) 按类别收集设定。实际测同行者补全，含主角基本信息、同伴草案、城市、职业、背景和基础世界观。额外世界书文本仅作关键词匹配。外貌、性格、职业、背景、天赋、系统、城市与世界观分支作源码检查。 | 22,179 |
| [图片转词](../../src/services/images/protocol.ts#L271)及[生图](../../src/services/images/protocol.ts#L231) | 从 [targetFor](../../src/services/images/model.ts#L44) 取 NPC 摘要，交给 `imagePrompt` 的 `convertText`。将合成回复送到模拟的图片 POST，只有图片模型、提示、尺寸和数量。 | 转词 261，图片 73 |
| [模型与图片连通性](../../src/ui/settings/AiConnections.tsx#L466) | 复用界面的「请仅回复 OK。」消息调用客户端。另测 [listModels](../../src/services/ai/client.ts#L862) 与 [probe](../../src/services/images/protocol.ts#L294)，均为模型列表 GET。自动中转[可用性探测](../../src/services/ai/generationRelayProbe.ts#L28)只读模型列表，另作源码检查。 | 回复 110，另有两个无请求体 GET |

## 仍需注意的边界

- [常规世界书](../../src/services/worldbook/storyWorldbook.ts#L49) 扫描行动和正文，[预设素材](../../src/presets/storyMaterials.ts#L13) 取 [sharedContext](../../src/prompts/sharedContext.ts) 的筛选结果，[脚本聊天历史](../../src/presets/tavern/scriptVariables.ts#L17) 取近期主线消息。呼噜呼噜探针验证内置桥接收到指定材料后的实际发送，未触发脚本自主纠错、任意自定义插件或玩家自行指定的外部地址。脚本可把自己收到的文本转发给所选渠道。
- 小剧场固定背景会读取整段主线历史，入选人物可携带本人的私有记忆和特殊人物资料。该请求可随主线长度增长。涉及个人资料的其他请求也有各自的读取范围，本项只证明日记归档没有随这些材料一起展开。
- [自动图片队列](../../src/services/images/queue.ts#L58) 还可能加入目标回合的正文片段、场景位置和时间、出场人物摘要、已有形象锚点与玩家补充。手动[图库](../../src/ui/images/ImageGallery.tsx#L110)另接收编辑内容。直接接口测试没有执行后台队列、所有图片后端或真实生成。连通性测试沿用探针渠道默认输出上限。设置页会额外将 OpenAI 输出上限降至 32，故表中 110 字节只代表本客户端探针。这次没有操作设置页。
- [AiClient](../../src/services/ai/client.ts#L403) 对 Diary 仅保留中止和超时控制，关闭流式及请求检查。[请求诊断](../../src/services/ai/inspection.ts#L164) 再次排除独立日记。其他请求可按既有规则保留脱敏数据。若玩家手工把日记复制进公开输入、聊天、预设或图片描述，程序仍会按相应入口处理这些文字。

## 证据和复现

最终代码 `4ca835c2304a5acbd9f71772ed9cf9ae60a7e6b8` 以相同的独立探针复验 4/4，结果计入[出站和长档专项](requests.md)的 101 项。两组各 20 个 POST 请求体和两个 GET 路径都与 `a3676f17` 的对应样本逐字节一致。最终样本见 `request-evidence.tar.zst` 中的 `auxiliary/`，最终日志见 `final/tests.log`。

`auxiliary-evidence.tar.gz` 含原始请求、脚本、日志及差异检查。首次 3/4 通过，呼噜呼噜的对照样本建档时间相差 293 ms。首轮两份请求只在 `SAVE_STATE.createdAt` 和 `updatedAt` 的值上有差异，证据保存在 `first/`。第二轮构造夹具时固定两项时间，未在比较时过滤字段。复测 4/4 通过，耗时 4.17 秒。

解压后执行 `python3 compare.py` 比较原始字节。使用已安装锁文件依赖的 Node 24 项目，可执行 `bash /解压目录/replay.sh` 在单独源码副本上重放。探针只在验收副本运行，不会向常规流程新增模型调用。
