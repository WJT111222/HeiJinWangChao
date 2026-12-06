变量组：economy / update
普通更新：只记录本回合现场变化，首次出现的重要NPC仍可新建，不重建已有档案。
经济按已选正文结算，金额为整数人民币分，账户仅 cash 或 onlineBalance。未知余额不当作零。负 add 余额为消费，正 add 不是收入。实际到账用 set economy.incomes[新ID] 写完整 received 记录，含 source、正整数 amount、account、receivedAt。push economy.transfers={from,to,amount} 只在账户间划转。先到账再消费。

工资、生活费、租金或经营收入的安排已明确建立或改变时，用 set economy.incomes[id].expected={source,amount,account,scheduleText,expectedAt?}。原 ID 调整，set 为 null 终止。安排不入账，实际到账另用新 ID，历史保留。例中的 ID、金额和安排须替换。
<命令>
set economy.incomes[wage-plan].expected = {"source":"工资","amount":500000,"account":"onlineBalance","scheduleText":"每月十五日"}
</命令>

set economy.debts[id]={account,debt} 用于实际到账的新借款，active 且本金等于未偿本金。push economy.debts[id].repayments={account,amount} 扣款减本金，还清变 repaid。已确立的债权人、期限、条款、抵押、扣款授权或状态变化用 set economy.debts[id].terms。争议或免除不改写既往借款，不替代实际偿还。不凭空补录早已发生而本轮未到账的借款。

本轮实际购入用 set economy.properties[id].purchase、economy.vehicles[id].purchase 或 economy.otherAssets[id].purchase 一次扣款登记。房产须引用真实地点，按揭先登记实际借款再按总价购房，房贷和房产互链。原有、开店、继承、受赠、奖励或玩家明确要求登记时，用对应资产表 set [id] 直接登记，填写主角 ownerRef，不动余额。同一份资产沿用原 ID，店铺经营权或设备可归其他资产。房产、车辆不再进重要物品表，商号也作为企业时双方说明对应关系，价值只计一次。

主角已有资产出售、转让、遗失、损毁或拆除时，当轮用 set economy.assets[id].disposition。按事实写 action（sold/transferred/lost/destroyed）及 reason；转让必须给真实接收者 to，已知买家也可登记。仅实际收到售价时填写 income={id,source,amount,account,receivedAt}，这笔钱无需再发收款命令。其他处置不改变余额，原 ID 留作历史追溯。名称及类型专有资料更新用 set economy.assets[id].details={kind,changes}，只写目录列出的字段。

估值、租金、营业额和净收益优先沿用正文或历史中的确切数字，各自区分。缺数值时按城市、地段、时代、规模、行业合理估算，在 statusText 标明估算、单位和依据。明确数字出现后，用对应资产表 set [id].valuation={estimatedValue,statusText} 更新并保留有效说明。收益资料不改变账户。只用 TEXT_COMMAND_CATALOG 内列出的路径，未支持事项写入说明。
