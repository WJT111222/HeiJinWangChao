# 多币种经济第二阶段

第一阶段 [#432](https://github.com/WJT111222/HeiJinWangChao/pull/432) 合并提交为 `645edd378597ea90c4742a13188259b2edf77c50`，复审的开发提交为 `c9f10b625d1b4f6bac1b52dd188bcca87b1e1cde`。第二阶段开发分支为 `feat/multi-currency-settlement`，目标为 `integration/multi-currency`。第一阶段期间主线新增 #430 的 AI 助手设计文档。开发期间主线推进至 `5134fc78`，纳入 #431 女性后宫成员妊娠及女性伴侣档案。Git 试合并发现冲突集中在提示词清单、`aiOutputs.ts` 以及系统流、纯爱、缓存和四协议的请求基线。后续集成须保留 #431 的妊娠处理与本阶段币种校验，并在组合提交上重新生成、复核请求基线。

## 命令与金额契约

| 业务 | 第一阶段输入 | 第二阶段正式输入及结算 |
| --- | --- | --- |
| 货币登记 | 仅领域函数 | `RegisterCurrency`，文本 `set economy.currencies[id]`，使用固定 ID、名称、符号和精度。同定义重复登记幂等 |
| 开局与余额 | 单独的 `cash` 与 `onlineBalance` | `InitializeOpeningState.changes.balances` 逐条携带 `{account:{currencyId,kind},amount}`，保留补填、已知零保护和预期收入。后续 `EstablishBalance` 走 `set economy.balances[id].cash/onlineBalance` |
| 支出、转账 | 单一余额路径和账户字符串 | `SpendFunds` 对应负数 `add economy.balances[id].…`。 `TransferFunds` 以两个账户引用指定同币种现金和线上账户 |
| 收入 | 旧值为人民币分 | `ReceiveIncome` 和 `SetExpectedIncome` 记录在现有明细表，`currencyId` 与账目币种匹配。实收可建立缺失账户，预期和终止只写安排 |
| 债务 | 借贷、增加、偿还、补填固定人民币 | `Borrow`、`RepayDebt`、`IncreaseDebt`、`UpdateDebtTerms` 沿用原本金和未偿规则。借还币种须匹配债务，利息与罚息加到未偿余额，追加本金按实收到账 |
| 资产 | 估值及付款均为人民币 | `PurchaseProperty`、`PurchaseVehicle`、`PurchaseOtherAsset` 的 `account` 决定货款币种，资产另带 `currencyId`。`AcquireAsset` 记原有、获赠和继承，`UpdateAssetValuation` 记录明确重估。 `DisposeAsset` 的实收明细和 `ReacquireAsset` 的付款继续分别结算，`UpdateAssetDetails` 保留原权属、地点和资料变更 |
| 物品 | 付款与参考估值均为人民币 | `PurchaseItem`、`AcquireItem`、`UpdateItem` 将参考估值 `referenceValue` 和 `referenceCurrencyId` 成对处理，单独修改参考价用 `{currencyId,minor}`。物品数量、流转、遗失及装备规则继续共用原模型 |
| 组织 | 原有人民币估值 | `CreateOrganization`、`UpdateOrganization` 中 `funds`、`assetsEstimate`、`liquidityEstimate` 各自配币种，沿用财务依据与阶段权限。变量阶段覆盖同字段时，场外金额和配套币种一并隔离 |
| 系统奖励和商店 | 系统状态的人民币标签 | `ProposeSystemTask`、`UpdateSystemTask`、`ResolveSystemTask`、`RestockSystemShop` 与手动商城采用明确币种的发货。金额发货指明账户种类，原积分价格继续独立计算。初次收币种可开户 |
| 实际兑换 | 无 | `ExchangeFunds`，对应 `push economy.exchanges`。来源账户、目标账户、本金、方向、报价时间、性质、依据和明确费用同次提交 |
| 玩家编辑 | 直接读写 V17 的人民币键 | 继续编辑唯一正式状态。余额路径及金额明细可独立纠错。登记身份和精度由登记命令定义，已有的变量编辑权限持续生效 |

各金额字段继续使用所属币种的整数最小单位。记录内复用原数值字段和已有的币种字段。账户驱动的价格与消费使用 `AccountRef` 指定币种，执行时构造带币种的 `Amount`。历史候选保留人民币账户字符串和原始命令指纹。旧版输入经历史解码器映射到同一套业务方法。新模型响应需要明确金额币种，缺项按现有分组隔离和诊断规则反馈。

## 兑换与只读服务

- 汇率为有界正十进制字符串，方向定义为 1 个来源主单位等于所报目标主单位。计算公式为 `sourceMinor × rate × 10^targetPrecision / 10^sourcePrecision`，以 BigInt 计算后对目标最小单位四舍五入。汇率整数部分和小数部分各最多 18 位。
- 报价性质按 `story`、`player`、`ai_estimate` 区分。使用有效游戏时点和来源依据，程序计算理论到账。可提供明确实际净到账供核对，遇到差额须用实际成交报价及明确费用形成一致账目。
- 费用可从来源端加扣，或从目标端毛额扣除。对应端的币种、最小单位额和依据必填。未知余额、金额溢出、账户错误、余额不足、费用不一致和净额小于一个目标最小单位均失败。来源和目标在临时账户副本上同时验证，通过后随正式回合原子提交。
- 兑换回执使用 `appliedCommands`。原始指纹保留账户、报价、费用和证据。新增可选 `exchange` 存放实际结算时点与净到账。回执作用域仍为 `turnId + commandId`，沿用回合快照、revision 和 IndexedDB 事务。兑换不新增收入明细。兑换与紧接的购买共同声明 `tradeId` 时，现有局部隔离机制将两条作为一组，组合使用同一个到账账户。
- `convertAmount`、`playerValuationEntries` 与 `valueHoldings` 只读，调用方指定目标币种和有向报价。结果逐项附原币、折合值和报价，标明缺金额或缺报价。完整与部分总额为可序列化整数文本，债务作负项。汇总默认取玩家账户、自有资产及未结债务，收入历史和组织估值不重复叠加。无汇率缓存，报价存留于实际交易回执。第三阶段可用这些接口建立折合查询入口。

## 存档和阶段边界

GameState 继续使用 V17，物理 IndexedDB 继续使用 V19。新增字段为可选的兑换回执详情、系统发货币种与指定账户。原 V17 缺省数据可直接读取。正式 V1.4.5 的 V10–V16 数据继续使用第一阶段迁移，无二次金额比例变化。旧客户端的物理 V18 写入隔离仍生效。阶段一的开发预览属于集成基础，读新版归档应使用本阶段或之后的构建。

原人民币业务的 `postCnyAmount`、`cnyAccount`、`cnyAmount`、`setCnyBalance`、`cnyModelEconomy` 及对应组织投影均已退出正常链路。现有精简状态栏的人民币只读摘要 `readCnyBalance` 留给第三阶段界面接替。存量系统商品缺币种与账户时，沿用第一阶段的系统币种和原有到账选择。任务奖励的旧金额上限按各币种最小单位独立累计，积分、物品与资产数量额度沿用旧语义。

正文只叙述，人物阶段沿用原有实体职责，货币登记与玩家结算由主角与现场阶段处理。场外仍可更新有依据的组织估值，并维持原有主角资金权限。当前模型视图版本为 16，显示已持有、已引用或当轮明确提到的币种及其精度。有限的常用内置币种在指令规则提供简表。场外命令和现场文本目录均取自现有指令定义，现场重复值结构按定义生成引用以控制篇幅。

## 离线模拟账目

| 回合 | 操作 | 逐币结果（最小单位） |
| --- | --- | --- |
| 初始至收款 | 在人民币现有账户之外收取港币、美元、澳门元、日元，单独验证历史银两首次登记 | CNY 现金 10,000、线上 20,000；HKD 现金 20,000；USD 现金 200,000；MOP 100；JPY 501 |
| 借款与置产 | HKD 线上借入 10,000；港币账户内转 2,500；利息 130、罚息 30；追加本金 1,000；部分偿还 3,000；USD 付款 5,000，物业保持 HKD 估值 | HKD 现金 20,500、线上 7,500；债务本金 11,000、未偿 8,160；USD 现金 195,000；物业 HKD 120,000,000 |
| 处置、回购和登记 | JPY 收到售价 900，USD 回购价 100；赠与及继承独立登记；买物品用港币，参考价值使用日元；企业资产和流动资金采用 USD 与 MOP | JPY 1,401；USD 194,900；HKD 现金 20,300；原物业 ID 恢复，并在明确重估后改为 HKD 110,000,000 |
| 兑换 | 100 HKD，1 HKD = 0.92 CNY，分别验证免手续费、来源费和目标费 | 无费扣 HKD 10,000，入 CNY 9,200；同一命令回执只记录一次，撤回恢复双边原数据 |

具体断言见 `src/tests/multi-currency-settlement.test.ts`、既有 Phase 1 旧库与历史回执夹具，以及 `e2e/economy-write-coverage.spec.ts`。检查结果和提交对应的 CI 链接随 PR 汇总。
