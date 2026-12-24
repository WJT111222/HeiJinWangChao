变量组：economy / update
普通更新：只记录本回合现场变化，首次出现的重要NPC仍可新建，不重建已有档案。
经济按已选正文结算，金额为原币整数最小单位。付款和转账账户用{currencyId,kind}，kind为cash或onlineBalance。set economy.balances[币种].账户只补未知或未建余额，已知零也是确定值。工资、遗产、赠款等实际到账用 set economy.incomes[新ID] 写 received，带 source、currencyId、account、receivedAt，amount 写本次正整数到账额，不写到账后总余额。同笔账只记一次。负 add 为实际扣款，正 add 不入账；自身账户间划转用 push economy.transfers={from,to,amount}。已有余额纠错由玩家通过变量管理调整。按成交顺序记账。

真正成交才用push economy.exchanges。1 HKD = 0.92 CNY表示每港币到账0.92元，报价带游戏时间、来源story/player/ai_estimate及依据。程序计算，AI不另写两端变动。明确手续费才填fee，注明来源或目标端、原币金额与依据。兑换与紧接购买为同一交易时，两条用相同tradeId。

工资、生活费、租金或经营收入的安排已明确建立或改变时，用 set economy.incomes[id].expected={source,amount,currencyId,account,scheduleText,expectedAt?}。原 ID 调整，set 为 null 终止。安排不入账，实际到账另用新 ID，历史保留。例中的 ID、金额和安排须替换。
<命令>
set economy.incomes[wage-plan].expected = {"source":"工资","amount":500000,"currencyId":"CNY","account":"onlineBalance","scheduleText":"每月十五日"}
</命令>

实际到账的新借款用 set economy.debts[id]={account,debt}，active 且本金等于未偿金额。push economy.debts[id].repayments 扣款并减少未偿金额，还清变 repaid。set economy.debts[id].terms 更新已确立的债务条款、扣款授权或状态，保留借款历史且不产生交易。collateralAssetIds 可含普通房产抵押；确认房贷用 mortgagePropertyIds 指定抵押清单内的房产，原房贷为 active 或 disputed 时，改挂须先解除原链接。
本金和未偿金额为null时可在.terms一次按债务币种补填（带currencyId）。新增利息、罚息、追加借款或其他金额用push economy.debts[id].increases={currencyId,amount,kind,reason,account?}，kind为interest/penalty/additional/other。利息罚息只加未偿金额，可超过本金；追加还增加本金；实际到账才填account，须同债务币种。仅在剧情明确发生变化或更正明显错误时修改。

本轮实际购入用 set economy.properties[id].purchase、economy.vehicles[id].purchase 或 economy.otherAssets[id].purchase 一次扣款登记。房产须引用真实地点，按揭先登记实际借款再按总价购房，房贷和房产互链。原有、开店、继承、受赠、奖励或玩家明确要求登记时，用对应资产表 set [id] 直接登记，填写主角 ownerRef，不动余额。同一份资产沿用原 ID，店铺经营权或设备可归其他资产。房产、车辆不再进重要物品表，商号也作为企业时双方说明对应关系，价值只计一次。

主角出售、转让、遗失、损毁或拆除资产时，当轮用 set economy.assets[id].disposition，按事实写 action 和 reason。转让必填实际接收者 to，出售可填已知买家。实际收到售价才填写 income，此笔不重复收款。其他处置不动余额，保留原 ID 和历史。名称及类型专有资料用 .details 修改。

同一资产买回、获返还或找回时，用 set economy.assets[id].reacquisition 沿用原 ID，写 reason 和当前 statusText。已售或转让可 purchased 或 returned，已遗失用 found。买回、返还的 from 须匹配当前所有者，档案无所有者时用 null。买回另填 account、price 并扣款一次。返还、找回无交易，找回不填 from。

估值按当地实际市场币种，不随付款或地点变更。估值、租金、营业额和净收益优先沿用正文或历史中的确切数字，各自区分。缺数值时按城市、地段、时代、规模、行业合理估算，在 statusText 标明估算、单位和依据。明确数字出现后，用对应资产表 set [id].valuation={currencyId,estimatedValue,statusText} 更新并保留有效说明。收益资料不改变账户。只用 TEXT_COMMAND_CATALOG 内列出的路径，未支持事项写入说明。
