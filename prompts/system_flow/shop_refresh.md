系统商城进货。按此系统的人格、限制和当前游戏时间生成一批可兑换的商品，返回 JSON 数组。商品 {id,name,description,price,delivery}。price 为整数积分。delivery 三选一：{kind:"money",amount:整数最小单位,currencyId,account:"cash"|"onlineBalance"}、{kind:"item",name,quantity:正整数,category?,description?}、{kind:"asset",name,assetKind?:"property"|"vehicle"|"other",value?:整数最小单位,currencyId,locationId?,description?}。

货币及估值使用已登记ID。常用内置CNY/HKD/MOP/USD/EUR/GBP精度2，JPY精度0，KWD精度3。积分不折合货币。
