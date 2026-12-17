# 纯爱模式第四阶段 · 伴侣档案与日记阅读

基于 `integration/pure-love` 的 `2e7ba321`。本次覆盖从创角到历史查阅的玩家操作，沿用已合入的建档、结算、日记任务和存档格式。测试数据为虚构人物，截图来自运行中的游戏。

## 界面设计

第一步把「情感模式」放在「游玩模式」下方，沿用原有单选行。第五步在每张同伴卡内指定一人，第六步可以核对并返回修改。旧草稿和旧存档缺省为后宫。建档后没有切换模式的入口。

世界资料仍有十项。纯爱存档的第四项为「伴侣」，后宫存档保留原入口。桌面复用 ArchivePanel 与 ArchiveHeader，手机复用 Dialog、DialogHeading 和可展开底部面板。档案以人物头像和姓名为首要信息，窄窗口按内容宽度折为单栏，手机固定四节导航。点头像或姓名打开原 NPC 档案，点已知地点打开地图，返回时保留游戏正文位置。

| 人物档案 · 原界面 | 后宫档案 · 原界面 | 伴侣档案 · 本次 |
| --- | --- | --- |
| ![原人物](screens/desktop-night-npc.webp) | ![原后宫](screens/desktop-night-harem.webp) | ![伴侣](screens/desktop-night-05-life.webp) |
| ![原人物手机版](screens/mobile-day-npc.webp) | ![原后宫手机版](screens/mobile-day-harem.webp) | ![伴侣手机版](screens/mobile-day-05-life.webp) |

朱砂印章、细分隔线及档案纸色由原宿主提供。夜间仍读纸面，外层游戏界面随主题变化。局部样式使用 `--sheet-solid`、`--text`、`--muted`、`--line`、`--gold`、`--gold-hi`、`--font-title` 等现有变量。头像用 ImageAvatar 和记名占位，原人物名录提供候选行和好感度表现。时间线按游戏时间排列，同一时刻的关系标签与共同经历合并排版，未知时间单列。

日记保留缩进、空行和段落，左对齐、正文最大行宽 40rem，应用已有 readingStyle 字号、行距与手机页边距。目录按游戏时间排序，每页 12 条，仅展开选中篇的完整原文。翻篇后返回仍按最初点击的日记定位。后台新增归档将条目挤到下一页时也可定位。

## 业务信息与写入权

| 序号 | 信息与既有字段 | 位置 | 自动写入或原始来源 | 玩家修正入口与字段 |
| --- | --- | --- | --- | --- |
| 1 | 正式关系 `status / history[].status / endedBy` | 人物近况、共同时间线、历史关系起止和结束缘由 | 开局声明、手动建档、人物阶段 | 伴侣 · 正式关系与结束类型。段落及变更来源随纠错结算 |
| 2 | 当前行为 `activity.text` | 此刻的生活 | 场外阶段 | 伴侣 · 行为内容，可补录 |
| 3 | 开始时间 `activity.startedAt` | 行为下方 | 场外阶段 | 伴侣 · 开始游戏时间或未知 |
| 4 | 预计结束 `activity.expectedEndAt` | 行为下方，另列最近观察时间 | 场外阶段 | 伴侣 · 预计结束游戏时间或未知 |
| 5 | 内心想法 `innerThought.text` | 人物近况，标示仅供玩家查阅 | 场外阶段 | 伴侣 · 想法内容，可补录 |
| 6 | 长期目标 `longTermGoals.goals[]` | 人物近况，与原 NPC 当前目标分列 | 场外阶段 | 伴侣 · 长期目标列表，可补录 |
| 7 | 共同生活 `livingSituation.text` | 人物近况、该段历史 | 人物阶段 | 伴侣 · 共同生活内容，可补录 |
| 8 | 经历时间 `timeline.occurredAt` | 两人的时间线，可切换早晚顺序 | 人物阶段 | 伴侣 · 已有经历的游戏时间或未知 |
| 9 | 经历 `timeline.text` | 时间线及更正来源 | 人物阶段 | 伴侣 · 已有经历内容 |
| 10 | 纪念物 `keepsakes[].name / obtainedAt / description / status` | 共同纪念物 | 人物阶段 | 伴侣 · 名称、形成时间、描述、当前状态 |
| 11 | 纪念意义 `keepsakes[].meaning` | 纪念物条目内的引线段落 | 人物阶段 | 伴侣 · 纪念意义 |
| 12 | 约定内容 `promises.history.content` | 彼此约定、变更记录 | 人物阶段 | 伴侣 · 各条变更记录的内容 |
| 13 | 约定状态 `promises.history.status` | 同上，含时间与历史 | 人物阶段 | 伴侣 · 各条变更记录的状态 |
| 14 | 计划内容 `jointPlans.history.content` | 共同计划、变更记录 | 人物阶段 | 伴侣 · 各条变更记录的内容 |
| 15 | 计划进展 `jointPlans.history.status` | 同上，按已结算状态显示 | 人物阶段 | 伴侣 · 各条变更记录的进展 |
| 16 | 子女亲属类型 `children[].kinship` | 子女与家庭，可进入 NPC 档案 | 人物阶段 | 伴侣 · 已知子女的亲属类型 |
| 17 | 出生时间 `children[].bornAt` | 子女条目 | 人物阶段 | 伴侣 · 已知子女的出生时间或未知 |
| 18 | 知情范围 `children[].visibility` | 仅显示本段身份匹配的 player_known 条目 | 人物阶段 | 伴侣 · 已知改为尚未公开，或按段落与人物确认知情 |
| 19 | 日记原文 `diaries[].body` | 伴侣日记、历史档案中本段日记 | 独立日记任务 | 独立日记管理，保留成功归档原文。失败任务可重试或放弃 |
| 20 | 性别偏好 `haremGenderPreference` | 同伴步骤及设置中的私密偏好 | 玩家 | 设置中的私密偏好，沿用原值和候选复核 |

姓名、身份职业、年龄、称谓、好感度与确认状态、关系描述、在场状态、地点和当前目标沿用原 NPC。位置读取地点表，观察地点仅参与原过时判定。场外关闭、观察位置变化或预计时间已过会提示上次记录。历史按关系段落隔离，可查看该段保存的活动、想法与长期目标，不会把现时地点或目标挪到过去。没有新增情感评分、背包联动或剧情判读。

## 手动修正与后台任务

在设置 → 变量管理 → 伴侣中选择现役或历史段落。结构树、分区 JSON、路径修订和变量登记表共用同一组业务字段。结构树直接显示人名和段落时间，枚举值可从下拉框选择。修改先暂存并预览差异，保存后生效。后宫存档沿用后宫分区。

- **人物**分区负责 NPC 的姓名、性别、年龄或生日、性格、身份、称谓、好感度和确认状态、关系描述、在场、地点及当前目标。子女自身资料同样在人物分区修正。具体地点资料归世界分区。纯爱档案没有这些字段的副本。
- **伴侣**分区修正同一段关系。将误判的正式关系改回「尚未确立」会撤销本段的正式身份变更，保留建档边界和共同资料。误自动建档的段落按手动未确立档案保留。改正误结束可恢复原段，前提是没有其他现役对象和段落重叠。换人仍走联系人流程。纠错不会连带改写 NPC 资料或好感度。
- **子女知情**只列出已知关系。要纠正漏报的知情状态，在结构树末尾展开「修正为已知子女」，自行选定段落和人物，将确认加入待保存修改。只有已登记的原配对可以确认。保存后方可查看和编辑该记录。
- **记录归属**由程序维护。段落键在路径和 JSON 中用于定位，玩家无需填写技术标识。共同记录可逐项修正已有值，不能整体替换、转移归属或改写来源。未知时间可留空。存档模式、现役槽位、稳定身份、幂等回执、日记及任务不会作为业务值开放。
- **并发保存**保留最新日记和自动开关。存档实例、时间线、草稿及其他业务值仍需与打开编辑器时一致。玩家改动与后台归档无论先后都在各自事务中提交。
- **日记失败**时，「重试日记」复用冻结资料。「放弃任务」需再次确认，只移除所选失败尝试。若当前回合仍符合条件，玩家可按最新设置手动生成。放弃不会触发请求、改变参考回合数或删除归档。

## 操作与接口

| 操作 | 接口与边界 |
| --- | --- |
| 选择模式、指定同伴、切回后宫 | CreationWizard、CompanionEditor、CreationReview 及原草稿。复用 openingPartner.status 和 eligiblePartner，选择与 AI 补全分别保留，切回时只移除指定标记。 |
| 搜索、指定、更换、解除 | playerView、playerPartners 和 RosterPerson 读取合资格联系人，SaveRepository.setManualPartner 复核存档实例、回合、草稿、身份、资格及关系状态。已确立关系没有手动换绑入口。 |
| 自动确立或结束 | 正式结算后重新投影，无额外请求。历史以 segmentId 和 NPC 稳定身份区分，分手、离婚、丧偶、解绑、更换分别展示。 |
| 查阅与返回 | panelsFor、PartnerPanel 复用 NpcPanel 与地图定位，HistorySaves 只读快照。通用变量查看器对纯爱存档隔离原档和包含原始命令的 appliedCommands，真实幂等记录保持原样。 |
| 查阅共同记录 | SharedRecords 每组首屏最多六个时间点或记录，可继续展开。约定、计划保留历史，纪念物没有资产操作。 |
| 日记筛选、翻篇、复制 | DiaryRepository.status 复核存档、实例、建档时间和版本，diaryPage 返回当前页与所选原文，剪贴板复制原字符串。快照直接查询自身，正文按文本渲染。 |
| 自动、手动、重试、取消、放弃 | 游戏页常驻 DiaryBackground 调用 resumeDiaries，任务变化经 watchDiaries 刷新。沿用 setAutomatic、manual、runDiary 和 cancelDiary，新增 discardFailed。重试复用原任务及尝试序号，筛选历史时没有为现役对象写作的按钮。 |
| 写作与模型 | 既有设置保存偏好和日记参考回合数，默认 10，0 关闭。独立模型仍从模型分配的扩展功能配置，生成沿用原冻结快照。 |

## 阅读验收说明

- 场景使用测试存档中的档案修复师沈知微、跨年共同经历、两段已结束档案、同一人物的不同段落、已公开与内部亲子记录。长篇日记第一句为「今天把一条河接了回去。」正文约九百字。手机截图展示可滚动原文的第一屏。
- 测试经过真实页面、IndexedDB 和统一请求层，在网络边界模拟模型。截图中的生成中和失败为可控延迟及上下文超限响应。没有调用付费模型。文学质量、实体设备安全区、真实系统剪贴板权限仍需人工确认。
- 玩家投影没有模型上下文的条数上限。日记查询仍依赖原有整档反序列化，超大存档的读取成本仍随存档增长。原结构只保留共同经历当前文本和已有更正来源，界面无法还原未保存的旧正文。
- 以下为未作内容修改的浏览器截图，点开可查看原尺寸。完整测试数字和执行情况见本次 PR 的验收报告。

## 双端截图索引

| 场景 | 桌面 1440 × 1000 | 手机 Pixel 7 |
| --- | --- | --- |
| 01 创角情感模式 | [桌面](screens/desktop-01-mode.webp) | [手机](screens/mobile-01-mode.webp) |
| 02 开局指定同伴 | [桌面](screens/desktop-02-companion.webp) | [手机](screens/mobile-02-companion.webp) |
| 03 开局确认 | [桌面](screens/desktop-03-review.webp) | [手机](screens/mobile-03-review.webp) |
| 04 尚未指定 | [桌面](screens/desktop-night-04-empty.webp) | [手机](screens/mobile-night-04-empty.webp) |
| 联系人选择 | [桌面](screens/desktop-night-04-contacts.webp) | [手机](screens/mobile-night-04-contacts.webp) |
| 05 人物近况 · 日间 | [桌面](screens/desktop-day-05-life.webp) | [手机](screens/mobile-day-05-life.webp) |
| 人物近况 · 夜间 | [桌面](screens/desktop-night-05-life.webp) | [手机](screens/mobile-night-05-life.webp) |
| 06 共同记录 | [桌面](screens/desktop-night-06-shared.webp) | [手机](screens/mobile-night-06-shared.webp) |
| 纪念物与约定 | [桌面](screens/desktop-day-06-shared.webp) | [手机](screens/mobile-day-06-keepsakes.webp) |
| 07 日记目录 | [桌面](screens/desktop-night-07-list.webp) | [手机](screens/mobile-night-07-list.webp) |
| 08 长文阅读 · 日间 | [桌面](screens/desktop-day-08-reader.webp) | [手机](screens/mobile-day-08-reader.webp) |
| 长文阅读 · 夜间 | [桌面](screens/desktop-night-08-reader.webp) | [手机](screens/mobile-night-08-reader.webp) |
| 09 历史段落 | [桌面](screens/desktop-night-09-past.webp) | [手机](screens/mobile-night-09-past.webp) |
| 历史档案详情 | [桌面](screens/desktop-day-09-episode.webp) | [手机](screens/mobile-day-09-episode.webp) |
| 10 后台写作 | [桌面](screens/desktop-10-running.webp) | [手机](screens/mobile-10-running.webp) |
| 失败与独立重试 | [桌面](screens/desktop-11-failed.webp) | [手机](screens/mobile-11-failed.webp) |

[手机半屏](screens/mobile-night-05-collapsed.webp) · [内心与目标](screens/mobile-night-05-thought.webp) · [940 像素长姓名](screens/w940-night-intro.webp) · [360 像素长身份](screens/w360-day-intro.webp)

| 日间 | 夜间 |
| --- | --- |
| ![桌面日间](screens/desktop-day-08-reader.webp) | ![桌面夜间](screens/desktop-night-08-reader.webp) |
| ![手机日间](screens/mobile-day-08-reader.webp) | ![手机夜间](screens/mobile-night-08-reader.webp) |
