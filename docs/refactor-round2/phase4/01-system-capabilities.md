# 第四阶段 01 · 系统流能力查询

本次按 Issue #371 第四节收拢模板条件。基准为 `a59b1bdd0488472cebfd20621c5151fd692214ad`（V1.5.1）。下列行号均指基准，便于在拆分前定位。

## 能力和身份的边界

`src/domain/systemFlow/capabilities.ts` 只读取模板 ID。每个能力键对应一个现有模板，查询按严格相等返回布尔值。模块只导入类型，无运行时依赖。调用处沿用原对象访问和可选链，在原位置短路。无系统时所有专用能力均为假。势力和签到也不命中这些能力，仍有各自的任务、积分规则和模板身份。

| 能力 | 命中模板 | 使用位置（相对 src/） | 保持在调用方的判断 |
| --- | --- | --- | --- |
| privateCompanion | doll | domain/commands.ts 292、sceneTransitions.ts 13、systemFlow/doll.ts 9、15、dollCommands.ts 15、46、126、publicity.ts 13 | 绑定 ID 与人物标记分开。普通人物的记忆、现场和场外更新各走原路径 |
| privateCompanion | doll | prompts/context.ts 312、systemFlow.ts 22、workflows/blackbook.ts 14、groupChat.ts 178、phoneChat.ts 67 | 世界阶段投影、灵偶配置存在性、原有手机规则的读取时机与位置 |
| privateCompanion | doll | services/ai/systemCreationCompletion.ts 71、ui/creation/CreationSystemPicker.tsx 26、ui/game/SystemFlowPanel.tsx 71 | 完成草稿、展示已配置的灵偶、签名 |
| companionOnlyAffinity | doll | domain/systemFlow/autonomous.ts 74 | 只处理绑定人物，缺少 ID 不借用普通人物的好感 |
| adultWomenOnlyTasks | red | domain/systemFlow/autonomous.ts 15、prompts/context.ts 245、systemFlow.ts 42 | 参与者、现场候选、任务字段适用条件 |
| adultWomenOnlyAffinity | red | domain/systemFlow/autonomous.ts 75 | 成年与性别判定、既有档位及领取进度 |
| attentionDecay | clown | domain/systemFlow/autonomous.ts 36、ui/game/SystemFlowPanel.tsx 132 | 开局待定、衰减锚点、属性及界面显示 |
| attentionConversion | clown | domain/systemFlow/rules.ts 195 | 原积分来源、消耗标记、换算率与上限 |
| customStats | custom | services/ai/creationCompletion.ts 99、systemCreationCompletion.ts 45、48、ui/creation/SystemStatEditor.tsx 6 | 可编辑 ID、现有属性与新属性、积分字段 |

保留五处身份比较。存档模式比较（`domain/playMode.ts:32`）和模块选择（`prompts/selection.ts:30`）需要判定具体模板是否相同。创角选择（`ui/creation/CreationSystemPicker.tsx:33,40`）和配置切换（`ui/creation/CreationWizard.tsx:342`）也需要原 ID。价格表、模板克隆、人物身份、图库可见性沿用原实现。旧档中残留的灵偶配置不会开启能力。

## 四项保护与复核方法

| 对象 | 证据与核查边界 |
| --- | --- |
| 酒馆脚本 | 对照 `src/presets/tavern/` 树和预设包内脚本节点，核查启用状态和顺序，保留运行入口 |
| 文学预设 | 核查 `src/presets/` 原件、默认设置、适配及历史请求夹具。另对照浪潮 1228、呼噜呼噜 125、创世回廊 091-3 的普通与系统流请求 |
| 破甲词 | 逐项核查原生交付脚本、嵌入条目、宏引用、开关和交付路径，保留插入位置 |
| 提示词内容 | 冻结 `prompts/`。在 `src/prompts/` 仅替换上表四处条件及两个导入。将这些引用还原后与基准文件逐字节比较，分别验证预览与实发 |

## 测试与回退

- `src/tests/system-capabilities.test.ts` 对照六种模板与缺失状态，覆盖残留配置、未分配的灵偶、仅主角可见人物与普通人物、任务、换算和开局补全。既有系统流、手机、持久化及请求基线测试继续验证实际调用方。
- `e2e/system-flow-second.spec.ts:214` 按原双端项目核对三回合，每回合沿用夹具中的四阶段。另从网络和读档快照核对人物、地点、记忆、联系人、动态与积分。请求数仅适用于该夹具。
- 旧文学请求使用仓内已冻结样本。区分固定输入与 1203 自然采样，后者只记录实际差异。十版本五协议的结构检查与相同输入的请求正文比较分别记录。运行编号、候选提交和实测结果随 PR 交付。
- 若需撤销，可单独回退本步提交，恢复模板判断、移除新模块和对应测试文档。无新增存储字段或迁移步骤。
