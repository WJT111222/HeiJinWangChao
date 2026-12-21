# 全球化第一阶段 · 地理基础

> 本文保留第一阶段基线。V1.5.0 的国际创角、世界书、时区和助手联动见[游玩指南](../../README.md#选择开局和世界书)和[联合验收](../releases/v1.5.0-integration.md)。

从干净工作树核实远端 main 为 `a4ab99fa33a904587c5493ea39c051164453a56e`，以同一提交建立 integration/globalization 和 feat/globalization-phase-1-geography。版本 1.4.5。阶段一只提供内部选择、持久化与显示能力。正式国际创角、版本化世界书、时区结算分别保留到对应阶段。智能助手在独立 integration/ai-assistant，组合验收时须重建知识检索清单并复核城市、货币、世界书、时区和故障说明。

## 基线与接线

| 路径 | 已核实的行为与本期契约 |
| --- | --- |
| src/domain/cities/catalog.ts、openingCity.ts | 八城按 code 映回原身份。国内 cn- 六位号段含台湾县市 9 前缀与港澳，取原行政区名称及种子。国际目录使用 geo-gn- 加 GeoNames ID，手填采用 geo-local- 加确认时生成的 UUID。同名与重命名都以 ID 为准。 |
| src/ui/creation/model.ts、openingPacks.ts | 自选原先只认国内目录，初始化地点父级固定 china。扩展 customCity 联合，国内仍查本地代码，国际按快照和独立国家地区根建档。介绍继续限 400 个 Unicode 字符。国际地名及行政名称各最多 256 个 UTF-16 单位，区域行容纳两者和分隔符。别名留在索引。 |
| src/domain/economy/money.ts、src/ui/creation/model.ts | 既有精度及 registerCurrency 冲突检查原样使用。国际开局按已知游戏日期和地区提示，待定、冲突或无明确信息留空，余额初始为空。显式指定的账户和原币资产使用原有命令，不写汇率。 |
| src/ui/creation/CityChoice.tsx、src/ui/home/cityVisual.ts、skyline.ts、src/ui/game/CityNight.tsx、MobileCity.tsx | 桌面剪影与移动纹样共用数字种子，原预览单独强转区划。新国际 ID 用 FNV-1a 32 位 ASCII 整数映射至 1…2147483645（v1），在预览、首页、存档与游戏一致。官方资源和自选暖铜色沿用。 |
| src/services/storage/saveRepository.ts、src/domain/state.ts | V17 自选快照增加严格国际分支，保存来源、版本、国家地区、可选行政区、坐标、IANA 标识及开局币种建议。按既有旧客户端隔离实践推进物理库 19 → 20，避免旧写入器把新记录判损。详见[读写与回退](storage.md)。 |
| src/prompts/sharedContext.ts、src/domain/openingCity.ts | 既有投影剔除开局 profile，只给精简身份与可选介绍。目录及别名、坐标等不在模型输入展开。当前位置跟随地点树与主角引用，开局身份固定。见[世界书、地点与时钟矩阵](compatibility.md)。 |

## 数据选择与性能预算

以发行包内的完整城市表为可复现边界。GeoNames 官方地理数据允许按 CC BY 4.0 再分发与改编，须署名、链接许可、标注修改并保留许可告知。数据权利独立于项目源码授权。授权证据见 [GeoNames](https://www.geonames.org/about.html)、[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)、[GeoNames 数据说明及许可](https://www.npmjs.com/package/i18n-cities/v/1.3.0) 及 cities.json 发行包 LICENSE。

| 调研源 | 比较及取舍 |
| --- | --- |
| [geonamescache 3.0.2](https://pypi.org/project/geonamescache/3.0.2/) · 2026-07-28 | 使用 wheel 的 cities500 和 countries。原城市 JSON 79,527,431 字节、234,908 行。含稳定 ID、经纬度、时区、一级行政码及未标语种的原别名。采用发行包覆盖最广的一档，保留其全部有效聚落，不做二次人口筛选。上游本身有规模及行政席位收录口径，仍可能缺小聚落。软件 MIT。 |
| [cities.json 1.1.67](https://www.npmjs.com/package/cities.json/v/1.1.67) · 2026-12-01 | GeoNames CC BY 4.0。城市主表采用千人或行政席位口径，展示名与坐标较精简。本期只取 3,865 条 admin1 码名映射，按国家码与行政码精确连接。不同快照未命中则缺省该层。 |
| [i18n-cities 1.3.0](https://www.npmjs.com/package/i18n-cities/v/1.3.0) · 2026-12-04 | 代码 MIT，地名数据 CC BY 4.0，千人与万人两档，有七种西欧语言包，缺中文包。采用上列更广快照的原始别名。 |
| [country-state-city 3.2.1](https://www.npmjs.com/package/country-state-city/v/3.2.1) · 2023-09-18 | 包声明 GPL-3.0，未选用。该层级式来源无法直接作为本期 GeoNames 稳定 ID 和多语种别名的替代。 |
| [Unicode CLDR 49.0.0](https://www.npmjs.com/package/cldr-localenames-full/v/49.0.0) | Unicode-3.0，提供简繁中文国家与地区名，行政区和城市仅用有据可查的名称。时区使用上述 GeoNames 记录，不运行经纬度推算。货币数据独立按地区和游戏日期查询。 |

构建前预算为首页及普通国内流程额外请求 0 次，静态目录总量低于 32 MiB，单个压缩分片低于 512 KiB，首次搜索 20 条的本机冷查询目标 2 秒内，受限移动浏览器测试目标 4 秒内、JS 堆增量低于 64 MiB。按地区分片，另建规范化前缀索引；只读取命中分片，页面查询允许显式取消和过期隔离。HTTP、截断、缓存版本或摘要异常仅由目录调用方处理。升级需锁定新来源版本与校验和、比较覆盖及缺项，整体替换对应版本分片，保留档案快照。第四阶段在现有城市页消费查询接口并提供来源署名。

## 复验索引

- [目录构建、来源链接、覆盖和查询 API](catalog.md)，[逐国数量和分片 SHA-256](catalog-checksums.json)
- [开局币种的来源、历史日期和精度边界](currency.md)
- [桌面与受限移动浏览器的请求量、性能及故障试验](performance.md)
- [存档与主库升级，以及旧环境恢复](storage.md)
- [原版世界书、历史时间、移动与独立助手分支影响](compatibility.md)

国际创角未设正式入口。用下列命令运行内部地理回归，默认零重试。视觉专项在浏览器内写入合成草稿，以独立数据库结算五个模拟回合后，用真实文件导入、选择与刷新核对名称和背景。设置 `GEO_VISUAL_EVIDENCE=1` 可在 Playwright 各用例输出目录保留首轮截图。受限移动端另按性能报告的配置执行。

```sh
npx vitest run src/tests/global-geography-catalog.test.ts src/tests/global-geography-storage.test.ts src/tests/globalization-currency.test.ts
GEO_VISUAL_EVIDENCE=1 npx playwright test e2e/geography-visual.spec.ts --repeat-each=5
npx playwright test e2e/geography-catalog.spec.ts --repeat-each=5
```
