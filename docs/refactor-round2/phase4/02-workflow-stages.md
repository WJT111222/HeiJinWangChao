# 第四阶段 02 · 复用回合阶段顺序

基准为 #504 合入后的 `a59b1bdd0488472cebfd20621c5151fd692214ad`，对应 Issue #371 第四节。仅处理正式回合的阶段顺序，保留各阶段开关和跳过规则。

## 顺序来源与使用边界

`domain/workflowStages.ts` 没有运行时导入。三个候选名称按原顺序排列，在它们之前加入 story，形成只读的 workflowStages。原入口 `domain/drafts.ts` 继续导出它，并保留候选校验与 candidateStages。两者的公开类型、TurnDraft、DraftStage 和 inspectionStages 的类型经 TypeScript 检查器对照一致。

直接从 drafts 引入顺序会使 manifest 静态可达的本地源文件增加 86 个，反馈报告增加 8 个。单独提取后两处各增加 1 个。统计按 TypeScript 静态值导入与重导出路径去重，不代表实际下载量。所有新增的生产依赖都指向无依赖的顺序模块。

|使用点|复用范围与保留条件|
|---|---|
|domain/drafts.ts|失败记录接受四个主阶段。补算仍限三个候选阶段，旧档恢复分支不变。|
|prompts/manifest.ts|只复用主阶段逐项核对的顺序。额外的 memory 和 theater 仍按原有清单语义处理。|
|prompts/preview.ts|复制为独立的 AiStage[]，预览组装、角色和来源不变。|
|services/feedback/report.ts|辅助模型先行。普通反馈仍须有回合和作用域，并精确匹配四个主阶段之一。响应归属、去重和脱敏不变。|
|ui/game/useTurnGeneration.ts|仅对已保存、刚变为 ready 的阶段顺次发布完成事件。取消、互斥、旧错误清理与回执逻辑不变。|

助手恢复参数、委托依据和反馈意图有独立授权语义。保留这些集合、扩展诊断列表、工程观测脚本及测试的独立预期。未改变能力判断、协调器、实际请求拼装、正式事务和 GameScreen。

## 核验与回退

- 新增 `src/tests/workflow-stages.test.ts`，按独立期望检查顺序、候选子集、预览副本、清单缺项、失败记录、旧草稿和记忆响应隔离。反馈归属、取消与保存边界另见 feedback-model-output、turn-coordinator、automatic-turn 和 stage-failure-summary 测试。
- 仓外 React 观测使用合成保存回调，区分取消期间重入、退出后重新发起、重复保存相同版本和卸载。真实事务与请求另据浏览器验证。`disabled-stage-turns.spec.ts` 第 88 行四章累计七次，第 178 行旧失败诊断两端零 POST。
- 酒馆脚本核对注册、启用及顺序。文学预设核对十套资源和装载。破甲词核对条目、开关、宏与交付路径。提示词核对原件和清单，两个混合文件只增加导入并替换顺序引用。保留请求基线与快照。
- 本地首次 `prompts:check` 通过 140/141。prompt-inspector.test.ts 第 103 行用例在原 5 秒时限超时，未重跑。工作区 127 份登记资源的文件字节、摘要和字符数符合基准，动态读取超时原因未定。基准与候选、首次失败与后续独立结果在 PR 分开记录。
- 本步不涉及数据迁移。需要回退时可单独撤销本步提交。候选验收记录随 PR 更新。
