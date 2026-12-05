# 黑金王朝代码体检与重构优先级

审计日期为 2026 年 12 月 4 日（北京时间）。行号、文件清单和测试入口均固定在已经合入主势力功能的 [main 提交 ed720eb9（#309）](https://github.com/WJT111222/HeiJinWangChao/commit/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f)。

## 结论与排期

1. **第一个 PR 就拆面板元数据。** `src/ui/game/GameScreen.tsx` 有 1,397 行，主组件占 1,274 行，三个月内 125 次修改含 29 次修复。导航、桌面标题、手机标题各维护一份印章。人物档案恰好是桌面「档」、手机「人」，这是抽表时最容易误改的可见行为。第二步拆只读的回合变化展示，第三步收拢阶段顺序与开关读取。三步都能在现有页面上逐项比对。
2. **修复密度最高的主链路需要先锁定行为。** `src/services/validation/worldOutput.ts` 的 57 次修改有 26 次修复（45.6%），`src/services/ai/client.ts` 为 20/49（40.8%）。前者决定候选、隔离与结算，后者决定请求、终止和恢复。先拆前者的单一只读判断、后者的只读响应观察，比直接重写校验器或合并传输循环更容易验证。
3. **自定义世界的瓶颈在数据和执行契约。** `src/domain/worldbook/mainWorldbook.ts:10–16` 已可引用玩家书籍及条目版本。`src/domain/state.ts:43–76` 的正式状态、`src/executors/variableText/catalog.ts:38–109` 的路径与命令、`src/domain/playerVariables.ts:119–169` 的编辑和回读均以现有字段为准。现有 `custom` 系统数值编辑还有两个预设 ID。新增可持久化的任意变量需要单独设计迁移。把现有枚举收在一处可以先做。
4. **测试保护很不均匀。** `src/tests/world-validation.test.ts` 能穿过公开解析入口检查候选与正式状态；GameScreen、App、SettingsPanel 三个入口缺少直接导入的组件测试。最近三次定时全量 CI 分别有 15、43、49 个失败，12 个“用例 × 端”三次都红。面板、设置和 CSS 变更要按用例核对报告，工作流的绿色总状态不能证明这些分片通过。

## 1. 体量

按 Git 跟踪的生产 `src/` 文件统计。379 个 `.ts`、114 个 `.tsx`、49 个 `.css`，共 542 个。剔除 `src/tests/`、`__tests__`、`*.test.*`、`*.spec.*`，也排除文档、静态媒体与 JSON 数据。后者若按体量算，单是 `src/presets/resources/peinture-1118.json`、`peinture-1124.json` 就有 3,396、2,994 行，不能作函数拆分依据。

物理行含注释、空行和末尾无换行的最后一行。函数用 TypeScript 5.9.3 语法树枚举有函数体的声明、方法、构造器、访问器、函数表达式和箭头函数，取首个语法标记至末标记的闭区间。匿名及嵌套回调单列，外层长度包含内层，不能相加。签名重载与类型签名无函数体。并列文件按路径升序，并列最长函数取遍历遇到的第一个。

### 源码行数前 20

| 名次 | 源码 | 物理行 | 最长函数或组件（含首尾行） |
| --- | --- | --- | --- |
| 1 | [src/app/styles.css](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/app/styles.css) | 2417 | 样式表，无 TS 函数 |
| 2 | [src/ui/game/GameScreen.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/GameScreen.tsx) | 1397 |  `GameScreen`（L124–1397，1274 行） |
| 3 | [src/services/storage/saveRepository.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts) | 1300 |  `commitTurn`（L932–1058，127 行） |
| 4 | [src/ui/settings/PromptInspector.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/PromptInspector.tsx) | 1118 |  `PromptInspector`（L170–1118，949 行） |
| 5 | [src/ui/game/workflow-feedback.css](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/workflow-feedback.css) | 922 | 样式表，无 TS 函数 |
| 6 | [src/ui/game/city-night.css](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/city-night.css) | 816 | 样式表，无 TS 函数 |
| 7 | [src/services/ai/client.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/client.ts) | 787 |  `generate`（L349–718，370 行） |
| 8 | [src/app/App.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/app/App.tsx) | 730 |  `App`（L91–730，640 行） |
| 9 | [src/services/storage/worldbookLibrary.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/worldbookLibrary.ts) | 650 |  `open`（L231–285，55 行） |
| 10 | [src/ui/settings/AiConnections.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/AiConnections.tsx) | 646 |  `AiConnections`（L74–646，573 行） |
| 11 | [src/ui/creation/CreationWizard.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/creation/CreationWizard.tsx) | 598 |  `CreationWizard`（L34–598，565 行） |
| 12 | [src/domain/worldbook/trigger.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/worldbook/trigger.ts) | 581 |  `runWorldbookTrigger`（L138–581，444 行） |
| 13 | [src/ui/phone/GamePhone.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/GamePhone.tsx) | 575 |  `GamePhone`（L105–575，471 行） |
| 14 | [src/ui/settings/SettingsPanel.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/SettingsPanel.tsx) | 575 |  `SettingsPanel`（L43–473，431 行） |
| 15 | [src/ui/game/TheaterPanel.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/TheaterPanel.tsx) | 554 |  `TheaterPanel`（L124–554，431 行） |
| 16 | [src/ui/game/WorkflowPanel.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/WorkflowPanel.tsx) | 532 |  `DesktopWorkflowPanel`（L42–166，125 行） |
| 17 | [src/ui/images/ImageSettings.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/images/ImageSettings.tsx) | 520 |  `ImageSettings`（L156–520，365 行） |
| 18 | [src/presets/tavern/upstream.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/presets/tavern/upstream.ts) | 496 |  `project`（L148–278，131 行） |
| 19 | [src/services/music/player.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/music/player.ts) | 496 |  `load`（L342–399，58 行） |
| 20 | [src/ui/settings/PeintureSettings.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/PeintureSettings.tsx) | 468 |  `PeintureSettings`（L106–468，363 行） |

若只看 TS/TSX，移去表中三份 CSS，第 18–20 名依次递补为 [src/services/ai/runtime.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/runtime.ts) 461 行， `executePrepared`（L143–451，309 行）、[src/ui/settings/VariableManager.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/VariableManager.tsx) 459 行， `VariableManager`（L42–459，418 行）、[src/services/ai/failureDiagnostic.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/failureDiagnostic.ts) 427 行， `attachFailureDiagnostic`（L200–230，31 行）。

### 超过 300 行的 React 组件（全量 12 个）

| 行数 | 文件与行段 | 组件或函数 |
| --- | --- | --- |
| 1274 | [src/ui/game/GameScreen.tsx L124–1397](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/GameScreen.tsx#L124-L1397) | `GameScreen` |
| 949 | [src/ui/settings/PromptInspector.tsx L170–1118](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/PromptInspector.tsx#L170-L1118) | `PromptInspector` |
| 640 | [src/app/App.tsx L91–730](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/app/App.tsx#L91-L730) | `App` |
| 573 | [src/ui/settings/AiConnections.tsx L74–646](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/AiConnections.tsx#L74-L646) | `AiConnections` |
| 565 | [src/ui/creation/CreationWizard.tsx L34–598](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/creation/CreationWizard.tsx#L34-L598) | `CreationWizard` |
| 471 | [src/ui/phone/GamePhone.tsx L105–575](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/GamePhone.tsx#L105-L575) | `GamePhone` |
| 431 | [src/ui/game/TheaterPanel.tsx L124–554](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/TheaterPanel.tsx#L124-L554) | `TheaterPanel` |
| 431 | [src/ui/settings/SettingsPanel.tsx L43–473](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/SettingsPanel.tsx#L43-L473) | `SettingsPanel` |
| 418 | [src/ui/settings/VariableManager.tsx L42–459](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/VariableManager.tsx#L42-L459) | `VariableManager` |
| 365 | [src/ui/images/ImageSettings.tsx L156–520](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/images/ImageSettings.tsx#L156-L520) | `ImageSettings` |
| 363 | [src/ui/settings/PeintureSettings.tsx L106–468](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/PeintureSettings.tsx#L106-L468) | `PeintureSettings` |
| 319 | [src/ui/settings/meowssiah/OracleConsole.tsx L17–335](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/meowssiah/OracleConsole.tsx#L17-L335) | `OracleConsole` |

### 超过 80 行的函数（全量 119 个，分布在 94 个文件）

<details>
<summary>展开按长度排列的 119 项，包含上表组件和匿名回调</summary>

| 行数 | 文件与行段 | 组件或函数 |
| --- | --- | --- |
| 1274 | [src/ui/game/GameScreen.tsx L124–1397](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/GameScreen.tsx#L124-L1397) | `GameScreen` |
| 949 | [src/ui/settings/PromptInspector.tsx L170–1118](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/PromptInspector.tsx#L170-L1118) | `PromptInspector` |
| 640 | [src/app/App.tsx L91–730](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/app/App.tsx#L91-L730) | `App` |
| 573 | [src/ui/settings/AiConnections.tsx L74–646](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/AiConnections.tsx#L74-L646) | `AiConnections` |
| 565 | [src/ui/creation/CreationWizard.tsx L34–598](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/creation/CreationWizard.tsx#L34-L598) | `CreationWizard` |
| 471 | [src/ui/phone/GamePhone.tsx L105–575](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/GamePhone.tsx#L105-L575) | `GamePhone` |
| 444 | [src/domain/worldbook/trigger.ts L138–581](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/worldbook/trigger.ts#L138-L581) | `runWorldbookTrigger` |
| 431 | [src/ui/game/TheaterPanel.tsx L124–554](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/TheaterPanel.tsx#L124-L554) | `TheaterPanel` |
| 431 | [src/ui/settings/SettingsPanel.tsx L43–473](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/SettingsPanel.tsx#L43-L473) | `SettingsPanel` |
| 418 | [src/ui/settings/VariableManager.tsx L42–459](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/VariableManager.tsx#L42-L459) | `VariableManager` |
| 370 | [src/services/ai/client.ts L349–718](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/client.ts#L349-L718) | `generate` |
| 365 | [src/ui/images/ImageSettings.tsx L156–520](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/images/ImageSettings.tsx#L156-L520) | `ImageSettings` |
| 363 | [src/ui/settings/PeintureSettings.tsx L106–468](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/PeintureSettings.tsx#L106-L468) | `PeintureSettings` |
| 331 | [src/services/validation/worldOutput.ts L43–373](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/worldOutput.ts#L43-L373) | `validateWorldOutputChecked` |
| 319 | [src/ui/settings/meowssiah/OracleConsole.tsx L17–335](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/meowssiah/OracleConsole.tsx#L17-L335) | `OracleConsole` |
| 309 | [src/services/ai/runtime.ts L143–451](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/runtime.ts#L143-L451) | `executePrepared` |
| 292 | [src/ui/phone/Blackbook.tsx L20–311](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/Blackbook.tsx#L20-L311) | `Blackbook` |
| 263 | [src/workflows/storyStage.ts L91–353](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/storyStage.ts#L91-L353) | `generate` |
| 253 | [src/services/ai/client.ts L403–655](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/client.ts#L403-L655) | `operation 回调` |
| 251 | [src/prompts/context.ts L100–350](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/prompts/context.ts#L100-L350) | `contextFor` |
| 246 | [src/ui/settings/WorldbookLibrary.tsx L50–295](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/WorldbookLibrary.tsx#L50-L295) | `WorldbookLibraryPanel` |
| 244 | [src/domain/memories/recall.ts L37–280](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/memories/recall.ts#L37-L280) | `recallJournal` |
| 240 | [src/domain/state.ts L76–315](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/state.ts#L76-L315) | `z.strictObject(SaveShape).superRefine 回调` |
| 238 | [src/executors/variableText/compile.ts L82–319](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/executors/variableText/compile.ts#L82-L319) | `compileChecked` |
| 233 | [src/workflows/storyStage.ts L120–352](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/storyStage.ts#L120-L352) | `this.guard.run 回调` |
| 215 | [src/domain/variableCommands.ts L162–376](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/variableCommands.ts#L162-L376) | `applyVariableCommand` |
| 207 | [src/ui/settings/WorldbookBookDetail.tsx L62–268](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/WorldbookBookDetail.tsx#L62-L268) | `WorldbookBookDetail` |
| 202 | [src/ui/phone/usePrivateChat.ts L21–222](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/usePrivateChat.ts#L21-L222) | `usePrivateChat` |
| 198 | [src/workflows/turnCoordinator.ts L97–294](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/turnCoordinator.ts#L97-L294) | `generate` |
| 185 | [src/ui/history/HistorySaves.tsx L108–292](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/history/HistorySaves.tsx#L108-L292) | `HistorySaves` |
| 180 | [src/workflows/groupChat.ts L76–255](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/groupChat.ts#L76-L255) | `sendGroupChat` |
| 179 | [src/ui/music/MusicSettings.tsx L11–189](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/music/MusicSettings.tsx#L11-L189) | `MusicSettings` |
| 174 | [src/domain/commands.ts L114–287](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/commands.ts#L114-L287) | `apply` |
| 174 | [src/workflows/memoryMaintenance.ts L54–227](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/memoryMaintenance.ts#L54-L227) | `run` |
| 171 | [src/prompts/composer.ts L74–244](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/prompts/composer.ts#L74-L244) | `compose` |
| 170 | [src/workflows/groupChat.ts L85–254](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/groupChat.ts#L85-L254) | `guard.run 回调` |
| 167 | [src/ui/Dialog.tsx L19–185](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/Dialog.tsx#L19-L185) | `Dialog` |
| 166 | [src/prompts/manifest.ts L134–299](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/prompts/manifest.ts#L134-L299) | `清单 schema 的 superRefine 回调` |
| 166 | [src/workflows/variableStage.ts L42–207](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/variableStage.ts#L42-L207) | `generate` |
| 165 | [src/services/validation/commandCatalog.ts L43–207](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/commandCatalog.ts#L43-L207) | `inlineCommandCatalog` |
| 159 | [src/workflows/worldStage.ts L36–194](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/worldStage.ts#L36-L194) | `generate` |
| 157 | [src/workflows/turnCoordinator.ts L133–289](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/turnCoordinator.ts#L133-L289) | `withBrowserLock 回调` |
| 146 | [src/ui/game/useStoryGeneration.ts L19–164](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/useStoryGeneration.ts#L19-L164) | `useStoryGeneration` |
| 146 | [src/workflows/worldStage.ts L48–193](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/worldStage.ts#L48-L193) | `this.guard.run 回调` |
| 145 | [src/workflows/variableStage.ts L58–202](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/variableStage.ts#L58-L202) | `this.guard.run 回调` |
| 141 | [src/ui/home/BackupImportDialog.tsx L71–211](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/home/BackupImportDialog.tsx#L71-L211) | `BackupImportDialog` |
| 137 | [src/services/ai/protocols.ts L78–214](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/protocols.ts#L78-L214) | `wireRequest` |
| 137 | [src/ui/game/useTurnGeneration.ts L19–155](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/useTurnGeneration.ts#L19-L155) | `useTurnGeneration` |
| 137 | [src/ui/panels/HaremPanel.tsx L31–167](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/panels/HaremPanel.tsx#L31-L167) | `HaremPanel` |
| 134 | [src/ui/panels/NpcPanel.tsx L77–210](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/panels/NpcPanel.tsx#L77-L210) | `NpcPanel` |
| 131 | [src/presets/tavern/upstream.ts L148–278](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/presets/tavern/upstream.ts#L148-L278) | `project` |
| 129 | [src/workflows/memoryMaintenance.ts L94–222](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/memoryMaintenance.ts#L94-L222) | `this.lock 回调` |
| 128 | [src/ui/panels/MemoryPanel.tsx L25–152](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/panels/MemoryPanel.tsx#L25-L152) | `MemoryPanel` |
| 127 | [src/services/storage/saveRepository.ts L932–1058](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts#L932-L1058) | `commitTurn` |
| 125 | [src/ui/game/SceneDetails.tsx L6–130](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/SceneDetails.tsx#L6-L130) | `SceneDetails` |
| 125 | [src/ui/game/WorkflowPanel.tsx L42–166](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/WorkflowPanel.tsx#L42-L166) | `DesktopWorkflowPanel` |
| 124 | [src/presets/tavern/runtimePreset.ts L15–138](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/presets/tavern/runtimePreset.ts#L15-L138) | `runtimePreset` |
| 124 | [src/ui/settings/MemorySummarySettings.tsx L14–137](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/MemorySummarySettings.tsx#L14-L137) | `MemorySummarySettings` |
| 123 | [src/ui/phone/PhoneAssets.tsx L16–138](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/PhoneAssets.tsx#L16-L138) | `PhoneAssets` |
| 120 | [src/ui/game/useVariableGeneration.ts L15–134](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/useVariableGeneration.ts#L15-L134) | `useVariableGeneration` |
| 119 | [src/prompts/budgetInspection.ts L67–185](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/prompts/budgetInspection.ts#L67-L185) | `inspectBudget` |
| 119 | [src/services/storage/saveRepository.ts L936–1054](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts#L936-L1054) | `withBrowserLock 回调` |
| 118 | [src/ui/game/useWorldGeneration.ts L15–132](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/useWorldGeneration.ts#L15-L132) | `useWorldGeneration` |
| 115 | [src/ui/phone/GroupChat.tsx L10–124](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/GroupChat.tsx#L10-L124) | `GroupInvitation` |
| 114 | [src/ui/images/ImageGallery.tsx L183–296](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/images/ImageGallery.tsx#L183-L296) | `Gallery` |
| 111 | [src/ui/phone/PhoneChats.tsx L10–120](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/PhoneChats.tsx#L10-L120) | `PhoneChats` |
| 111 | [src/ui/phone/PhoneMoments.tsx L19–129](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/PhoneMoments.tsx#L19-L129) | `PhoneMoments` |
| 110 | [src/domain/worldbook/trigger.ts L471–580](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/worldbook/trigger.ts#L471-L580) | `filterGroups` |
| 110 | [src/services/validation/partialOutputs.ts L248–357](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/partialOutputs.ts#L248-L357) | `isolateVariableBatch` |
| 108 | [src/presets/tavern/scriptHost.ts L56–163](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/presets/tavern/scriptHost.ts#L56-L163) | `instanceApi` |
| 108 | [src/ui/images/ImageScope.tsx L24–131](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/images/ImageScope.tsx#L24-L131) | `ImageScope` |
| 106 | [src/ui/creation/OpeningPacksPanel.tsx L10–115](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/creation/OpeningPacksPanel.tsx#L10-L115) | `OpeningPacks` |
| 104 | [src/services/ai/client.ts L245–348](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/client.ts#L245-L348) | `response` |
| 104 | [src/ui/game/useStoryGeneration.ts L49–152](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/useStoryGeneration.ts#L49-L152) | `generate` |
| 104 | [src/ui/panels/FactionPanel.tsx L19–122](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/panels/FactionPanel.tsx#L19-L122) | `FactionPanel` |
| 104 | [src/ui/settings/meowssiah/OracleSchemes.tsx L12–115](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/meowssiah/OracleSchemes.tsx#L12-L115) | `OracleSchemes` |
| 103 | [src/ui/game/RuntimeLogPanel.tsx L29–131](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/RuntimeLogPanel.tsx#L29-L131) | `RuntimeLogPanel` |
| 102 | [src/ui/game/WorldCandidates.tsx L9–110](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/WorldCandidates.tsx#L9-L110) | `WorldCandidates` |
| 100 | [src/ui/settings/AiConnections.tsx L471–570](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/AiConnections.tsx#L471-L570) | `editor` |
| 99 | [src/presets/tavern/upstream.ts L398–496](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/presets/tavern/upstream.ts#L398-L496) | `normalizeUpstream` |
| 98 | [src/ui/images/ImageGallery.tsx L85–182](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/images/ImageGallery.tsx#L85-L182) | `ImageEditor` |
| 97 | [src/ui/game/useMemoryMaintenance.ts L35–131](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/useMemoryMaintenance.ts#L35-L131) | `useMemoryMaintenance` |
| 95 | [src/ui/creation/useCreationCompletion.ts L86–180](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/creation/useCreationCompletion.ts#L86-L180) | `useCreationCompletion` |
| 95 | [src/ui/game/runtimeLog.ts L100–194](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/runtimeLog.ts#L100-L194) | `runtimeLogEvent` |
| 95 | [src/ui/phone/usePhoneReminders.ts L21–115](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/phone/usePhoneReminders.ts#L21-L115) | `usePhoneReminders` |
| 94 | [src/ui/game/VariableCandidates.tsx L9–102](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/VariableCandidates.tsx#L9-L102) | `VariableCandidates` |
| 93 | [src/services/images/protocol.ts L138–230](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/images/protocol.ts#L138-L230) | `buildRequest` |
| 93 | [src/ui/panels/OrganizationPanel.tsx L29–121](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/panels/OrganizationPanel.tsx#L29-L121) | `OrganizationPanel` |
| 93 | [src/workflows/phoneChat.ts L94–186](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/phoneChat.ts#L94-L186) | `sendPrivateChat` |
| 93 | [src/workflows/theater.ts L149–241](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/theater.ts#L149-L241) | `runTheater` |
| 92 | [src/domain/harem/validation.ts L5–96](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/harem/validation.ts#L5-L96) | `householdIssue` |
| 91 | [src/domain/turnCommit.ts L82–172](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/turnCommit.ts#L82-L172) | `settleTurn` |
| 91 | [src/services/storage/saveRepository.ts L954–1044](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts#L954-L1044) | `commit` |
| 91 | [src/services/validation/updateIsolation.ts L28–118](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/updateIsolation.ts#L28-L118) | `isolationGroups` |
| 91 | [src/ui/creation/CreationReview.tsx L11–101](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/creation/CreationReview.tsx#L11-L101) | `CreationReview` |
| 90 | [src/domain/entityCandidate.ts L29–118](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/entityCandidate.ts#L29-L118) | `checkEntityCommands` |
| 90 | [src/services/storage/saveRepository.ts L284–373](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts#L284-L373) | `open` |
| 89 | [src/ui/game/useTurnGeneration.ts L58–146](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/useTurnGeneration.ts#L58-L146) | `generate` |
| 89 | [src/ui/home/MobileHomeScreen.tsx L65–153](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/home/MobileHomeScreen.tsx#L65-L153) | `MobileHomeScreen` |
| 88 | [src/workflows/theater.ts L153–240](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/theater.ts#L153-L240) | `withLock 回调` |
| 86 | [src/domain/entityCandidate.ts L207–292](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/entityCandidate.ts#L207-L292) | `effectiveEntityCandidate` |
| 86 | [src/services/images/queue.ts L119–204](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/images/queue.ts#L119-L204) | `enqueue` |
| 86 | [src/services/storage/saveRepository.ts L287–372](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts#L287-L372) | `匿名回调` |
| 86 | [src/services/storage/saveRepository.ts L958–1043](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts#L958-L1043) | `transaction 回调` |
| 85 | [src/domain/harem/apply.ts L20–104](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/harem/apply.ts#L20-L104) | `applyHouseholdEdits` |
| 85 | [src/services/ai/sse.ts L4–88](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/sse.ts#L4-L88) | `readSse` |
| 85 | [src/ui/game/WorkflowPanel.tsx L183–267](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/WorkflowPanel.tsx#L183-L267) | `StageDetail` |
| 84 | [src/domain/commands.ts L326–409](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/commands.ts#L326-L409) | `commitCommands` |
| 84 | [src/presets/tavern/scriptHost.ts L179–262](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/presets/tavern/scriptHost.ts#L179-L262) | `mount` |
| 84 | [src/services/validation/aiOutputs.ts L154–237](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/aiOutputs.ts#L154-L237) | `parseStoryEnvelope` |
| 84 | [src/ui/game/turnChanges.ts L25–108](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/turnChanges.ts#L25-L108) | `diffTurn` |
| 84 | [src/ui/settings/ContextInspection.tsx L42–125](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/ContextInspection.tsx#L42-L125) | `ContextInspection` |
| 84 | [src/ui/settings/VariableTree.tsx L14–97](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/VariableTree.tsx#L14-L97) | `VariableTree` |
| 83 | [src/executors/variableText/sourceSemantics.ts L42–124](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/executors/variableText/sourceSemantics.ts#L42-L124) | `compileSourceOperation` |
| 83 | [src/ui/panels/MapPanel.tsx L17–99](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/panels/MapPanel.tsx#L17-L99) | `MapPanel` |
| 82 | [src/ui/creation/model.ts L241–322](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/creation/model.ts#L241-L322) | `buildCreationState` |
| 82 | [src/ui/game/TurnUndoControl.tsx L13–94](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/TurnUndoControl.tsx#L13-L94) | `TurnUndoControl` |
| 81 | [src/services/images/queue.ts L38–118](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/images/queue.ts#L38-L118) | `run` |
| 81 | [src/ui/panels/InventoryPanel.tsx L21–101](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/panels/InventoryPanel.tsx#L21-L101) | `InventoryPanel` |

</details>

## 2. 最近三个月的改动热点

取 2026-09-04 00:00 至 2026-12-04 当天的基线提交，北京时间。最早的可达提交为 10 月 18 日。沿 `ed720eb9` 的全部父路径计 865 个非合并提交，同一个 SHA 对同一路径计一次，含创建与删除，按历史路径计数，重命名两端分计。普通合并本身不重复记，squash 按在 Git 中实际留下的一次提交计。范围覆盖整个仓库，排名并列用路径升序截取。

“修复”是保守的提交意图计数，同一提交中随修复更新的资源或测试也计一次。取标题起首匹配 `^(fix(es)?|bugfix|hotfix)\b`（忽略大小写），或标题含“修复、修正、纠错、纠正、修补”；另核对了 12 个未打标的修复提交，合计 226 个。比如 `95042d37` 避免同名组织误绑，`bd3b072d` 恢复浪潮截断处理，`ff43dabc` 在升级时保住旧存档。通提“回归测试”、英文“fixed deadline”不入选。其他无标签、目的不明的改动可能漏计，这一列不能解释为线上事故数。

复算可用以下 Git 输出，按 SHA 分组，先对每组路径去重再累计。人工补入的 SHA 前缀全集为 `95042d37 bd3b072d 121ae180 9cd777ca 398eeb05 ff43dabc 000e095f 9b10af98 87855202 73239dd1 2000e04e f62c23f8`。

```sh
git -c core.quotepath=false log ed720eb9 --no-merges --no-renames \
  --since=2026-09-04T00:00:00+08:00 --until=2026-12-04T23:59:59+08:00 \
  --format='@@%H %s' --name-only
```

| 名次 | 仓库路径 | 改动提交 | 其中修复 | 修复占比 |
| --- | --- | --- | --- | --- |
| 1 | [src/ui/game/GameScreen.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/GameScreen.tsx) | 125 | 29 | 23% |
| 2 | [prompts/manifest.json](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/prompts/manifest.json) | 117 | 37 | 32% |
| 3 | [prompts/sources.lock.json](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/prompts/sources.lock.json) | 97 | 30 | 31% |
| 4 | [src/prompts/context.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/prompts/context.ts) | 68 | 17 | 25% |
| 5 | [src/app/App.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/app/App.tsx) | 67 | 18 | 27% |
| 6 | [src/tests/prompts.test.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/tests/prompts.test.ts) | 62 | 12 | 19% |
| 7 | [src/services/validation/aiOutputs.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/aiOutputs.ts) | 61 | 19 | 31% |
| 8 | [src/services/ai/runtime.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/runtime.ts) | 58 | 18 | 31% |
| 9 | [src/services/validation/worldOutput.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/worldOutput.ts) | 57 | 26 | 46% |
| 10 | [src/ui/settings/SettingsPanel.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/SettingsPanel.tsx) | 54 | 11 | 20% |
| 11 | [src/services/validation/commandCatalog.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/commandCatalog.ts) | 50 | 18 | 36% |
| 12 | [src/services/ai/client.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/client.ts) | 49 | 20 | 41% |
| 13 | [src/services/storage/saveRepository.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts) | 48 | 11 | 23% |
| 14 | [prompts/shared/08_world_output.md](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/prompts/shared/08_world_output.md) | 43 | 16 | 37% |
| 15 | [src/app/styles.css](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/app/styles.css) | 42 | 11 | 26% |
| 16 | [src/services/ai/errors.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/errors.ts) | 40 | 12 | 30% |
| 17 | [announcements/current.json](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/announcements/current.json) | 39 | 8 | 21% |
| 18 | [prompts/docs/OUTPUT_CONTRACT.md](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/prompts/docs/OUTPUT_CONTRACT.md) | 39 | 10 | 26% |
| 19 | [src/domain/commands.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/commands.ts) | 39 | 14 | 36% |
| 20 | [src/domain/state.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/state.ts) | 39 | 7 | 18% |

### 重点区域

为了能逐项对应测试，取生产源码同时满足 **≥300 行、≥30 个改动提交、≥10 个修复提交**。这是一条排期筛选线。用修复绝对次数入选，同时给占比，避免低频文件只因分母小而居前。它也能抓到频次总榜第 21 的 `src/workflows/storyStage.ts`。

| 生产路径 | 行数 | 改动 | 修复 | 修复占比 |
| --- | --- | --- | --- | --- |
| [src/ui/game/GameScreen.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/game/GameScreen.tsx) | 1397 | 125 | 29 | 23.2% |
| [src/prompts/context.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/prompts/context.ts) | 351 | 68 | 17 | 25.0% |
| [src/app/App.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/app/App.tsx) | 730 | 67 | 18 | 26.9% |
| [src/services/validation/aiOutputs.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/aiOutputs.ts) | 301 | 61 | 19 | 31.1% |
| [src/services/ai/runtime.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/runtime.ts) | 461 | 58 | 18 | 31.0% |
| [src/services/validation/worldOutput.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/validation/worldOutput.ts) | 373 | 57 | 26 | 45.6% |
| [src/ui/settings/SettingsPanel.tsx](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/ui/settings/SettingsPanel.tsx) | 575 | 54 | 11 | 20.4% |
| [src/services/ai/client.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/ai/client.ts) | 787 | 49 | 20 | 40.8% |
| [src/services/storage/saveRepository.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/services/storage/saveRepository.ts) | 1300 | 48 | 11 | 22.9% |
| [src/app/styles.css](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/app/styles.css) | 2417 | 42 | 11 | 26.2% |
| [src/domain/commands.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/domain/commands.ts) | 409 | 39 | 14 | 35.9% |
| [src/workflows/storyStage.ts](https://github.com/WJT111222/HeiJinWangChao/blob/ed720eb9507e5f61b0ebda8bb90487b9b0eb958f/src/workflows/storyStage.ts) | 369 | 38 | 11 | 28.9% |

相同门槛还命中维护产物 `prompts/manifest.json`（3,233 行，117/37）、`prompts/sources.lock.json`（2,151 行，97/30）及测试 `src/tests/prompts.test.ts`（558 行，62/12）。前两者跟随资源和来源元数据变化，后者承载断言。单列它们可以避免把同步成本归因给运行时业务逻辑。`src/services/validation/commandCatalog.ts` 共 207 行，改动 50 次、修复 18 次，仍值得在修改出站命令目录时配套验证。

## 3. 重复逻辑与提示词

### 代码重复的位置和差异

| 主题 | 可定位的重复与边界 | 重构时要保住的差异 |
| --- | --- | --- |
| 资料面板 | `src/ui/panels/Panels.tsx:15–26` 定义 9 项有序目录。`src/ui/game/GameScreen.tsx:115–116、1269、1299` 分别用表、长三元、内联对象映射印章。L192 再列可打开的 11 种桌面档案。L1271 为 11 种档案选副标题，是一条长三元，当前只找到这一处完整的副标题映射。 | 人物档案两端印章不同，副标题要插入当前主角名。小剧场单算序号（L1288），目录不含人物档案、经济与资产。`src/ui/history/HistorySaves.tsx:22` 用同一目录加自己的前三项。 |
| 阶段设置读写 | `src/ui/game/GameScreen.tsx:396–401、662、699–700、924` 比开关、选运行快照、即时写设置；`src/ui/settings/SettingsPanel.tsx:140、197–216、397–400` 列同一组键，先编辑再显式保存。最终汇入 `src/app/App.tsx:362–367、619–624` 的读最新值、合并、回写。`src/domain/drafts.ts:32–36、169` 已有 `candidateStages/stageSwitch`。 | 运行中的依据是草稿，闲置时是当前设置；设置页有编辑基线，另一标签可能先写。旧草稿缺实体开关按原变量开关回填（`src/domain/drafts.ts:121–125`），新建默认值另见 `src/ui/settings/model.ts:97–112`。不能统一成一次无条件写盘。 |
| 错误归类 | `src/workflows/stageRetry.ts:26–33、43–62` 的 `NOT_GENERATION` 有 16 个码，`src/services/ai/failureDiagnostic.ts:43–47、359–369` 的 `programCodes` 是其中 13 个。两边还判断 `manualRetryOnly`、quota 和渠道路径。 | 前者影响是否再次发请求，后者解释停止原因。余下 3 个是 `cancelled`、`model_list_format`、`model_list_pagination`。只共享交集；保留预算、Retry-After、取消、配额和通道错误的判定次序。 |
| 流式 / 整包 | `src/services/ai/client.ts:443–455、471–503、519–559` 中，JSON 与 SSE 都提取原文、原生推理、用量和诊断，并观察拒绝或残余工具调用。`src/services/ai/protocols.ts:263–268` 也在解析正文时检查供应商错误和终止原因。 | 请求 `stream:true` 仍可能收到整包 JSON。SSE 可用 DONE、EOF、finish reason 等信号，JSON 一次性交付。断流保留的片段、回调频次和计费请求数是可观察行为。 |
| 各预设的解析 | `src/presets/spreset/response.ts:5–7` 已把 `submit_scene/content` 委托给 `readLiteraryResponse`；`src/presets/spreset/literarySession.ts:113` 也走该入口。`src/presets/spreset/readLiteraryResponse.ts:18–49、51–82` 与 `src/presets/tavern/upstream.ts:403–425、434–475` 都识别响应体、按帧投影、读 SSE 或解码 JSON。已共享 `identifyBody` 和 `UpstreamFrames`。 | `readLiteraryResponse.ts:13–15` 和 `upstream.ts:50–51` 的 JSON 错误附带不同诊断路径。文学路径返回工具结果与预览，Tavern 路径还会重新包装流。优先统一取值，保留各自完成条件、工具字段和缺失字段处理。 |
| 回合变化 | `src/ui/game/turnChanges.ts:18、25–108` 中 `added` 做多重集差集；`diffTurn` 在 84 行里拼六组结果，最长物理行达 497 个字符。L58–61 与 L99–104 都按可见性和认知来源分组，L67–71 与 L75–80 则各算实体增减及跳转目标。 | 人物记录逐人统计，记忆档案只取 stored 来源；同名、同文本、重复项和无 ID 记录各有现有语义。先分段并命名局部变量，保住次序与来源。 |

### 提示词重复在哪些段落

扫描 `prompts/` 下除 `docs/` 外的 112 个 Markdown 文件，对去掉首尾空白的完整行精确分组。同一行至少 50 个字符、跨至少两个文件，共 **93 组**（含示例命令）。短规则、跨行改写和语义近似不在 93 内。以下优先项经逐段核对；折叠索引列出精确命中的所有位置。

| 规则 | 相同段落与接近但有差异的段落 |
| --- | --- |
| 主势力绑定、解绑与主角知情 | `prompts/variableGroups/org_business/update.md:5`、`org_civil/update.md:5`、`org_gang/update.md:5`、`org_government/update.md:5` 四行逐字相同。各自 L3–4 也是同一建档与局部更新模板，但类型和可更新字段不同。`prompts/stages/opening/variables.md:4` 与 `regular/variables.md:4` 分别面向预设归属和本回合玩家指令；`opening/entities.md:5` 与 `regular/entities.md:3` 负责先建组织。四个更新模块命中时各自携带同一规则。 |
| 命令协议与场外依据 | “只用TEXT_COMMAND_CATALOG列明的…”出现在 17 处，如 `prompts/variableGroups/org_civil/update.md:13`、`items/init.md:14`；“共通校验：字段变更必须…”出现在 13 处，包括 `economy/offscreen.md:6`、`items/offscreen.md:6`。`prompts/shared/07_command_output.md:36–42` 与 `08_world_output.md:53–60` 共有 6 行相同的组织关系、管理层、金额及事件落档约定。 |
| 人物、现场与场外分工 | `prompts/variableGroups/npc_{ordinary,special}/{init,update}.md:4–7` 四处共用人物查重、字段、好感与记忆规则。`prompts/shared/entity_output.md:24–26` 与 `shared/08_world_output.md:45–47` 三行相同。`prompts/stages/{opening,regular}/variables.md:1–2` 完全相同，但下文的开局时钟与常规职责不同。 |
| 记忆压缩与文风 | `prompts/memory/{medium_to_long,short_to_medium}.md:1–3` 共用任务、输出 JSON 和字段约束。`prompts/writing/style_{absurd,docu}.md:2、9–10` 等六个风格文件共用作用范围、主角锚定、背景锚定。输出顺序、重复次数、每个可覆盖模块的 ID 和完整原文对玩家的提示词管理器都有意义。 |

<details>
<summary>93 组精确重复的长行，含原段开头与全部来源</summary>

| 重复行的开头 | 逐文件位置（相对 prompts/） |
| --- | --- |
| 只用TEXT_COMMAND_CATALOG列明… | `variableGroups/economy/update.md:20`、`variableGroups/items/init.md:14`、`variableGroups/items/update.md:14`、`variableGroups/npc_ordinary/init.md:16`、`variableGroups/npc_ordinary/update.md:16`、`variableGroups/npc_special/init.md:39`、`variableGroups/npc_special/update.md:39`、`variableGroups/org_business/init.md:12`、`variableGroups/org_business/update.md:13`、`variableGroups/org_civil/init.md:12`、`variableGroups/org_civil/update.md:13`、`variableGroups/org_gang/init.md:12`、`variableGroups/org_gang/update.md:13`、`variableGroups/org_government/init.md:12`、`variableGroups/org_government/update.md:13`、`variableGroups/protagonist/init.md:16`、`variableGroups/protagonist/update.md:15` |
| 共通校验：字段变更必须有已成立事实或已安排且到期… | `variableGroups/economy/offscreen.md:6`、`variableGroups/items/offscreen.md:6`、`variableGroups/npc_ordinary/offscreen.md:6`、`variableGroups/npc_special/offscreen.md:6`、`variableGroups/org_business/init_world.md:6`、`variableGroups/org_business/offscreen.md:6`、`variableGroups/org_civil/init_world.md:6`、`variableGroups/org_civil/offscreen.md:6`、`variableGroups/org_gang/init_world.md:6`、`variableGroups/org_gang/offscreen.md:6`、`variableGroups/org_government/init_world.md:6`、`variableGroups/org_government/offscreen.md:6`、`variableGroups/protagonist/offscreen.md:6` |
| set organizations[org_lo… | `variableGroups/org_business/init.md:8`、`variableGroups/org_business/update.md:9`、`variableGroups/org_civil/init.md:8`、`variableGroups/org_civil/update.md:9`、`variableGroups/org_gang/init.md:8`、`variableGroups/org_gang/update.md:9`、`variableGroups/org_government/init.md:8`、`variableGroups/org_government/update.md:9` |
| 作用范围：本风格只作用于 〈正文〉 的文学表达。… | `writing/style_absurd.md:2`、`writing/style_docu.md:2`、`writing/style_jianghu.md:2`、`writing/style_noir.md:2`、`writing/style_power.md:2`、`writing/style_shuang.md:2` |
| 主角锚定：主角的性格、价值观、言行与选择始终以玩… | `writing/style_absurd.md:9`、`writing/style_docu.md:9`、`writing/style_jianghu.md:9`、`writing/style_noir.md:9`、`writing/style_power.md:9`、`writing/style_shuang.md:9` |
| 背景锚定：风格只决定笔法、节奏与语气。城市、年代… | `writing/style_absurd.md:10`、`writing/style_docu.md:10`、`writing/style_jianghu.md:10`、`writing/style_noir.md:10`、`writing/style_power.md:10`、`writing/style_shuang.md:10` |
| 未确认初始同伴的affinity占位不是已知数值… | `shared/entity_output.md:6`、`variableGroups/npc_ordinary/init.md:20`、`variableGroups/npc_ordinary/update.md:20`、`variableGroups/npc_special/init.md:44`、`variableGroups/npc_special/update.md:44` |
| 新人物可在开局或普通回合首次出现时建档，先检索已… | `variableGroups/npc_ordinary/init.md:4`、`variableGroups/npc_ordinary/update.md:4`、`variableGroups/npc_special/init.md:4`、`variableGroups/npc_special/update.md:4` |
| 已有字段：set npc[id].healthT… | `variableGroups/npc_ordinary/init.md:5`、`variableGroups/npc_ordinary/update.md:5`、`variableGroups/npc_special/init.md:5`、`variableGroups/npc_special/update.md:5` |
| 好感：唯一写法 set npc[id].affi… | `variableGroups/npc_ordinary/init.md:6`、`variableGroups/npc_ordinary/update.md:6`、`variableGroups/npc_special/init.md:6`、`variableGroups/npc_special/update.md:6` |
| 统一人物记忆遵守共享输出协议的“人物原始记忆内容… | `variableGroups/npc_ordinary/init.md:7`、`variableGroups/npc_ordinary/update.md:7`、`variableGroups/npc_special/init.md:7`、`variableGroups/npc_special/update.md:7` |
| set npc[lin].affinityCha… | `variableGroups/npc_ordinary/init.md:11`、`variableGroups/npc_ordinary/update.md:11`、`variableGroups/npc_special/init.md:11`、`variableGroups/npc_special/update.md:11` |
| push npc[lin].memories =… | `variableGroups/npc_ordinary/init.md:13`、`variableGroups/npc_ordinary/update.md:13`、`variableGroups/npc_special/init.md:13`、`variableGroups/npc_special/update.md:13` |
| 好感只用set npc[id].affinity… | `variableGroups/npc_ordinary/init.md:18`、`variableGroups/npc_ordinary/update.md:18`、`variableGroups/npc_special/init.md:41`、`variableGroups/npc_special/update.md:41` |
| 建档前遵守共享NPC V2规则：明确姓名与持续追… | `variableGroups/npc_ordinary/init.md:22`、`variableGroups/npc_ordinary/update.md:22`、`variableGroups/npc_special/init.md:46`、`variableGroups/npc_special/update.md:46` |
| 主势力仅现场阶段写。玩家明示指定或加入，当回合b… | `variableGroups/org_business/update.md:5`、`variableGroups/org_civil/update.md:5`、`variableGroups/org_gang/update.md:5`、`variableGroups/org_government/update.md:5` |
| 初始化：只在开局所选现场建立必要记录，保留创角已… | `variableGroups/items/init.md:2`、`variableGroups/npc_ordinary/init.md:2`、`variableGroups/npc_special/init.md:2` |
| 本任务仅归纳 MEMORY_TASK 中提供的公… | `memory/medium_to_long.md:1`、`memory/short_to_medium.md:1` |
| 输出严格JSON：{"summary":"完整阶… | `memory/medium_to_long.md:2`、`memory/short_to_medium.md:2` |
| summary和importantEvents必… | `memory/medium_to_long.md:3`、`memory/short_to_medium.md:3` |
| 世界事件记录发展过程，组织档案记录当前有效状态。… | `shared/07_command_output.md:36`、`shared/08_world_output.md:53` |
| 主角未听闻或联系组织时protagonistRe… | `shared/07_command_output.md:37`、`shared/08_world_output.md:54` |
| leadership可省略或为空，每项为{pos… | `shared/07_command_output.md:38`、`shared/08_world_output.md:55` |
| relations可省略或为空，每项{organ… | `shared/07_command_output.md:39`、`shared/08_world_output.md:56` |
| 金额仅gang.funds、business.a… | `shared/07_command_output.md:41`、`shared/08_world_output.md:58` |
| 重大收购、争端或权力变化通过现有世界事件承接，实… | `shared/07_command_output.md:42`、`shared/08_world_output.md:60` |
| 信息完整性高于字数。普通且值得记录的互动约40～… | `shared/08_world_output.md:45`、`shared/entity_output.md:24` |
| 以所属NPC的认知为中心，不复制全知视角给所有相… | `shared/08_world_output.md:46`、`shared/entity_output.md:25` |
| 同一连续事件可写一条内容充分的记忆；同回合相互独… | `shared/08_world_output.md:47`、`shared/entity_output.md:26` |
| 人物与实体阶段。读取正文及已有存档，用 TEXT… | `stages/opening/entities.md:1`、`stages/regular/entities.md:1` |
| 同一人物的 locationId 以本幕最终地点… | `stages/opening/entities.md:4`、`stages/regular/entities.md:2` |
| 主角与现场阶段。依据所选正文、正式存档与只读 E… | `stages/opening/variables.md:1`、`stages/regular/variables.md:1` |
| 引用实体只用正式存档或 ENTITY_CANDI… | `stages/opening/variables.md:2`、`stages/regular/variables.md:2` |
| 按共享承接协议，在事件建立/启动时确定conti… | `stages/opening/world.md:14`、`stages/regular/world.md:14` |
| 历史分两层：普通往事用不带chronicle的R… | `stages/opening/world.md:18`、`stages/regular/world.md:16` |
| V2阶段遵守共享协议：不预写整条事件链，main… | `stages/opening/world.md:20`、`stages/regular/world.md:18` |
| 重要物品完整值采用原ImportantItem：… | `variableGroups/items/init.md:4`、`variableGroups/items/update.md:4` |
| 获得set items[id]=完整物品，购买s… | `variableGroups/items/init.md:5`、`variableGroups/items/update.md:5` |
| add items[id].quantity为非… | `variableGroups/items/init.md:6`、`variableGroups/items/update.md:6` |
| set items[phone] = {"nam… | `variableGroups/items/init.md:9`、`variableGroups/items/update.md:9` |
| set items[phone].transfe… | `variableGroups/items/init.md:11`、`variableGroups/items/update.md:11` |
| set items[id].quantity为最… | `variableGroups/items/init.md:16`、`variableGroups/items/update.md:16` |
| 分类保持原细类：top/bottom/shoes… | `variableGroups/items/init.md:18`、`variableGroups/items/update.md:18` |
| 专属资料复用itemDetails字符串记录，按… | `variableGroups/items/init.md:19`、`variableGroups/items/update.md:19` |
| referenceValue仅为参考价，与购买命… | `variableGroups/items/init.md:20`、`variableGroups/items/update.md:20` |
| 后宫专属事实仅由 Variables 按所选正文… | `variableGroups/npc_ordinary/init.md:24`、`variableGroups/npc_ordinary/update.md:24` |
| 妊娠猜测与确认分开，到期不自动出生。确认已有独立… | `variableGroups/npc_ordinary/init.md:25`、`variableGroups/npc_ordinary/update.md:25` |
| - NPC 仅根据其已知事实、个人长期意向和实际… | `variableGroups/npc_ordinary/offscreen.md:9`、`variableGroups/npc_special/offscreen.md:9` |
| 记忆写入受实际 〈COMMAND_CATALOG… | `variableGroups/npc_ordinary/offscreen.md:11`、`variableGroups/npc_special/offscreen.md:11` |
| 新建人物遵守共享“World新建NPC初值”及实… | `variableGroups/npc_ordinary/offscreen.md:13`、`variableGroups/npc_special/offscreen.md:13` |
| 特殊NPC沿用普通NPC的现场字段、好感、联系人… | `variableGroups/npc_special/init.md:16`、`variableGroups/npc_special/update.md:16` |
| 创建set npc[id]时kind=speci… | `variableGroups/npc_special/init.md:17`、`variableGroups/npc_special/update.md:17` |
| 已有特殊NPC可set npc[id].acti… | `variableGroups/npc_special/init.md:18`、`variableGroups/npc_special/update.md:18` |
| 已有特殊人物可更新detailedBackgro… | `variableGroups/npc_special/init.md:19`、`variableGroups/npc_special/update.md:19` |
| push npc[lin].memories =… | `variableGroups/npc_special/init.md:23`、`variableGroups/npc_special/update.md:23` |
| 重要成年女性特殊NPC（gender=femal… | `variableGroups/npc_special/init.md:27`、`variableGroups/npc_special/update.md:27` |
| 先登记结构化性别，再更新专属资料：初始同伴虽已是… | `variableGroups/npc_special/init.md:28`、`variableGroups/npc_special/update.md:28` |
| 未发生的 firstExperienceTarg… | `variableGroups/npc_special/init.md:29`、`variableGroups/npc_special/update.md:29` |
| bodyDescription | `variableGroups/npc_special/init.md:31`、`variableGroups/npc_special/update.md:31` |
| chestDescription | `variableGroups/npc_special/init.md:32`、`variableGroups/npc_special/update.md:32` |
| firstExperienceTarget | `variableGroups/npc_special/init.md:35`、`variableGroups/npc_special/update.md:35` |
| 身体描述应具体、有画面感，每项至少两三句，不要只… | `variableGroups/npc_special/init.md:37`、`variableGroups/npc_special/update.md:37` |
| activeGoals支持push单项、set已… | `variableGroups/npc_special/init.md:42`、`variableGroups/npc_special/update.md:42` |
| 创建set organizations[id]使… | `variableGroups/org_business/init.md:3`、`variableGroups/org_business/update.md:3` |
| 遵守共享“势力组织当前状态”：已有组织用set … | `variableGroups/org_business/init.md:4`、`variableGroups/org_business/update.md:4` |
| set organizations[org_lo… | `variableGroups/org_business/init.md:7`、`variableGroups/org_business/update.md:8` |
| set organizations[org_lo… | `variableGroups/org_business/init.md:9`、`variableGroups/org_business/update.md:10` |
| 实体边界：BusinessOrg：主要行业、所有… | `variableGroups/org_business/init_world.md:2`、`variableGroups/org_business/offscreen.md:2` |
| 组织层面的重大纪事由World判断：世界类须事件… | `variableGroups/org_business/offscreen.md:8`、`variableGroups/org_government/offscreen.md:8` |
| 创建set organizations[id]使… | `variableGroups/org_civil/init.md:3`、`variableGroups/org_civil/update.md:3` |
| 遵守共享“势力组织当前状态”：已有组织用set … | `variableGroups/org_civil/init.md:4`、`variableGroups/org_civil/update.md:4` |
| set organizations[org_lo… | `variableGroups/org_civil/init.md:7`、`variableGroups/org_civil/update.md:8` |
| set organizations[org_lo… | `variableGroups/org_civil/init.md:9`、`variableGroups/org_civil/update.md:10` |
| 实体边界：CivilOrg：宗旨、成员、志愿者/… | `variableGroups/org_civil/init_world.md:2`、`variableGroups/org_civil/offscreen.md:2` |
| 创建set organizations[id]使… | `variableGroups/org_gang/init.md:3`、`variableGroups/org_gang/update.md:3` |
| 遵守共享“势力组织当前状态”：已有组织用set … | `variableGroups/org_gang/init.md:4`、`variableGroups/org_gang/update.md:4` |
| set organizations[org_lo… | `variableGroups/org_gang/init.md:7`、`variableGroups/org_gang/update.md:8` |
| set organizations[org_lo… | `variableGroups/org_gang/init.md:9`、`variableGroups/org_gang/update.md:10` |
| 实体边界：GangOrg：地盘、经营来源、财务实… | `variableGroups/org_gang/init_world.md:2`、`variableGroups/org_gang/offscreen.md:2` |
| 创建set organizations[id]使… | `variableGroups/org_government/init.md:3`、`variableGroups/org_government/update.md:3` |
| 遵守共享“势力组织当前状态”：已有组织用set … | `variableGroups/org_government/init.md:4`、`variableGroups/org_government/update.md:4` |
| set organizations[org_lo… | `variableGroups/org_government/init.md:7`、`variableGroups/org_government/update.md:8` |
| set organizations[org_lo… | `variableGroups/org_government/init.md:9`、`variableGroups/org_government/update.md:10` |
| 实体边界：GovernmentOrg：机关/部门… | `variableGroups/org_government/init_world.md:2`、`variableGroups/org_government/offscreen.md:2` |
| 现场主角只更新已有档案，不创建第二个主角。支持s… | `variableGroups/protagonist/init.md:4`、`variableGroups/protagonist/update.md:4` |
| 地点先set locations[id]={na… | `variableGroups/protagonist/init.md:5`、`variableGroups/protagonist/update.md:5` |
| set locations[clinic] = … | `variableGroups/protagonist/init.md:12`、`variableGroups/protagonist/update.md:11` |
| 沿源数组语义：push protagonist.… | `variableGroups/protagonist/init.md:18`、`variableGroups/protagonist/update.md:17` |
| 职业档案使用正式 protagonist 的 p… | `variableGroups/protagonist/init.md:20`、`variableGroups/protagonist/update.md:19` |
| 玩家的说辞、承诺、威胁和自我介绍只是角色说出口的… | `writing/difficulty_hardcore.md:5`、`writing/difficulty_standard.md:3` |
| 玩家输入里写成结果的内容（例如「他被我唬住了」「… | `writing/difficulty_hardcore.md:7`、`writing/difficulty_standard.md:5` |
| 说服、谈判、恐吓、欺骗是否奏效，取决于主角真实拥… | `writing/difficulty_hardcore.md:9`、`writing/difficulty_standard.md:7` |
| 谎言和空头承诺会留下痕迹：对方可能事后核实、向他… | `writing/difficulty_hardcore.md:11`、`writing/difficulty_standard.md:9` |

</details>
## 4. 结构与可扩展性

### 哪些模块混合了职责

| 模块 | 跨越的边界 | 可以独立切出的第一块 |
| --- | --- | --- |
| `src/ui/game/GameScreen.tsx` | L166–192 管档案与焦点，L240–241 管输入暂存，L282–291 自动启动生成，L469–489 绑定行动、结算并触发下一次生成，L942 以后绘制页面。 | 先提面板显示数据。自动启动的 effect、请求授权时点、提交成功才触发的下一回合各自需要集成测试。 |
| `src/app/App.tsx` | L91–730 一个 640 行入口包含启动、页面选择、仓库订阅（L271 起）、设置合并落盘（L362–367）、删除（L414–430）、传给游玩页的状态版本比较（L602–614）。 | 把已有设置读合并写操作隔在同一个同步入口内，保留状态更新及原有异常提示。 |
| `src/services/ai/client.ts` 与 `src/services/ai/runtime.ts` | `generate` 占 370 行，处理渠道、请求、数据读取、推理、用量、停止原因和失败保存所需的原文；`executePrepared` 占 309 行，涉及请求、预设、验证和失败恢复。`src/workflows/storyStage.ts:91–353` 又处理锁、续写、保存及重试。 | 从客户端提取一个无副作用的响应字段读取函数。保留既有一次请求、一个锁及 finally 的归属。 |
| `src/services/storage/saveRepository.ts` | L378 管世界观快照，L434 管变量编辑，L594 管撤回，L749–886 管备份，L932–1058 管结算及幂等回执，L1084 后还有手机与草稿。 | 从备份比较或结果展示的纯转换开始。`commitTurn` 内 L936–1054 的锁、L958–1043 的事务有包含关系，切文件时不能打断。 |
| `src/ui/settings/PromptInspector.tsx` | L170–1118 单个组件 949 行，把选择、异步预览、编辑和界面放在一起；`e2e/prompt-inspector.spec.ts:565` 专门核对迟到组装结果。 | 先搬只读展示。触碰并发预览前，先取得对应浏览器用例可重复的基线（见第 5 节）。 |

### “自定义世界 × 自定义变量”的阻力

“处”分两种：可机械匹配的表达式给出全量次数，人工追踪的职责给出有行号的下限，避免把普通引用也算成一份新定义。

| 对象 | 散落的位置与数量 | 新增一种世界或变量时会碰到什么 |
| --- | --- | --- |
| 阶段 | 生产 TS/TSX 中按顺序写出的四元素字面量 `['story','entities','variables','world']`（忽略引号与空白）**9 处、7 文件**。`src/domain/drafts.ts:63`、`src/prompts/manifest.ts:216`、`src/prompts/preview.ts:19`、`src/services/feedback/report.ts:25`、`src/ui/game/GameScreen.tsx:570、632、658`、`StageResponsesPanel.tsx:108`、`useTurnGeneration.ts:89`。`src/prompts/manifest.ts:5` 的允许集合另含 memory 和 theater。 | 变更顺序会同时影响进度、失败阶段选择、预览和上报。只读四阶段顺序可以共享；三种可跳过候选、全部 AI 路由、草稿迁移是不同集合。 |
| 组织类型 | 四类贯穿至少 **10 处、6 文件**：`src/domain/organizations/schema.ts:37–62、68–79`（建档与更新两处），`src/domain/openingScale.ts:4、7、13、20`（键、标题、目标、计数四处），`src/prompts/variableDomains.ts:12`、`src/prompts/worldDomains.ts:7–12`、`src/prompts/adventureText.ts:22`、`src/ui/settings/PromptInspector.tsx:78`。另有 `prompts/variableGroups/org_{gang,government,civil,business}/` 每类 4 份资源。 | 新组织即使在世界书中描述，也需被 schema 接受、能生成合法命令、被选进相应阶段并可展示。四类各有独有字段，如 gang 的 funds 与 government 的 jurisdictionText；一个只含显示名称的配置表覆盖不了它们。 |
| 面板 | 9 项顺序源 `src/ui/panels/Panels.tsx:15–25` 已被导航、徽章和历史回看复用；仍有至少 **7 处**需要按名字选行为或外观：`Panels.tsx:27–36` 的分派，加上 `src/ui/game/GameScreen.tsx:115、192、1269、1271、1273–1283、1299` 的 6 处。移动面板内容另见 L1300–1349。 | 新档案可从目录出现，却可能缺少桌面路由、副标题或正确跳转。将纯元数据与依赖手机手势、焦点返回、历史快照的容器分开。 |
| 系统流模板 | `src/domain/systemFlow/schema.ts:5` 有 6 个 ID，`templates.ts:14` 提供默认配置，`src/ui/creation/CreationSystemPicker.tsx:8` 已从 ID 列表派生。生产 TS/TSX 中 `templateId ===/!== '已有ID'` 直接比较 **28 处、17 文件**。其中 `src/domain/systemFlow/autonomous.ts:13、29、67–68`、`dollCommands.ts:13、42、108`、`src/prompts/context.ts:188、247`、`src/services/ai/systemCreationCompletion.ts:44、47、70` 共 12 处。 | 修改默认名字或数值与增加能力是两种成本。灵偶还参与电话、群聊、黑书和场景切换（`src/workflows/{phoneChat.ts:66,groupChat.ts:177,blackbook.ts:14}`、`src/domain/sceneTransitions.ts:13`）。把所有模板做成通用回调可能改变执行顺序和写入权限。 |
| 世界资料与正式变量 | 有版本的玩家世界书可装载到 `src/domain/worldbook/mainWorldbook.ts:10–16`；正式变量至少过 **5 层**：`src/domain/state.ts:43–76` 的严格形状、`src/domain/playerVariables.ts:119–169` 的可编辑路径与回读、`src/executors/variableText/catalog.ts:38–109` 的路径目录、`src/domain/commands.ts:33–71、326` 的命令联合与提交，以及 `src/prompts/context.ts:100–350` 的上下文选择。`src/domain/systemFlow/configEditing.ts:3–5` 只给出 `custom-1/custom-2` 两个编辑槽。 | “在某个世界声明一种新属性”需要回答属性在哪个存档版本定义、AI 如何寻址、不同世界同名属性如何隔离、历史回看如何解释旧值。现有 JSON Pointer 编辑器能定位数据，最终仍按正式状态读取。先提取已有域描述；持久化新字段和扩展出站目录应独立立项。 |

### 类型绕路

AST 计显式 `AnyKeyword`、`AsExpression`、`TypeAssertionExpression`；`as const` 是 `as` 总数的子集。`import {x as y}`、注释中的英文 any、JSON Schema 的字符串 `'any'` 不计。仅计真实注释中的 `@ts-ignore` 与 `eslint-disable` 家族指令，每条指令一次。下表覆盖 Git 跟踪的 TS/TSX/JS/JSX/MJS/CJS。生产 `src/` 为 493 个 TS/TSX 文件。

| 范围 | 文件数 | 显式 any | as 总数 | 其中 as const | 其余 as | 尖括号断言 | ts-ignore | eslint-disable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 生产 src/ | 493 | 0 | 648 | 382 | 266 | 0 | 0 | 5 |
| src/tests/（含夹具） | 349 | 34 | 1,299 | 994 | 305 | 0 | 0 | 1 |
| e2e/ | 205 | 0 | 451 | 133 | 318 | 0 | 0 | 0 |
| 根目录配置 | 28 | 0 | 1 | 1 | 0 | 0 | 0 | 0 |
| scripts/、experiments/、docs/ 的脚本 | 36 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| **合计** | **1,111** | **34** | **2,399** | **1,510** | **889** | **0** | **0** | **6** |

| 生产目录 | TS / TSX 文件 | 所有 as | 其中 as const | 其余 as | eslint-disable |
| --- | --- | --- | --- | --- | --- |
| aiRelay.ts | 1 | 0 | 0 | 0 | 0 |
| app | 4 | 0 | 0 | 0 | 0 |
| bootstrap.ts | 1 | 0 | 0 | 0 | 0 |
| bridges | 3 | 4 | 4 | 0 | 0 |
| compat | 2 | 1 | 0 | 1 | 1 |
| domain | 110 | 128 | 99 | 29 | 0 |
| executors | 12 | 19 | 16 | 3 | 0 |
| feedback | 6 | 12 | 8 | 4 | 0 |
| main.tsx | 1 | 0 | 0 | 0 | 0 |
| parsers | 7 | 0 | 0 | 0 | 0 |
| presets | 31 | 33 | 17 | 16 | 1 |
| prompts | 27 | 35 | 22 | 13 | 0 |
| services | 98 | 184 | 94 | 90 | 2 |
| ui | 170 | 215 | 109 | 106 | 1 |
| worker.ts | 1 | 0 | 0 | 0 | 0 |
| workflows | 19 | 17 | 13 | 4 | 0 |

266 个生产非 const 断言中，`src/services/storage/saveRepository.ts` 有 17 个，`src/services/validation/catalogCompaction.ts` 和 `src/ui/settings/AiConnections.tsx` 各 10 个，`src/services/images/config.ts` 和 `src/ui/settings/PromptInspector.tsx` 各 8 个。优先核对存储回读和外部响应的边界，单看 `as` 数会把字面量窄化也算入风险。34 个显式 any 全部在 `src/tests/private-profile.test.ts`，该文件 L1 有整文件豁免。生产豁免分别在 `src/compat/inflate.ts:6`、`src/presets/spreset/toolObservation.ts:8`、`src/services/validation/storyGuide.ts:12、15`、`src/ui/home/useTicketTear.ts:30`。

## 5. 重点区域的测试保护

表内生产路径相对 `src/`，单测文件相对 `src/tests/`，浏览器文件相对 `e2e/`。证据来自测试入口和断言的静态核查，不把导入次数换算成覆盖率。**G** 指 `src/tests/prompt-cache-measurement.test.ts:30–48` 对 `fixtures/prompt-cache-baseline.json` 的 4 阶段 × 6 样本摘要，配合 `prompt-cache-ordering.test.ts` 的角色与顺序断言。摘要实现 `scripts/measure-prompt-cache.mjs:29–36` 会排序并合并上下文，单靠它不能证明逐字节相同。“无”表示未找到该职责的直接 golden。

| 重点区域 | 单元或仓库集成测试与保护对象 | 提示词 golden | 浏览器保护与薄弱点 |
| --- | --- | --- | --- |
| `ui/game/GameScreen.tsx` | `faction-panel.test.tsx:34` 锁“我的势力”目录位置；`archive-reading.test.tsx`、`mobile-archives.test.tsx` 测子面板与展示。 | 无 | `desktop-cabinet.spec.ts:4、54` 测切换、焦点和跨档案；`game.spec.ts:291` 测资料只读。整页无直接导入单测，各面板两端印章与副标题组合缺少逐项断言。 |
| `prompts/context.ts` | `context-budget.test.ts`、`protagonist-faction.test.ts`、`prompt-runtime.test.ts` 对应预算、组织上下文及组装。 | G；`talent-wire.test.ts` 与 `fixtures/talent-scene-prompt-baseline.json` 等补天赋样本 | `format-tail-wire.spec.ts`、`prompt-inspector.spec.ts` 走出站及预览。G 的常规样本不能代替不同组织组合、玩家覆盖或选用文学预设后的完整消息。 |
| `app/App.tsx` | `save-database-open.test.ts`、`ai-settings-merge.test.ts` 保护底层开库、设置提交；无直接导入 App 的单测。 | 无 | `game.spec.ts:82、245` 和 `unreadable-saves.spec.ts` 走创建、刷新切换与不可读存档。跨多个组件的陈旧回调、具体焦点返回主要依赖浏览器。 |
| `services/validation/aiOutputs.ts` | `variable-text-executor.test.ts`、`variable-stage-dependencies.test.ts`、`story-guide-recovery.test.ts` 检查命令、阶段引用和正文解析；`world-validation.test.ts` 也经此入口进入 World。 | G 仅保护解析器上游输入材料 | `variable-runtime.spec.ts`、`world-handoff.spec.ts` 检查候选、实际请求与拒绝后的状态。需保住错误类型与位置。 |
| `services/ai/runtime.ts` | `story-diagnostics-runtime.test.ts`、`preset-story.test.ts`、`worldbook-story-runtime.test.ts` 检查错误、预设选择与世界资料绑定。 | G 间接；`main-worldbook-wire.test.ts` 检查指定来源的出站内容 | `story-continuation-transport.spec.ts`、`story-literary-ownership.spec.ts` 保护续写与预设归属。golden 不观测失败时的取消顺序。 |
| `services/validation/worldOutput.ts` | `world-validation.test.ts:48、110、164、341` 经 `aiOutputs.ts:269–271` 验证场外投影、引用、重复命令、增量初始化；直接导入数虽为 0，公开入口有保护。 | 无直接；G 涵盖 world 提示词 | `world-runtime.spec.ts`、`world-handoff.spec.ts`。旧归因记录中存在等待整阶段报错的断言，动隔离策略前先对照 `docs/release-1.1/remaining-failures.md`。 |
| `ui/settings/SettingsPanel.tsx` | `settings-repartition.test.ts`、`ai-settings-merge.test.ts` 检查旧设置与合并；无直接导入 SettingsPanel 的单测。 | 无 | `game.spec.ts:364` 是核心设置路径，`settings-tab-save.spec.ts`、`settings-stage-sync.spec.ts` 覆盖显式保存和跨标签。`settings-repartition.spec.ts` 在近期全量有重复红灯。 |
| `services/ai/client.ts` | `ai-client.test.ts`、`streaming-reliability.test.ts`、`literary-delivery-compat.test.ts` 测协议、断流与文学交付；`failure-auto-retry.test.ts:269` 检查实际调用次数。 | G 与 wire 单测只覆盖组装和格式 | `streaming-reliability.spec.ts`、`candidate-streaming.spec.ts`、`failure-auto-retry.spec.ts`。单测可替换传输，浏览器才走实际 HTTP 与中断。 |
| `services/storage/saveRepository.ts` | `saveRepository.test.ts`、`save-backup-upgrade.test.ts`、`disabled-stage-turns.test.ts:339–368` 守住版本冲突、回执和故障回滚。 | 无 | `save-backup-upgrade.spec.ts`、`history-saves.spec.ts` 及 `scripts/browser/storage-upgrade.spec.ts` 覆盖存档和历史数据库升级。抽事务前要保留真实浏览器读旧库。 |
| `app/styles.css` | `archive-reading.test.tsx` 的静态 HTML 断言能查结构，不能观测最终计算样式。 | 无 | `day-readability.spec.ts`、`pc-reading-layout.spec.ts:14`、`workflow-feedback.spec.ts` 观测布局、截图和颜色。后两者有失败基线；全局级联和设备交叉组合的可靠保护较薄。 |
| `domain/commands.ts` | `domain.test.ts`、`turn-commit.test.ts`、`protagonist-faction.test.ts:354` 检查命令、结算、同名组织稳定 ID。 | 无 | `turn-coordinator.spec.ts`、`faction-panel.spec.ts` 测真实提交和归属展示；未经过浏览器的命令组合靠域测试。 |
| `workflows/storyStage.ts` | `story-stage.test.ts`、`story-continuation-coordinator.test.ts`、`stage-concurrency.test.ts:62–77` 测生成、续写与锁。 | G 只锁上游内容 | `story-continuation.spec.ts`、`story-stream-reading.spec.ts` 覆盖可见片段与恢复。取消或断流之后的“零额外请求”需看实际 Mock 请求计数。 |

提示词元数据另有 `src/tests/prompt-runtime.test.ts:94` 的完整原文与哈希检查，`src/tests/prompts.test.ts:509` 检查来源。`src/prompts/loader.ts:14–29` 校验长度和 SHA-256 并支持玩家逐模块覆盖。因此删掉相同段落、合并模块 ID 或刷新基线，都可能同时改变玩家编辑器和模型输入。

### 最近 CI 的重复失败与复跑波动

抽取最近三次已完成的定时 `.github/workflows/ci.yml` 全量运行，读取每次四个 Chromium 分片的 Playwright 末尾汇总。按“项目（desktop/mobile）＋ spec 路径＋完整用例名”对齐，忽略源码行号变化。以下链接直达每个采样作业；链接序号只用于区分作业。

| 定时运行（北京时间） | 通过 | 失败 | 跳过 | 四个分片 |
| --- | --- | --- | --- | --- |
| 12 月 1 日 | 1881 | 15 | 306 | [1](https://github.com/WJT111222/HeiJinWangChao/actions/runs/46611755194/job/142518498063) · [2](https://github.com/WJT111222/HeiJinWangChao/actions/runs/46611755194/job/142518498142) · [3](https://github.com/WJT111222/HeiJinWangChao/actions/runs/46611755194/job/142518498234) · [4](https://github.com/WJT111222/HeiJinWangChao/actions/runs/46611755194/job/142518498279) |
| 12 月 2 日 | 1887 | 43 | 306 | [1](https://github.com/WJT111222/HeiJinWangChao/actions/runs/46916611793/job/143586233625) · [2](https://github.com/WJT111222/HeiJinWangChao/actions/runs/46916611793/job/143586233727) · [3](https://github.com/WJT111222/HeiJinWangChao/actions/runs/46916611793/job/143586233825) · [4](https://github.com/WJT111222/HeiJinWangChao/actions/runs/46916611793/job/143586233866) |
| 12 月 4 日 | 1945 | 49 | 306 | [1](https://github.com/WJT111222/HeiJinWangChao/actions/runs/47192992923/job/144563305617) · [2](https://github.com/WJT111222/HeiJinWangChao/actions/runs/47192992923/job/144563305625) · [3](https://github.com/WJT111222/HeiJinWangChao/actions/runs/47192992923/job/144563305656) · [4](https://github.com/WJT111222/HeiJinWangChao/actions/runs/47192992923/job/144563305795) |

三轮共 107 次失败、64 个不同身份，其中 12 个出现 3 轮，19 个出现 2 轮，33 个只出现 1 轮。三次总工作流结论均为 success；`.github/workflows/ci.yml` 的全量步骤配置 `continue-on-error: true`，PR 另跑 `package.json:21` 的 `@core` 双端零重试关卡。

| 最近三轮反复出现的身份 | 次数和范围 |
| --- | --- |
| `e2e/prompt-inspector.spec.ts:565` 四开关使旧预览失效 | `writing.no_control`、`natural_prose`、`action_options`、`real_world` 四个 writing 模块，两端各 3/3。最后一次桌面 no_control 在 L597 等待装载计数，期望 1，实得 0。 |
| `e2e/game-window.spec.ts:288` 默认一行工作流；`e2e/pc-reading-layout.spec.ts:14` 同场景截图与尺寸 | 各两端 3/3。连同上述 8 个身份，共 12 个持续红灯。 |
| `e2e/pr158-rebind-boundaries.spec.ts` | 无锁 pending、无锁 failed、跨页取消失败重试、显式取消后刷新四例，两端各 2/3，共 8 个身份。 |
| `e2e/persistent-workflow-acceptance.spec.ts:147`、`e2e/settings-save-commit.spec.ts:162` | 无锁常驻按钮、首次保存中止并重试，各两端 2/3。最后一次桌面无锁按钮用例等待 `story-reader` 可见超时。 |
| `e2e/settings-repartition.spec.ts:8`、`e2e/settings-readability.spec.ts`、`e2e/mobile-archives.spec.ts` | 十七页 day/night 两端各 2/3，AI 辅助文字与嵌套确认主题两端各 2/3，手机提示词管理迟到预览 2/3。与上两行合计 19 个身份。 |

**能够证实复跑波动的例子**来自发布前同一版本和同一端的复跑对照。桌面 `e2e/ai-settings.spec.ts:336` 的“最大输出档位”、`e2e/action-workflow.spec.ts` 的“缺少 AI 配置零请求”、`e2e/archive-step2.spec.ts` 的“人物档案七槽”均在两个历史版本的首次运行失败，各自在两版的定向复跑通过。原始等待分别涉及设置操作、工作流和档案操作。三轮定时样本跨提交，单靠 2/3 或 3/3 只能证明重复失败；例如最后一次桌面 `workflow-feedback.spec.ts:47` 实际背景色与旧期望不同，反复超时也可能是确定性的断言问题。具体归因可按身份复查。[历史逐例对照 L10、22、28](release-1.1/155-audit.md) · [近期分片原始断言](https://github.com/WJT111222/HeiJinWangChao/actions/runs/47192992923/job/144563305625)

## 6. 小 PR 排期（按收益 ÷ 风险）

收益与风险各用 1–5 级做排期估算。收益看减少几处同步修改、会波及多少调用方；风险看是否触及请求、持久化、并发、出站字节以及现有断言的可靠性。同分先选依赖少、可单独验证的改动。规模为预计触及的物理行数量级（含测试和搬移），不是净增行数。下列每个 PR 都以玩家可见结果、存档与模型收到的消息完全等价为验收条件。先在父提交记录相关用例的实际结果，已有红灯按测试身份与实际断言做前后对照。

### PR 1 · 收拢资料面板标题与印章（收益 5 / 风险 1 = 5）

- **入口与范围**：以 `src/ui/panels/Panels.tsx:15` 的 `panelNames` 为目录顺序。在同目录提取纯元数据，覆盖这 9 项及人物档案、经济与资产两个额外标题。`src/ui/game/GameScreen.tsx:115–116、676、1269–1271、1299` 逐个改成查表，人物副标题在显示时接收当前 `hero.name`。预计 2–3 个生产文件、1 个测试文件，约 50–100 行。
- **先补测试**：对 11 种桌面标题的印章和副标题、11 种手机印章做表驱动特征断言。至少用两个姓名验证人物副标题，锁定桌面「档」与手机「人」。现有 `src/tests/faction-panel.test.tsx:34` 已测目录相邻顺序，可沿用；`e2e/desktop-cabinet.spec.ts:4、54`、`e2e/mobile-archives.spec.ts` 和 `e2e/faction-panel.spec.ts` 覆盖真实入口、跨面板往返与回焦。
- **合并边界**：导航仍遍历原 9 项；L1269 的索引回退、单算的小剧场和历史页自有顺序照旧。保留原按钮、DOM 顺序、ARIA、`returnFocus` 和桌面/手机各自的渲染分支。这个 PR 只消除三份印章映射和副标题长三元。

### PR 2 · 拆开回合变化的只读比较（4 / 1 = 4）

- **入口与范围**：保留 `src/ui/game/turnChanges.ts:25` 的 `diffTurn(before, after)` 及返回类型。先格式化 `added` 的计数逻辑（L18），再把 L63–72 的库存遍历和 L73–80 的组织遍历拆成有名字的本地函数。按现有顺序传入同一对 `playerView` 投影、旧/新库存及相应 rows；其余四组在后续按需拆。预计 1 个生产文件、0–1 个测试文件，约 60–110 行。
- **保护与补测**：`src/tests/turn-changes.test.ts` 已有 14 个用例，含六组顺序、极大金额、装备槽、重复记录、毫秒和同名地点；`src/tests/mobile-turn-changes.test.tsx`、`e2e/{turn-changes,mobile-turn-changes}.spec.ts` 守住行目标与两端入口。先用现有 `src/tests/fixtures/turnChanges.ts` 保存父提交的完整返回值，与改后深比较；若现有断言只查是否包含文本，增加一条库存、组织同时变化的有序行断言。
- **回归判据**：对比 `key/tone/target`、第一条详情、空组过滤和原始对象未被修改。同值多次出现按次数扣除；BigInt、私有/已知来源和已移除物品的目标保留原语义。这个结果只供展示，无存档写入与模型调用。

### PR 3 · 复用四阶段顺序和开关读取（5 / 2 = 2.5）

- **入口与范围**：从 `src/domain/drafts.ts:32–36` 已有 `candidateStages` 和 `stageSwitch` 派生只读的正文＋三候选顺序。先替换 `src/ui/game/GameScreen.tsx:570、632、658` 与 `src/ui/game/StageResponsesPanel.tsx:108` 的四处数组。L662 显式保留“busy 且有草稿读草稿，否则读 runtime”，对非 story 用 `stageSwitch[stage]` 读取，story 恒启用。预计 3 个生产文件、1 个测试文件，约 35–75 行。
- **先补测试**：用同一用例分别构造正在运行的草稿和外页刚改过的相反设置，断言进度取原草稿；切到空闲后显示新设置。分别跑 `src/tests/disabled-stage-turns.test.ts:279、339` 的冻结和 CAS 路径，`src/tests/stage-response-observation.test.tsx` 及 `e2e/{disabled-stage-turns,settings-stage-sync}.spec.ts`。
- **回归判据**：阶段顺序、首个失败定位、已关闭标签和查看模型原文的次序逐项一致。此 PR 局限于读取与展示；写入仍由 `src/app/App.tsx:362` 合并最新设置，存档旧布尔默认值和 `bindTurnAction` 的实参顺序由原路径负责。这样能独立验证“跨页改设置不会改变在途请求”。

### 后续每次只移动一个边界

| 次序与估分 | 改什么、为什么、规模 | 具体风险与保护 |
| --- | --- | --- |
| 4 · 组织域映射（4/2 = 2） | 把 `src/prompts/worldDomains.ts:7–12` 现有四类映射供 `src/prompts/variableDomains.ts:12–18` 复用。保留原 manifest 顺序、域选择理由和出现次数。2–3 个源码文件，约 25–55 行。 | 两处入口对已保存组织、上游候选与 adventure 的覆盖不同。先给 0/1/4 类组织、普通/冒险、仅候选中存在三种来源补选择结果断言；跑 `src/tests/{prompt-runtime,protagonist-faction,prompt-cache-ordering,prompt-cache-measurement}.test.ts`，父提交与改后比较完整 messages。 |
| 5 · 错误码共同部分（4/2 = 2） | 提取 `src/workflows/stageRetry.ts:26` 与 `src/services/ai/failureDiagnostic.ts:43` 共有的 13 个码。约 3 个源码文件、30–60 行。 | 不能把模型列表失败计为程序错误或取消后重试。先加两组集合差异断言，再跑 `src/tests/{failure-auto-retry,failure-diagnostic}.test.ts`、`e2e/failure-auto-retry.spec.ts`，比较停止原因、退避与 HTTP 次数。 |
| 6 · 备份比较纯函数（3/2 = 1.5） | 将 `src/services/storage/saveRepository.ts:187–212` 的 `sameValue/sameSnapshot` 连同必要类型移入存储比较模块，给备份与不可读存档路径减小阅读范围。2–3 文件、约 40–75 行。 | 比较对象含浏览器原始值。先核对两次比较间内容被替换、旧格式、缺键这些条件；若缺，补一对相等/不等夹具。用 `src/tests/{save-backup,unreadable-saves,save-backup-upgrade}.test.ts`、`e2e/save-backup-upgrade.spec.ts` 验证。保持现有事务调用位置与回执格式。 |
| 7 · World 诊断字段定位（4/3 ≈ 1.33） | 从 `src/services/validation/worldOutput.ts:29–38` 和同文件任务/事件分支提取纯字段定位逻辑，沿用 `changedRecordField` 的排序、指纹和原路径。2 文件、约 30–65 行。 | 需要先用同批多处变化、首错位置和场外投影补特征测试。跑 `src/tests/{world-validation,world-entry-diagnostics-integration}.test.ts`、`e2e/world-handoff.spec.ts`，比较命令、原索引、接受/隔离项及正式状态。每次只动一个分支。 |
| 8 · 模型响应只读观察（5/4 = 1.25） | 给 `src/services/ai/client.ts:475–481、531–541` 的原文、原生推理、原始帧读取提取纯函数，复用 `responseContent/rawResponseObservation`，保留调用方的流和回调。2–3 文件、约 45–90 行。 | 先把 JSON/SSE、取消、缺失 finish、输出上限做成观察序列特征测试；保护来自 `src/tests/{ai-client,streaming-reliability,tavern-provider-integrity,literary-delivery-compat}.test.ts` 与 `e2e/{story-stream-reading,streaming-reliability}.spec.ts`。校对首次预览、最终字节、错误诊断、请求数，保持原来的惰性读取。 |
| 9 · 主势力提示词的维护来源（3/3 = 1） | 只针对 `prompts/variableGroups/org_{business,civil,gang,government}/update.md:5`，评估用一个维护片段生成现有 4 份成品。让片段与生成方式随开发工具交付，运行时继续按原 ID 读同一路径。1 个片段、1 个小工具及对照测试，约 45–85 行。 | **先补逐字节比较**：四份成品各自与父提交一致（含末尾换行），manifest、来源锁、玩家单模块覆盖、四类同时启用时的完整出站顺序与重复次数都一致。跑 `src/tests/{prompts,prompt-runtime,prompt-overrides,prompt-cache-measurement}.test.ts`。若需要删除线上重复或变更模块边界，另行立项。 |

### 需要另立项的产品与兼容性变更

- **存档结构**。开放世界自定义变量类型、任意命名空间、第三个自定义系统数值槽或第五类组织，均需分别评估 `src/domain/state.ts:43–76`、`src/domain/systemFlow/configEditing.ts:3`、`src/domain/organizations/schema.ts:60`、`src/services/storage/saveRepository.ts:67、932` 及备份导入。立项时明确旧档回读、世界切换、历史回溯、导入导出和迁移回滚的样本，再决定 schema/数据库版本是否需要变化。
- **提示词内容或交付**。把主势力规则从每类局部模块抽成“整轮只发一次”，会改变 `prompts/variableGroups/org_*/update.md:5` 的重复次数、消息位置、玩家覆盖范围及缓存前缀。新增自定义变量命令还会改变 `src/executors/variableText/catalog.ts:104–113` 注入的目录。两项各自评估玩家效果及 golden 更新，均在行为中立队列之外。
