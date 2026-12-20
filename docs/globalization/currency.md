# 国际开局币种建议

## 接入边界

创角通过 `internationalCurrencySuggestion(countryCode, gameDate?, currencies?)` 按地区码和已知游戏日期查表。日期支持 `YYYY-MM-DD` 或符合 `GameTimeSchema` 的时刻，后者使用其原文表示的日历日。待定时钟、非法日期、无匹配、多币同时流通、精度不支持都返回空。查询不读取设备日期，不换算到 UTC，也不推断时区。

国际建档将建议定义保存到 `openingCityProfile.geography.currencySuggestion`，复用 `registerCurrency` 登记。当币种属于原内置集合时沿用原有精度、符号及名称。国际账户初始为空。仅在开局初始化待完成时，`openingCityContext` 可提示未指定币种的当地金额使用建议值。明确的账户、资产币种及金额通过原命令结算。无建议时不会添加 CNY 或 USD 余额，旧人民币字段的语义保持原样。

新索引没有扩充全局内置币种，也没有迁移旧档账本。提供已有登记表时，若同 ID 的名称、精度或符号不符，建议留空。已存档建议与账本冲突也不注入开局提示。读档、导入、撤回和后续游戏始终以原登记表为准，不用目录重算金额、精度、报价、资产或回执。国内开局继续使用既有 CNY、HKD、MOP 和 TWD 路径。没有新增联网请求、汇率服务或自动换汇。

## 来源及取舍

| 数据 | 发布及许可 | 字段和用途 |
| --- | --- | --- |
| [CLDR Core 49.0.0](https://registry.npmjs.org/cldr-core/-/cldr-core-49.0.0.tgz) | 2026-10-22 UTC，Unicode-3.0 | `supplemental/currencyData.json` 中按地区给出的货币代码、起止日期。排除法偿标志为 `false` 的行和原国内范围 CN、HK、MO、TW。按[上游时间区间说明](https://github.com/unicode-org/cldr/blob/release-49/common/supplemental/supplementalData.xml)包含首尾两天。 |
| [CLDR Numbers Full 49.0.0](https://registry.npmjs.org/cldr-numbers-full/-/cldr-numbers-full-49.0.0.tgz) | 2026-10-22 UTC，Unicode-3.0 | `main/zh/currencies.json` 中的中文展示名称和符号。无符号则直接显示币种代码。 |
| [Dinero.js 2.0.2](https://raw.githubusercontent.com/dinerojs/dinero.js/v2.0.2/packages/dinero.js/src/currencies/iso4217.ts) | 2026-03-13 UTC，[MIT](https://github.com/dinerojs/dinero.js/blob/v2.0.2/LICENSE) | 提取十进制币种代码与指数。CLDR 的本地化显示位数可能不同于记账精度，例如 IQD 采用三位最小单位。 |

仅筛选、转换并分发上述数据文件中的必要字段。Unicode 数据许可和 MIT 均允许保留版权及许可声明后修改和再分发，全文随 [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) 提供。没有复制 Unicode 标准正文。

另比较了 [currency-codes 2.2.0](https://www.npmjs.com/package/currency-codes/v/2.2.0)（2024-10-23，MIT，数据截至 2024-06-25，缺少 XCG）及 [fresh-currency-codes 1.1.1](https://www.npmjs.com/package/fresh-currency-codes/v/1.1.1)（2026-09-24，MIT，直接从 SIX XML 自动同步，未核实上游数据再分发授权）。均未纳入产物。

## 覆盖与边界

- 索引含 259 个地区码（包含已停用代码）、462 个有效区间、149 个有十进制定义的币种。以游戏日期 2026-12-20 为样本，索引中 242 个地区码有唯一建议。与本期[城市目录](./catalog-checksums.json)按地区码交叉核对，实际覆盖 **233 / 242** 个目录地区、**216,593 / 218,438** 个聚落。
- 该日 BT、HT、LS、NA、PA、PS、ZW 同时存在多个法偿币种，MG 和 MR 的 MGA、MRU 使用五进制辅币，均无单一可用建议。不同日期的覆盖会随区间变化。无十进制定义的旧币仍参与重叠判断，例如德国马克与欧元并行期间不会只因马克缺失而推荐欧元。
- 这是按地区建立的离线参考资料。来源对部分历史过渡期仅给出近似日期，没有城市级例外或逐年的精度演变。无法推断国家边界变化、地方实际偏好或未来政策。玩家明确设定始终优先。

## 离线重建与验证

将上表的三个源文件分别保存为 `cldr-core-49.0.0.tgz`、`cldr-numbers-full-49.0.0.tgz`、`dinero-iso4217.ts`。在仓库根目录执行以下命令。脚本只使用 Python 3.11 标准库，读取前比对三个文件的 SHA-256，不执行上游脚本。

```sh
python3 scripts/globalization/build-currency.py "$SOURCE_DIR" --check
python3 scripts/globalization/build-currency.py "$SOURCE_DIR"
node_modules/.bin/vitest run src/tests/globalization-currency.test.ts src/tests/multi-currency-settlement.test.ts src/tests/city-expansion.test.ts
```

`--check` 只比较现有产物，去掉该选项才写入索引。当前 `src/domain/cities/currencyData.json` 共 32,630 字节，单独 gzip -9 压缩约 7,026 字节，SHA-256 为 `6567e59618e22099d137a9dcc6e3a13ff5bf8b92b8e74e93e7d709c9cd682b1f`。按地区码直接查该地区的日期范围，无需读取城市分片。

升级时核实来源许可和发布时间，更新脚本内的版本、摘要和解析检查，复核区间重叠、币种精度、覆盖差异与国内隔离，再运行重建和回归。新索引只给新开局提供建议。玩家手选和最终确认界面留到第四阶段。
