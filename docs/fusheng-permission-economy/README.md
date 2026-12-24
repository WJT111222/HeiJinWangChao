# V1.5.0 浮生权限与经济入账专项

## 浮生权限

| 模式 | 实际执行规则 |
| --- | --- |
| 委托模式 | 新安装和既有设置均默认使用。浮生沿用当前问题的口头委托解析，按现有目标、字段、金额、数量、操作范围和前置委托核对调用。 |
| 自主模式 | 官方浮生获得现有工具范围内的全部写能力，由它按玩家需求和资料决定要做的事。跳过口头授权的能力筛选、对象和字段匹配、金额和数量匹配、操作范围和前置委托匹配，以及对提示词、预设文本的逐字核对。 |

输入框底部的模式按钮与「流式」「兼容文本／原生工具」并列。玩家的选择保存在现有本地设置存储，请求发起时读取一次。生成期间按钮禁用，切换后从下次请求生效。自定义助手仍按原来的口头委托工作。

两种模式使用相同的存档和设置写入工具、字段 Schema、实体引用、存档作用域、并发校验、重复执行保护和实际操作回执。权限偏好没有注册为助手写入工具。

| 桌面 Chromium | 手机 Chromium |
| --- | --- |
| ![桌面端浮生聊天与权限按钮](desktop.png) | ![手机端浮生聊天与权限按钮](mobile.png) |

## 遗产收入模拟复现

以 `0df7ec14` 上的生成和回合结算代码为基准。玩家的诊断指向变量阶段的 `EstablishBalance`。这条命令只为未知余额补值，对已有确定余额（含零）抛出 `BALANCE_EXISTS`。原回合能保留正文与其他独立更新，但在某些同批命令组合中，余额初始化失败还会连带隔离合法到账。未取得玩家原始变量输出，下表为 Mock。

| 输入 | 正式命令 | 人民币线上余额 |
| --- | --- | --- |
| 修复前，`set economy.balances[CNY].onlineBalance = 58000000` | `EstablishBalance`，已有余额时被拒绝 | 5,800 元 |
| 正式到账写法，`set economy.incomes[inheritance-1] = {…}` | `ReceiveIncome` | 585,800 元 |
| 修复后的兼容写法，`set economy.balances.CNY.onlineBalance = {…}`，JSON 值含同一笔收款的稳定 `id` | `ReceiveIncome` | 585,800 元 |

`amount` 是原币最小单位计量的实际入账增量，`58000000` 分为 580,000 元。收款对象须带来款来源、稳定 ID、`received` 状态、原币、账户、正整数金额和收到时间。路径里的币种和账户必须与对象一致。只有数字的余额赋值仍按初始化处理，程序不能凭这个数字分辨本次增量和到账后总额。同笔到账重用原 ID，沿用正式经济命令的事务和重放保护。独立回合结算无需开启浮生。

经济提示词区分未知余额初始化、已发生收入、实际扣款、账户间划转和由玩家调整已知余额。对照探索和冒险的完整请求夹具，六份主角与现场阶段记录及两份相邻回合缓存前缀有预期变化。变化来自经济提示词和这两条经济命令的说明。

## 合并前专项复查

在 `714b50c1` 用 Mock 复现同一批的正式收入和余额兼容命令使用不同 ID、其余收款资料完全一致的情况。正反顺序均把 580,000 元记了两次，余额从 5,800 元变为 1,165,800 元。

同批的有效正式路径与兼容路径收款资料除记录 ID 外全部一致时，结算以正式路径为准，兼容副本显示为被隔离。正式 ID 若已登记同样的收款，原有实体 ID 保护与兼容副本隔离共同防止再次入账。正式路径误用其他实体的 ID 或随资金组合失败时，合法兼容记录仍可入账。同额但资料不同的记录可分别入账，两个正式收入 ID 也继续各自结算。此处理限于同批跨路径冲突，跨回合或资料不同的记录仍依靠稳定交易 ID。

助手回归覆盖委托的金额、操作范围和执行顺序，并在开启官方浮生自主模式后切换到自定义助手，核对自定义助手的写入权限及切回后的模式设置。

## 扣款与购买登记联动回归

在 `d9b90173` 复现了错误赋值 `set economy.balances[CNY].cash = 7500` 与上衣登记同时提交的问题。已知余额赋值被作为独立命令隔离，未能让物品和资产登记进入现有的扣款原子分组。修复让同批的这类赋值与购买登记重新分组。实际到账仍可独立入账，完整收款对象沿用原有兼容与去重处理。

下列用例均从 100 元现金开始，经过文本解析、候选校验和正式 `settleTurn`，并核对日志与已执行命令回执。

| 用例 | 修复前 | 修复后 |
| --- | --- | --- |
| 错误余额赋值与上衣登记 | 现金 100 元，上衣入库 | 现金 100 元，两条一并隔离 |
| 同批另有 40 元已到账收入 | 现金 140 元，上衣入库 | 现金 140 元，仅结算收入 |
| 同批以资产登记或显式资产购买提交，并另有 40 元已到账收入 | 资产登记时现金 140 元，显式购买时现金 115 元。两种写法均登记资产 | 现金 140 元，资产不登记，收入正常结算 |
| 合法扣款并入库、显式购买物品或资产 | 现金 75 元，取得对应物品或资产 | 现金 75 元，扣款和登记均有回执 |

## 变更文件

| 文件 | 用途 |
| --- | --- |
| `src/assistant/permissions.ts` | 官方浮生的本地权限偏好及旧设置默认值 |
| `src/assistant/execution.ts`、`src/assistant/session.ts`、`src/assistant/task.ts` | 固定本次请求权限，执行对应的工具授权与校验 |
| `src/assistant/fusheng/identity.txt`、`src/assistant/prompts.ts`、`src/assistant/actions/writing.ts` | 自主提示及现有提示词、预设写入工具的授权切换 |
| `src/ui/assistant/Composer.tsx`、`src/ui/assistant/composer.css`、`src/ui/assistant/introduction.css`、`src/ui/assistant/useAssistant.ts` | 浮生输入区权限按钮、双端样式、忙碌状态及持久化 |
| `src/executors/variableText/transactions.ts`、`src/executors/variableText/compile.ts`、`src/executors/variableText/model.ts`、`src/executors/variableText/aggregateDiagnostics.ts`、`src/services/validation/aiOutputs.ts`、`src/services/validation/partialOutputs.ts` | 复用正式收款命令处理误放的结构化到账记录，隔离兼容副本及已知余额错误并返回诊断 |
| `src/executors/variableText/catalog.ts`、`src/services/validation/commandCatalogSchemas.json` | 经济命令契约及生成目录 |
| `prompts/variableGroups/economy/init.md`、`prompts/variableGroups/economy/update.md`、`prompts/manifest.json`、`prompts/sources.lock.json` | 开局与普通经济提示、资源元数据和来源摘要 |
| `scripts/measure-system-flow.mjs`、`src/tests/prompts.test.ts`、`src/tests/__snapshots__/pure-love-request-baseline.test.ts.snap`、`src/tests/fixtures/prompt-cache-baseline.json`、`src/tests/fixtures/prompt-request-baseline.json.br`、`src/tests/fixtures/talent-variable-stages-baseline.json` | 校对并固定经济提示词的请求与预算基线 |
| `src/tests/assistant-execution.test.ts`、`src/tests/assistant-writing-actions.test.ts`、`src/tests/economy-income-compat.test.ts`、`src/tests/economy-purchase-settlement.test.ts` | 授权、写入、入账隔离、购买联动及存档事务回归 |
| `e2e/fusheng-permission.spec.ts`、`e2e/assistant-custom-actions.spec.ts`、`e2e/economy-income-compat.spec.ts` | 用 Mock 模型验证双端实际界面操作、角色切换、正常回合及 IndexedDB 持久化 |
| `docs/fusheng-permission-economy/README.md`、`desktop.png`、`mobile.png` | 专项说明和真实浏览器截图 |

模拟验证了协议和结算行为。真实模型仍需提交足以区分实际到账与总额的结构化数据。
