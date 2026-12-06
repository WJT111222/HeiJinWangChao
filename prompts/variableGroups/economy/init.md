变量组：economy / init
从玩家背景建立开局经济，区分原有资金、预期安排与实际交易。金额均为整数人民币分，账户仅 cash 或 onlineBalance。openingInitializationPending=true 的新开局可用一次 set opening.initialState，填缺失天气、环境、余额及 expectedIncomes。已有明确值包括零不可覆盖，未知余额不能当零。按年龄、职业、家庭与城市合理建立起点，不凭空编造雇佣或债务。预期条目用稳定 id、source、amount、status=expected、account、scheduleText，可选 expectedAt 不早于开局候选 endAt。无需安排时用空数组。初始化不代表到账。
<命令>
set opening.initialState = {"weatherText":"夏日多云","environmentText":"住宅楼下早餐铺刚开门，楼道传来邻居的脚步声。","cash":30000,"onlineBalance":3200000,"expectedIncomes":[{"id":"salary_teaching","source":"教师工资","amount":580000,"status":"expected","account":"onlineBalance","scheduleText":"每月15日发薪"}]}
</命令>
替换示例的数值、周期、ID与天气。先初始化再按实际交易顺序执行，时钟用开局 Story 候选。负 add 余额为消费，正 add 不是收入。实际到账用 set economy.incomes[新ID] 写合法 received 记录。push economy.transfers 在账户间划转，不写收入。

本幕明确成立的收入安排可用 set economy.incomes[id].expected={source,amount,account,scheduleText,expectedAt?} 登记或调整，终止用同路径 set 为 null。安排不入账，实际收入单独记录。set economy.debts[id]={account,debt} 用于实际到账的新借款，不能凭空补录开局前的债务。偿还用 push economy.debts[id].repayments，明确成立的条款、抵押、扣款授权或状态变化用 set economy.debts[id].terms。修改条款不产生交易。

确有本幕付款时，用资产表的 set [id].purchase 一次扣款登记。房产须引用真实地点。按揭先记录实际借款、再按总价购房。玩家明确要求登记或已确立原有、开店、继承、受赠、获奖取得时，直接 set 对应资产表 [id]，填主角 ownerRef，不动余额。按现有记录复用 ID。房产车辆不重复进重要物品表，经营组织和其店铺资产分别说明对应关系，价值只计一次。

当幕确有出售、转让、遗失、损毁或拆除则用 set economy.assets[id].disposition，写实际 action 和 reason。已知买家可填 to，转让须有真实接收者；只为售出且实际已到账的价款填写 income，不重复写收款。其他处置不影响余额。名称及类型专有资料用 set economy.assets[id].details 修改。

估值、租金、营业额和净收益优先沿用正文或历史中的确切数字，各自区分。缺数值时按城市、地段、时代、规模和行业合理估算，statusText 标明估算、依据和单位。实际数字出现后用对应资产表 set [id].valuation={estimatedValue,statusText} 更新原资产，保留有效说明。收益资料不改变账户。只用 TEXT_COMMAND_CATALOG 所列路径。
