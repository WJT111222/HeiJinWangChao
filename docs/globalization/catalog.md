# 全球聚落目录 v1

[设计及数据源比较](README.md) · [来源和全部分片摘要](catalog-checksums.json) · [第三方许可](../../THIRD_PARTY_NOTICES.md) · [货币数据](currency.md) · [浏览器测量](performance.md)

## 固定来源与离线重建

[GeoNames](https://www.geonames.org/export/) 允许署名后复制、改编、商业及非商业再分发，数据按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用。交付物保留来源、许可和修改说明。GeoNames 直接下载站在构建环境不可用，采用可固定哈希的已发行快照。下列时间为**发行包发布日期**，上游各单条地名的采集或最后更新日未知。geonamescache 软件的 MIT 和 Unicode 数据许可也随构建发布。国内目录来源和归属沿用原项目。

准备资料时分别取得以下原始文件，名称须与清单一致。检索、建档和离线重建均不调用地理、翻译或汇率服务。

| 文件 | 版本与内容 |
| --- | --- |
| [geonames.whl](https://files.pythonhosted.org/packages/48/c2/52f1b29de8839b4b55cd2641dfd722a6a94953d74fa82514e26084a92318/geonamescache-3.0.2-py3-none-any.whl) | 2026-07-28 发行的 geonamescache 3.0.2，cities500.json、countries.json |
| [cities.tgz](https://registry.npmjs.org/cities.json/-/cities.json-1.1.67.tgz) | 2026-12-01 发行的 cities.json 1.1.67，admin1.json |
| [regions.tgz](https://registry.npmjs.org/cldr-localenames-full/-/cldr-localenames-full-49.0.0.tgz) | 2026-10 发行的 CLDR 49.0.0，zh 和 zh-Hant 的 territories.json |

在仓库根目录用 Node 24、锁文件依赖、tar 和 unzip 运行。将以上三个文件放入同一目录，用该目录代替下文的 /path/to/sources。脚本先校验三个原包的 SHA-256。仅核对现有产物时单独执行第二行。

```sh
node scripts/globalization/build-catalog.mjs /path/to/sources
node scripts/globalization/build-catalog.mjs /path/to/sources --check
```

- 逐项复算 574 个 gzip 产物、运行时入口摘要和统计清单，检查多余文件。当前两次标准输出摘要均为 `7cff3d5b2ec377529c2ff9c6529291dfcc9752b3d7b7d0b8e054f9bca39f5ac0`。数据格式版本 v1 与聚落快照版本 3.0.2 分开，来源组合以构建清单锁定。
- 升级时先在独立分支调整来源、摘要及版本，干净目录重建。比较地区、ID、遗漏和名称变化，重新审查授权与性能，按版本整体交付分片和摘要。格式变化需新路径并保留旧版所需文件。降级时回到上一组配套文件。已确认草稿、开局包和存档均按原地理快照展示，无须以新目录刷新字段。数据库单独按[存储方案](storage.md)回退。

## 质量和覆盖边界

- 主表 234,908 条。按来源地区码分离 CN 16,048、HK 325、MO 8、TW 89 条，继续由国内原目录提供入口。余下 218,438 条全部收录，覆盖 242 个国家或地区。检查转存表主键与正整数 ID 一致、ID 唯一、地区可解析、主名称有效。除国内分流外，重复、无效、无法归属各 0 条。统计从转存表开始，未推断发行包上游曾合并的记录。不同 ID 的同名聚落均保留。
- 按国家或地区的上游洲码统计，EU 100,518、NA 45,476、AS 40,043、AF 13,723、SA 12,420、OC 6,256、AN 2。AN 为 GS 和 TF，不代表收录南极大陆全部站点。没有城市记录的地区不虚设层级。
- 441 条缺少可连接的一级行政区，直接显示国家或地区。缺时区、缺坐标各 0 条。仅验证经纬范围和 IANA 标识可解析性，实际位置与历史边界未逐条核查。缺值不推断。手填可选行政区、当地名及时区，不造坐标。城市名最多 256 个 UTF-16 码元，当前最长 79。当地原名或通用名按来源显示。134,327 条有别名，33,242 条主名或别名含汉字，上游没有语言标签，汉字数不能作为中文译名覆盖率。无人工或模型补译。
- 目录含 411 个地区页（每页至多 1,000 条）、162 个前缀索引块（总计 966,318 个去重键与地点的对应项）和一个入口。总计 18,057,418 字节，最大压缩块 123,683 字节。按行政码、名称、ID 排序，缺行政区排在已知行政区之后。以非本地化字符串顺序定位首尾区间，NFKD、转小写、去拉丁音标和空白标点后检索已有别名，简繁字不作无依据的相互转换。

## 内部接口

每个选择器实例使用一个 `InternationalCatalog`，按需加载同源静态资源。入口摘要锁定索引和各地区页，每次加载先比对 SHA-256，再有界解压，缓存入口及最近读取的最多八个块。列表用 `countries`（地区和洲）、`divisions`（一级行政区）、`search`（地区、行政区、前缀、offset、limit、signal）逐层或直接查询。浏览可按分片计数直接跳页，前缀分页按索引扫描去重。结果包含 items、同序 aliases 和 hasMore。新城市查询取消前一次，各层均支持外部 AbortSignal。取消与损坏只在调用方处理，不依赖在线地名服务。当前没有国际选择按钮，测试通过模块和草稿进入。

国际档案只冻结必要的名称和地理字段，别名留在检索数据中。手动地点仅在显式调用 `confirmManualCity` 后拥有 UUID，不与同名目录项合并。开局归属通过 `openingCityScope` 从已解析身份派生，旧未知开局不强行分类。地域背景用原始 ASCII ID 的 FNV-1a 32 位无符号结果取模 2147483645 后加 1，例如 geo-gn-1850147 得 1801910292。不同 ID 可能映射到同一视觉种子，身份比较始终使用完整 ID。地理快照的时区留供后续消费，本期不改变实际游戏时钟。
