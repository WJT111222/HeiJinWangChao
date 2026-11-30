# #270 校验机制整改记录

审计从正式版 `104e9e46` 到指定提交 `1564e8c`，覆盖 `a1585d3d`、`a99d2e4e`、`9d08ac62`、`1564e8c` 四个开发提交和累计差异。整改基于原开发分支 `feat/adventure-world-mode` 的合流提交 `5f3cad77`，保留已合流的实体依赖、变量恢复和手机功能。

## 累计新增机制及处理

| 新增机制 | 整改后行为 | 代码依据 |
| --- | --- | --- |
| `1564e8c` 要求有效投影精确达到初始数量。`city_scale_mismatch` 在候选保存或正式结算时阻断 | 六项数字作为首次初始化目标。保留目标值、当前计数和统计口径，允许不足、超额和零目标差异。没有专用失败记录、补算或重试 | [开局规模](../../src/domain/openingScale.ts) · [阶段材料](../../src/prompts/context.ts) · [场外阶段](../../src/workflows/worldStage.ts) · [正式结算](../../src/domain/turnCommit.ts) |
| `1564e8c` 用原稿匹配规则、`CITY_SCALE_CONFLICT` 标记和 `city_scale_blueprint` 拒绝创角或阶段结果，并限制六项数字的输入范围 | 创角保留手填、自主、起草、扩写、重写。可以留空或直接提交不同的原稿与目标，模型结合两份材料推演 | [创角第五步](../../src/ui/creation/CreationWizard.tsx) · [创角状态](../../src/ui/creation/model.ts) · [生成提示词](../../prompts/creation/worldview.md) · [响应解析](../../src/services/validation/aiOutputs.ts) |
| `a99d2e4e` 要求城市同时具备官方职责与运作记录。`city_framework_both`、`city_framework_government`、`city_framework_activity` 阻断开局 | 保留建立官方机构、社会格局、任务与事件的提示词要求。可按实际候选结算，后续回合可以完善城市 | [冒险人物提示词](../../prompts/adventure/entities.md) · [冒险场外提示词](../../prompts/adventure/world.md) · [场外阶段](../../src/workflows/worldStage.ts) |
| `a99d2e4e` 拒绝冒险模式客观建档的部分字段，并要求关系文字在开局资料中有特定形式的依据 | 场外人物在冒险模式仍可独立建档。移除该 PR 的拒绝、隔离及关系文字匹配。已有实体引用、在场接触权限与正式版场外命令规则继续生效 | [人物候选](../../src/domain/entityCandidate.ts) · [场外结果](../../src/services/validation/worldOutput.ts) |
| `a1585d3d` 强制确认非空原稿，改人数会重置确认，同档导入和回溯额外比较原稿和规模 | 取消原稿确认和全文、数值比对。按负责人明确批准的要求锁定同一存档的**模式**，并沿用覆盖确认、正式版本及历史事务。缺少模式标记的旧档按探索处理 | [模式锁定](../../src/domain/playMode.ts) · [创角模型](../../src/ui/creation/model.ts) · [正式存储](../../src/services/storage/saveRepository.ts) |
| `a1585d3d` 在冒险开局强制开启三个变量阶段，禁用阶段开关 | 由玩家原有阶段设置决定。关闭场外阶段后暂停其自主推演 | [工作流面板](../../src/ui/game/WorkflowPanel.tsx) · [回合协调](../../src/workflows/turnCoordinator.ts) |
| `a99d2e4e` 于预览、命令被隔离或建议被拒时扣留整段城市规划 | 仍提供当前人物候选的规划参考、状态和版本。正式引用以有效实体、投影及原有权限为准 | [场外和现场材料](../../src/prompts/context.ts) · [冒险现场提示词](../../prompts/adventure/variables.md) |
| `a99d2e4e` 运行时提示词替换锚点缺失或重复会抛出异常，阻止模型请求 | 替换使用字符串原有行为，锚点约定由现有测试体系检查 | [运行时替换](../../src/prompts/adventureText.ts) · [提示词测试](../../src/tests/adventure-text.test.ts) |
| `a1585d3d` 为创角原稿新增专属 Token 封顶、主世界书内容额外拒绝整次请求及额外文案条款 | 起草沿用玩家选定渠道的预算和原有创角请求流程，删除新增的整份世界书拒绝条件与额外文案限制。等待中仍防止同一操作重复发起，编辑或离开后仍取消过期请求 | [创角 AI](../../src/services/ai/creationCompletion.ts) · [创角请求生命周期](../../src/ui/creation/useCreationCompletion.ts) |

`9d08ac62` 补充测试和交付证据。历史记录中的人数、框架和确认要求适用于当时的版本。老草稿里的 `cityScale` 诊断仍可读取，新生成流程已移除相应失败分支。

## 明确保留的边界

- 产品要求保留创角第五步、探索和冒险两种模式、六项手动目标或 AI 自主、可编辑的城市原稿、客观世界演化和存档级模式锁定。首次初始化原稿与目标只交给启用的三个初始化变量阶段。普通回合使用已有状态和新发生的事件。独立的创角起草仍读取玩家本次正在编辑的材料。
- 正式版已有的命令格式、所属阶段和实体权限、实体引用、游戏时间、凭证保护、正式事务和撤回事务继续沿用。合流后的实体依赖隔离及现场、场外恢复也继续工作。这些机制遇到确实无法执行的数据时仍会按现有行为处理，不受本轮数量和原稿规则影响。
- [根目录开发规范](../../AGENTS.md)记录授权要求。发现潜在问题先报告，项目负责人明确授权后才可添加、强化或扩大限制。

## 复跑

```bash
npm ci
npm run check
npm run prompts:check
git diff --check
CI=1 CHROMIUM_PATH=/usr/bin/chromium npx playwright test e2e/creation-completion.spec.ts e2e/world-observer.spec.ts e2e/variable-availability.spec.ts e2e/phone-moments.spec.ts e2e/phone-moments-stage.spec.ts --workers=2 --retries=0
CI=1 CHROMIUM_PATH=/usr/bin/chromium npx playwright test e2e/automatic-settlement.spec.ts --grep '冒险开局按实际候选|地点覆盖可隔离' --workers=2 --retries=0
```

专项使用合成存档与本地 Mock。检查实际出站中的六项配置、缺额和超额后的正式结算、场外空结果、旧档、三段隔离和手机结算。实际模型塑造城市的质量及长档成本留待负责人在独立体验服验证。

将同一份自动结算回归测试放到整改前工作区，10→9、10→11、0→1、32→0 和关闭三段共五项均失败。整改后五项随全量 Vitest 通过，确认结算基于实际候选，模型请求次数与已开启阶段相符。

Node 24.19.0 完整工程检查通过，Vitest 6,054 项通过，Prompt 专项 93 项通过，包含于全量 Vitest。双端 Chromium 定向 36 项通过，没有失败、跳过或重试。各阶段专属提示词测量峰值如下，仍沿用 60,000 字符上限。

| 阶段 | 整改前 | 整改后 |
| --- | ---: | ---: |
| 人物与实体 | 48,877 | 48,728 |
| 主角与现场 | 59,398 | 59,373 |
| 场外与网络 | 59,982 | 59,864 |
