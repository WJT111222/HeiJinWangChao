# 验收执行记录

最终代码为 [4ca835c2304a5acbd9f71772ed9cf9ae60a7e6b8](https://github.com/WJT111222/HeiJinWangChao/commit/4ca835c2304a5acbd9f71772ed9cf9ae60a7e6b8)。同一用例会进入专项、全量及 PR 关卡，以下次数不可相加为独立覆盖量。

## 基础检查与专项

本地 Node 24.19.0，锁文件安装，Playwright 1.64.1。浏览器 CDN 在本地环境不可下载，桌面和 Pixel 7 使用系统 Chromium 154，`CHROMIUM_PATH=/usr/bin/chromium`。GitHub Ubuntu 24.04 使用仓库工作流安装指定浏览器。iPhone 13 使用 WebKit 设备模拟。全部 UI 测试使用真实页面和本地存储。生成场景使用受控响应，未连接玩家渠道。

| 命令或入口 | 运行结果 |
| --- | --- |
| [npm run check](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196826385) | 365 个测试文件，7,986/7,986，Vitest 210.27 秒。文件名、ESLint、组织提示词同步、预算、命令目录、TypeScript、生产构建均完成，Vite 1.42 秒。 |
| `npm run lint`、`npm run typecheck`、`git diff --check origin/integration/pure-love...HEAD` | 本地复核通过。ESLint 使用零警告要求，TypeScript 无诊断。 |
| `npm run prompts:check`、`npm run prompts:budget` | 本地提示词专项 6 文件 140/140，预算 78 条，26 条阶段长度差异提醒。最终 CI 重跑预算。详见[预算与余量](requests.md#预算与余量)。 |
| 真实序列化与压力 | 最终代码副本 101/101。实际请求数、按协议逐字节比较、辅助探针和重放方法见[出站专项](requests.md)及[辅助入口](auxiliary.md)。 |
| 跨版本、背包与共同纪念物 | [跨版本脚本与出售用例](upgrade.md)在最终副本 2 文件 9/9，12.71 秒。 |
| 存档与日记事务 | 本地 15 文件 441/441，32.89 秒，具体入口见下。 |
| [生产库 Chromium](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021791314/job/154196861023) | 日志检出完整代码 SHA。32/32，30.5 秒。首次打开及历史升级五轮另 20/20，15.7 秒。 |
| [生产库 WebKit](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021791314/job/154196861669) | 日志检出完整代码 SHA。32/32，50.7 秒。五轮另 20/20，25.6 秒。 |
| `node scripts/measure-partner-archive.mjs` | 先在 5174 启动开发服务器，两个独立浏览器环境均通过。对照见[长档操作实测](README.md#真实页面操作耗时)。 |
| [旧 27 项独立回归](historical.md) | 27/27，另有三轮 15/15，汇总前逐项查阅基准和修订记录。 |

本地存档与日记事务命令如下。

```bash
node_modules/.bin/vitest run src/tests/{city-night,people-and-location-writes,unreadable-saves,saveRepository,turn-commit,save-backup,save-backup-upgrade,turn-undo,undo-summary-recovery,memory-schedule,memory-summary-v2,storage-history,diary-storage,diary-variable-save,diary-workflow}.test.ts --maxWorkers=1
```

## 早期失败与环境因素

- [首次修复提交的检查](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50019361996/job/154188598291)因 `partnerSuggestions.ts` 首次数组赋值在读取前被完全覆盖而中断。删除无用初始化后通过。期间另复现关系回滚、历史活动与只读草稿导航问题，补修并新增测试。按仓库并发约定，先取消该提交未完的八个分片，再启动最终轮。旧分片没有计入最终成绩。
- 同一早期提交的 [WebKit 界面](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50019367880) 已完成 70/70，[升级专项](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50019373576) 两端各 32 加 20。另在[未改动集成基准](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50016096109)完成相同升级对照。
- 本地并行复现时，发生过主页模块加载、标签页切换、第二次读档和保存提示超时，另有一次开发服务器热更新重置设置页。首次将千回合压力测量与常规浏览器用例放在一起试跑时四项原型均超时。压力测量改为单独执行并按操作计时，原有千篇目录测试仍在原套件。普通存档的连续两轮、冒险模式无效建议、跨标签观察和写作页关闭四项双端串行 8/8。保留每项原断言和原超时。各次原始失败的定位分别见[历史回归](historical.md)、[阶段记录](stages.md)、[变量入口](variables.md)、[日记](diary.md)和[长档](README.md#真实页面操作耗时)。
- Vite 对将来的原生配置加载方式、静态与动态同时导入提示词清单、压缩后大于 500 kB 的分块有提醒。未为本次验收修改分包规则。工作流依赖还给出 Node 弃用提醒。

## 双端和浏览器运行入口

- 终端启动 Vite 后，本地按下列命令单 worker 串行执行。生成器仍走应用的统一客户端，网络边界提供模拟响应。独立回归另按[跨库复核](variables.md#最终代码双端导出导入和下一回合)连续操作两个空白浏览器上下文，共 6/6。
- [iPhone 13 WebKit](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021786186/job/154196840834) 上执行 `npx playwright test -c playwright.interface.config.ts --workers=1 --retries=0`，70/70，8.6 分钟，含伴侣资料、创角、日记、变量表单、登记表与路径修订。没有扩大到所有 Chromium 用例。

```bash
export CHROMIUM_PATH=/usr/bin/chromium
node_modules/.bin/playwright test e2e/pure-love-*.spec.ts e2e/partner-variable-*.spec.ts --workers=1 --retries=0 --reporter=list
npm run test:e2e:core -- --workers=1 --reporter=list
node_modules/.bin/playwright test e2e/save-list-read-recovery.spec.ts e2e/unreadable-saves.spec.ts e2e/v10-save-reset.spec.ts e2e/save-backup-upgrade.spec.ts --workers=1 --retries=0 --reporter=list
```

## 完整八分片

[手动工作流 50021780998](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998) 在独立修复分支上以 `e2e=true`、全项目、未筛选 specs 执行。每组使用 `npm run test:e2e -- --shard=N/8`，2 个 worker，0 重试。八份日志均含上面的完整提交 SHA。以下取自每组 Playwright 的 Running 行及最后的测试计数。工作流自带 `continue-on-error`，汇总时没有以作业状态代替计数。

| 组与原日志 | 枚举 | 通过 | 跳过 | 失败 | Playwright 用时 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [1/8](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196827036) | 377 | 373 | 4 | 0 | 32.8 分 |
| [2/8](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196826949) | 377 | 255 | 122 | 0 | 19.3 分 |
| [3/8](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196827010) | 377 | 376 | 1 | 0 | 32.6 分 |
| [4/8](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196827037) | 377 | 375 | 2 | 0 | 27.8 分 |
| [5/8](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196826914) | 376 | 310 | 66 | 0 | 20.7 分 |
| [6/8](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196826916) | 376 | 348 | 28 | 0 | 18.8 分 |
| [7/8](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196826934) | 376 | 363 | 13 | 0 | 20.7 分 |
| [8/8](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50021780998/job/154196826880) | 376 | 305 | 71 | 0 | 20.7 分 |
| 合计 | 3,012 | 2,705 | 307 | 0 | 各组并发 |

没有 flaky、interrupted 或 did not run 计数。逐组通过加跳过等于枚举数。跳过项与[源码条件及分片枚举](skip-matrix.md)逐组相符。294 项由端别过滤，另 13 个实例需要外部像素基准开关。11 个历史像素对照场景双端均未跑。报告中的真实截图不代表完成了像素级基准对照。

## 核心关卡及本地复核

| 场景 | 结果 |
| --- | --- |
| 纯爱桌面和手机专项 | 各 44 项，合计 88/88，12.6 分钟。无跳过、无重试。 |
| 本地复用经历热更新的 Vite，完整 @core | 98 个实例，92 通过、6 失败，16.1 分钟。失败各发生在两端的 `meowssiah.spec.ts:47`、`meowssiah219-request.spec.ts:3` 和 `player-instructions.spec.ts:46`。 |
| 全新独立副本与新 Vite，三个场景双端 | 只把独立副本的开发端口和回环来源从 5174 换到 5291。相同应用代码与原始断言，单 worker、零重试，6/6，1.2 分钟。 |
| 原端口、全新服务器的分片核对 | 98 个核心实例也在上面的全量枚举中，六个相关实例均执行，所在组无失败。单独的 PR 双端核心关卡会在提交审查时自动运行，结果、PR 头 SHA 和作业链接随 PR 正文记录。 |

**本地六项定位。** 检查了六份 Playwright trace 的网络记录。应用从 `client.ts` 引用带热更新查询参数的 `inspection.ts?t=1797498264790`，测试用原始路径动态导入同一文件。浏览器分别实例化了两份请求检查对象。对同一页面直接比较两次导入的 `requestInspections`，旧服务上不相等，全新服务上相等。三处症状分别是取不到首项统计、工具往返已返回而检查记录数为零、已从实际请求读到长期指令却在检查记录中读到空值。没有改变产品记录逻辑或放宽任何断言。若本地长期复用开发服务器，检查类用例仍可能受模块热更新影响，复核时可使用干净启动的服务器。

## 存档恢复浏览器专项

同一提交的四个 spec 共 46 个双端实例，包含 V3 和 V14 旧连接关闭、升级被阻塞、导入原档保护、存档列表失效、删除确认、不可读记录和旧版重置。未加入重试。

| 本地环境 | 通过 | 跳过 | 失败 | 耗时 |
| --- | ---: | ---: | ---: | ---: |
| 原热更新服务器 | 35 | 7 | 4 | 6.0 分钟 |
| 全新独立服务器 | 39 | 7 | 0 | 5.7 分钟 |

两轮的 7 个跳过都来自 `unreadable-saves.spec.ts` 原有的手机端排除条件。首轮失败为 `save-list-read-recovery.spec.ts:122` 和 `:223` 各两端。用例需要在列表查询时安装临时钩子，制造迟到成功与新失败的竞态。四份 trace 均显示 `saveRepository.ts` 与 `saveRepository.ts?t=1797499805185` 分别载入。实测应用与用例拿到的构造函数不相等，无法观察到预期的拦截操作。独立服务器上两个引用相等，重跑整个四文件集合通过，原测试文件没有改动。八分片第 3、7 组也执行了这些用例。

以上本地故障均保留在随附证据包的 `日志/` 中。两次复测使用不同服务器及全新的浏览器上下文。重复执行的数字不能抵消原始失败。
