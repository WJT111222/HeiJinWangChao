# Changelog / 项目变更记录

> 这里按**已合并 PR 和项目负责人确认的产品里程碑**记录。1.0 Beta 以 GitHub 预发布（pre-release）`v1.0.0-beta` 标记；1.0 正式版对应版本号 `v1.0.0`。下面较早的“V1.0 可玩里程碑”是 2026-10-24 的历史口径，不代表当时打过 Tag 或重新部署。

## 1.5.0

**浮生相伴，万界启程**　2026-12-21

从 [v1.4.5 正式标签](https://github.com/WJT111222/HeiJinWangChao/tree/v1.4.5) 起算。主线截至 `a4ab99fa`，全球化线 `ebcee14b` 和助手线 `0cd1b80a` 依次合流至 [#455](https://github.com/WJT111222/HeiJinWangChao/pull/455)。[联合验收记录](docs/releases/v1.5.0-integration.md)保留了合流顺序、冲突处理及早期失败。

### 智能助手 · 浮生

- 设计与六阶段实现见 [#430](https://github.com/WJT111222/HeiJinWangChao/pull/430)、[#442](https://github.com/WJT111222/HeiJinWangChao/pull/442)、[#443](https://github.com/WJT111222/HeiJinWangChao/pull/443)、[#444](https://github.com/WJT111222/HeiJinWangChao/pull/444)、[#445](https://github.com/WJT111222/HeiJinWangChao/pull/445)、[#447](https://github.com/WJT111222/HeiJinWangChao/pull/447)、[#448](https://github.com/WJT111222/HeiJinWangChao/pull/448)。浮生拥有独立的身份认知、人格与语言习惯。首页可以问玩法，打开存档后能查人物、关系、物品、资金、手机、伴侣资料、世界事件、世界书、实际配置和历史正文。官方知识从程序定义生成，按需搜索、读取和引用。
- 可以查阅短中长期记忆和人物记忆，讨论假设分支。正式存档、未结算候选、历史和临时资料区分来源。归档日记与请求原文须明确提出。诊断依据保留的阶段、错误和请求信息，无法还原丢失的临时记录。
- 玩家明确委托后，助手可组合使用变量增删改、游戏与模型设置、写作、文学预设、提示词及工作流恢复等操作。沿用游戏事务和执行校验，核对委托范围、金额单位、先后依赖和状态变化，展示操作回执。停止不会撤销已执行步骤。讨论不写入正式剧情、记忆或人物认知。
- 支持流式回复、中止、重新生成与会话管理。默认沿用游戏模型分配，也能在「API 设置」单设助手渠道、测试连接。兼容 OpenAI、Anthropic、Gemini、Google Vertex AI 和 DeepSeek 五种协议及文本工具调用。不使用助手时，正常回合不增加助手请求。
- [#449](https://github.com/WJT111222/HeiJinWangChao/pull/449) 与联合收尾统一双端视觉。电脑首页为正式立绘与铭牌，局内用圆形头像。手机首页独立排版，局内底部第六项和菜单均可进入。首次见面、会话、来源、工具回执和 API 设置分别适配宽屏、窄屏及软键盘。

### 自定义助手

- [#452](https://github.com/WJT111222/HeiJinWangChao/pull/452) 支持一位自定义助手，可配置名称、头像、身份认知、人格、语言习惯和初始问候语。可编辑、恢复默认或确认删除。首页与局内随当前角色切换，保留浮生定稿和官方形象。
- 两位助手复用同一套知识库、工具、授权规则、执行机制和 API 配置。会话按角色和存档实例隔离，首页单独保存。改名换头像保留历史，切换不继承任务授权或待执行操作。

### 在世界各地开局

- [#450](https://github.com/WJT111222/HeiJinWangChao/pull/450)、[#451](https://github.com/WJT111222/HeiJinWangChao/pull/451)、[#453](https://github.com/WJT111222/HeiJinWangChao/pull/453)、[#454](https://github.com/WJT111222/HeiJinWangChao/pull/454) 引入离线地理目录、两版官方世界书、当地时间与国际创角。选城覆盖 242 个国家和地区、218,438 条城市与聚落记录，支持本地地名、别名搜索及手动填写。国际创角在电脑和手机各有布局，选城草稿、开局包、确认页和存档车票保留地域资料。
- 中国和国际开局分别默认 V2.0「现代中国」与 V3.0「全球篇」。两套官方原文与修改分开，按存档绑定版本，本机书库仍共用。保存的阶段资料用于恢复，跨国旅行不会自动切换世界书。
- 开局地域、当前位置和历史地点分别处理。跨时区旅行在正式抵达时更新地点与当地时钟，按时区和日期处理夏令时。助手可查询开局档案、当地时间、原币账户和当时采用的世界书来源。
- [#432](https://github.com/WJT111222/HeiJinWangChao/pull/432)、[#433](https://github.com/WJT111222/HeiJinWangChao/pull/433)、[#434](https://github.com/WJT111222/HeiJinWangChao/pull/434)、[#435](https://github.com/WJT111222/HeiJinWangChao/pull/435)、[#436](https://github.com/WJT111222/HeiJinWangChao/pull/436) 支持多币种现金和线上账户、原币收支、债务与资产、换汇及费用、手动或历史汇率折合估值。估值不改变余额，无实时汇率。加入香港、澳门和台湾地区 22 县市自选开局及相应币种。国际开局根据地区和日期提供有依据的币种建议，保留玩家明确设定。

### 其他修复与体验

- [#431](https://github.com/WJT111222/HeiJinWangChao/pull/431) 恢复女性后宫成员妊娠记录，并接入纯爱模式的女性伴侣档案。[#437](https://github.com/WJT111222/HeiJinWangChao/pull/437) 增加上一回合开头、最新回合开头、回到底部三个正文快捷入口。
- [#429](https://github.com/WJT111222/HeiJinWangChao/pull/429) 补充酒馆预设正文失败时的脱敏响应诊断。[#438](https://github.com/WJT111222/HeiJinWangChao/pull/438)、[#439](https://github.com/WJT111222/HeiJinWangChao/pull/439)、[#446](https://github.com/WJT111222/HeiJinWangChao/pull/446) 修复正文开头标签、首套 Story 区块与思考中同名示例的识别，改善有效正文断流恢复，保留真正未完成内容的失败处理。[#440](https://github.com/WJT111222/HeiJinWangChao/pull/440) 兼容 OpenAI 流式工具分片空类型。
- [#441](https://github.com/WJT111222/HeiJinWangChao/pull/441) 统一九类创角补全的渠道输出预算，移除额外固定裁剪，保持原有篇幅。请求与响应记录跟随现有开关，区分思考耗尽预算、截断、空内容、结构与传输异常。
- 联合验收修复文学预设键盘切换时的焦点回跳、窄屏助手标题重叠及入口取景问题。完成国际长地名、六项手机导航、恢复阶段来源与操作回执的联合检查。

### 升级与备份

- 相比 V1.4.5，存档内容 V16 → V17，主 IndexedDB 18 → 22。世界书库保持 5，天赋库保持 1，新增独立助手库 1。备份按内容选择格式，最高 v10。本次版本标识更新没有再修改存储结构。
- 有效旧档可续玩。未绑定的中国旧档沿用 V2.0，原人民币按分保留，无时区资料仍按东八区计时。助手角色、会话和渠道配置只在本机浏览器保存，不随游戏备份转移。
- 先导出存档，另存手动历史收藏和本机资料，再关闭旧标签页。V1.4.5 不能打开升级后的主库。回退需另一个空白浏览器配置、旧程序和升级前兼容备份。详见[存档与备份](README.md#存档与备份)。

[GitHub Release 文案](docs/releases/v1.5.0.md) ｜ [游戏内公告](announcements/current.json) ｜ [社区公告](docs/releases/v1.5.0-community.md) ｜ [双端截图](docs/releases/v1.5.0/README.md)

## 1.4.5

**同一段日子，两个人的故事**

[V1.4.2 变更记录](#142)写到 [#416](https://github.com/WJT111222/HeiJinWangChao/pull/416)。随后合入的文学预设编辑与 Google Vertex AI 已包含在 [v1.4.2 标签](https://github.com/WJT111222/HeiJinWangChao/tree/v1.4.2)中，本次一并补记。标签之后的更新覆盖 [#420](https://github.com/WJT111222/HeiJinWangChao/pull/420) 至 [#427](https://github.com/WJT111222/HeiJinWangChao/pull/427)，截至 [f5e5ecf0](https://github.com/WJT111222/HeiJinWangChao/commit/f5e5ecf0a555dbb4cd38c8a7399c4e26e0f73293)。

### 更新前请备份

- 等当前回合结算、后台生成完成，在存档馆或手机车票导出重要存档。普通备份和「导出全部」均不包含手动历史收藏，请逐个导出。另存自定义世界书和天赋模板，记好渠道与设置。关闭旧标签页再打开新版。若提示升级被占用，关闭其余旧页面后重试，切勿清除站点数据。
- 存档内容仍为 **V16**，V10–V16 的有效存档可以继续玩。没有情感模式的旧档沿用后宫模式，已有成员与家庭记录保留。独立世界书库仍为 5，天赋库仍为 1，备份文件仍按内容导出 v1、v6、v7 或 v8。
- 主存档库 IndexedDB 从 16 升至 **18**。**升级后，V1.4.2 无法打开同一站点、同一浏览器配置下的整个新版主库。** 如需回退，请用另一个空白浏览器配置运行旧版，仅导入升级前的兼容备份。新标签页仍共用原库。

### 后宫、私密档案与家庭

- 后宫开放男性成员。成年男性重要人物可建立对应的私密档案，记录身体特征和初次经历，可从 NPC 人物档案查看。女性后宫成员和女性伴侣支持妊娠，兼容旧档中的相关数据，停止展示和推进。旧草稿中废止的妊娠指令会被跳过，保留同组的其他有效更新。子女系统继续记录亲生、收养、继亲等关系与知情范围。 [#420](https://github.com/WJT111222/HeiJinWangChao/pull/420)
- 打开存档，在「设置 → 写作 → 私密设置」调整「私密性别」。默认「仅女性」，另可选「仅男性」或「都接受」（纯爱模式显示「不限性别」）。偏好立即保存到当前存档，统一用于之后新写的重要人物私密档案和后宫新成员，在纯爱模式也用于新指定或随剧情确立的伴侣。已有的档案、成员和关系历史保留。 [#421](https://github.com/WJT111222/HeiJinWangChao/pull/421) [#422](https://github.com/WJT111222/HeiJinWangChao/pull/422)

### 纯爱模式与伴侣档案

- 创角第一步独立选择情感模式，探索和冒险均可搭配后宫或纯爱。默认后宫，建档后不能切换。纯爱模式可以单身，也可以从初始同伴中选一人，填写开局关系。同一时期只保留一位正式伴侣。分手、离婚、丧偶后按段保留历史，与同一个人重新开始也能分开回看。 [#423](https://github.com/WJT111222/HeiJinWangChao/pull/423)
- 游玩中可从符合偏好的成年联系人中指定档案对象，保留原来的好感与心意。双方尚未确立关系时，可更换或解除绑定。没有指定对象时，故事中双方确立恋爱、订婚或婚姻关系也会建档。手动指定、更换、解除前请留意撤回提示。
- 沿用四阶段回合和各阶段开关。「人物与实体」记录正式关系、共同生活、共同经历、纪念物、约定、共同计划和子女。「场外与网络」更新伴侣的活动、起止时间、内心想法与长期目标。常规回合无需为这些记录额外调用模型。 [#424](https://github.com/WJT111222/HeiJinWangChao/pull/424)
- 电脑和手机都能在「世界资料 → 伴侣」翻阅人物近况、共同记录、伴侣日记和历史档案。可从近况前往人物档案或地图，沿时间线回看共同经历，查阅纪念物的意义和现状、约定历次变更、计划进展及已知子女。纪念物独立于背包，过往档案保留当时的记录。 [#426](https://github.com/WJT111222/HeiJinWangChao/pull/426)

### 独立伴侣日记

- 「伴侣日记」里的「自动写日记」默认开启。「场外与网络」按剧情提议，主回合提交成功后才在后台写作，可以继续游玩。关闭自动写作或场外阶段后，仍可为符合条件的当前回合手动生成。每篇单独调用一次模型，默认跟随正文，也可在「设置 → 模型分配」单独选择。 [#425](https://github.com/WJT111222/HeiJinWangChao/pull/425)
- 默认参考最近提到伴侣姓名或登记别名的最多 10 个已结算回合，整回合取正文。长文可能增加输入费用或超过模型上下文。「设置 → 写作 → 正文与风格」可调整「日记正文参考回合数」，填 0 关闭正文参考。写作时可参考上次成功写作的游戏时间，旧日记原文和摘要不会进入后续请求。
- 支持取消、用原资料重试失败任务或放弃任务。若本回合仍可写，放弃后可按最新设置手动生成。重试可能再次计费。已归档的原文可按档案筛选、按时间排序、分页和逐篇阅读。日记随存档备份，不改动主线、记忆或人物关系。未完成的写作任务不随备份转移。

### 变量管理、手动纠错与稳定性

- 「设置 → 变量管理 → 伴侣」支持结构树、分区 JSON、路径修订和变量登记表。可以更正当前及历史关系、补录或清空近况，增删改共同经历、纪念物、约定、计划与已知子女关联。删除关联保留人物本人。姓名、好感、当前目标和所在地仍在「人物」分区修改。日记原文与记录来源只读。 [#426](https://github.com/WJT111222/HeiJinWangChao/pull/426) [#427](https://github.com/WJT111222/HeiJinWangChao/pull/427)
- 误把别人记为正式伴侣时，可先将现役关系改为「尚未确立」，核对差异并保存，再回「人物近况」更换对象。原记录和日记仍可查阅。单独纠正伴侣资料时保留待结算正文和无关更新，避免先前生成的内容覆盖新修改。
- 修复一条伴侣更新有误时连带丢失其他有效记录、关系变动未通过却留下人物描述、重复提交重复记账等问题。修复历史活动时间无法补正、删除前一条记录导致来源错位、修改只读模式草稿后切换编辑页报错等问题。
- 修复跨标签页写作中断后无法恢复、调回时钟后仍显示过期重试入口等问题。归档与手动纠错同时发生时保留两边的修改，回档和导入后旧任务不会再写入。长存档打开资料或输入行动时，减少重复加载已读章节的开销。详见[纯爱模式整体验收](docs/pure-love-final-audit/README.md)。

### 补记文学预设与 Google Vertex AI

- **文学预设词条自由编辑**　七套预设都可编辑、增删、启停、排序词条。自定义词条可选系统、用户或助手角色。按版本保存，保留历史深度插入和动态资料的处理。恢复默认词条时保留采样和脚本偏好。浪潮的本版方案可保存词条和顺序，载入旧版或跨版本方案时保留当前自定义词条。 [#418](https://github.com/WJT111222/HeiJinWangChao/pull/418)
- **Google Vertex AI 原生渠道**　「设置 → 渠道与密钥」支持标准 OAuth 和 Express API 密钥两种认证，手动填写模型 ID，可独立分配各阶段模型。标准模式填写项目、区域和短期令牌，令牌只在当前标签页保留。Express 可选择记住密钥。请求由浏览器直连 Google 官方服务，使用前请确认权限与费用。详见[配置与自测](README.md#google-vertex-ai)。 [#419](https://github.com/WJT111222/HeiJinWangChao/pull/419)

另见 [V1.4.5 发布说明](docs/releases/v1.4.5.md)和[游戏内公告](announcements/history/1.4.5.json)。

## 1.4.2

**结伴入城，戏里再会**

以 [v1.4.1](https://github.com/WJT111222/HeiJinWangChao/releases/tag/v1.4.1) 为起点，覆盖截至 [dee0e2cf](https://github.com/WJT111222/HeiJinWangChao/commit/dee0e2cffe15c598fbc3d9f4982531581f7220fc) 合入主线的 16 个 PR。

### 更新前请备份

- 等生成与结算结束，在存档馆或手机车票导出重要存档。普通备份和「导出全部」都不包含手动历史收藏，请逐个导出。另存自定义世界书和天赋模板，记好渠道与设置。关闭旧标签页再打开新版。提示升级被占用时，关闭其余旧页后重试，切勿清除站点数据。
- 存档内容从 V15 升至 **V16**。可读取 V10–V15 的有效存档，无需重开。更早版本无法直接读取，保留原始数据。主存档库 IndexedDB 从 14 升至 **16**，独立世界书库从 4 升至 **5**，新增本机天赋库 1。备份文件格式仍按内容导出 v1、v6、v7 或 v8。
- **升级后，V1.4.1 无法打开同一站点、同一浏览器配置下的整个新版主库和世界书库，也无法导入 V16 存档。** 如需回退，请在另一个空白浏览器配置中打开旧版，导入升级前的兼容备份。新标签页仍共用原库。详见[升级与回退](docs/custom-talents/compatibility.md)和[世界书迁移](docs/worldbook-upgrade/README.md)。

### 创角与人物

- 第五步可带 0–3 名初始同伴，逐人编辑、折叠、删除或用 AI 补全。桌面档案、手机车票和确认页列出全部同伴。每人独立登记身份、生日、记忆、好感和联系人，开局可分别出场。场外行动、事件、身份匹配、档案和联系人保护覆盖全体同伴。旧单同伴草稿和开局包仍可建档，新建档案随备份与历史节点保存，已有旧档沿用本地资料。 [#403](https://github.com/WJT111222/HeiJinWangChao/pull/403)
- 「职业与能力」可手写天赋、复制官方模板、导入导出 JSON，或主动调用正文模型结合世界书填空、确认后重新生成。结果先进入编辑草稿。保存到本机库后另行选用，每个角色最多一种。草稿和开局包保留定义，建档后天赋随存档冻结，改删模板不影响角色。新旧创角草稿分开保存，首次读取可沿用旧草稿。 [#408](https://github.com/WJT111222/HeiJinWangChao/pull/408)
- 调整普通与特殊 NPC 的默认关系指引。日常合作可维持原有好感，信任、敬佩和爱情各有含义，单向感情、拒绝和重大转折都有空间。保留自定义覆盖，不重算已有关系。 [#414](https://github.com/WJT111222/HeiJinWangChao/pull/414)

### 小剧场 V2

- 新篇以最新已结算状态保存人物、经历、关系、组织、地点、历史和主书常驻正文与关键词规则。普通书按当次启用情况扫描。旧篇沿用原背景、篇幅和自定义小说提示词，用原主题新建可取近况。 [#416](https://github.com/WJT111222/HeiJinWangChao/pull/416)
- 可用王朝原生、跟随主线或独立选择七套文学预设，记录实际选择与个人设置。切换只影响后续生成。脚本在独立页面运行，每次主动生成只发一次请求，只保存文学正文，不推进主线。
- 默认目标 8,000 字，另有 6,000、10,000 字和自定义。移除原有背景人数、历史窗口、输入及作品长度裁剪，续写使用完整前文，可单独写本次要求。长文分段显示，记住阅读位置，续写定位新增部分，生成中可上翻。手机操作栏更紧凑，切换视口时嵌套确认框保持在上层。
- 停止、超时、缺结束帧或达到输出上限时，有可用普通正文才提供「保留已写部分」，工具预览、思考和命令不作成稿。长文可能增加输入费用和本地用量，仍受模型上下文、输出、本机配额和通用备份 256 MiB 限制。

### 世界书

- 两个全存档共用的主书槽位，可分别选书、停用、复制、替换或恢复官方书。旧配置超过两本主书时请重新选定。新旧标签页分开处理写入，保留旧书目和快照，回合引用的旧版关键词可继续使用，升级前已删除的版本无法重建。 [#406](https://github.com/WJT111222/HeiJinWangChao/pull/406)
- 四阶段和创角补全统一使用世界书，可调整扫描深度、注入深度、递归与预算。主书关键词跨轮优先，旧草稿优先扫描冻结主书。本地诊断显示触发、位置、用量和未注入原因。独立重写创角文本采集与条目归并，保留字段顺序、主书优先去重和常规回合多位置行为。 [#409](https://github.com/WJT111222/HeiJinWangChao/pull/409)
- 「世界书预算参考」只影响可选资料。按最终序列化请求计算封装开销并更新诊断，先收回普通条目，再收回主书关键词。零预算也发送完整必要内容，服务商仍可能拒绝超长请求。 [#410](https://github.com/WJT111222/HeiJinWangChao/pull/410)
- 桌面主书双卡操作区对齐，正文独立展开，手机改用紧凑单列。 [#411](https://github.com/WJT111222/HeiJinWangChao/pull/411)
- 可多选单本 JSON 文件，逐本显示错误、重复、已启用或仅入库，重导不改变原开关。可返回书库、同时展开和独立编辑多条，修复特殊条目 ID 误报修改或丢失编辑。最多同时启用 16 本玩家书，含占槽自定义书，官方书另计。顶层数组或嵌套合集请拆成单本。 [#413](https://github.com/WJT111222/HeiJinWangChao/pull/413)

### 手机、阅读与界面

- 「设置 → 手机」分别控制小黑书自动生成和新帖提醒，默认均开启并跨标签同步。关闭自动生成仍可手动展开、刷新、重试和点赞。关闭提醒隐藏角标与锁屏提示、扣除对应未读，保留缓存及历史通知跳转。 [#401](https://github.com/WJT111222/HeiJinWangChao/pull/401)
- 手机全屏与沉浸阅读可独立或叠加使用。点「返」回到输入区，待处理时可恢复操作。支持预览字号、行距与左右留白，按回合、段落和段内位置衔接流式正文、草稿和历史，修复重复段落、台词及文学预设切换显示时的跳读。新增主屏幕启动指引，独立窗口可能使用另一份存储。 [#405](https://github.com/WJT111222/HeiJinWangChao/pull/405)
- 「我的势力」按档案宽度切换列数，长成员名、部门、关系和事件等可换行，手机保持单列。 [#402](https://github.com/WJT111222/HeiJinWangChao/pull/402)
- 「渠道与密钥」服务商卡片按编辑区宽度排列，区分选中与键盘焦点，改善窄窗侧栏、长渠道名、模型摘要、连接操作和手机保存栏。 [#412](https://github.com/WJT111222/HeiJinWangChao/pull/412)

### 请求、诊断与授权

- 修复部分离场 NPC 的档案 ID 与对象继承属性同名时，「主角与现场」误读记忆摘要、尚未发送请求即失败的问题。细化上下文错误的脱敏诊断，刷新后可恢复原正文与候选。 [#404](https://github.com/WJT111222/HeiJinWangChao/pull/404)
- 修复 DeepSeek 思考模式下脚本型文学预设首次请求或工具续写报 400 的问题。逐次对应上游原生思考，仅在适用模型本轮工具历史缺失该字段时对该请求关闭思考，查看器不留回传内容。 [#415](https://github.com/WJT111222/HeiJinWangChao/pull/415)
- 对有权独立授权的原创内容采用[自定义源码授权协议 1.0](LICENSE.md)，更新游玩须知、第三方声明与构建附带文件。第三方内容按各自许可处理，GPL 覆盖范围内的权利完整保留。见[授权审计与待核实事项](docs/LICENSE_AUDIT.md)。 [#407](https://github.com/WJT111222/HeiJinWangChao/pull/407)
- 增补跨版本存档、世界书多书管理、手机阅读及变量恢复回归，使用历史客户端、模拟模型请求和跨标签场景核对数据与交付。
- 游戏内公告见 [V1.4.2 公告归档](announcements/history/1.4.2.json)，上一版见 [V1.4.1 公告归档](announcements/history/1.4.1.json)。

## 1.4.1

**自由管理与沉浸体验**

### 自由管理与回合体验

- 将变量管理扩展为玩家存档编辑器，开放天赋、好感度、经济、资产、物品、地点、游戏时间、记忆、历史正文等业务变量，支持实体增删及关联影响预览，保留稳定身份、技术凭据、原子事务与并发保护。 [#395](https://github.com/WJT111222/HeiJinWangChao/pull/395)
- 普通回合玩家行动原文随正式存档保存，在正文间、草稿及历史回看显示，可在外观设置关闭；历史行动展示字段不额外进入模型请求。 [#398](https://github.com/WJT111222/HeiJinWangChao/pull/398)
- 设置可选 Enter 发送、Shift + Enter 换行，保留 Ctrl / Cmd + Enter；保护输入法组字并防止重复发送。 [#396](https://github.com/WJT111222/HeiJinWangChao/pull/396)
- 未完成的普通回合可单独舍弃，原行动回填后可修改重发，已结算剧情及待处理手机操作保留。 [#393](https://github.com/WJT111222/HeiJinWangChao/pull/393)

### 手机与世界模拟

- 手机信息页合并会话与联系人，按最近消息或姓名排序。会话菜单保留人物档案及受保护的联系人删除，朋友圈移至主屏并显示未读角标。 [#397](https://github.com/WJT111222/HeiJinWangChao/pull/397)
- 小黑书统一显示手动刷新帖与公开话题，移除热榜，保留刷新、普通话题缓存、点赞和通知跳转。手动刷新累计保留最近 30 篇；修复省略标签、评论及回复列表时丢弃有效帖子的情况。 [#386](https://github.com/WJT111222/HeiJinWangChao/pull/386) · [#387](https://github.com/WJT111222/HeiJinWangChao/pull/387) · [#399](https://github.com/WJT111222/HeiJinWangChao/pull/399)
- 世界事件采用全局 8 件软上限，同一主事件的阶段合计一件，不强制拒绝合理新增事件。明确要求主角抉择的入场会在下一幕呈现并等待；第三个正式回合内的回应仍有效，连续三次结算未回应后世界按事件因果继续推进。 [#389](https://github.com/WJT111222/HeiJinWangChao/pull/389) · [#390](https://github.com/WJT111222/HeiJinWangChao/pull/390)
- 扩充剧情变量写入：主角姓名、性别与背景、NPC 基础背景、物品名称和车辆型号可随剧情变化或更正。未知余额及债务可补填，债务可记录利息、罚息与追加借款。子女登记可更正或移除；已绑定系统的进行中任务可调整或取消，取消时不发奖励、不扣分。 [#385](https://github.com/WJT111222/HeiJinWangChao/pull/385)

### 视觉、兼容与文档

- 优化电脑端日间首页的浅色薄板及 NPC 台词对比度。 [#383](https://github.com/WJT111222/HeiJinWangChao/pull/383) · [#394](https://github.com/WJT111222/HeiJinWangChao/pull/394)
- 修正创世回廊署名及王朝原生破甲开关显示，兼容文学预设无工具调用但带工具结束标记的完整正文交付。 [#384](https://github.com/WJT111222/HeiJinWangChao/pull/384) · [#392](https://github.com/WJT111222/HeiJinWangChao/pull/392)
- 更新 README 的实际玩法说明，微调免责声明及 V1.4.0 寄语。 [#388](https://github.com/WJT111222/HeiJinWangChao/pull/388) · [#391](https://github.com/WJT111222/HeiJinWangChao/pull/391)

### 更新须知

- 产品版本为 1.4.1，存档内容升级为 V15，兼容 V10—V14；IndexedDB 版本沿用 14。旧程序不能读取 V15。更新前备份重要存档及历史收藏，更新后关闭或刷新旧标签页。 [#398](https://github.com/WJT111222/HeiJinWangChao/pull/398)
- 游戏内公告见 [V1.4.1 公告](announcements/history/1.4.1.json)，上一版见 [V1.4.0 公告归档](announcements/history/1.4.0.json)。

## 1.4.0

**视觉统一与昼夜焕新**

- 游戏主界面和四阶段工作流统一使用墨系配色，世界档案、设置、公告、确认弹窗与小剧场使用纸系。创角的系统选择保留各系统的信号色。 [#373](https://github.com/WJT111222/HeiJinWangChao/pull/373) · [#377](https://github.com/WJT111222/HeiJinWangChao/pull/377) · [#375](https://github.com/WJT111222/HeiJinWangChao/pull/375) · [#376](https://github.com/WJT111222/HeiJinWangChao/pull/376)
- 重做日间模式。桌面首页新增日间城市封面，手机首页车票采用纸系，双端存档卡适配日间。电脑创角的左侧人物档案与右侧表单分别沿用纸系和墨系。
- 桌面城市贴图完整显示在正文阅读栏，底边贴住输入区上沿，城市地标不再被输入区和行动选项遮挡。手机保留天空和天气。 [#377](https://github.com/WJT111222/HeiJinWangChao/pull/377) · [#380](https://github.com/WJT111222/HeiJinWangChao/pull/380)
- 天色按游戏时间逐分钟过渡，桌面的日月随时间升降。晴、雨、雪、雾有各自的视觉效果，整句天气里最早出现的关键字同时决定效果和天气印章。 [#380](https://github.com/WJT111222/HeiJinWangChao/pull/380)
- 「设置 → 外观与提示音」新增天气动效和时间动效开关。系统开启「减少动态效果」时，雨雪、窗灯与天色过渡会停下。 [#380](https://github.com/WJT111222/HeiJinWangChao/pull/380)
- 文学预设新增「创世回廊 · v0.86-2」及专属编辑器，可调整正文条目、采样、文本槽和工具反截断。 [#378](https://github.com/WJT111222/HeiJinWangChao/pull/378)
- 正式生成前先探测渠道能否直连，跨域受阻时首笔生成直接改走本站中转，手动直连优先。 [#370](https://github.com/WJT111222/HeiJinWangChao/pull/370)
- 游戏内公告见 [V1.4.0 公告](announcements/history/1.4.0.json)，上一版见 [V1.3.0 公告归档](announcements/history/1.3.0.json)。

## 1.3.0

**动态世界与游玩体验升级**

### 玩家功能与体验

- 主角附近会出现正在发展的事件。人物目的、势力关系、生活环境、时代和玩家行动都会参与演化。离开后，当地事件仍可随游戏时间推进，并通过合适的接触传入主角视野。各文学预设沿用世界演化机制。 [#338](https://github.com/WJT111222/HeiJinWangChao/pull/338)
- 王朝原生正文参考最近三幕安排日常、冲突、休整和余波。校园、职场和邻里也可以产生互动，重大事件之后可以回归日常。 [#340](https://github.com/WJT111222/HeiJinWangChao/pull/340)
- 四阶段工作流新增「未通过」页签，结算提示可展开。人物、物品、地点、资产等更新有失败或部分应用时，可查看原因和处理结果。其余有效变化照常结算。保存的诊断可随回合与备份恢复，旧档仅展示已有信息。 [#362](https://github.com/WJT111222/HeiJinWangChao/pull/362)
- 地图可删除不再需要的地点，直接下级移到上一层。主角所在位置、其上级及待结算操作涉及的地点继续受保护。关联记录按原规则处理，撤回到删除前的回合可以恢复。 [#350](https://github.com/WJT111222/HeiJinWangChao/pull/350)
- 文学预设改为纸张风格的系列卡片，展开可查看各版本、作者和专属设置。待保存切换有提示，手机也可直接操作。 [#329](https://github.com/WJT111222/HeiJinWangChao/pull/329)

### 模型请求、兼容与反馈

- 更新开局与普通回合的人物与实体、主角与现场、场外与网络提示。正文正常结束且边界明确时，可读出遗漏开头标签的内容。三个后续阶段也可恢复一些标签残缺、语义完整的回复，继续执行原有校验。 [#333](https://github.com/WJT111222/HeiJinWangChao/pull/333) · [#335](https://github.com/WJT111222/HeiJinWangChao/pull/335) · [#347](https://github.com/WJT111222/HeiJinWangChao/pull/347)
- 部分文学工具交付可接收结束信号后迟到的参数。符合条件的流式收尾等待连续三秒无新数据后检查交付，并保留总时限和取消。修复普通空闲时限提前打断文学收尾的问题，中断时尽量保留已收到的可用正文。 [#331](https://github.com/WJT111222/HeiJinWangChao/pull/331) · [#351](https://github.com/WJT111222/HeiJinWangChao/pull/351)
- 常规生成及测试回复在发送前按渠道选定路线。适用渠道可启用本站中转，符合条件的模型列表仍可自动中转。生成未取得可读响应时等玩家处理，提示具体网络或超时原因及可能的 API 消耗。 [#359](https://github.com/WJT111222/HeiJinWangChao/pull/359) · [#364](https://github.com/WJT111222/HeiJinWangChao/pull/364)
- 改善 HTTP 200 错误对象等上游异常的分类和诊断。新渠道和缺少设置的请求默认最大输出 32768 Token，已有值保留。设置说明思考占用额度。已识别的上游内容审核最多再自动尝试一次，仍受已有重试设置约束。生成等待超时补充开启流式、调大超时或换模型的建议。 [#336](https://github.com/WJT111222/HeiJinWangChao/pull/336) · [#366](https://github.com/WJT111222/HeiJinWangChao/pull/366)
- 错误反馈默认勾选附带最近保留的报错环节模型原文，可取消并查看上传预览。公开推理与出错片段可分别选择。全阶段诊断使用公开字段，保护旧请求凭据、私有签名和隐藏推理。 [#330](https://github.com/WJT111222/HeiJinWangChao/pull/330) · [#331](https://github.com/WJT111222/HeiJinWangChao/pull/331) · [#352](https://github.com/WJT111222/HeiJinWangChao/pull/352)

### 产品修复与存档兼容

- 补齐新 NPC 年龄。已有 NPC 可依据后续剧情补记，保留已登记生日，年龄暂不明时显示「未记录」。修复赛博灵偶在同一回合跟随主角移动时位置更新提前被略过。 [#337](https://github.com/WJT111222/HeiJinWangChao/pull/337) · [#366](https://github.com/WJT111222/HeiJinWangChao/pull/366)
- 修复资产状态长文字、桌面「我的势力」标签、手机设置横向溢出和关闭设置后的正文阅读位置。 [#332](https://github.com/WJT111222/HeiJinWangChao/pull/332) · [#358](https://github.com/WJT111222/HeiJinWangChao/pull/358) · [#360](https://github.com/WJT111222/HeiJinWangChao/pull/360) · [#364](https://github.com/WJT111222/HeiJinWangChao/pull/364)
- 存档列表刷新失败时保留上次成功结果，显示错误并提供重试及可用的恢复操作。兼容旧档先只读打开，在下一次正式写入时持久化兼容数据。完善原始数据导出、删除确认及跨标签操作。 [#357](https://github.com/WJT111222/HeiJinWangChao/pull/357) · [#362](https://github.com/WJT111222/HeiJinWangChao/pull/362)
- 备份覆盖比较区分数组空槽和实际值。无法安全比较的循环引用按原有冲突处理，保留原始数据。启动时按浏览器支持情况申请持久化存储，本地诊断可看授权结果，仍建议主动备份。 [#346](https://github.com/WJT111222/HeiJinWangChao/pull/346) · [#366](https://github.com/WJT111222/HeiJinWangChao/pull/366)

### 工程质量与验收

- 第一轮九项行为中立重构收官。这一版本区间提取了组织域映射、共同错误码、备份比较、World 诊断定位、模型响应只读观察和主势力提示词维护来源。 [#339](https://github.com/WJT111222/HeiJinWangChao/pull/339) · [#342](https://github.com/WJT111222/HeiJinWangChao/pull/342) · [#344](https://github.com/WJT111222/HeiJinWangChao/pull/344) · [#348](https://github.com/WJT111222/HeiJinWangChao/pull/348) · [#349](https://github.com/WJT111222/HeiJinWangChao/pull/349) · [#353](https://github.com/WJT111222/HeiJinWangChao/pull/353)
- 完善完整提示词请求基线治理、全项目收官审计、历史数据库生产构建的 Chromium 与 WebKit 升级验证。对齐过时浏览器断言，改善间歇性测试。固定 CI Ubuntu 24.04，全量 E2E 分为八组，开发阶段优先定向复验。 [#341](https://github.com/WJT111222/HeiJinWangChao/pull/341) · [#343](https://github.com/WJT111222/HeiJinWangChao/pull/343) · [#354](https://github.com/WJT111222/HeiJinWangChao/pull/354) · [#355](https://github.com/WJT111222/HeiJinWangChao/pull/355) · [#356](https://github.com/WJT111222/HeiJinWangChao/pull/356) · [#358](https://github.com/WJT111222/HeiJinWangChao/pull/358) · [#361](https://github.com/WJT111222/HeiJinWangChao/pull/361) · [#363](https://github.com/WJT111222/HeiJinWangChao/pull/363) · [#364](https://github.com/WJT111222/HeiJinWangChao/pull/364) · [#365](https://github.com/WJT111222/HeiJinWangChao/pull/365)

### 更新须知

- 兼容存档内容版本仍为 V14，IndexedDB 从 13 升到 14。更新前请在存档馆导出重要存档，并在「历史存档」单独导出要保留的收藏节点。更新后刷新游戏页面，关闭或刷新旧版标签页。建议用新版恢复新版导出的备份。 [#357](https://github.com/WJT111222/HeiJinWangChao/pull/357) · [#362](https://github.com/WJT111222/HeiJinWangChao/pull/362)
- 原先依赖自动中转才能正常生成的渠道，请进入设置 → 渠道与密钥，开启通过本站中转发送生成请求，并保存。请同时在「跨域与网络」允许本站跨域中转。 [#359](https://github.com/WJT111222/HeiJinWangChao/pull/359)
- 详细发布说明见 [V1.3.0 发布草案](docs/releases/v1.3.0.md)，游戏内公告及上一版归档见 [V1.3.0 公告](announcements/history/1.3.0.json) 和 [V1.2.3 公告](announcements/history/1.2.3.json)。

## 1.2.3

这次更新加入三套可独立选择的文学预设，人物、组织和资产也更能跟上剧情变化。正文格式更宽容，旧存档打开后即可继续游玩。

### 文学预设

- 「设置 → 文学预设」现在先选「我即浪潮」「小猫之神」「呼噜呼噜」系列，再选具体版本；多版本系列会标出最新版本。已选版本升级后保持不变。 [#327](https://github.com/WJT111222/HeiJinWangChao/pull/327)
- 新增「呼噜呼噜 v1.2.0」及专用编辑器，可调整文学条目、采样和脚本，并使用原有的三个按钮。思考、状态和小剧场接入游戏正文阅读；副请求和空回复恢复只作用于对应存档及回合，取消生成后不会重新启动。 [#320](https://github.com/WJT111222/HeiJinWangChao/pull/320)
- 新增独立的「我即浪潮 1203 Éclaircissement」。可在王朝编辑器调整条目和方案；正文附页与人物心声在阅读界面展示，影响模型所见历史的规则仅改发送副本。停用的行动选项和多余尾部内容不会混进正文，人物心声之后的文字可继续实时显示；天气、时钟、变量等仍由王朝管理。 [#326](https://github.com/WJT111222/HeiJinWangChao/pull/326)
- 新增独立可选的「小猫之神 2.1.9-3」，保留旧版及其设置。新版的请求整理和收尾处理只用于正文；如发生额外的工具交互，后续模型请求会计入 API 消耗，取消生成后不再继续发送。 [#325](https://github.com/WJT111222/HeiJinWangChao/pull/325)

### 势力、资产与人物

- 没有现成组织的存档也能建立第一家帮派、机构或企业；有剧情依据或明显时间推进时，组织状态、负责人、关系与业务会更及时更新。开店、继承或获赠的资产在权属确定的回合登记，价值优先采用正文和历史中的金额，缺少时会标明估算依据。 [#321](https://github.com/WJT111222/HeiJinWangChao/pull/321)
- 资产可随剧情出售、转让、遗失、损毁或拆除，出售所得照常入账，历史记录仍可回看。重新买回、获返或找回时沿用原资产档案；工资、租金等固定收入安排可新增、调整或终止，登记安排本身不会提前入账。 [#323](https://github.com/WJT111222/HeiJinWangChao/pull/323)
- 主角与其他人物现在有生日，年龄随游戏时间增长。创角确认页可查看和修改主角生日；近期生日可进入剧情，手机会提醒已登记联系人。外貌、性格、地点等资料也会随剧情更新。 [#324](https://github.com/WJT111222/HeiJinWangChao/pull/324)
- 人物档案可删除已离场的 NPC，已发生的聊天和记忆仍可查；在场、创角同伴、系统绑定或有待处理事项的人物须先满足原有条件。撤回到删除前的回合可恢复人物档案。 [#322](https://github.com/WJT111222/HeiJinWangChao/pull/322)

### 正文与更新须知

- 完整回复即使漏写部分结尾标签、混用全角尖括号、被整份代码块包住，或在正文前多写一段规划，也更容易读出已写好的正文。截断、字数不足或缺少必要内容仍会提示，不会凭空补写。 [#319](https://github.com/WJT111222/HeiJinWangChao/pull/319)
- 现有存档首次打开时会自动升级至 V14，无需重开。升级后的存档不能直接使用旧版游戏读取，建议更新前先导出备份重要存档；额外模型请求会计入所用渠道的 API 消耗。
- 游戏内公告与历史公告见 [1.2.3 公告存档](announcements/history/1.2.3.json) 和 [1.2.2 公告存档](announcements/history/1.2.2.json)。

内部代码整理，不影响游玩。

## 1.2.2

本次正式更新带来更自由的主势力归属、同伴 AI 补全，以及物品栏和通讯录管理。也改善了模型回复、文学预设、提示词缓存和双端界面。

### 主势力与同伴

- 创角时可指定开局所属势力和身份。游玩中可在剧情里明确加入、指定、改投或退出主势力，结算后在「我的势力」查看。未登记的组织由已有变量流程建档；已有明确剧情依据的归属可直接登记。保留稳定 ID、同名组织判定、组织更名、职位及关系的一致性保护。 [#309](https://github.com/WJT111222/HeiJinWangChao/pull/309)
- 创角第五步可提供同伴梗概，让 AI 参考已有主角资料补全同伴字段。已填字段原样保留，部分有效回复也可使用。 [#307](https://github.com/WJT111222/HeiJinWangChao/pull/307)

### 物品栏与通讯录

- 玩家可直接从物品栏和通讯录删除条目。装备须先卸下，重要联系人及涉及待结算聊天的联系人受保护。删除会同步清理当前存档和后续 AI 上下文。删除物品无金钱收益；删除联系人清理其当前号码、私聊会话和未送达排期，保留 NPC 档案、历史正文及任务、组织和其他世界关系。可通过原有回合撤回恢复历史快照中的状态。删除和撤回本身均不调用 AI。 [#313](https://github.com/WJT111222/HeiJinWangChao/pull/313)

### 原生提示词缓存

- 优化正文、人物与实体、主角与现场、场外与网络四阶段的原生提示词组装，使相邻回合更容易复用共同前缀。保留 OpenAI、DeepSeek、Claude 和 Gemini 各自的实际出站顺序和结构，并扩大 Claude 官方接口缓存断点的覆盖。仓库样本的复用比例是估算，实际缓存与费用取决于模型和渠道。 [#305](https://github.com/WJT111222/HeiJinWangChao/pull/305)

### 模型回复与文学预设

- 在完整模型回复上受限修复常见 JSON 语法错误，覆盖人物、变量、世界演化、创角补全、手机、小黑书与记忆等入口。保留原始回复与修复诊断。缺失和截断内容仍走原有恢复流程，数据校验和结算规则继续生效。 [#312](https://github.com/WJT111222/HeiJinWangChao/pull/312)
- 完善我即浪潮 1118、1124 和小猫之神的正文工具交付兼容性。可以从有格式偏差的工具回复取回完整正文，符合条件时可回退至普通正文。流式阅读、截断保存、刷新恢复和续写仍可用，保留各预设的创作风格、接管范围、输出上限与正式存档保护。 [#308](https://github.com/WJT111222/HeiJinWangChao/pull/308)

### 界面与反馈

- 提交错误反馈时建议附带脱敏模型原文，玩家仍自行选择，默认不勾选。 [#306](https://github.com/WJT111222/HeiJinWangChao/pull/306)
- 改善文学预设设置文字与历史档案关闭按钮的可读性，修复窄屏下部分设置页及世界事件详情的横向溢出。 [#314](https://github.com/WJT111222/HeiJinWangChao/pull/314)

### 工程质量与稳定性

- 完成代码体检与分批重构路线规划。第一阶段收拢资料面板标题、印章和副标题元数据。 [#310](https://github.com/WJT111222/HeiJinWangChao/pull/310) · [#311](https://github.com/WJT111222/HeiJinWangChao/pull/311)
- 纳入第零阶段全量 E2E 稳定性治理的已合并改动。修正过期测试期望及实际界面问题，改善跨页、布局和取证用例的稳定性。沿用既定超时、重试、跳过和工作流汇总策略。 [#314](https://github.com/WJT111222/HeiJinWangChao/pull/314)

### 更新须知

- 现有存档可继续游玩。更新前建议导出重要存档并另行保存历史收藏。主动补全同伴、生成、重试或续写时仍按所用渠道发起请求。
- 游戏内公告与历史公告见 [1.2.2 公告存档](announcements/history/1.2.2.json) 和 [1.2.1 公告存档（含 1.2.0 主体）](announcements/history/1.2.1.json)。

## 1.2.1

这次更新让系统提示、每回合正文和游戏里的资料更好读。

- **系统面板**：六种系统有了各自的印章与配色。积分只显示余额，影响力、关注度等有上限的数值可查看进度。任务倒计时、奖励和商城兑换还差多少积分都能直接看到。
- **正文阅读**：写完一回合后，正文末尾会标出字数。回看历史也能查看；正在生成时不会打断阅读。
- **资料与设置**：金额与单位保持在同一行，手机和电脑上的弹窗标题更易辨认。编辑提示词时可查看字数、适用阶段和变量；报错原文可在独立文本框内滚动阅读。生成阶段的启用和流式传输开关分列显示。

## 1.2.0

本次更新带来可选的系统流开局和六步创角，小黑书报错时可以查看模型原文，开局时间漏写或回复格式稍有偏差时也更容易接着玩。

### 系统流开局

- 创角时可选择黑道养成、打卡签到、小丑、红颜、赛博灵偶或自定义系统，也可以不绑定系统。绑定后打开系统面板，就能查看任务、积分与商城。回合里的系统提示会告诉你新接到了什么任务、拿到了什么奖励。 [#299](https://github.com/WJT111222/HeiJinWangChao/pull/299)
- 积分来源随系统规则变化，可以做任务、去指定地点签到，也可以通过关注度、好感档位或定时发放获得积分。商城可兑换钱款、物品与资产，按游戏时间进货，也可手动刷新。 [#299](https://github.com/WJT111222/HeiJinWangChao/pull/299)

### 六步创角

- 新顺序为「玩法 → 城市与世界 → 主角 → 职业与能力 → 同伴 → 确认与开局」。先选游玩模式、难度与系统，再选城市。冒险模式的城市世界观与初始规模现在一起填写。 [#301](https://github.com/WJT111222/HeiJinWangChao/pull/301)
- 确认页的回顾卡可点「修改」跳回对应步骤。想重新开始时可一键「清空重填」，确认后只清除本次创角草稿，保留开局包和已有存档。 [#301](https://github.com/WJT111222/HeiJinWangChao/pull/301)

### 小黑书与错误日志

- 刷新和展开话题时，即使模型给帖子加了代码块或前后说明，也能读出其中合格的帖子。手动刷新最多展示前三条合格帖子。 [#294](https://github.com/WJT111222/HeiJinWangChao/pull/294)
- 刷新或生成帖子失败后，关闭手机仍可在错误日志中找到对应记录，查看并分别复制错误日志与脱敏的报错原文。手动重试不会用新回复覆盖之前的报错原文。 [#295](https://github.com/WJT111222/HeiJinWangChao/pull/295)

### 正文生成与回合恢复

- 行动建议会去掉模型照抄的格式说明，有一两条就能点选，超过五条取前五条，没有建议时可直接输入行动。正常结束的流式回复可在有明确依据时补齐遗漏的标签，空创作提纲也不会连带丢掉合格正文。 [#296](https://github.com/WJT111222/HeiJinWangChao/pull/296) · [#297](https://github.com/WJT111222/HeiJinWangChao/pull/297) · [#298](https://github.com/WJT111222/HeiJinWangChao/pull/298)
- 手机私聊、群聊、记忆总结和创角补全更能识别代码块或说明中的有效内容。群聊可保留同批的合格回复，场外与网络可从说明文字中读出完整命令并继续处理。 [#297](https://github.com/WJT111222/HeiJinWangChao/pull/297)
- 修复开局时间未确立时反复自动重试变量阶段的问题。完整正文会保留。变量阶段漏写时间时可沿用正文已有的合法起止时间；两边都缺时，可以只重试变量阶段，也可自行选择重新生成开局正文。 [#300](https://github.com/WJT111222/HeiJinWangChao/pull/300)

### 设置显示

- 修复设置中「尚未保存」确认框文字难以辨认、底部按钮错位的问题。 [#293](https://github.com/WJT111222/HeiJinWangChao/pull/293)

### 更新须知

- 系统流各模板的默认数值会根据玩家反馈继续调整。
- 创角流程的顺序已变化。旧版未完成的创角草稿会自动接续，已填资料会保留。原有游戏存档可继续游玩，更新前建议先导出备份重要存档，并另行保存历史收藏。

## 1.1.8

本次更新带来「城市之声」背景音乐、玩家长期指令、提示词管理中心 V2 和浪潮自定义正文篇幅，并修复 iPhone 首次建库与 iOS 16 Safari 的游玩兼容问题。

### 城市之声 · 背景音乐

- 新增十首官方背景音乐：一首首页主题曲、八座官方城市的专属配乐及一首自定义城市通用配乐。首页与创角播放主题曲，进入存档后默认跟随开局城市；返回首页时切回主题曲。曲目由游戏自身托管，按需加载。 [#286](https://github.com/WJT111222/HeiJinWangChao/pull/286)
- 首页、创角与游玩界面的设置旁新增喇叭快捷开关。首次成功播放时由零音量渐入 3 秒，换曲平滑交叉淡化；关闭音乐会淡出并暂停，重新开启可从原位置继续。浏览器需要播放授权时可手动恢复。 [#286](https://github.com/WJT111222/HeiJinWangChao/pull/286)
- 在「设置 → 外观与提醒 → 背景音乐」调节音量、进度、试听与切歌，选择单曲循环、列表循环或随机播放，并在自动跟随城市、指定曲目和个人音乐库之间切换。默认音量 25%，与回合完成提示音独立控制。 [#286](https://github.com/WJT111222/HeiJinWangChao/pull/286)
- 支持批量导入本地音频、重命名、删除、管理歌单和绑定城市配乐。音乐文件与偏好保存在本机浏览器，不上传音频，不纳入游戏存档备份。背景音乐采用前台标签页独占播放，快速切歌也会及时回收更早的淡出音轨。 [#286](https://github.com/WJT111222/HeiJinWangChao/pull/286)
- 官方曲目按 CC BY 4.0 署名收录，作者与来源可在曲库查看。感谢 Pamela Yuen、Zight、Mr Smith、AurosonMusic、Matthew C. Wright、Vlad Annenkov、Lucien Kemper 与 Fachhochschule Dortmund。完整曲目、来源和处理说明见 [曲库档案](docs/background-music.md)。

### 玩家长期指令

- 行动输入框上方新增「长期指令」，也可在「设置 → 写作 → 正文与风格」编辑。保存后作为全局设置在各存档使用，原样保留玩家填写的文字与换行；本回合明确提出的临时写作要求优先。 [#287](https://github.com/WJT111222/HeiJinWangChao/pull/287)
- 长期指令仅用于原生正文的开局、普通回合、重新生成与续写，不注入浪潮、小猫之神等文学预设或独立防截断，也不进入变量演算、世界演化、记忆总结等其他阶段。清空并保存可恢复原有正文请求。 [#287](https://github.com/WJT111222/HeiJinWangChao/pull/287)

### 提示词管理中心 V2

- 开放 98 个已注册运行模块，可逐项编辑、留空覆盖、恢复官方默认，支持按模块 ID 合并导入、导出和全部恢复默认。自定义内容独立保存在本机。 [#288](https://github.com/WJT111222/HeiJinWangChao/pull/288)
- 首页进入模块库；载入存档后可按真实存档查看正文、人物与实体、主角与现场、场外与网络四阶段的本地完整组装，按消息角色查看全文、来源、估算 Token，并从可编辑的来源块直接修改。最近实际请求仍可单独查看。 [#288](https://github.com/WJT111222/HeiJinWangChao/pull/288)
- 生效的模块文本接入既有创角、城市世界观、记忆、私聊、群聊、小黑书及小剧场等相关功能。文学预设仍保留各自接管范围，未启用的模块不会因此被强制加入请求；官方世界书继续使用既有回合快照。 [#288](https://github.com/WJT111222/HeiJinWangChao/pull/288)

### 我即浪潮 · 自定义正文篇幅

- 1118 peinture 与 1124 anime 的「篇幅与文风 → 正文篇幅」新增自定义字数范围，首次建议 1500～3000 字，两版分别保存。切换其他篇幅选项不会清空输入，空输入使用建议值，倒序范围会按从小到大使用。 [#290](https://github.com/WJT111222/HeiJinWangChao/pull/290)
- 保留各版原有长篇规划、1124 旧手动选项及已有方案兼容；1118、1124 可分别管理本地文学方案。字数是创作目标而非强制结算门槛，实际篇幅取决于模型，较短的正文也可正常保存。 [#290](https://github.com/WJT111222/HeiJinWangChao/pull/290)

### iPhone 与 Safari 兼容修复

- 修复部分 iPhone 首次创建本地存档库时可能因读取迁移游标而打开失败的问题。存档库诊断会显示失败的迁移请求和浏览器 User-Agent，方便反馈定位。历史存档继续按原有路径迁移。 [#289](https://github.com/WJT111222/HeiJinWangChao/pull/289)
- 修复 iOS 16 Safari 开局与续写中的请求兼容问题，补齐缺失的取消与超时能力，支持读取跨设备压缩历史节点及生图 ZIP。缺少必要浏览器功能时，首页会提示更新；未知异常诊断仅新增异常类型与预设摘要。 [#291](https://github.com/WJT111222/HeiJinWangChao/pull/291)
- iOS 16 兼容检查及模拟手机 WebKit 验收已通过；实体 iOS 16 设备仍待实测。如遇播放授权限制，可点击播放或使用音乐快捷开关恢复。

### 更新须知

- 现有存档无需因本次更新重开。建议更新前先导出备份重要存档，并另行保存历史收藏。本地音乐、长期指令和提示词覆盖属于浏览器本地数据，请勿为了更新或排查故障直接清除网站数据。
- 音乐播放、编辑长期指令、提示词本地组装及方案管理本身不调用模型。实际正文生成、续写与重新生成仍按所用渠道计费；自定义提示词与更长篇幅可能影响 Token 消耗。

## 1.1.5

本次更新正式恢复小猫之神文学预设与神域控制台，并汇总 1.1.0 之后的存档恢复及双端交互修复。

### 小猫之神与神域控制台

- 在「设置 → 文学预设」选择小猫之神（Meowssiah-2.1.7），保存后进入神域控制台。恢复 9 组共 24 个文学选项、自定义创作要求、采样参数及文学方案管理。 [#284](https://github.com/WJT111222/HeiJinWangChao/pull/284)
- 场外小纸条支持一次性或持续使用，并保留最近六条历史。一次性纸条随成功保存正文候选消费；纸条及历史仅保存在本机当前存档，不包含在游戏备份内。 [#284](https://github.com/WJT111222/HeiJinWangChao/pull/284)
- 恢复小猫之神专属 SPreset 文学处理器及四协议的流式、非流式适配，探索与冒险模式的三阶段变量演算和世界演化继续使用王朝原有流程。普通猫神正文生成使用所选渠道单次直连，请使用允许网页直连的 HTTPS 接口。 [#284](https://github.com/WJT111222/HeiJinWangChao/pull/284)
- 感谢原作者 SoliUmbra 的授权。保留原件声明、版本、第三方署名、GPLv3 许可和对应源码，神域控制台提供「来源及许可」入口。 [#284](https://github.com/WJT111222/HeiJinWangChao/pull/284)

### 存档恢复与旧版升级

- 浏览器暂时打不开本地存档库时，程序会自动重试；持续失败时可在首页直接重试，针对存储空间、隐私模式或存储权限、连接断开提供具体提示。 [#282](https://github.com/WJT111222/HeiJinWangChao/pull/282)
- 升级旧版存档库时，无法识别的旧小纸条会原样保留，不再因该记录无法迁移而中止整个升级；可识别的纸条仍按原规则迁移。 [#283](https://github.com/WJT111222/HeiJinWangChao/pull/283)
- 首页错误卡片可展开诊断，亦可在「设置 → 超时与重试 → 存档库诊断」查看最近记录，包括打开错误、升级版本、步骤与底层错误。 [#282](https://github.com/WJT111222/HeiJinWangChao/pull/282) [#283](https://github.com/WJT111222/HeiJinWangChao/pull/283)

### 双端游玩体验

- 修复手机首页点选车票时，滚动途中发车屏及操作按钮短暂切换到其他存档的问题。 [#281](https://github.com/WJT111222/HeiJinWangChao/pull/281)
- 电脑窄窗口下，渠道列表和编辑区自动上下排列，密钥与连接测试控件保持可达。 [#281](https://github.com/WJT111222/HeiJinWangChao/pull/281)
- 浏览器无法读取本地存储时，错误提示在公告关闭后显示，避免遮挡关闭按钮。 [#281](https://github.com/WJT111222/HeiJinWangChao/pull/281)
- 完善双端核心游玩路径及 Chromium、WebKit 的历史数据库升级回归。 [#281](https://github.com/WJT111222/HeiJinWangChao/pull/281) [#283](https://github.com/WJT111222/HeiJinWangChao/pull/283)

### 更新须知

- 现有存档无需因本次更新重开；原有探索、冒险模式与文学预设保持可用。建议更新前先备份重要存档及历史收藏。
- 黑金王朝负责文学预设的游戏适配，具体文风与创作表现取决于预设和所选模型。猫神控制台本身不调用模型，正文生成仍按所用渠道计费。

## 1.1.0

### 双游玩模式与城市演化

- 创角第五步新增探索模式（默认）与冒险模式；既有存档仍按探索模式读取，存档创建后模式固定。
- 冒险模式可手写、AI 起草、扩写和重写城市世界观，也可指定四类势力、核心 NPC 和初始世界事件的目标数量或交给 AI。蓝图及数量仅供首次启用的变量初始化阶段参考，不进入开局正文或普通回合；后续由实际变量驱动世界演化。
- 城市人物、组织、合作、矛盾及事件可在主角视野之外发展。世界事件档案可查城市客观资料；关闭场外与网络时暂停相应演化。
- 初始数量仅为生成目标，移除新增的数量、原稿冲突及城市框架结算门槛，以及额外 NPC 建档限制。保留玩家原有阶段开关，不因目标差异额外补算。

### 手机与城市社交

- 手机「信息」新增朋友圈，NPC 随场外推演发动态、点赞和评论，不增加独立模型请求。主角可发动态、点赞、评论；待结算操作随回合提交，相关互动进入通知。
- 小黑书新增手动刷新，每次调用生成一批城市帖子。场外阶段按经过的游戏时间安排新话题，入口提示「有新帖」。
- 私聊、群聊、入群邀请和小黑书的等待与失败提示更清楚，切换手机页面可看到在途状态，失败后可主动重试。

### 变量演算与恢复

- 修复人物多次位置记录导致的误判；独立有误的更新可按现有部分结算流程隔离，尽量保留其余有效变化。部分错误可在本地恢复，特定现场时钟问题可按既有设置有限补算；仍无法完成时保留正文和上游候选，便于从失败阶段继续。

### 更新须知

- 原有存档继续使用探索模式，含朋友圈的备份采用 v8，仍可读取 v1–v7。更新前建议导出重要存档和历史收藏。

## 1.0（2026-11-28 · 正式版 `v1.0.0`）

本次更新加入游戏内手机，将变量记录拆成三个阶段，并开放新的城市、资产和文学设置。

### 游戏内手机

- 电脑端从顶栏、手机端从底部导航打开游戏内手机。通讯录保留已交换的号码，资产页可查存款、房产、车辆和贷款到期日；场外来信按游戏时间投递。 [#254](https://github.com/WJT111222/HeiJinWangChao/pull/254) [#255](https://github.com/WJT111222/HeiJinWangChao/pull/255)
- 回合之间可以私聊有号码的人。对方按身份、关系与已知情况回复，也可能已读不回。聊天期间游戏时钟暂停，记录随下一回合结算，也可点「结束聊天」单独结算。 [#259](https://github.com/WJT111222/HeiJinWangChao/pull/259)
- 可邀请联系人加入家庭群或工作群，并限制每轮回复人数。「小黑书」提供推荐、热榜、帖子、评论与楼中楼，和主角有关的帖子会进入通知。 [#260](https://github.com/WJT111222/HeiJinWangChao/pull/260)

### 变量记录拆成三段

- 「人物与实体」记录人物、组织、地点和关系，「主角与现场」记录钱物、时间与当场变化，「场外与网络」推进场外事件、来信和话题。三段可分别开关和分配模型；启用的阶段一起结算，恢复时可复用仍有效的上游候选。 [#250](https://github.com/WJT111222/HeiJinWangChao/pull/250) [#255](https://github.com/WJT111222/HeiJinWangChao/pull/255) [#260](https://github.com/WJT111222/HeiJinWangChao/pull/260) [#262](https://github.com/WJT111222/HeiJinWangChao/pull/262)

### 我的势力与后宫

- 主角可绑定一个主势力，查看职位、部门和成员，并区分势力实况与主角已经知道的信息。 [#218](https://github.com/WJT111222/HeiJinWangChao/pull/218)
- 后宫与家庭档案可记录成员地位、和谐度、成员关系、家庭规划、妊娠与子女。 [#219](https://github.com/WJT111222/HeiJinWangChao/pull/219)

### 房产与资产

- 全款或按揭购房可直接登记，按揭房与房贷关联结算。股份、收藏品、继承及受赠的资产也能登记到主角名下。 [#253](https://github.com/WJT111222/HeiJinWangChao/pull/253)

### 四座新城市

- 新增北京·帝都、杭州·钱塘、长沙·夜城、三亚·鹿城，也可自选中国大陆城市开局。 [#245](https://github.com/WJT111222/HeiJinWangChao/pull/245)

### 文学预设

- 《我即浪潮 1124》与潮汐控制台接管正文文风、人称和篇幅，变量记录与世界演化照常运行。断点续写会核对生成时的文学设置。 [#247](https://github.com/WJT111222/HeiJinWangChao/pull/247) [#252](https://github.com/WJT111222/HeiJinWangChao/pull/252) [#266](https://github.com/WJT111222/HeiJinWangChao/pull/266)

### 主世界书

- 两本官方主世界书可以分别启停；自建或导入的世界书也可设为主世界书。 [#249](https://github.com/WJT111222/HeiJinWangChao/pull/249)

### 文生图、小剧场与提示音

- 文生图默认关闭。启用后可为人物生成形象或把重要场景存进人生相册，图片可随存档备份。 [#248](https://github.com/WJT111222/HeiJinWangChao/pull/248)
- 王朝小剧场可在主线之外创作、续写、保存和改名，番外可随存档备份。回合生成完成后可播放提示音。 [#242](https://github.com/WJT111222/HeiJinWangChao/pull/242) [#244](https://github.com/WJT111222/HeiJinWangChao/pull/244)

### 设置全新分区

- 设置整理为七个分区。「模型分配」集中管理正文、三段变量、私聊、群聊、小黑书、记忆、小剧场和生图提示词。跨标签保存会检查设置冲突；电脑端的「设置」「返回首页」固定在右侧栏底部。 [#262](https://github.com/WJT111222/HeiJinWangChao/pull/262) [#263](https://github.com/WJT111222/HeiJinWangChao/pull/263) [#264](https://github.com/WJT111222/HeiJinWangChao/pull/264)

### 更新须知

- 更新前先导出备份。V10 存档会升级为 V11；旧版未结算草稿保留已生成的正文，从「人物与实体」开始重新记录变量。 [#254](https://github.com/WJT111222/HeiJinWangChao/pull/254) [#126](https://github.com/WJT111222/HeiJinWangChao/pull/126) [#250](https://github.com/WJT111222/HeiJinWangChao/pull/250)
- 文生图原有的「独立文本模型」不再使用。要沿用原服务，请在「渠道与密钥」添加渠道，再到「模型分配」指定给「生图提示词」。 [#262](https://github.com/WJT111222/HeiJinWangChao/pull/262)
- 开启全部三段变量后，每回合比原流程多一次请求。只翻看手机不调用模型；私聊每条调用一次，群聊先调度再按回复人数调用，小黑书展开未缓存话题时才调用。 [#250](https://github.com/WJT111222/HeiJinWangChao/pull/250) [#254](https://github.com/WJT111222/HeiJinWangChao/pull/254) [#259](https://github.com/WJT111222/HeiJinWangChao/pull/259) [#260](https://github.com/WJT111222/HeiJinWangChao/pull/260) [#262](https://github.com/WJT111222/HeiJinWangChao/pull/262)

## 1.0 Beta（2026-11-14 · 预发布 `v1.0.0-beta`）

面向社区公开试玩的测试版本。相对 0.9 开发里程碑（[#90](https://github.com/WJT111222/HeiJinWangChao/pull/90)），主要变化如下。

### 存档备份
- 存档可以导出为备份文件，并在另一个浏览器或设备上导入：电脑端在存档馆，手机端在车票上。备份不含 AI 密钥、渠道和设置（[#126](https://github.com/WJT111222/HeiJinWangChao/pull/126)、[#136](https://github.com/WJT111222/HeiJinWangChao/pull/136)）。
- 导入前先预览；会覆盖本机存档时，列出两边的回合数和保存时间，并要求再确认一次。多份备份默认只勾选本机没有的存档。
- 存档馆和车票会显示每份存档的备份状态；玩了 5 回合以上还没备份过的存档会有提醒。

### 首页与创角
- 电脑端改为四城封面加「存档馆」；手机端改为发车屏和横滑车票，每份存档一张票（[#106](https://github.com/WJT111222/HeiJinWangChao/pull/106)、[#125](https://github.com/WJT111222/HeiJinWangChao/pull/125)）。
- 五步创角：手机端改为「人生车票」，电脑端改为人物档案式布局；开局包可以完整复用五步创角的设置（[#95](https://github.com/WJT111222/HeiJinWangChao/pull/95)、[#130](https://github.com/WJT111222/HeiJinWangChao/pull/130)、[#134](https://github.com/WJT111222/HeiJinWangChao/pull/134)、[#137](https://github.com/WJT111222/HeiJinWangChao/pull/137)）。

### 游戏界面
- 电脑端「城市长夜」主界面：画面氛围跟随开局城市，每回合记录当时的时间和地点（[#107](https://github.com/WJT111222/HeiJinWangChao/pull/107)、[#108](https://github.com/WJT111222/HeiJinWangChao/pull/108)）。
- 手机端改为沉浸阅读加底部行动台，状态、世界资料和工作流从底部抽屉打开，抽屉开着也能输入发送（[#120](https://github.com/WJT111222/HeiJinWangChao/pull/120)、[#122](https://github.com/WJT111222/HeiJinWangChao/pull/122)、[#123](https://github.com/WJT111222/HeiJinWangChao/pull/123)）。
- 每回合结算后可以查看「本回合变化」，金额精确到分，并能跳到对应档案（[#118](https://github.com/WJT111222/HeiJinWangChao/pull/118)、[#133](https://github.com/WJT111222/HeiJinWangChao/pull/133)）。
- 三阶段详情合并为一个面板，提示和确认弹窗统一样式（[#109](https://github.com/WJT111222/HeiJinWangChao/pull/109)、[#117](https://github.com/WJT111222/HeiJinWangChao/pull/117)）。
- 「提示词管理」改为分类清单、原文页和「高级」三层（[#124](https://github.com/WJT111222/HeiJinWangChao/pull/124)）。

### 资料档案柜
- 人物、势力、物品与资产、世界事件、历史、记忆、地图和设置统一为纸色档案柜，电脑端和手机端使用同一套档案（[#110](https://github.com/WJT111222/HeiJinWangChao/pull/110)、[#111](https://github.com/WJT111222/HeiJinWangChao/pull/111)、[#112](https://github.com/WJT111222/HeiJinWangChao/pull/112)、[#113](https://github.com/WJT111222/HeiJinWangChao/pull/113)、[#114](https://github.com/WJT111222/HeiJinWangChao/pull/114)、[#131](https://github.com/WJT111222/HeiJinWangChao/pull/131)）。
- NPC V2：统一人物名录、按姓名／别名／职业搜索、★ 重要人物、人物与记忆去重，以及长期保留规则（[#96](https://github.com/WJT111222/HeiJinWangChao/pull/96)、[#97](https://github.com/WJT111222/HeiJinWangChao/pull/97)、[#98](https://github.com/WJT111222/HeiJinWangChao/pull/98)、[#99](https://github.com/WJT111222/HeiJinWangChao/pull/99)、[#100](https://github.com/WJT111222/HeiJinWangChao/pull/100)、[#101](https://github.com/WJT111222/HeiJinWangChao/pull/101)、[#102](https://github.com/WJT111222/HeiJinWangChao/pull/102)）。
- 势力组织：状态更新、稳定关联和双端势力档案（[#103](https://github.com/WJT111222/HeiJinWangChao/pull/103)）。

### 公告
- 王朝公告改为从线上读取，修改随 PR 合并自动发布；「今日不再弹出」只对当时看到的那一版有效，当天有新公告仍会提醒（[#121](https://github.com/WJT111222/HeiJinWangChao/pull/121)、[#129](https://github.com/WJT111222/HeiJinWangChao/pull/129)、[#132](https://github.com/WJT111222/HeiJinWangChao/pull/132)）。

### 稳定性
- World 和 Variables 的命令说明补充了字段层级、时间窗口、事件更新等常见出错点的指引；修复了新建 NPC、同轮新建地点等校验误判（[#94](https://github.com/WJT111222/HeiJinWangChao/pull/94)、[#104](https://github.com/WJT111222/HeiJinWangChao/pull/104)、[#115](https://github.com/WJT111222/HeiJinWangChao/pull/115)、[#116](https://github.com/WJT111222/HeiJinWangChao/pull/116)、[#119](https://github.com/WJT111222/HeiJinWangChao/pull/119)）。
- 版本号统一为 1.0 Beta：`package.json` 为 `1.0.0-beta`，游戏界面显示 `V1.0 Beta`（[#128](https://github.com/WJT111222/HeiJinWangChao/pull/128)）。存档结构仍是 GameState Schema V9，IndexedDB 结构版本为 4，备份文件格式为 v1。

### 已知限制
- 存档只保存在当前浏览器里，清除网站数据会丢失进度，请定期导出备份。
- 真实模型的长篇游玩、各家服务地址的兼容性和手机真机体验仍在验收，这正是本次公开试玩要收集的反馈。
- 自动测试以 Mock 和 Chromium 为主，不等于联网实测或百回合压力测试。
- 生成和连接测试可能产生费用，请在操作前确认用量。

## V1.0 可玩里程碑（项目负责人确认；2026-10-24 文档同步）

- 核心单人开放世界文字游戏已具备创角、三阶段 AI、候选审阅、原子正式结算与连续回合（M0～M4-P5）。
- 公共短/中/长期记忆和历史检索、NPC 私有记忆总结、时间预检与事件中断已合并（M5-P1～P4）。
- [PR #22](https://github.com/WJT111222/HeiJinWangChao/pull/22)：动态世界任务终态、合法成果交接、非联系人 NPC 安全退场及历史信息边界。
- [PR #23](https://github.com/WJT111222/HeiJinWangChao/pull/23)：原创开局 9 步/普通回合 15 步规划、项目 Thinking 与原生公开内容隔离、输出档位和请求用量。
- [PR #25](https://github.com/WJT111222/HeiJinWangChao/pull/25)：渠道自动获取模型、四阶段模型选择、同渠道缓存及 UI 主题适配。
- [PR #27](https://github.com/WJT111222/HeiJinWangChao/pull/27)：模型列表同源候选、解析与模型 ID、受限分页和安全诊断；真实中转兼容及最终加固仍需单独验证。
- **产品规则变更**：开局不再强制发生重大灾难、不公或复仇；NPC 完整活跃档案也并非一律永久保留，符合 PR #22 规则时可安全退场。

### 当前已知限制 / 未完成验收

- 部分接口地址不能正确列模型或列表不全；已合并主体及后续加固状态见 [任务书](docs/API-MODEL-LIST-COMPATIBILITY.md)。
- 自动测试主要是 Mock 和 Chromium 浏览器场景；不等于所有接口的实际联网验收或百回合长期压力测试。
- 浏览器本地 IndexedDB 数据不能视为云备份；生产入口与完整恢复保障需要分别验证（存档导入导出已在 1.0 Beta 上线）。
- M7 UI/UX 全面改版及 Issue #6/#24 未来玩法尚未交付。

## 早期开发（历史记录）

- M0～M1：TypeScript 工程、领域 Schema、游戏状态、多存档和事务。
- M2：三栏 UI、五步创角与资料界面。
- M3：提示词资源/组装、三种 AI 协议、请求检查和提示词配置。
- M4：正文、变量、动态世界候选，自动协调及正式回合结算。
- M5：历史与记忆、时间事件、任务终态、原创规划与模型选择。

具体实现与审核见 [仓库已合并 PR](https://github.com/WJT111222/HeiJinWangChao/pulls?q=is%3Apr+is%3Amerged) 和对应 `M*-DEVELOPMENT.md`。
