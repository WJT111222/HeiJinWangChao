# 第三方来源与许可

本页与[《黑金王朝自定义源码授权协议》](LICENSE.md)一同提供。以下作品、未列明的第三方内容及另有许可的组件保留各自的版权和许可。自定义协议不限制其许可允许的修改、再分发或商业使用。仅获准随项目使用的资源不能据此推定可由他人转载。各版本证据和待确认事项见[授权审计](docs/LICENSE_AUDIT.md)。

网页构建也随附本文件、LICENSE.md 及 docs/background-music.md。下文的相对路径以[官方仓库](https://github.com/WJT111222/HeiJinWangChao)为准。SPreset 的构建源码及许可另随两套沙箱提供。

## 项目负责人已确认

- **提交身份**。WJT111222 和 Wood 均为项目负责人本人使用的开发及提交身份。Claude、Codex 是负责人使用的 AI 辅助工具，不另计为人类贡献者。其他权利人的作品仍归各自权利人。
- **文学预设授权**。项目负责人已确认当前内置的四个系列共七个版本均已获得相应作者授权，详见下列各版署名。部分授权经站外交流取得，仓库记录并不涵盖全部授权。

官方适配、随项目公开分发、单独提供原件、将代码按 GPL 发布及玩家再次分发是不同权利。各项依实际授权和适用许可确定。对项目的授权不自动转授给玩家，也不将预设改为王朝原创或赋予整包转载权。GPL 已授予的权利不受自定义协议限制。

## 墨染江湖 · 提示词、变量协议与兼容逻辑

以下 MIT 声明覆盖上游按该许可提供的部分。参见[提示词来源锁](prompts/sources.lock.json)、[上游第一处许可](https://github.com/WJT111222/MoRanJiangHu/blob/70df74835b969a049c6512a81716eaa0f5591c5a/LICENSE)、[变量及文生图来源许可](https://github.com/WJT111222/MoRanJiangHu/blob/74aa92722b1ea1304210393679328aed07476972/LICENSE)和[变量协议移植记录](VARIABLES-SOURCE-PORT-DEVELOPMENT.md)。

本阶段从 `WJT111222/MoRanJiangHu@70df74835b969a049c6512a81716eaa0f5591c5a` 的 `prompts/runtime/nsfw.ts`、`prompts/runtime/defaults.ts` 提取部分文本，并参考 `hooks/useGame/promptRuntime.ts`、`mainStoryRequest.ts` 和 `openingStoryWorkflow.ts` 的消息兼容逻辑。未复制请求发送器或武侠判定规则。具体来源、片段/适配差异见 `prompts/sources.lock.json` 和 `M3-P1-DEVELOPMENT.md`。

上游许可证原文如下：

```text
MIT License

Copyright (c) 2026 MikuLXK

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 《我即浪潮 · 1118 peinture》内置适配

- 原作品作者为 ⁺✞ʚ界徐盛重度依赖ɞ✟。
- 输出防截断相关技术来自 S喵 昆仑。
- 酒馆助手与王朝兼容的技术指导由小猫之神提供。

本仓分发已获二传许可的王朝适配正文与两份脚本。许可记录见[首批资源与授权说明](docs/tavernhelper-compat/BATCH1.md#资源与授权)。

## 《我即浪潮 · 1124 anime》内置适配

原作品署名为 ⁺✞ʚ界徐盛重度依赖ɞ✟，防截断相关技术署名为 S喵 昆仑。王朝沿用小猫之神的兼容技术指导署名。项目负责人确认 1124 的改编及随仓分发已获授权。潮汐控制台使用原件内嵌的「浪潮娘 · 港口」图；原作保留其他用途的权利。[原件指纹与逐项对照](docs/tavernhelper-compat/1124/inventory.md)

## 《我即浪潮 · 1203 Éclaircissement》

原作品作者 ⁺✞ʚ界徐盛重度依赖ɞ✟。项目负责人已确认 1203 获作者授权。保留[版本记录](src/presets/resources/peinture-1203-manifest.json)与原件内的署名、限制和感谢名单。各版原件中的禁转、禁改和禁商用声明须结合相应权利人另行授权的范围理解。

## 《我即浪潮 · 1228 sexuelle》

原作品作者 ⁺✞ʚ界徐盛重度依赖ɞ✟。本版按提供的文件名标识，原件内部名称为「我即浪潮-1214-Clarté」。[版本记录](src/presets/resources/peinture-1228-manifest.json)保留原件指纹。原件中的提示词、脚本、正则与附带素材由相应权利人保留权利。

## 呼噜呼噜和创世回廊

- [呼噜呼噜 v1.2.5](src/presets/huluhulu/manifest-125.json) · 凛冬咚咚咚-MIDDLE。
- [呼噜呼噜 v1.2.0](src/presets/huluhulu/manifest.json) · 凛冬咚咚咚-MIDDLE。
- [创世回廊 v0.91_3](src/presets/corridor/manifest-091-3.json) · 灰鸠「低电量版」（bolt072）。
- [创世回廊 v0.86-2](src/presets/corridor/manifest.json) · 灰鸠「低电量版」（bolt072）。

项目负责人已确认呼噜呼噜 v1.2.0 和创世回廊 v0.86-2 均获相应作者授权。预设原件、提示词、脚本、正则与附带素材保留相应权利人的权利。

## 酒馆助手运行库

兼容接口参考 [TavernHelper 4.12.1](https://github.com/N0VI028/JS-Slash-Runner/blob/c13105d6e2abd2871a4b77f0e7251869dd840a3f/LICENSE)（PolyForm Noncommercial 1.0.0）与 [SillyTavern 1.19.0](https://github.com/SillyTavern/SillyTavern/blob/7e8663cd9c184a550b37238218bdd32c6efc68e9/LICENSE)（AGPLv3）。[独立宿主实现记录](docs/tavernhelper-compat/BATCH1.md)与[许可分析](docs/tavernhelper-compat/ADR.md#许可与依赖)区分了接口参考、预设脚本及实际打包的运行库。

[#406 世界书升级](https://github.com/WJT111222/HeiJinWangChao/pull/406)曾参考玩家构建 `main-Cv5C48KA.js` 的 `jf` 和 `Mf`。已合并的 [#409](https://github.com/WJT111222/HeiJinWangChao/pull/409) 依据输入输出契约和回归样例独立重写了创角设定采集、条目归并与去重。保留[历史移植记录](docs/worldbook-upgrade/README.md#来源核对与替换)及[审计依据](docs/LICENSE_AUDIT.md#世界书参考构建)。未确认原参考包的独立移植许可，不主张对其中的第三方表达享有版权。

[创角世界书去重](src/services/worldbook/injection.ts)也使用下列 Lodash 4.17.23 的 `uniqBy`，沿用其 MIT 许可。

jQuery 3.7.1 与 Lodash 4.17.23 随内置助手打包。以下为发行包附带的许可与署名。

### jQuery 3.7.1

```text
Copyright OpenJS Foundation and other contributors, https://openjsf.org/

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### Lodash 4.17.23

```text
Copyright OpenJS Foundation and other contributors <https://openjsf.org/>

Based on Underscore.js, copyright Jeremy Ashkenas,
DocumentCloud and Investigative Reporters & Editors <http://underscorejs.org/>

This software consists of voluntary contributions made by many
individuals. For exact contribution history, see the revision history
available at https://github.com/lodash/lodash

The following license applies to all parts of this software except as
documented below:

====

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

====

Copyright and related rights for sample code are waived via CC0. Sample
code is defined as all source code displayed within the prose of the
documentation.

CC0: http://creativecommons.org/publicdomain/zero/1.0/

====

Files located in the node_modules and vendor directories are externally
maintained libraries used by this software which have their own
licenses; we recommend you read them, as their terms may differ from the
terms above.
```

## 正式版文生图

文生图技术源自墨染江湖 1.0.698，适用本页的 MikuLXK MIT 声明。感谢 MikuLXK 的原项目与基础架构、Bacon 的文生图贡献与技术支持。黑金王朝负责迁移适配、地点图片、人生相册和界面设计。文件与依赖对照见 [迁移审计](docs/image-generation/审计.md)。

## SPreset 本地运行时实验（C2）

SPreset 发行源码来自 SoliUmbra / starowo 的 `starowo/starowo.github.io` 仓库。
C2 在 `experiments/spreset/` 提供修改后的可编辑组件、完整 GPL 第三版许可及对应源码清单。
本地开发实验的入口、分发边界及验证记录见
[SPreset 运行时原型](docs/tavernhelper-compat/SPRESET_C2.md)。

## 小猫之神 · 神域控制台

预设及菜单作者 SoliUmbra（小猫之神），SPreset 作者 SoliUmbra / starowo。
项目负责人确认 SoliUmbra 已同意本次适配和分发，范围包括公开 GitHub PR、独立体验服及黑金王朝正式版本中的获授权适配成果。本仓库完整保留原作者声明。原件为 Meowssiah-2.1.7，内部版本 3.0-Preview-01 / 301。外链头像、字体及第三方插件不随包分发。[原件声明](docs/tavernhelper-compat/meowssiah/AUTHOR.txt) · [原件对照清单](docs/tavernhelper-compat/meowssiah/inventory.md)

固定 SPreset 提交为 `53bd585da14248ba10baaede7fc7ed0cebe1eeeb`。本地修改包括冻结的输出工具声明、兼容正文预处理及一次性执行收据。GPL-3.0-only 组件随附原许可和可编辑源码。玩家可从神域控制台的来源入口下载相同版本的 Worker、处理管线、消息桥、构建脚本与 COPYING。下载这四个 .mjs 文件到同一目录后，运行 `node build.mjs --standalone` 即可离线逐字节重建 sandbox.html。游戏工程的版本由构建 SHA 标识，仓库保留锁文件、Vite 插件和构建配置。[固定源码及指纹](experiments/meowssiah/SOURCES.json) · [GPLv3 全文](experiments/spreset/COPYING) · [构建路径](experiments/meowssiah/build.mjs)

## 城市之声

背景音乐的曲名、艺术家、原始曲目页及 CC BY 4.0 许可见[官方曲库与许可](docs/background-music.md#官方曲库与许可)。

随附的十首录音经 MP3 转码、响度调整和首尾淡入淡出。请同时保留曲库中的署名、来源、[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 链接和[处理说明](docs/background-music.md#音频处理及校验)。

广州配乐署名 Matthew C. Wright。据项目负责人提供的[作者专辑发行页《Sweater Weather》](https://matthewcwright.itch.io/sweater-weather)，整张专辑的作曲与录音均采用 CC BY 4.0。游戏现列《School Buses》，原件标签及录音时长更符合作者发行页的《Pumpkin Spice Depression》。本次未能下载作者版本作音频比对，曲名仍待核实，详见[广州配乐核对记录](docs/background-music.md#广州配乐核对记录)。

## 小猫之神 2.1.9-3 与两套生产沙箱

预设及菜单作者 SoliUmbra（小猫之神），SPreset 作者 SoliUmbra / starowo。保留 [2.1.9-3 作者原声明](docs/tavernhelper-compat/meowssiah219/AUTHOR.txt)、[来源与改动](experiments/meowssiah219/SOURCES.json)和[版本说明](docs/tavernhelper-compat/meowssiah219/README.md)。项目负责人已确认两版均获作者授权。两版预设的作者声明允许保留声明后私下免费传播。玩家公开转载原件或以其他许可再发布的权利不能从官方授权推定。

生产构建的 `literature/meowssiah/` 和 `literature/meowssiah-219/` 均含 sandbox.html 及 source/。SPreset 上游采用 [GPLv3](https://github.com/starowo/starowo.github.io/blob/53bd585da14248ba10baaede7fc7ed0cebe1eeeb/regex_bind/LICENSE)。项目将修改后的运行组件标为 GPL-3.0-only。受 GPL 约束的代码可按 GPLv3 使用、修改和再分发，不附加本项目的禁改或禁商用条件，亦不提供超出法律要求的担保。

**GPL 实际覆盖的全部内容均不受王朝自定义协议限制**，包括其覆盖的王朝代码或整个组合作品。可依 GPL 商用和收费再分发。两版共用的 [pipeline.mjs](experiments/meowssiah/pipeline.mjs) 包含上游代码。目录、文件清单和沙箱隔离不能单独界定 GPL 范围。未确认额外的 GPL 特别许可，预设处理器与宿主的组合分发仍待核实。详见[分发审计](docs/LICENSE_AUDIT.md#分发时分别核对)。

项目于 2026-11-26 至 27 日适配消息桥、处理管线和工具交付，于 2026-12-06 至 07 日为新版接入原件请求和输出处理器。神域控制台可下载相应源码、作者声明、SOURCES.json 和 COPYING。新版在旧版所列四个模块之外还需 originalRequest.mjs 和 originalOutput.mjs。在同一目录用 Node 24 运行 `node build.mjs --standalone` 可重建各自沙箱。GPL 的适用范围取决于实际组合作品，不能仅凭文件标头认定预设作者已经另行授权。

## 其他随网页构建交付的代码

### Marked 18.4.4

浮生使用 Marked 解析 Markdown。许可同步自安装包内的 `LICENSE`。

Copyright (c) 2018+, MarkedJS (https://github.com/markedjs/)
Copyright (c) 2011-2018, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

#### Markdown

Copyright © 2004, John Gruber
http://daringfireball.net/
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
* Neither the name “Markdown” nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

This software is provided by the copyright holders and contributors “as is” and any express or implied warranties, including, but not limited to, the implied warranties of merchantability and fitness for a particular purpose are disclaimed. In no event shall the copyright owner or contributors be liable for any direct, indirect, incidental, special, exemplary, or consequential damages (including, but not limited to, procurement of substitute goods or services; loss of use, data, or profits; or business interruption) however caused and on any theory of liability, whether in contract, strict liability, or tort (including negligence or otherwise) arising in any way out of the use of this software, even if advised of the possibility of such damage.

### React 19.3.1、React DOM 19.3.1 与 Scheduler 0.28.0（共用以下原文）

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Zod 4.6.7

```text
MIT License

Copyright (c) 2025 Colin McDonnell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### pako 3.0.3（src/zlib 以外的部分）

```text
(The MIT License)

Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### pako 3.0.3 的 src/zlib（Zlib 声明取自发行包源映射）

```text
// (C) 1995-2013 Jean-loup Gailly and Mark Adler
// (C) 2014-2017 Vitaly Puzrin and Andrey Tupitsin
//
// This software is provided 'as-is', without any express or implied
// warranty. In no event will the authors be held liable for any damages
// arising from the use of this software.
//
// Permission is granted to anyone to use this software for any purpose,
// including commercial applications, and to alter it and redistribute it
// freely, subject to the following restrictions:
//
// 1. The origin of this software must not be misrepresented; you must not
//   claim that you wrote the original software. If you use this software
//   in a product, an acknowledgment in the product documentation would be
//   appreciated but is not required.
// 2. Altered source versions must be plainly marked as such, and must not be
//   misrepresented as being the original software.
// 3. This notice may not be removed or altered from any source distribution.
```

### Vite 8.3.4 构建辅助代码

```text
MIT License

Copyright (c) 2019-present, VoidZero Inc. and Vite contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Rolldown 1.2.14 构建辅助代码

```text
MIT License

Copyright (c) 2024-present VoidZero Inc. & Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

end of terms and conditions

The licenses of externally maintained libraries from which parts of the Software is derived are listed [here](https://github.com/rolldown/rolldown/blob/main/THIRD-PARTY-LICENSE).
```

## Unicode CLDR 49.0.0

国际地区名称、法定币种有效期、币种中文名称与符号数据取自 [cldr-localenames-full](https://www.npmjs.com/package/cldr-localenames-full/v/49.0.0)、[cldr-core](https://www.npmjs.com/package/cldr-core/v/49.0.0) 和 [cldr-numbers-full](https://www.npmjs.com/package/cldr-numbers-full/v/49.0.0) 的数据文件，经筛选和格式转换使用。

```text
COPYRIGHT AND PERMISSION NOTICE

Copyright © 2001–2026 Unicode, Inc.

Unicode Technical Standard #35, Unicode Locale Data Markup Language
(LDML) made available in this repository is protected by copyright, and
permission must be obtained from Unicode, Inc. prior to any
reproduction, modification, or other use not permitted by the Unicode
Terms of Use <https://www.unicode.org/copyright.html>. Specifically, you
may make copies of this publication and may annotate and translate it
solely for personal or internal business purposes and not for public
distribution, provided that any such permitted copies and modifications
fully reproduce all copyright and other legal notices contained in the
original. You may not make copies of or modifications to this
publication for public distribution, or incorporate it in whole or in
part into any product or publication without the express written
permission of Unicode. Notwithstanding the foregoing, you may within
this repository provide comments and propose changes to this standard
and may make copies/forks solely for such purposes provided that you
reproduce this copyright notice and these terms of use in any such
copy/fork.

All other content in this repo is released under UNICODE LICENSE V3

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.

SPDX-License-Identifier: Unicode-3.0
```

## Dinero.js 2.0.2

币种十进制精度摘自 [Dinero.js 的 ISO 4217 定义](https://github.com/dinerojs/dinero.js/blob/v2.0.2/packages/dinero.js/src/currencies/iso4217.ts)。

```text
The MIT License (MIT)

Copyright (c) 2018-present Sarah Dayan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## GeoNames 全球聚落目录

地名数据 © [GeoNames](https://www.geonames.org/)，依 [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/) 提供。数据源为 [GeoNames 数据库](https://www.geonames.org/export/) 的 [geonamescache 3.0.2](https://pypi.org/project/geonamescache/3.0.2/) 转存版和 [cities.json 1.1.67](https://www.npmjs.com/package/cities.json/v/1.1.67) 的一级行政区映射。项目分离国内范围，选择字段、连接地区、补充 CLDR 国家或地区别名、规范化检索键、按地区和前缀分片压缩。来源、版本和修改记录见[构建说明](docs/globalization/catalog.md)。GeoNames 未为本项目背书。再分发这些数据时请保留署名、许可链接、变更说明和免责声明。

geonamescache 3.0.2 · MIT

```text
Copyright (C) 2021 by Ramiro Gómez (https://ramiro.org/)

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
