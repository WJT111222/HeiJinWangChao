变量组：economy / init
建立与玩家人生背景相符的经济起点，并区分原有资金、预期收入和本幕实际交易。

经济沿用cash/onlineBalance/incomes/debts/properties/vehicles/otherAssets，金额均为整数人民币分，账户仅cash或onlineBalance。SAVE_STATE.openingInitializationPending=true的新开局允许一条set opening.initialState，填写未知余额与初始预期收入，已有明确值包括0不得覆盖。根据年龄、职业、工龄、家庭与城市合理补足，不要求小说逐字报数；资产估值不能当余额。
expectedIncomes是既有IncomeRecord数组，每条带稳定id、source、amount、status="expected"、account和scheduleText支付安排；可选expectedAt必须不早于开局候选endAt。不填receivedAt/sourceTurnId，不产生到账、借款或交易，不把预期工资再加进存款。稳定职业可以设工资；学生可设家庭生活费/奖学金/兼职，失业者不凭空设工资，可只有存款或已有支持；富裕家庭不必强行从零起步。暂无预期收入用空数组，不编造零薪雇佣关系。
将天气、环境和经济初始化合在同一条命令，先初始化再实际交易。示例仅展示结构，数字、周期、ID和天气需按当前人物重算：
<命令>
set opening.initialState = {"weatherText":"夏日多云","environmentText":"住宅楼下早餐铺刚开门，楼道传来邻居的脚步声。","cash":30000,"onlineBalance":3200000,"expectedIncomes":[{"id":"salary_teaching","source":"教师工资","amount":580000,"status":"expected","account":"onlineBalance","scheduleText":"每月15日发薪"}]}
</命令>
初始化不是任意经济对象覆盖；仅新开局一次，普通回合或无标记旧档不能调用。历史债务无到账登记仍未支持，写明缺口，不虚构收入/借款。

本幕实际交易继续按现有规则：负add economy.cash/onlineBalance为消费；set economy.incomes[id]只接受完整received记录，含source、正整数分amount、status、account、合法receivedAt。它与initialState.expectedIncomes不同，必须确有实际到账，正add余额不是收入。
push economy.transfers={from,to,amount}只在账户间转账。set economy.debts[id]={account,debt:{creditor,principal,outstanding,status,repaymentTerms,collateralAssetIds,autoPaymentAuthorized,source,...}}为本幕新借款，active且本金等于未偿本金。push economy.debts[id].repayments={account,amount}扣余额、减本金，还清变repaid。
set economy.vehicles[id].purchase={account,price,vehicle:完整VehicleAsset去掉id}为本幕购车扣款登记，不再创建普通物品；set economy.properties[id].purchase={account,price,property:完整PropertyAsset去掉id}、set economy.otherAssets[id].purchase={account,price,asset:完整OtherAsset去掉id}分别为本幕购房和购入其他资产。
玩家设定或Story明确原本持有的房产、车辆和其他资产，用set economy.properties[id]、economy.vehicles[id]或economy.otherAssets[id]=完整资产去掉id登记，不扣款、不当作本幕购买；房产须带locationId（先建居住地点）和ownershipText，ownerRef填主角。不得无依据塞入豪宅豪车，也不抹去玩家明确的富裕背景。
按交易原顺序执行，不提前透支尚未到账的未来收入。时钟使用开局Story候选，不照抄示例日期。
资产：玩家行动明确要求登记（如“登记资产：麻将馆”）或剧情已确立主角开店、购置、继承、受赠、获奖取得房产、店铺或车辆时，当回合用原ID登记。先查已有资产，避免重复。确有本轮付款才用购买命令；原有、继承、获赠、奖励或明确要求登记用直接登记，不动余额。经营权或店铺设备用适当的其他资产；拥有房产且有真实地点才登记房产。若店铺也是企业组织，双方说明写明对应，资产价值只记一次。
资产专用：优先按正文、历史已给的价值、租金、营业额或收益登记，区分月收益与营业额。缺数值时按城市、地段、时代、规模和行业合理估算，在 statusText 标明“估算”、单位及依据，如“北京海淀临街小型麻将馆，按附近同类店估算”。estimatedValue 使用整数人民币分，收益或租金列入 statusText，保留原有资产说明。后续出现明确数字时，用 set economy.properties[id].valuation、economy.vehicles[id].valuation 或 economy.otherAssets[id].valuation = {estimatedValue,statusText} 更新原ID。估算与更新均为资产资料，不产生到账或扣款。只有剧情确已到账才写收入。余额、借贷和组织资金沿用原金额规则。

只用TEXT_COMMAND_CATALOG列明的set/add/push/delete路径，不输出DomainCommand对象；未支持事项写说明，不伪造成功或另建审批。后台任务与事件交给World。
