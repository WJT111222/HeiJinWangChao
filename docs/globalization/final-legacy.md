# 全球化四期 · 九项固定浏览器失败复核

三项失败涉及同一个真实布局缺陷，其中两项还沿用了快捷导航上线前的宽度公式。另六项的测试仍按旧的断流处理或阅读入口操作。下面的行号均指修复前的断言位置。

| 平台 | 用例 | 旧现象 | 归因及处置 |
| --- | --- | --- | --- |
| 桌面 | [action-recovery:50](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309768018) | 等待 `failed`，收到 `pending` | 完整区块已恢复，下一草稿待输入。另用真正的半段正文复验停止和重发 |
| 手机 | [action-recovery:50](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309767967) | 同上 | 同一份模拟响应分别核对正式回合、下一草稿及刷新 |
| 桌面 | [city-night:74](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309768018) | 输入行比阅读区宽 28px | 输入区没有预留快捷导航占用的宽度。修复 CSS，保留两边对齐误差小于 2px |
| 桌面 | [city-night:127](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309768018) | 30 秒内找不到直属 `.reader` | 阅读区已移入导航容器。定位实际滚动节点，保留贴图随输入区变化、正文滚动时不移动等断言 |
| 桌面 | [pc-reading-layout:67](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309767965) | 1440px 下预期 1052.8，实测 1024.8125 | 鼠标导航应保留 56px。补齐输入区留白，核对正文、工作流和输入区同宽 |
| 手机 | [pc-reading-layout:67](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309768062) | 1440px 下预期 1052.8，实测 1016.8125 | Pixel 7 模拟扩大视口后仍用触屏。44px 按钮需要 64px 留白，同样修复输入区 |
| 桌面 | [story-runtime:338](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309768009) | 找不到「跟随最新正文 ↓」 | 已改用「正文快捷导航 → 回到底部」。实测滚轮暂停、点击恢复及后续新帧跟随 |
| 桌面 | [story-stream-reading:158](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309768009) | 同上 | 核对阅读位置和新增正文，保留原文与思考分离、刷新和存档断言 |
| 手机 | [story-stream-reading:158](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586/job/156309768089) | 同上 | 同一滚动行为，触摸「回到底部」后再次追加正文 |

## 证据

[主线](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50590091697)、[一期](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50607416239)、[二期](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50628069098)、[三期初版](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50648064791)、[三期修订](https://github.com/WJT111222/HeiJinWangChao/actions/runs/50656587586)均记录这九项。五轮及合并基准 `e28745f0` 的五份测试、行动模拟器、阅读导航组件与定位逻辑、三份相关样式、Playwright 配置和依赖锁逐文件散列一致。其他并行超时单独报告。

### 断流和正式回合

[PR #438](https://github.com/WJT111222/HeiJinWangChao/commit/25fab9cf9749fde1c3316a0c51b900fc23a2db68) 为 OpenAI 原生正文增加了断流恢复。[原始运行时测试](../../src/tests/story-diagnostics-runtime.test.ts)区分完整正文后 EOF、读流报错、正文实际截断和玩家取消。[原始浏览器测试](../../e2e/story-stream-recovery.spec.ts)通过本地 HTTP 断开连接，独立核对正式入账、请求次数及诊断。

[行动恢复测试](../../e2e/action-recovery.spec.ts)保留原 `missing-done` 无结束信号的完整四区块输入。分别检查上一回合不变、四阶段各发一次、仅推进一分钟、正式正文和建议、修订号只增加一次、下一回合草稿的身份及状态、刷新不重发。诊断必须保留 `stream_interrupted`、`readerEof: true`、`complete: false` 和恢复成功证据。另用相同开头在正文中途 EOF，要求 `failed`、原始断点、旧选项可用、正式存档无变化、编辑不会生成、显式重发后只结算一次。没有修改运行时服务、恢复策略或重试次数。

### 快捷导航与同宽契约

[原始全屏设计](../main-screen-city-night/MAIN_SCREEN_HANDOFF.md)和[实施测量](../main-screen-city-night/IMPLEMENTATION.md)要求稿纸与输入行同宽、两侧至少留 28px、阅读区最多 1120px。[快捷导航提交](https://github.com/WJT111222/HeiJinWangChao/commit/49550a4c038800ec2cf08f045414508d5dc2b9d5)移除了旧按钮，加入包裹阅读节点的容器与常驻导航。其[独立用例](../../e2e/story-scroll-navigation.spec.ts)要求导航避开正文，触屏按钮至少 44px，并用真实 SSE 追加验证恢复跟随。

按钮宽 36px 或 44px，导航左右各 3px 内边距，右侧距容器 10px，正文和导航至少间隔 4px。故右边留白至少为鼠标 56px、触屏 64px。中栏宽度扣除 1120px 后的一半更大时，两侧继续用该值。此前输入行只扣除了基础边距，导致中等宽度下右边相差 28px 或 36px。现在[样式](../../src/ui/game/story-navigation.css)让宽屏阅读区和输入区共用按钮尺寸计算留白。900px 及以下布局及沉浸阅读保留原样。

[六视口测试](../../e2e/pc-reading-layout.spec.ts)以视口、两侧栏和指针规格独立计算宽度，正文和输入行的精确误差均须小于 0.5px。对齐、按钮可达性、操作前后存档、工作流和气泡边界断言继续执行，新增整条导航入视口、三按钮尺寸与不遮挡检查。[贴图测试](../../e2e/city-night.spec.ts)还要求导航容器与滚动节点边界完全一致。

[桌面流式测试](../../e2e/story-runtime.spec.ts)用真实滚轮回到顶部，本地模拟服务器在每次阅读操作后再释放下一帧。[双端阅读测试](../../e2e/story-stream-reading.spec.ts)用 Home 键回到顶部，分别点击与触摸按钮。两组都检查首帧滚到底部、上滚后新帧不挪动顶部、回到底部后距离末端小于 2px、再追加长帧后滚动位置继续增加并抵达新底部。

## 本机复现

Node 24.19.0、Playwright 1.64.1、Chromium 154.0.8037.57，Desktop Chrome 和 Pixel 7 模拟。仅访问本地服务或模拟响应。沿用项目原始时限、两个 worker、零重试。工作区证据目录为 `international-final/legacy`。其中 `legacy-ci.csv` 逐项列出五轮 CI，`hashes.csv` 可复核历史文件，`summary.csv` 列出本地用例与首次失败位置。

在冻结的 `e28745f0` 上，原九项本机首轮 0 通过、9 失败、0 跳过。只有桌面贴图层级、桌面 PC 阅读宽度和桌面旧跟随按钮三项到达 CI 所报位置。其余六项先在等待首页或游戏界面时失败。跟踪显示，这六项各自等待的最后一秒仍有 46 至 140 个 `/src/` GET 开始，而其余三项在对应窗口为零。期间另有单进程测试和离线采集，不能直接据此分配耗时责任。原日志、跟踪及逐项计数保存在 `before/`。独立执行原有 `story-diagnostics-runtime.test.ts`，62 项全部通过。
