# 第三阶段 14 · 档案导航、开局授权与结算后调度

关联 [Issue #371](https://github.com/WJT111222/HeiJinWangChao/issues/371)，保留开放。开发基准为 [8752ad98](https://github.com/WJT111222/HeiJinWangChao/commit/8752ad98ad682ad2504d21cbefe1c652ef29c3ac)，树为 `415c87cccab2ff611422b1d32ab3e4a207751b02`。本步只处理主界面中的三处调度。最终候选、各轮实测和普通 CI 链接随 PR 记录。

## 从入口追踪

[App.tsx](../../../src/app/App.tsx) 仍按原路径懒加载 [GameScreen.tsx](../../../src/ui/game/GameScreen.tsx) 的具名导出 `GameScreen`。挂载键仍由存档 ID 和撤回代数组成。存档实例 `loaded.instance` 原样传入；需要显式空值的原调用点仍使用 `instance ?? null`。本次没有移动渲染树、流程控制器、输入锁和错误处理。

|基准 GameScreen 行号|职责与新位置|保持的时序与边界|
|---|---|---|
|201–209、232–258，及档案入口和关闭时的焦点选择|[useArchiveNavigation.ts](../../../src/ui/game/useArchiveNavigation.ts)|同一挂载保存目标、面板、选中项、返回按钮与各面板阅读状态。普通入口清除旧目标，变化行保留来源，手机联系人使用手机入口。关闭时优先返回仍连接的元素，否则按现有桌面按钮或移动标签回退。伴侣地图返回伴侣档案。|
|340–351|[useOpeningGeneration.ts](../../../src/ui/game/useOpeningGeneration.ts)|调用位置仍在自动回合 Hook 之后。先等微任务，已清理的 effect 退出；路由不符则撤销，路由相符才向现有授权申请启动。|
|363–370|[settlementEffects.ts](../../../src/ui/game/settlementEffects.ts)|手动与自动回执都经原 handleSettled。先通知上层，再按回执展示日记空间提示。只在首次结算时发起记忆维护，并按现有图片开关排入微任务。|

档案列表的选择、历史与记忆分页、地图展开路径仍保存在原来的 ref 中。地图读取当次渲染的地点和主角位置。正文滚动、桌面 ArchivePanel 和手机 Dialog 挂载及卸载行为保留在原组件。导航 Hook 不订阅存档，不代替弹窗移动焦点。

[openingStart.ts](../../../src/ui/game/openingStart.ts) 持有唯一的一次性授权。App 只传递内存中的 `openingStart.current`。基线依赖授权、状态、草稿和生成函数；草稿更新可能重复尝试领取，必须区分尝试次数和成功次数。没有添加第二组启动标记，也没有根据空草稿、刷新或 URL 推导授权。

## 回执和失败

- `onDraftSaved` 保留实例、创建时间、基础修订号与草稿新旧判断。`onCommitted` 仍由 App 核验实例与修订号后接受正式状态及草稿。重放同样通知上层。
- `onMemorySaved` 沿用存档、实例、创建时间、正式及人物管理修订号匹配。`onNpcManaged` 继续经 canAcceptNpcView 接受人物变更。`onUndone` 仍要求同一实例的更新修订并递增撤回代数。
- 正式提交仍由 [自动回合工作流](../../../src/workflows/automaticTurn.ts) 或原手动发送路径调用 [SaveRepository](../../../src/services/storage/saveRepository.ts)，[saveTurnCommit.ts](../../../src/services/storage/saveTurnCommit.ts) 负责原子提交、回执和配额降级。提交失败时沿用原候选、错误显示和玩家主动完成结算入口。没有新重试。
- 重放时不再次唤醒记忆、不再排图片，手动提交也不自动启动下一轮。正常回执的记忆唤醒不等待完成；图片调度保留原图片库、结算前后状态与实例。日记未发起时的原提示独立于重放判断。
- 版本保持 V1.5.0。主库 V22、存档 V17、备份最高 V10、原始导出 V1。备份仍按实际内容选择原格式。本步不迁移数据，回退只需撤销本步的主界面拆分。

## 可复核的对照

- TypeScript 解析基准和候选的导出、完整类型与 App 的 JSX 实参。导出、18 项必填和 7 项可选属性均一致。14 项函数属性的声明及调用方不变。逐项表见交付包 `api14.md`。展开提取的 Hook 后，99 处 Hook 调用的名称及先后顺序一致，259 个 JSX 开始或自闭合节点的标签、属性名及静态属性一致。事件处理表达式按实际调用链另核。
- 限定变更文件内不加入测试入口。交付包中的独立 Playwright 用例使用本仓库 React 和 Chromium，在基准与候选分别挂载 GameScreen。只在组件测试页记录回调，用真库首次提交及重放回执、合成的日记降级标志验证调度，分别记录图片开关及微任务顺序。两端的回调记录逐字一致。另直接挂载导航 Hook 验证失效焦点回退、目标选择、地图返回和阅读状态。
- 两个版本各执行双端 12 项同输入测试，覆盖 turn-changes 第 26 行、pure-love-archive 第 20 行、disabled-stage-turns 第 218 行、persistent-workflow-acceptance 第 84 行的两种续跑和 automatic-settlement 第 898 行。两边均通过。9 份导航截图及 4 份结算记录分别按文件比较一致。提交故障后只重试结算。
- 探索开局用原 `creation-six-steps.spec.ts:10` 和原四阶段断言。独立观测再加载原用例，核对实际授权、正式存档、刷新和档案。另用已有开关关闭人物阶段的合成探索档核对三阶段正式结算，分开计数。各项均用 Mock。观测轮与原用例轮分列。
- 初稿曾把更多工作流移入 UI Hook，导致记忆变更额外命中 WebKit，已撤回该初稿。首次检出还缺少固定历史对象，补齐浅检出信息并运行仓库的 `node src/tests/fixtures/ciHistory.ts`。未改 CI 或断言。收窄后 CI 架构和相关专项共 15 文件、360 项通过。独立组件测试接入时补齐 React DOM 导入、播放器上下文和 effect 观测时机，保留初次失败记录。

第十三步合入后的合流复验和串行严格全量另由总协调调度。浏览器模拟不能代表物理设备或真实供应商。
