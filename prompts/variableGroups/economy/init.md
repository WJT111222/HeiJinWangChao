变量组：economy / init
开局经济按玩家年龄、职业、家庭和城市设定，不虚构雇佣或债务。玩家明确的资产和币种优先。未指定时参考 OPENING_CITY.currencySuggestion 或按正式起点当地日期匹配 currencyWindows（from、to 含首尾，缺 to 表示无截止），按 precision 写金额并明确 currencyId。无可靠依据不猜币种，示例不作默认。金额为原币整数最小单位。付款和转账账户用{currencyId,kind}，kind为cash或onlineBalance。openingInitializationPending=true 时可用一次 set opening.initialState 补天气、环境、余额和 expectedIncomes，已有值（含零）不覆盖，未知余额不当零。expectedAt 不早于候选 endAt，无安排用空数组，初始化不入账。
<命令>
set opening.initialState = {"balances":[{"account":{"currencyId":"CNY","kind":"cash"},"amount":30000}],"expectedIncomes":[]}
</命令>
按本局事实替换示例。先初始化，再按候选时钟与实际交易顺序执行。set economy.balances[币种].账户只补未知或未建余额。已有余额（含零）可按实际交易增加或扣减，需要纠错时由玩家通过变量管理调整。遗产、薪资、赠款等实收用 set economy.incomes[新ID] 写 received，amount 为本笔到账额。负 add 扣款，账户互转用 push economy.transfers。同笔账只记一次。

本幕已成立的收入安排用 set economy.incomes[id].expected 登记、调整，终止设 null。借款仅限实际到账，用 set economy.debts[id]，偿还用 push economy.debts[id].repayments。用 .terms 更新已确立的条款，不产生交易。collateralAssetIds 列全部抵押，明确房贷用 mortgagePropertyIds 指定其中的房产；改挂前先解除 active 或 disputed 的原链接。
本金和未偿金额为null时可在.terms一次按债务币种补填（带currencyId）。新增利息、罚息、追加借款或其他金额用push economy.debts[id].increases={currencyId,amount,kind,reason,account?}，kind为interest/penalty/additional/other。利息罚息只加未偿金额，可超过本金；追加还增加本金；实际到账才填account，须同债务币种。仅在剧情明确发生变化或更正明显错误时修改。

确有付款用对应资产表 set [id].purchase 一次扣款登记。房产引用真实地点，按揭先登记借款再按总价购房。玩家明确要求登记或已确立原有、开店、继承、受赠、获奖取得，用对应表 set [id]、写主角 ownerRef，不动余额。房产车辆不再写重要物品，经营组织和店铺互相注明，价值计一次。

出售、转让、遗失、损毁或拆除用 set economy.assets[id].disposition。转让须有接收者，出售可填已知买家和实际到账的 income，避免重复收款。名称及专有资料用 .details。

买回、获返还或找回原资产用 set economy.assets[id].reacquisition，沿用原 ID。sold/transferred 可 purchased 或 returned，lost 用 found。写 reason 和当前 statusText。买回、返还的 from 须匹配当前所有者，档案无所有者时用 null；买回另填 account、price 并扣款一次。返还、找回无交易，找回不填 from。

估值按当地实际市场币种，不随付款或地点变更。估值、租金、营业额、净收益分开，优先用正文或历史确数。按城市、地段、时代、规模和行业估算缺失值，statusText 标明估算、单位和依据；得知确数用对应表 set [id].valuation 更新，保留有效说明。收益资料不入账。路径和字段按目录。
