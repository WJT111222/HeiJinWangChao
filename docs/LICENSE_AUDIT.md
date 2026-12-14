# 《黑金王朝》授权审计与复审清单

审计日期为 2026-12-14。首轮基线为 [a20c89ad](https://github.com/WJT111222/HeiJinWangChao/tree/a20c89adc21e50d94f0a6deb59613b32d154bce4)，增量复核至 [main @ 8bd6bc19](https://github.com/WJT111222/HeiJinWangChao/tree/8bd6bc19cfaa34fc49c57f3a499ff07bbf5fe388)，游戏版本 1.4.1。本文记录仓库和本地生产构建证据，不代替权利人授权或法律意见。见[授权协议](../LICENSE.md)和[第三方声明](../THIRD_PARTY_NOTICES.md)。

**审计结论为暂缓合并。** 保持仓库公开。新协议只能授权项目有权许可的原创部分。目前没有充分依据承诺整仓或完整网页包可由任何人原样镜像。玩家可分享官方链接。第三方自行授予的权利始终有效。

## 需要单独确认的事项

| 状态 | 范围 | 所需依据 |
| --- | --- | --- |
| 阻塞 | GPL 与限制性条款 | 请熟悉 GPL 的法律专业人士复核第四节中的实际组合及源码交付范围。若构成一个受 GPL 约束的作品，需各相关权利人提供覆盖组合、分发及下游权利的兼容授权或例外，或另行调整分发方案。不得给受 GPL 覆盖的作品附加禁改、禁商用条件。 |
| 阻塞 | 小猫之神原件与处理器 | 向 SoliUmbra 等实际权利人确认两版提取代码能否按 GPL 提供，尤其是 2.1.9-3 整份原件、菜单、加载器和改编处理器的公开托管、下载、GitHub Fork 及正式发布。区分预设文本与 GPL 代码，保留原声明。 |
| 阻塞 | 其他预设 | 浪潮 1203 有明确禁转原文，呼噜呼噜、创世回廊未查到足以覆盖原件及脚本的授权记录。分别补齐版本、授权方、适配、图片、脚本、公开仓库及正式构建的范围。已授权的旧版不自动覆盖新版。 |
| 阻塞 | 贡献、供稿及素材 | 核对历史提交身份、外部设计稿、图标、提示词审核包和脚本内嵌素材的权利链。属于他人的内容应有相应分发依据，无法确认再许可权的部分继续排除在原创授权之外。 |
| 待核实 | 世界书升级参考构建 | 核实 #406 提到的玩家构建来源、原作者与移植范围。如包含他人受保护的表达，需取得允许移植及分发的依据。 |
| 阻塞 | 广州配乐 | 请以原录音、作者或原始下载凭据消除《School Buses》与 ID3《Pumpkin Spice Depression》的冲突，确认准确的作品名、作者、许可和链接。 |
| 补证 | 其余九首音乐及网页副本 | 保留下载时的许可页面和录音对应证据。部署前复核静态资源与源码能从同一发布版本取得。 |
| 不推定 | 玩家二传 | 官方适配许可、公开仓库许可、原件二传、玩家整包再分发各有范围。未获下游许可时只能转载具备全部必要权利的原版，已由法律或第三方许可允许的使用除外。 |

## 一、原创范围与历史

- 项目自行创作并有权许可的游戏程序、交互界面、世界设定、原创提示词、文档及美术可适用自定义协议。混合文件只及于可独立授权的新增表达。第三方原作、未获授权的贡献、用户导入内容、存档与模型生成内容不因出现在仓库、截图、构建或请求夹具中而成为项目原创。
- 检查非浅克隆中基线与全部 11 个标签可达的 1,507 个提交、根目录许可文件增删史、README、包元数据、游戏声明、变更记录及从 v1.0.0-beta 至 v1.4.1 的 11 份 [Releases](https://github.com/WJT111222/HeiJinWangChao/releases) 说明。另检索公开议题与相关 PR 中的许可、二传及署名记录。未发现整仓 MIT、GPL 等通用许可，既有「永久免费」声明保留。不能据此排除未公开的约定、删除的引用和站外承诺。既有合法授权不撤销。
- GitHub contributors（含匿名记录）归并为 WJT111222 806、Wood 542、claude 147、codex 12。Git 还出现使用项目账号地址的 Wood 署名以及 Wood、Claude 的共同署名。未查到其他 GitHub 账号发起的已合并 PR，也未找到统一贡献者版权转让文件。账号、工具署名和提交数都不能证明作者身份、权属或转让。需核对 Wood 未关联记录、代提交和外部供稿，核实工具使用条款及输入来源。
- [GitHub 服务条款 D.5–D.6](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#d-user-generated-content) 保留平台内查看、Fork 等权利。向已有许可声明的仓库贡献时适用相应条款及另行协议。不能以新增协议倒推既往贡献授权。公开托管第三方内容也须有足以涵盖平台使用的权利。

增量复核了 [#406](https://github.com/WJT111222/HeiJinWangChao/pull/406) 的 9 个提交（Wood 8 个、WJT111222 1 个），合计 1,516 个可达提交。以上贡献者统计和第五节的图片计数取自首轮。新增 7 张验收截图及请求样本，未新增独立许可证、依赖或预设原件。[世界书升级记录](worldbook-upgrade/README.md)提到从玩家构建 `main-Cv5C48KA.js` 的 `jf`、`Mf` 移植逻辑，没有随包引入该构建。尚无充分证据区分其是否来自本项目旧版、外部改动或仅借鉴行为。不能据此直接认定版权归属。

## 二、提示词和代码来源

逐项统计 [sources.lock.json](../prompts/sources.lock.json) 的 115 条资源。来源标签和 SHA-256 用于追溯，无法证明权属。

| 来源 | 数量 | 边界 |
| --- | ---: | --- |
| baseline / project | 51 / 42 | 继承基线或项目登记。结合历史、嵌套来源和作者核对，仅覆盖有权许可的部分。 |
| m3-review / worldbooks-v2 | 14 / 2 | 两份审核包有文件名、指纹与适配记录，需保留交付者的授权依据。 |
| user-approved-m5-p6 / user | 2 / 1 | 开局与普通规划取自供稿，`writing/nsfw.md` 为用户适配，另有墨染江湖历史参照。 |
| reference | 3 | `writing/intimacy_boundaries.md`、`compatibility/cot_format_ack.md` 经适配，`reference/cot_legacy.txt` 仅留存参考。原作沿用 MIT。 |

已核对墨染江湖 [70df7483](https://github.com/WJT111222/MoRanJiangHu/blob/70df74835b969a049c6512a81716eaa0f5591c5a/LICENSE) 和 [74aa9272](https://github.com/WJT111222/MoRanJiangHu/blob/74aa92722b1ea1304210393679328aed07476972/LICENSE) 根许可均为 MikuLXK 的 MIT。前者记录 5 个提示词及兼容参考文件，后者包括 14 个变量协议参照文件与文生图迁移。保留对 Bacon 的贡献及支持署名。复制或实质性使用应附版权及许可全文，MIT 许可的修改、再分发和商业使用权不受新协议限制。另有 `ypq123456789/MoRanJiangHu@ed7040a3` 的 8 个技术研究参照及 M6 模型列表参考。详见 [M3](../M3-P1-DEVELOPMENT.md)、[M5](../M5-P6-DEVELOPMENT.md)、[M6](../M6-MODEL-LIST-DEVELOPMENT.md)、[变量移植](../VARIABLES-SOURCE-PORT-DEVELOPMENT.md)和[文生图审计](image-generation/审计.md)。

[兼容宿主](tavernhelper-compat/BATCH1.md)与[世界书](WORLDBOOK_COMPATIBILITY.md)记录了独立实现。已核对 TavernHelper 4.12.1 的 [PolyForm Noncommercial 1.0.0](https://github.com/N0VI028/JS-Slash-Runner/blob/c13105d6e2abd2871a4b77f0e7251869dd840a3f/LICENSE) 与 SillyTavern 1.19.0 的 [AGPLv3](https://github.com/SillyTavern/SillyTavern/blob/7e8663cd9c184a550b37238218bdd32c6efc68e9/LICENSE)。锁文件、宿主导入和构建模块列表未见直接打包这两个上游程序。兼容 API、格式及脚本内同名全局不能据此推定整个程序被移植。随预设分发的第三方脚本仍须分别核权。若发现实质复制，须另核 PolyForm 用途、通知及 AGPL 网络交互、组合与源码义务，免费本身不足以证明兼容。

## 三、四个文学系列的七个版本

核对 [系列表](../src/presets/families.ts)、各版资源、脚本、manifest、作者声明、接入 PR 及既有授权记录。保留原文，未用指纹替代作者许可。

| 版本和署名 | 随仓库或网页交付的内容 | 核查结果 |
| --- | --- | --- |
| 我即浪潮 1118 peinture · ⁺✞ʚ界徐盛重度依赖ɞ✟ | 适配正文与脚本 | [首批记录](tavernhelper-compat/BATCH1.md#资源与授权)与 [#201](https://github.com/WJT111222/HeiJinWangChao/pull/201) 确认适配正文及两份脚本二传。沿用 S喵 昆仑、小猫之神署名。 |
| 同作者 1124 anime | 适配 JSON、脚本、潮汐控制台「浪潮娘 · 港口」图 | [1124 记录](tavernhelper-compat/1124/README.md)确认改编及随仓分发，图像的其他用途保留。 |
| 同作者 1203 Éclaircissement | 原件、三份脚本与内嵌图像，运行时适配 | 三版均保留严禁无授权二改二创、二传和商业化的原文。[#326](https://github.com/WJT111222/HeiJinWangChao/pull/326) 记录原样接入，未见覆盖本版的明确例外。 |
| 小猫之神 2.1.7 · SoliUmbra | 适配文学条目、菜单与处理器 | [#284](https://github.com/WJT111222/HeiJinWangChao/pull/284) 及[恢复说明](tavernhelper-compat/meowssiah/README.md)确认公开 PR、独立体验服和正式版本中的获授权适配成果。[原声明](tavernhelper-compat/meowssiah/AUTHOR.txt)仅明示保留声明后私下免费传播。 |
| 同作者 2.1.9-3 | 原件完整可下载，适配 JSON 仍携带两份停用脚本，另编译两份处理器 | [#325](https://github.com/WJT111222/HeiJinWangChao/pull/325)、[版本说明](tavernhelper-compat/meowssiah219/README.md)和[原声明](tavernhelper-compat/meowssiah219/AUTHOR.txt)未单独证明新版原件可公开分发或提取代码可按 GPL 许可。 |
| 呼噜呼噜 v1.2.0 · 凛冬咚咚咚-MIDDLE | [原件与脚本](../src/presets/huluhulu/manifest.json)，宿主运行时适配 | [#320](https://github.com/WJT111222/HeiJinWangChao/pull/320) 记录接入，未查到明确分发与适配授权。 |
| 创世回廊 v0.86-2 · 灰鸠「低电量版」（bolt072） | [原件与脚本](../src/presets/corridor/manifest.json)，运行时替换按钮脚本并读取正则 | [#378](https://github.com/WJT111222/HeiJinWangChao/pull/378) 和 [#384](https://github.com/WJT111222/HeiJinWangChao/pull/384) 记录适配与署名，未查到明确分发与适配授权。 |

浪潮 1203、呼噜呼噜、创世回廊的文件 SHA-256 分别与其 manifest 一致。1118、1124 为适配件，原件指纹不可直接当作适配文件校验值。脚本停用、按需加载或仅在内存中替换，都不会消除已将文件提供给用户的事实。

## 四、SPreset 与实际分发边界

1. **来源**。[starowo/regex_bind 固定提交](https://github.com/starowo/starowo.github.io/tree/53bd585da14248ba10baaede7fc7ed0cebe1eeeb/regex_bind) 的 LICENSE 为 GPLv3，仓库按 GPL-3.0-only 标记。[C2 清单](../experiments/spreset/SOURCES.json)列出所用的结果归一化及请求处理片段。已比对固定版 index.js、inject.js、LICENSE 的 SHA-256 和三份 SOURCES 清单中 4、5、9 条本地文件指纹，均匹配。COPYING 与上游许可一致。2.1.9-3 原件和适配件都保留了 SPreset 加载器，去除首尾空白后与固定版 index.js 相同。加载器内有远端 inject.js 地址，不能据此断言曾经的远端内容与固定版相同。
2. **构建**。[Vite 入口](../vite.config.ts)注册三个插件。[C2](../experiments/spreset/devServer.ts)仅开发时提供实验沙箱，其 core 和原型 Worker 未出现在生产模块列表。共用的 frame.mjs 则由 [2.1.7](../experiments/meowssiah/build.mjs) 与 [2.1.9-3](../experiments/meowssiah219/build.mjs) 两个构建器读取。两插件在 generateBundle 阶段始终输出 sandbox.html 和 source/，不要求玩家选用预设。[部署配置](../wrangler.jsonc)以 dist 为网页根目录。浏览器取得脚本副本涉及分发，不能只按服务端运行分析。
3. **代码组合**。旧版在处理管线中使用工具声明和原处理逻辑片段。新版直接把 pipeline、originalOutput、originalRequest 与 worker 串成同一 Worker 源码，连同消息桥嵌入 HTML。两个 original 文件来自预设处理器，已有 GPL 标头仍需核对原作者许可。新版还原样提供整份预设 JSON。原件私下传播声明不能作为 GPL 授权证明，也不能套用到上游 GPL 代码。
4. **运行**。[客户端](../src/services/ai/client.ts)只在相应路径创建 [LiterarySession](../src/presets/spreset/literarySession.ts)。主体控制网络请求，游戏流程可在未选该预设时独立运行。处理器在仅允许脚本的不透明源 iframe 和 Blob Worker 中运行，借助独立 MessageChannel 交换 prepare、finish 数据。双方又共享专用消息结构、工具名、交付字段、上下文缓存及继续请求语义。独立地址、进程和可选加载是分析因素，专用的双向控制流和源码拼接也须计入。
5. **许可后果**。[GPLv3](../experiments/spreset/COPYING) 第 1、4–7、10、12 节涉及对应源码、修改和日期声明、整体许可、交互界面通知、无额外限制及无法同时满足义务时不得分发。独立作品聚合时，其他独立部分可单独许可。若整体构成一个 GPL 覆盖作品，自定义许可不能限制该整体的修改、收费或再分发权，仅写第三方除外也不能化解组合冲突。需核实完整源码是否应扩至宿主、接口和构建材料，并复核实际署名与日期。此处不作已兼容或整个游戏必属 GPL 的结论。

另核对了 #406 对 [2.1.9-3 世界书适配](../src/presets/meowssiah219/worldbook.ts)的修改。宿主在启用动态预算时以占位符调用原请求处理器，再针对其输出的消息结构回填并序列化内容。此处也需纳入组合与接口依赖分析。两套沙箱源码和构建器均未变动。

### 重建证据

Node 24.19.0 执行 `npm ci`、`npm run build`。从下列两个目录各自的 source/ 复制全部 .mjs 到独立空目录，在该目录执行 `node build.mjs --standalone`，与对应生产 sandbox.html 逐字节一致。[神域控制台](../src/ui/settings/meowssiah/OracleConsole.tsx)提供下载入口。源码可重建仅证明这两份沙箱可复现。

| 生产路径 | 模块数 | SHA-256 |
| --- | ---: | --- |
| `dist/literature/meowssiah/` | 4 | `2d63ba145ef921d32bba0b4af102b8d216aeb213c94f7f3cf09b847008b35b53` |
| `dist/literature/meowssiah-219/` | 6 | `464d282a5bb419f3101346a4d5f7a56cfd23805b329d1432391a8c3bc4c865f0` |

## 五、依赖、图片、字体和音乐

- [锁文件](../package-lock.json)排除根包共 185 条，含平台可选包。MIT 133、Apache-2.0 20、MPL-2.0 12、ISC 7、BSD-2-Clause 6、BSD-3-Clause 2、CC0-1.0 2、CC-BY-4.0 1、BlueOak-1.0.0 1、MIT AND Zlib 1。锁文件均有声明。MPL 对应 lightningcss 及平台包，CC BY 对应 caniuse-lite，仅见于工具链。另有 GitHub Actions 和浏览器测试工具，未作为游戏依赖发布。
- 通过 Vite 生产构建的 Rollup 兼容接口检查各输出块的 moduleIds，发现 jQuery、Lodash、React、React DOM、Scheduler、Zod、pako 七个 npm 运行包及 Vite、Rolldown 辅助代码。版本、作者和许可文本见[第三方声明](../THIRD_PARTY_NOTICES.md)。pako 的 src/zlib 部分另用 Zlib，已核对发行包 README 和源映射中的声明。直接扫描构建模块无法识别打包为字符串的脚本，因此另查预设 JSON、沙箱和原件。
- 正式静态图片包括 public/icons 的三个 PNG（[#405](https://github.com/WJT111222/HeiJinWangChao/pull/405) 记录复用首页「黑」字印章，引入提交 9fa3ab44）、1124 控制台图及 1203 数据 URI（7 个 PNG、14 个 JPEG、1 个 WebP 引用，按出现次数统计）。[城市剪影](../src/ui/home/skyline.ts)注明来自提供的 heijin-home.html，样式含内联 SVG。未发现独立打包的字体文件。预设内保留 ZeoSeven、Google Fonts、jsDelivr、图床和外部脚本等地址，不能将链接视为素材授权或证明实际联网。需核实供稿和内嵌图的来源、字体及允许用途。
- 另清点 docs 与 screenshots 的 2,141 张图、设计稿、44 个 ZIP 及仓库 759 个 gzip 文件，包含测试轨迹、日志和历史资料。测试夹具和截图仍可能呈现第三方内容，不能作为可提取素材库。上述清点不证明每张图或归档内所有片段的原始权属。
- [曲库与处理说明](background-music.md#官方曲库与许可)列有 10 首音乐的标题、艺术家、FMA 来源和 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 记录。10 个 MP3 的 SHA-256 均与成品表一致，已对照[播放器目录](../src/services/music/catalog.ts)。保留署名、来源、许可、已提供的声明及转码、响度和淡入淡出修改说明。该许可允许依条件改编及商用，不可附加限制。此次访问十个 FMA 页面均受网络代理 403 限制，未能独立确认网页许可。广州录音另有上表所列矛盾，未替换文件或自行更名。
