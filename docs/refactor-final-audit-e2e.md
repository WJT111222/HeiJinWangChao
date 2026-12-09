# 第一轮收官审计 · 浏览器首次失败与跳过证据

固定提交 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`。此处的首跑记录取自桌面、手机各四个分片的实际日志。每条失败按「用例 × 端」保留，表中行号链接到用例入口，断言位置见实际栏。用例最终归因、稳定性及玩家影响见逐组说明。总体对账和验收结论见 [收官报告](refactor-final-audit.md)。

## 首次失败逐项记录

| 端别 | 失败用例 | 预期 | 实际 | 归因条目 | 作业与产物 |
| --- | --- | --- | --- | --- | --- |
| 桌面 | [e2e/automatic-settlement.spec.ts:332](../e2e/automatic-settlement.spec.ts#L332) · 源三标签截断保留正文；明确恢复后四操作自动结算并完整显示原文 | 原文缺命令闭标签，运行日志应显示「解析三个标签区块」。 | 第 337 行实际为错误 0 条，页面四阶段已结算；残缺外壳里的最后一条 set 与值完整。 | P2 Variables 恢复夹具 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387323) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16238831496) |
| 桌面 | [e2e/beta-neutral-copy.spec.ts:28](../e2e/beta-neutral-copy.spec.ts#L28) · 中性须知第四章与云端公告：保留六章、完整隐私提醒、正式版更新及备份提醒 | 公告首条含「更新前先导出备份重要存档」。 | 实际为「建议更新前到存档馆导出备份重要存档」，断于第 47 行。 | P3 公告文案 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387323) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16238831496) |
| 桌面 | [e2e/memory-summary-safety.spec.ts:102](../e2e/memory-summary-safety.spec.ts#L102) · 真实请求失败、关闭提示、继续及刷新 http | 模拟时钟前进后后台摘要队列更新游标。 | 轮询结束仍为 `{"cursor":1,"npcCursor":""}`，第 134 行。 | P2 自动记忆游标 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387698) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16237861835) |
| 桌面 | [e2e/npc-v2-foundation.spec.ts:43](../e2e/npc-v2-foundation.spec.ts#L43) · V6旧档不可读且原样保留；V11档上旧RetireNpc拒绝，刷新不删档案 | V6 标为不可读，提示「仅支持 V10、V11 存档」。 | 仍为不可读，实际「当前版本仅支持 V10 至 V14 存档，原始数据已保留」，第 69 行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387612) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16239487946) |
| 桌面 | [e2e/opening-time.spec.ts:121](../e2e/opening-time.spec.ts#L121) · Variables 非法日期不能保存或启动 World；刷新零请求，主动恢复复用正文完成开局 | Variables 恢复并结算后，主角与开局前对象完全相等。 | 唯一差异为生日补写 year=1985，第 139 行。坏日期拒绝、刷新零发、恢复序列和正式结算均先通过。 | P3 开局生日断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387612) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16239487946) |
| 桌面 | [e2e/peinture-settings.spec.ts:389](../e2e/peinture-settings.spec.ts#L389) · 原生模式、文学预设和关闭状态在双端保存后互斥 | 开启文学预设后，相应禁用提示可见。 | 全弹窗同文案匹配两个 p，折叠原生卡和展开预设卡各一。原生禁用与未勾选均先通过，第 405 行。 | P3 文学预设提示定位 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387612) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16239487946) |
| 桌面 | [e2e/v10-save-reset.spec.ts:5](../e2e/v10-save-reset.spec.ts#L5) · V6旧档重置：列表拒绝、下载原文保留、旧备份不能覆盖当前存档，五仓库不变 | 旧档拒绝，当前档 `version: 11`。 | 拒绝码及标志均符合；`version: 14`，断于第 72 行。后续五仓库与零 POST 未执行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387716) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16237599412) |
| 桌面 | [e2e/v10-save-reset.spec.ts:5](../e2e/v10-save-reset.spec.ts#L5) · V7旧档重置：列表拒绝、下载原文保留、旧备份不能覆盖当前存档，五仓库不变 | 旧档拒绝，当前档 `version: 11`。 | 拒绝码及标志均符合；`version: 14`，断于第 72 行。后续五仓库与零 POST 未执行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387716) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16237599412) |
| 桌面 | [e2e/v10-save-reset.spec.ts:5](../e2e/v10-save-reset.spec.ts#L5) · V8旧档重置：列表拒绝、下载原文保留、旧备份不能覆盖当前存档，五仓库不变 | 旧档拒绝，当前档 `version: 11`。 | 拒绝码及标志均符合；`version: 14`，断于第 72 行。后续五仓库与零 POST 未执行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387716) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16237599412) |
| 桌面 | [e2e/v10-save-reset.spec.ts:5](../e2e/v10-save-reset.spec.ts#L5) · V9旧档重置：列表拒绝、下载原文保留、旧备份不能覆盖当前存档，五仓库不变 | 旧档拒绝，当前档 `version: 11`。 | 拒绝码及标志均符合；`version: 14`，断于第 72 行。后续五仓库与零 POST 未执行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/job/147961387716) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203468253/artifacts/16237599412) |
| 手机 | [e2e/beta-neutral-copy.spec.ts:28](../e2e/beta-neutral-copy.spec.ts#L28) · 中性须知第四章与云端公告：保留六章、完整隐私提醒、正式版更新及备份提醒 | 公告首条含「更新前先导出备份重要存档」。 | 实际为「建议更新前到存档馆导出备份重要存档」，断于第 47 行。 | P3 公告文案 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407773) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238826026) |
| 手机 | [e2e/mobile-archives.spec.ts:32](../e2e/mobile-archives.spec.ts#L32) · 地图逐层下钻、多根、路径搜索与定位到我，人物和事件跨档案 | 点击唯一地点搜索结果，并检查所选地点。 | 地点和删除按钮一并匹配，严格模式退出。第 36 行。 | P3 地图搜索 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407845) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238541141) |
| 手机 | [e2e/mobile-archives.spec.ts:137](../e2e/mobile-archives.spec.ts#L137) · 原生内层手势、遮罩、Esc 与 settings 跨尺寸编辑保留 | 返回 390×844，设置正文宽度满足 `scrollWidth <= clientWidth + 1`。 | 值保留，外层断言通过。正文宽度结果为 false，`e2e/helpers/mobileArchives.ts:31`。 | P2 手机设置宽度 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407845) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238541141) |
| 手机 | [e2e/mobile-archives.spec.ts:163](../e2e/mobile-archives.spec.ts#L163) · 地图跨档案新目标覆盖旧层级：保留普通重开、搜索、定位与只读 | 点击唯一地点搜索结果，并检查所选地点。 | 地点和删除按钮一并匹配，严格模式退出。第 175 行。 | P3 地图搜索 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407845) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238541141) |
| 手机 | [e2e/npc-v2-foundation.spec.ts:43](../e2e/npc-v2-foundation.spec.ts#L43) · V6旧档不可读且原样保留；V11档上旧RetireNpc拒绝，刷新不删档案 | V6 标为不可读，提示「仅支持 V10、V11 存档」。 | 仍为不可读，实际「当前版本仅支持 V10 至 V14 存档，原始数据已保留」，第 69 行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407833) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238906613) |
| 手机 | [e2e/peinture-settings.spec.ts:389](../e2e/peinture-settings.spec.ts#L389) · 原生模式、文学预设和关闭状态在双端保存后互斥 | 开启文学预设后，相应禁用提示可见。 | 全弹窗同文案匹配两个 p，折叠原生卡和展开预设卡各一。原生禁用与未勾选均先通过，第 405 行。 | P3 文学预设提示定位 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407833) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238906613) |
| 手机 | [e2e/archive-final.spec.ts:31](../e2e/archive-final.spec.ts#L31) · 地图正式层级、当前位置、四入口同步与五尺寸，NPC/事件关联、缓存和只读性 | 唯一搜索结果按钮包含「海外地点档案」。 | 地点按钮与删除按钮同时匹配，严格模式退出。第 38 行。 | P3 地图搜索 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407874) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238031019) |
| 手机 | [e2e/v10-save-reset.spec.ts:5](../e2e/v10-save-reset.spec.ts#L5) · V6旧档重置：列表拒绝、下载原文保留、旧备份不能覆盖当前存档，五仓库不变 | 旧档拒绝，当前档 `version: 11`。 | 拒绝码及标志均符合；`version: 14`，断于第 72 行。后续五仓库与零 POST 未执行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407874) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238031019) |
| 手机 | [e2e/v10-save-reset.spec.ts:5](../e2e/v10-save-reset.spec.ts#L5) · V7旧档重置：列表拒绝、下载原文保留、旧备份不能覆盖当前存档，五仓库不变 | 旧档拒绝，当前档 `version: 11`。 | 拒绝码及标志均符合；`version: 14`，断于第 72 行。后续五仓库与零 POST 未执行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407874) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238031019) |
| 手机 | [e2e/v10-save-reset.spec.ts:5](../e2e/v10-save-reset.spec.ts#L5) · V8旧档重置：列表拒绝、下载原文保留、旧备份不能覆盖当前存档，五仓库不变 | 旧档拒绝，当前档 `version: 11`。 | 拒绝码及标志均符合；`version: 14`，断于第 72 行。后续五仓库与零 POST 未执行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407874) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238031019) |
| 手机 | [e2e/v10-save-reset.spec.ts:5](../e2e/v10-save-reset.spec.ts#L5) · V9旧档重置：列表拒绝、下载原文保留、旧备份不能覆盖当前存档，五仓库不变 | 旧档拒绝，当前档 `version: 11`。 | 拒绝码及标志均符合；`version: 14`，断于第 72 行。后续五仓库与零 POST 未执行。 | P3 旧备份版本断言 | [首跑作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/job/147961407874) · [trace／页面快照](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48203473671/artifacts/16238031019) |

### 归因核对

**旧备份版本断言 · P3，产品已变更。** `e2e/v10-save-reset.spec.ts:72` 的固定 V11 预期自 #320（`cbca3be0`）升为 V12 起过时，#322（`f0382dbc`）升为 V13，#324（`a70e2bbd`）升为 V14。同一断言对象中，旧档解析均为 `UNSUPPORTED_VERSION`，比较和导入均拒绝。此前的原文导出检查已执行，随后旧提示与五仓库一致性、零 POST 断言没有执行。现有记录支持过时期望，未观察到错误导入。建议在独立 PR 同步当前档版本和提示文字，保留旧文件拒绝、整库及请求断言。 [旧档测试](../e2e/v10-save-reset.spec.ts#L5) · [当前存档版本](../src/domain/state.ts) · [#320](https://github.com/WJT111222/HeiJinWangChao/pull/320) · [#322](https://github.com/WJT111222/HeiJinWangChao/pull/322) · [#324](https://github.com/WJT111222/HeiJinWangChao/pull/324)

**公告文案 · P3，产品已变更。** 12 月 8 日和本轮已有同一手机断言失败。公告在 #328 的 `d496eb19` 改为去存档馆导出备份，并说明自动升级 V14、无需重开，真实页面仍提供明确的导出提醒。建议按当前发布记录核对备份语义与正确入口。 [公告断言](../e2e/beta-neutral-copy.spec.ts#L47) · [产品改动](https://github.com/WJT111222/HeiJinWangChao/commit/d496eb19)

**地图搜索 · P3，定位条件与当前界面冲突。** #350 合并位置删除按钮，手机列表内正确的地点行与「删除地点」的无障碍名称都被旧宽泛正则匹配。在本轮首跑的页面快照可见目标条目及其海外父级，按钮无障碍名称重复命中导致 Playwright 严格模式失败，其后操作未执行。该断言不能证明地图搜索或数据删除出错。独立调整测试时，保留对唯一地点条目、父级位置及只读性的断言。 [现有选择器](../e2e/archive-final.spec.ts#L37) · [移动地点行及删除入口](../src/ui/panels/MapPanel.tsx#L69) · [#350](https://github.com/WJT111222/HeiJinWangChao/pull/350)

**自动记忆游标 · P2，需区分用例时序和实际调度。** 测试已看到正式回合推进及后续正文请求，调用浏览器模拟时钟 `fastForward(61000)` 后轮询不到游标写入。生产调度、队列和失败路径涉及跨异步延迟，可能推迟自动总结，首轮证据尚无法判断是否出现。#352 定向 Chromium 在 `4c1aedcc` 的同用例实测通过，记录 `mode:http`、`code:server`、`turnAfterPlay:46`、`modelCalls:1`。活动定位的测试、调度、队列、客户端和诊断文件从该检出到本轮 SHA 无差分。保留本轮首次失败，建议同 SHA 确定测试等待条件和批次写入发生时间，再判断产品影响。 [时钟与轮询](../e2e/memory-summary-safety.spec.ts#L125) · [调度](../src/ui/game/useMemoryMaintenance.ts#L96) · [批次队列](../src/workflows/memorySummaryQueue.ts#L70) · [#352 定向实跑](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48192994165/job/147926871433)

**手机设置宽度 · P2，已实测布局断言失败，原因待定位。** 在手机项目完成物品子层触摸和退出、编辑渠道名、从 901×900 反复改变尺寸并退出未保存确认后，390×844 的设置对话框仍可见、编辑值保留，外层宽度通过，模态正文的 `scrollWidth <= clientWidth + 1` 为 false。移动档案的正文设置 `overflow-x:clip`，若可见输入或按钮被截断，会影响窄屏编辑；本轮只有宽度布尔值，当前证据无法识别溢出的节点、像素差及是否发生可见裁切。建议独立复跑并采集正文及其后代边界，与测试布局和历史版本对照。 [手势与尺寸路径](../e2e/mobile-archives.spec.ts#L137) · [宽度断言](../e2e/helpers/mobileArchives.ts#L29) · [移动正文样式](../src/ui/mobile-archives.css#L19)

**文学预设互斥提示 · P3，过时选择器。** #329（`62c7b951`）之后，折叠原生卡的 `aria-hidden` 区域和展开文学卡都含同一提示。12 月 8 日历史运行两端已有同一严格模式失败。本轮失败前，原生选项已经验证禁用且未勾选；保存和刷新后置断言未执行。建议定位展开卡内提示，再保留互斥、持久化和包装器调用保护。 [断言](../e2e/peinture-settings.spec.ts#L405) · [原生卡](../src/ui/settings/TavernAssistant.tsx#L91) · [文学卡](../src/ui/settings/TavernAssistant.tsx#L124) · [#329](https://github.com/WJT111222/HeiJinWangChao/pull/329) · [历史手机失败](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48002181284/job/147259714863)

旧档的另一个文案用例 `npc-v2-foundation.spec.ts:69` 已确认 V6 状态为不可读，实际提示 V10 至 V14 且保留原始数据，后续旧 `RetireNpc` 拒绝与刷新检查未执行。12 月 8 日也记录了同样的手机断言。建议独立同步文案并保留命令及存档保护断言。 [测试](../e2e/npc-v2-foundation.spec.ts#L69) · [迁移错误](../src/services/storage/migrations.ts#L97) · [#324](https://github.com/WJT111222/HeiJinWangChao/pull/324)

**Variables 恢复夹具 · P2，失败路径覆盖退化。** #335 的外壳恢复允许命令末尾缺闭标签，前提是末条命令语义完整。旧夹具恰为合法的 `set`、路径和字符串值，仅缺 `</命令>`，因此页面正常结算，运行日志为零错误。同形断言已见于 12 月 8 日定时运行。测试在旧失败提示即中止，随后的正文保留、正式档不变、主动恢复及请求计数没有执行。建议另立测试治理，用真正不完整的值维持原失败路径的断言，并保留完整命令边界恢复的正向覆盖。 [失败夹具与后续断言](../e2e/automatic-settlement.spec.ts#L332) · [命令完整性判断](../src/services/validation/candidateEnvelopeRecovery.ts#L22) · [边界恢复](../src/services/validation/candidateEnvelopeRecovery.ts#L63) · [#335](https://github.com/WJT111222/HeiJinWangChao/pull/335) · [既有相同失败](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48002181284/job/147259714920)

**开局生日断言 · P3，过时期望。** `opening-time.spec.ts:139` 仍将结算后的整个主角与没有出生年份的开局前对象严格相等比较。差分仅增加 `birthDate.year: 1985`，符合 #324 使用开局时间和角色年龄补齐年份的变更。坏日期拒绝、刷新零发、恢复顺序、世界时间和正式结算先通过。建议另在该测试精确断言生日年份及其余字段不变，保留请求与结算段。 [断言](../e2e/opening-time.spec.ts#L121) · [出生年补齐](../src/domain/birthdays.ts#L49) · [#324](https://github.com/WJT111222/HeiJinWangChao/pull/324)

### 同一提交的定向复跑

另用现有四分片工作流，对 `e2e/memory-summary-safety.spec.ts:102` 和 `e2e/mobile-archives.spec.ts:137` 的原设定复跑。仍检出 `70bae25d13ce60efec0bb50e11fb95c033a79fe4`，枚举 8 项，实际 **7 通过、0 失败、1 跳过、0 未执行**。跳过的是桌面端手机档案专用用例。桌面 `http` 游标和手机宽度的同一身份均在复跑通过，说明两条首次失败当前无法稳定复现。后续可分别采集调度时间与溢出节点样本。本轮全量统计保留两条失败。 [复跑](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48207096937) · [桌面 Memory 作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48207096937/job/147973638173) · [手机档案作业](https://github.com/WJT111222/HeiJinWangChao/actions/runs/48207096937/job/147973638026)

### 全量 E2E 预期跳过静态映射

以各分片 `--list` 的项目、路径、行列号和完整标题为键，对照同一提交的 `test.skip` 及其调用助手。默认环境映射到 306 个「用例 × 端」的预期跳过，去除端别重复后为 295 个具体用例。表中的条件来自源文件，运行数量另以 Playwright 分片实测统计。

| 原因 | 桌面 | 手机 | 合计 |
| --- | ---: | ---: | ---: |
| 端别条件。桌面跳过手机专用入口，手机跳过电脑专用工作台、压力布局及操作 | 125 | 168 | 293 |
| `E2E_PIXEL_COMPARE` 在默认工作流未启用。像素对照要求另行启动改动前后的参考服务 | 2 | 11 | 13 |
| 合计 | 127 | 179 | 306 |

条件详情见用例所在文件。端别通常由 `isMobile` 或 `info.project.name` 判定。备份界面通过 `desktopOnly` 和 `mobileOnly` 助手应用相同限制。连续游玩仅跳过满足移动端且标题未命中三个通用场景关键字的用例。手机专项文件先应用项目限制，在手机端再判断像素对照开关。桌面端对这些文件按项目限制计数，避免一条用例重复归因。 [端别项目](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/playwright.config.ts#L13-L18) · [备份界面助手](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L65-L66) · [连续游玩筛选](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/continuous-turns.spec.ts#L14) · [像素对照示例](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/day-readability.spec.ts#L182)

核心关卡的 78 个「用例 × 端」（桌面 39、手机 39）均与全量枚举逐项匹配。它们和本静态名单的交集为 0。

<details>
<summary>按文件的预期跳过计数和源代码条件</summary>

| 文件 | 桌面 | 手机 | 适用条件位置 |
| --- | ---: | ---: | --- |
| `e2e/action-option-stacking.spec.ts` | 0 | 1 | 端别 [45](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-option-stacking.spec.ts#L45) |
| `e2e/action-workflow.spec.ts` | 0 | 20 | 端别 [12](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L12) |
| `e2e/archive-final.spec.ts` | 0 | 1 | 端别 [112](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-final.spec.ts#L112) |
| `e2e/archive-step2.spec.ts` | 0 | 1 | 端别 [85](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-step2.spec.ts#L85) |
| `e2e/archive-step3.spec.ts` | 0 | 2 | 端别 [64](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-step3.spec.ts#L64)、[79](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-step3.spec.ts#L79) |
| `e2e/archive-step4.spec.ts` | 0 | 1 | 端别 [105](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-step4.spec.ts#L105) |
| `e2e/automatic-settlement.spec.ts` | 0 | 4 | 端别 [149](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/automatic-settlement.spec.ts#L149)、[179](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/automatic-settlement.spec.ts#L179)、[333](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/automatic-settlement.spec.ts#L333)、[351](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/automatic-settlement.spec.ts#L351) |
| `e2e/backup-ui.spec.ts` | 1 | 3 | 端别 [71](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L71)、[101](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L101)、[148](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L148)、[186](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L186) |
| `e2e/city-expansion.spec.ts` | 0 | 1 | 端别 [153](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-expansion.spec.ts#L153) |
| `e2e/city-night-followups.spec.ts` | 1 | 3 | 端别 [80](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night-followups.spec.ts#L80)、[115](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night-followups.spec.ts#L115)、[139](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night-followups.spec.ts#L139)、[160](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night-followups.spec.ts#L160) |
| `e2e/city-night.spec.ts` | 0 | 11 | 端别 [37](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L37)、[75](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L75)、[91](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L91)、[108](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L108)、[126](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L126)、[142](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L142)、[156](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L156)、[178](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L178) |
| `e2e/completion-chime.spec.ts` | 0 | 2 | 端别 [156](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/completion-chime.spec.ts#L156)、[168](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/completion-chime.spec.ts#L168) |
| `e2e/continuous-turns.spec.ts` | 0 | 3 | 端别 [14](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/continuous-turns.spec.ts#L14) |
| `e2e/day-readability.spec.ts` | 2 | 2 | 像素 [182](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/day-readability.spec.ts#L182)、[216](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/day-readability.spec.ts#L216) |
| `e2e/desktop-cabinet.spec.ts` | 0 | 1 | 端别 [38](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/desktop-cabinet.spec.ts#L38) |
| `e2e/event-lifecycle.spec.ts` | 0 | 7 | 端别 [8](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/event-lifecycle.spec.ts#L8) |
| `e2e/home-cover.spec.ts` | 0 | 3 | 端别 [4](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/home-cover.spec.ts#L4) |
| `e2e/home-viewport.spec.ts` | 0 | 3 | 端别 [4](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/home-viewport.spec.ts#L4) |
| `e2e/inventory-v2.spec.ts` | 0 | 2 | 端别 [5](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/inventory-v2.spec.ts#L5) |
| `e2e/memory-maintenance.spec.ts` | 0 | 7 | 端别 [12](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory-maintenance.spec.ts#L12) |
| `e2e/memory.spec.ts` | 0 | 4 | 端别 [9](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory.spec.ts#L9) |
| `e2e/mobile-archives.spec.ts` | 23 | 2 | 端别 [9](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L9) · 像素 [69](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L69) |
| `e2e/mobile-batch2.spec.ts` | 20 | 2 | 端别 [10](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L10) · 像素 [105](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L105) |
| `e2e/mobile-batch4-review.spec.ts` | 2 | 0 | 端别 [4](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4-review.spec.ts#L4) |
| `e2e/mobile-batch4.spec.ts` | 16 | 0 | 端别 [6](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L6) |
| `e2e/mobile-home.spec.ts` | 20 | 0 | 端别 [8](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L8) |
| `e2e/mobile-info-sheets.spec.ts` | 5 | 1 | 端别 [5](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-info-sheets.spec.ts#L5) · 像素 [140](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-info-sheets.spec.ts#L140) |
| `e2e/mobile-main-batch1.spec.ts` | 19 | 2 | 端别 [6](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L6) · 像素 [91](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L91) |
| `e2e/mobile-select-sheet.spec.ts` | 2 | 0 | 端别 [9](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-select-sheet.spec.ts#L9)、[47](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-select-sheet.spec.ts#L47) |
| `e2e/mobile-turn-changes.spec.ts` | 14 | 2 | 端别 [6](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L6) · 像素 [43](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L43) |
| `e2e/npc-memory.spec.ts` | 0 | 5 | 端别 [11](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/npc-memory.spec.ts#L11) |
| `e2e/opening-time.spec.ts` | 0 | 11 | 端别 [11](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L11) |
| `e2e/pr120-integration.spec.ts` | 1 | 0 | 端别 [82](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/pr120-integration.spec.ts#L82) |
| `e2e/remote-announcement.spec.ts` | 0 | 2 | 端别 [4](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/remote-announcement.spec.ts#L4) |
| `e2e/story-runtime.spec.ts` | 0 | 11 | 端别 [10](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L10) |
| `e2e/time-preflight.spec.ts` | 0 | 9 | 端别 [13](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L13) |
| `e2e/turn-coordinator.spec.ts` | 0 | 13 | 端别 [7](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L7) |
| `e2e/unreadable-saves.spec.ts` | 0 | 7 | 端别 [8](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/unreadable-saves.spec.ts#L8) |
| `e2e/variable-runtime.spec.ts` | 0 | 10 | 端别 [7](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L7) |
| `e2e/workflow-banner-scroll.spec.ts` | 0 | 1 | 端别 [26](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-banner-scroll.spec.ts#L26) |
| `e2e/workflow-feedback.spec.ts` | 1 | 6 | 端别 [202](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L202)、[221](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L221)、[267](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L267)、[291](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L291)、[313](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L313)、[327](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L327) |
| `e2e/world-handoff.spec.ts` | 0 | 7 | 端别 [8](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-handoff.spec.ts#L8) |
| `e2e/world-runtime.spec.ts` | 0 | 5 | 端别 [6](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-runtime.spec.ts#L6) |
| `e2e/world-sidebar-dock.spec.ts` | 0 | 1 | 端别 [8](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-sidebar-dock.spec.ts#L8) |

</details>

<details>
<summary>295 个具体用例身份（用 306 个端别条目计数）</summary>

**`e2e/action-option-stacking.spec.ts`**

- 44:1 电脑端数字快捷键同样叠加 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-option-stacking.spec.ts#L44)

**`e2e/action-workflow.spec.ts`**

- 94:1 一次创角确认自动执行开局四阶段，StrictMode和重复点击不重复请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L94)
- 110:1 缺少AI配置零请求，设置后不自动补发，只在明确开始时运行 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L110)
- 128:1 发送行动只结算一次并自动串联下一轮，刷新及再次读档不补发 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L128)
- 143:3 variables失败保留上游，仅明确恢复缺少阶段，折叠无额外请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L143)
- 143:3 world失败保留上游，仅明确恢复缺少阶段，折叠无额外请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L143)
- 160:3 自动开局HTTP 401停止、不无限重试，刷新不重新授权 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L160)
- 160:3 自动开局HTTP 403停止、不无限重试，刷新不重新授权 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L160)
- 160:3 自动开局HTTP 429停止、不无限重试，刷新不重新授权 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L160)
- 170:1 取消中的迟到响应不启动下游，刷新保留待生成草稿且明确恢复 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L170)
- 190:1 快速离开并重读同一存档或新标签不能延续开局收费授权 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L190)
- 204:1 关闭主角与现场时，人物与实体和场外与网络按独立开关结算开局 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L204)
- 217:1 正文摘要不合法时不保存、不运行下游、不结算 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L217)
- 224:1 开局组件加载前刷新销毁授权，未生成草稿保留且仅主动开始才请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L224)
- 237:3 开局network不隐式重试，刷新不重发，草稿和正式状态安全 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L237)
- 237:3 开局timeout不隐式重试，刷新不重发，草稿和正式状态安全 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L237)
- 265:3 关闭阶段时variables：按启用阶段结算，重新启用后继续完整流程 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L265)
- 265:3 关闭阶段时world：按启用阶段结算，重新启用后继续完整流程 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L265)
- 296:1 单行状态跟随四个实际请求，展开收起不重发且自动结算后等待行动 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L296)
- 328:1 最新阶段失败覆盖旧变量错误，状态栏准确指出World失败 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L328)
- 341:1 下一条行动绑定冲突显示发送失败，不误报等待行动且不请求模型 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/action-workflow.spec.ts#L341)

**`e2e/archive-final.spec.ts`**

- 111:1 地图大量地点与异常长名称分段可达；展开选择恢复与原文不丢失 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-final.spec.ts#L111)

**`e2e/archive-step2.spec.ts`**

- 84:2 长组织名/概况/状态、49组织与大量任务事件历史：独立滚动和分页不丢字段 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-step2.spec.ts#L84)

**`e2e/archive-step3.spec.ts`**

- 63:1 大量物品收入资产债务分页、独立滚动，原集合顺序和正式状态不变 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-step3.spec.ts#L63)
- 78:1 极端金额、超安全范围合计、未知/零债务以及长文本边界 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-step3.spec.ts#L78)

**`e2e/archive-step4.spec.ts`**

- 104:1 大型并行家族、长标题与长记忆、历史分段有界；reduced motion和只读压力 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/archive-step4.spec.ts#L104)

**`e2e/automatic-settlement.spec.ts`**

- 148:1 完整原文可读，开局与下一条行动各自动结算一次，刷新和空待输入不调用模型 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/automatic-settlement.spec.ts#L148)
- 178:1 发送下一条行动仅绑定草稿，commit日志必须等到三阶段完成才开始 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/automatic-settlement.spec.ts#L178)
- 332:1 源三标签截断保留正文；明确恢复后四操作自动结算并完整显示原文 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/automatic-settlement.spec.ts#L332)
- 350:1 候选写库配额失败显示具体步骤而非unknown，保留正文后只补失败阶段 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/automatic-settlement.spec.ts#L350)

**`e2e/backup-ui.spec.ts`**

- 70:1 电脑端：单份导出生成文件、标记已备份、提醒消失，存档库原样不动 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L70)
- 100:1 电脑端：导入新存档、同一文件再导入显示已是最新、本机更新时覆盖需要明确确认 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L100)
- 147:1 电脑端：导出全部、多份导入只默认勾选新存档、坏文件明确报错且不改库 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L147)
- 185:1 手机端：车票上导出备份并显示状态，导入直接调起系统文件选择 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/backup-ui.spec.ts#L185)

**`e2e/city-expansion.spec.ts`**

- 152:1 首页封面城市导航四个一排、两排 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-expansion.spec.ts#L152)

**`e2e/city-night-followups.spec.ts`**

- 79:1 PC 长段落/异常长字符串完整换行，左栏独立滚动且资金装备与底部按钮可达 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night-followups.spec.ts#L79)
- 114:1 PC 普通/百万/亿级/极大金额随容器调整字号，数字与单位保持同一行且完整可见 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night-followups.spec.ts#L114)
- 138:1 天气环境详情：悬停跨入可滚动、移出关闭，键盘焦点与 Esc，无数据修改 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night-followups.spec.ts#L138)
- 159:1 触控打开并关闭此时此地，窄屏、横屏与桌面切换后内容可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night-followups.spec.ts#L159)

**`e2e/city-night.spec.ts`**

- 36:1 UI-2：真实 React 双端截图、五视口对齐与 HTML 对照 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L36)
- 74:1 UI-2：固定身份、跨城、历史副标题、日期与天气独立更新 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L74)
- 90:1 UI-2：旧档身份一次恢复与未知身份的持久降级 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L90)
- 107:3 UI-2：chongqing 五时段、五种天气和无指针拦截 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L107)
- 107:3 UI-2：guangzhou 五时段、五种天气和无指针拦截 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L107)
- 107:3 UI-2：harbin 五时段、五种天气和无指针拦截 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L107)
- 107:3 UI-2：shanghai 五时段、五种天气和无指针拦截 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L107)
- 125:1 UI-2：长状态全文、桌面五尺寸和 reduced-motion · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L125)
- 141:1 UI-2：行动快捷键遵守输入、IME、弹窗与发送条件 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L141)
- 155:1 UI-2：待定开局不显示设备日期，旧回合缺 scene 时保持主题 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L155)
- 177:1 UI-2：剧本台词、草稿与详情的真实 React 截图 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/city-night.spec.ts#L177)

**`e2e/completion-chime.spec.ts`**

- 155:1 现场关闭后场外以已有时钟结算，只响完成提示提示 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/completion-chime.spec.ts#L155)
- 167:1 手动阶段与自动结算衔接：失败提醒一次，手动补变量不响，继续后结算成功响完成提示 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/completion-chime.spec.ts#L167)

**`e2e/continuous-turns.spec.ts`**

- 345:1 下一轮生成失败不回滚上轮结算；刷新后只恢复尚未完成的新回合 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/continuous-turns.spec.ts#L345)
- 478:1 启用阶段未完成时不能提前结算，明确关闭后下一回合不重跑该阶段 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/continuous-turns.spec.ts#L478)
- 498:1 正式资金与时间显示新版本，结算后刷新不重复扣款 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/continuous-turns.spec.ts#L498)

**`e2e/day-readability.spec.ts`**

- 182:1 夜间四城关键样式与修复前一致，其他三城日间铭牌不变 · 桌面（像素对照）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/day-readability.spec.ts#L182)
- 216:1 三项缺陷的同档修复前后量测与截图 · 桌面（像素对照）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/day-readability.spec.ts#L216)

**`e2e/desktop-cabinet.spec.ts`**

- 37:1 大量NPC长姓名长描述：独立滚动、筛选、分页与完整字段 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/desktop-cabinet.spec.ts#L37)

**`e2e/event-lifecycle.spec.ts`**

- 36:33 到期普通事件：候选、刷新、原子清理及幂等 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/event-lifecycle.spec.ts#L36)
- 36:33 到期隐藏重大事件：候选、刷新、原子清理及幂等 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/event-lifecycle.spec.ts#L36)
- 53:1 未处理的到期事件保留原定状态，手动补算仍仅保存候选 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/event-lifecycle.spec.ts#L53)
- 70:73 hidden场外事件自主延期：玩家可查、角色不自动知晓、刷新不重复请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/event-lifecycle.spec.ts#L70)
- 70:73 known场外事件自主延期：玩家可查、角色不自动知晓、刷新不重复请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/event-lifecycle.spec.ts#L70)
- 70:73 partially_known场外事件自主延期：玩家可查、角色不自动知晓、刷新不重复请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/event-lifecycle.spec.ts#L70)
- 113:1 Variables拒绝纯组织事件，合法现场更新可恢复；组织事件只能经World候选正式结算 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/event-lifecycle.spec.ts#L113)

**`e2e/home-cover.spec.ts`**

- 6:1 四城轮换、手动重置与reduced-motion：无演示功能或外部调用 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/home-cover.spec.ts#L6)
- 22:1 真实存档与封面/存档馆、键盘、继续和创角入口保持 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/home-cover.spec.ts#L22)
- 42:1 设计稿对应的双端真实页面截图、空态及全部真实信息入口 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/home-cover.spec.ts#L42)

**`e2e/home-viewport.spec.ts`**

- 6:1 桌面首页常见窗口一屏可见：导航、行动、剪影与存档底栏 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/home-viewport.spec.ts#L6)
- 52:1 存档较多时只滚动桌面右侧列表，底栏和开始按钮仍可用 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/home-viewport.spec.ts#L52)
- 88:1 极矮桌面窗口保留正常滚动，操作入口不会被裁剪 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/home-viewport.spec.ts#L88)

**`e2e/inventory-v2.spec.ts`**

- 43:1 六筛选、种数、只看主角物品，详情键盘可达且原存档/草稿不变 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/inventory-v2.spec.ts#L43)
- 77:1 长详情可滚动且关闭按钮可达，窄屏不横溢，空分类和空背包正常 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/inventory-v2.spec.ts#L77)

**`e2e/memory-maintenance.spec.ts`**

- 76:1 选择并恢复独立模型；手动整理、原文来源及真实memory快照/Token统计 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory-maintenance.spec.ts#L76)
- 148:1 跨标签真实Web Lock阻止第二次付费；取消/迟到和服务失败保留全部来源 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory-maintenance.spec.ts#L148)
- 181:1 无跨标签互斥时手动整理明确拒绝，刷新不触发付费 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory-maintenance.spec.ts#L181)
- 192:1 阈值以下设置保存和刷新不请求，正式提交触发后不阻断下一轮 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory-maintenance.spec.ts#L192)
- 238:1 设置关闭重开仍是同一维护任务；阅读零请求，取消迟到不写回，手动重试仅一批 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory-maintenance.spec.ts#L238)
- 274:1 维护期间切档隔离旧任务，迟到结果不修改新档或原档，仅新授权可整理新档 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory-maintenance.spec.ts#L274)
- 313:1 正在原子保存时设置重开保持保存状态，不虚报可取消或重复发请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory-maintenance.spec.ts#L313)

**`e2e/memory.spec.ts`**

- 76:1 旧M4七十回合档案：搜索约定、读取来源原文、分页和窗口显示，不泄露或改写 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory.spec.ts#L76)
- 113:33 真实正文请求使用设置 N=10，并独立召回第3回合；查看记忆不中断生成 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory.spec.ts#L113)
- 113:33 真实正文请求使用设置 N=1，并独立召回第3回合；查看记忆不中断生成 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory.spec.ts#L113)
- 113:33 真实正文请求使用设置 N=20，并独立召回第3回合；查看记忆不中断生成 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/memory.spec.ts#L113)

**`e2e/mobile-archives.spec.ts`**

- 14:81 档案纸 375×667：全部资料、单一滚动、只读与手机边界 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L14)
- 14:81 档案纸 390×844：全部资料、单一滚动、只读与手机边界 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L14)
- 14:81 档案纸 392×420：全部资料、单一滚动、只读与手机边界 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L14)
- 14:81 档案纸 430×932：全部资料、单一滚动、只读与手机边界 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L14)
- 14:81 档案纸 900×800：全部资料、单一滚动、只读与手机边界 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L14)
- 26:1 物品内层子抽屉：网格不卸载、筛选滚动与焦点恢复、未知估值、全部属性 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L26)
- 32:1 地图逐层下钻、多根、路径搜索与定位到我，人物和事件跨档案 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L32)
- 40:1 经济共享金额口径：未知、部分合计、取消收入、原进度与车辆字段 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L40)
- 46:1 历史同轴、月季年模糊精度、范围筛选、内层年代选择与返回回焦 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L46)
- 54:1 人物分节、列表回焦、七字段资格与组织/事件链接，记忆各层只读 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L54)
- 61:1 设置分类、AI/记忆未保存保护、手动保存与存储失败、短视口可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L61)
- 69:31 PC 1440px：档案与设置和未修改 main 真实像素对照 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L69)
- 69:31 PC 901px：档案与设置和未修改 main 真实像素对照 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L69)
- 88:1 NPC 原星标入口与私密档案七字段：合法休眠恢复、男NPC资格、刷新和零请求 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L88)
- 96:1 手机设置真实保存 AI 与记忆：无模型 POST，关闭拦截、记忆费用保护和重载 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L96)
- 102:1 手机提示词管理：四开关手动保存、跨分类、刷新及迟到预览隔离 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L102)
- 133:1 设计稿参考截图：五个档案面板，演示数据不进入正式界面 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L133)
- 137:1 原生内层手势、遮罩、Esc 与 settings 跨尺寸编辑保留 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L137)
- 146:1 世界家族并行、退役成果、计划、历史及参与者地点真实 ID 导航 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L146)
- 153:1 同刻纪事与史料分页保持、详情回到原页 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L153)
- 158:1 封面打开设置的软键盘可视区：输入、保存与关闭可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L158)
- 163:1 地图跨档案新目标覆盖旧层级：保留普通重开、搜索、定位与只读 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L163)
- 179:1 地图同一挂载目标变更仅消费一次：无效目标、失效节点及异常父级安全 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-archives.spec.ts#L179)

**`e2e/mobile-batch2.spec.ts`**

- 27:80 手机 375×667：候选、选择器和操作表 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L27)
- 27:80 手机 390×844：候选、选择器和操作表 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L27)
- 27:80 手机 430×932：候选、选择器和操作表 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L27)
- 27:80 手机 750×800：候选、选择器和操作表 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L27)
- 27:80 手机 900×800：候选、选择器和操作表 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L27)
- 38:1 全局提示：抽屉上方、不挤布局、完整文案、不自动消失和关闭 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L38)
- 45:1 首页提示位于安全区，不改变公告或存档内容 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L45)
- 49:1 撤回操作表：取消不写入、回焦，确认仍真正撤回并回填 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L49)
- 53:1 删除操作表：取消与繁忙保护，确认后才删除真实存档 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L53)
- 59:1 模型选择：搜索高亮、原键盘语义、缓存及显式刷新，Token 值不改语义 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L59)
- 68:1 底部选择器：无匹配、Tab 环、Esc、遮罩与下拉仅关闭顶层 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L68)
- 73:1 新错误自动进入诊断日志，复制单条、清空、原文与规划保持主动查看 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L73)
- 78:1 诊断纯浏览：不请求模型、不写正式状态或草稿；刷新不持久化临时响应 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L78)
- 82:1 记忆失败操作表：保留来源、重试授权与暂停条件 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L82)
- 86:1 长响应、私有候选与规划：主动展开、凭证脱敏、全文可达和刷新清除 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L86)
- 100:1 reduced-motion 与显式刷新禁用：不增加列表或生成请求 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L100)
- 105:31 桌面 1440px：原工作流、候选、选择器和确认保持像素一致 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L105)
- 105:31 桌面 901px：原工作流、候选、选择器和确认保持像素一致 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L105)
- 118:1 第一批菜单与抽屉兼容：版本、四个导航操作、Esc、回焦和原状态 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L118)
- 127:1 真实触屏横滑：诊断横滑与阶段页签不误关闭，世界版本仍可查看 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch2.spec.ts#L127)

**`e2e/mobile-batch4-review.spec.ts`**

- 34:1 复审：手机开局包删除赭红、覆盖金色、取消中性；PC 不附加这些样式 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4-review.spec.ts#L34)
- 74:1 复审：第六站 CDP 真实触摸短拉与 touchCancel 零建档，超过60px松开只建一份原开局草稿 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4-review.spec.ts#L74)

**`e2e/mobile-batch4.spec.ts`**

- 27:1 自动须知→公告、原文、焦点陷阱、章节与进度、手动打开仅一张 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L27)
- 37:1 今日免打扰、隔日恢复；云端实际版本和长内容、滚动不重复请求 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L37)
- 42:1 自动翻页动画防重复关闭，reduced-motion 与 Esc 顺序 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L42)
- 45:1 六站真实字段、模板与手动技能、城市背景无损、同伴及回顾全文 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L45)
- 82:1 顶部预览只读，短拖和取消不建档，正式撕票沿原授权建档且不重复 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L82)
- 86:1 确认按钮同一校验路径、草稿保留、无效撕票返回错误步骤 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L86)
- 90:1 撕票动画切换步骤可取消，不创建未确认存档 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L90)
- 117:1 正式保存失败保留同一创角身份，解除 busy 后可重试一次建档 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L117)
- 121:1 开局包六视图、手动技能完整恢复、取消不写、覆盖与删除隔离 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L121)
- 127:1 #125 车票首页与第四批创角、公告手动入口及真实草稿恢复衔接 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L127)
- 130:1 开局包损坏隔离、存储失败不清空原数据和创角草稿 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L130)
- 133:81 短视口 375×667 仅正文滚动，底栏与输入可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L133)
- 133:81 短视口 390×844 仅正文滚动，底栏与输入可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L133)
- 133:81 短视口 392×420 仅正文滚动，底栏与输入可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L133)
- 133:81 短视口 392×640 仅正文滚动，底栏与输入可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L133)
- 133:81 短视口 430×932 仅正文滚动，底栏与输入可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-batch4.spec.ts#L133)

**`e2e/mobile-home.spec.ts`**

- 26:1 排序、四城、中性、页码、键盘与横滑纯浏览不写入 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L26)
- 40:1 轨道横向滚动结束后同步当前页和发车屏，不写入存档 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L40)
- 63:1 点选车票页码时，滚动经过其他车票不切换当前存档与操作按钮 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L63)
- 85:1 明确选择持久化、重新排序且重载恢复首张 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L85)
- 91:1 短拖与 pointercancel 不读取；reduced-motion 撕票立即进入同一存档 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L91)
- 97:1 金色按钮等价读取，快速双击只导航一次 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L97)
- 101:1 真实撕票动画、重复操作锁与切换/刷新/卸载清理 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L101)
- 112:1 空白车票恢复正式创角草稿；无草稿空态按钮可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L112)
- 118:1 删除取消不写；只有原子删除成功才作废，关联记录和选择保护 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L118)
- 126:1 删除飞行中禁用操作、Esc 不取消提交；成功后才显示作废 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L126)
- 132:1 删除存储失败保留记录，不显示作废，刷新后可恢复 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L132)
- 139:1 删除版本冲突保留正式新版本，不能误删或提前盖作废章 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L139)
- 145:1 无法读取保留异常 ID，不能撕，原始导出完整且不改库 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L145)
- 159:1 真实 Repository loading 与 listError，刷新恢复，不假冒空列表 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L159)
- 166:1 存档连接丢失时只显示一处错误，页内重试可以恢复 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L166)
- 199:81 长文本与大量存档 375×667 无溢出，底部和设置/公告可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L199)
- 199:81 长文本与大量存档 390×844 无溢出，底部和设置/公告可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L199)
- 199:81 长文本与大量存档 430×932 无溢出，底部和设置/公告可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L199)
- 199:81 长文本与大量存档 750×800 无溢出，底部和设置/公告可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L199)
- 199:81 长文本与大量存档 900×800 无溢出，底部和设置/公告可达 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-home.spec.ts#L199)

**`e2e/mobile-info-sheets.spec.ts`**

- 79:1 手机: 人物上拉展开、原生长文滚动、收起及人物/经济二级入口 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-info-sheets.spec.ts#L79)
- 101:1 手机: 世界目录可展开收起、七分类、长 NPC 与事件阅读及返回 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-info-sheets.spec.ts#L101)
- 117:1 手机: 视口工具栏、横竖屏、安全区预留、取消手势和原生关闭不残留锁 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-info-sheets.spec.ts#L117)
- 140:1 PC: 901/1440 主界面、人物与 NPC 在相同 main 状态下像素一致 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-info-sheets.spec.ts#L140)
- 169:1 手机: #163 两处展开入口与 #164 持久诊断在同一草稿中共存且只读 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-info-sheets.spec.ts#L169)

**`e2e/mobile-main-batch1.spec.ts`**

- 16:81 手机骨架 375×667：真实数据、建议、发送和抽屉 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L16)
- 16:81 手机骨架 390×844：真实数据、建议、发送和抽屉 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L16)
- 16:81 手机骨架 430×932：真实数据、建议、发送和抽屉 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L16)
- 16:81 手机骨架 750×800：真实数据、建议、发送和抽屉 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L16)
- 16:81 手机骨架 900×800：真实数据、建议、发送和抽屉 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L16)
- 42:56 工作流 error：保留全部操作、候选与正式状态 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L42)
- 42:56 工作流 opening：保留全部操作、候选与正式状态 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L42)
- 42:56 工作流 ready：保留全部操作、候选与正式状态 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L42)
- 58:1 抽屉：Tab 环、Esc、遮罩、短拉回弹、长拉关闭和取消手势 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L58)
- 67:1 长正文、完整状态与金额：内部滚动、城市收窄、输入法可视区 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L67)
- 77:1 生成中与失败恢复：关闭抽屉不取消，显式取消，不额外请求 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L77)
- 84:1 正式结算与发送复用原回调，开局不可撤回 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L84)
- 91:31 桌面 1440px：与未修改 main 逐像素对照 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L91)
- 91:31 桌面 901px：与未修改 main 逐像素对照 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L91)
- 110:1 撤回保留原确认、回填与恢复点；回填后仍可发送 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L110)
- 115:1 真实触屏：长内容原生滚动不误关闭，内容顶部下拉不关闭、横条下拉关闭；reduced motion · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L115)
- 124:1 沉浸长正文与台词：全文可读，滚动位置保留，状态入口交接 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L124)
- 131:1 菜单与设置交接：保留既有配置入口、Esc 与回焦，浏览不保存 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L131)
- 138:1 正常动效：抽屉短拉回弹不重复入场动画，长拉关闭 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-main-batch1.spec.ts#L138)

**`e2e/mobile-select-sheet.spec.ts`**

- 8:1 手机选择抽屉：选项远离屏幕底边；没有渠道时提示先添加渠道 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-select-sheet.spec.ts#L8)
- 46:1 手机选择抽屉：选项多时可以用手指滑到底并选中最后一项；高亮项为纸页浅金、文字清楚 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-select-sheet.spec.ts#L46)

**`e2e/mobile-turn-changes.spec.ts`**

- 12:81 手机变化 375×667：可靠六组、角标、单一滚动与只读 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L12)
- 12:81 手机变化 390×844：可靠六组、角标、单一滚动与只读 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L12)
- 12:81 手机变化 392×420：可靠六组、角标、单一滚动与只读 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L12)
- 12:81 手机变化 430×932：可靠六组、角标、单一滚动与只读 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L12)
- 12:81 手机变化 900×800：可靠六组、角标、单一滚动与只读 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L12)
- 22:1 零变化、缺失/损坏恢复点、草稿：七入口无旧角标，浏览不写入 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L22)
- 26:1 快照比较延迟和切换存档：只用当前已确认结果，迟到旧结果不复活 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L26)
- 36:1 变化抽屉可视区、触摸遮罩、拖动与原生关闭回焦 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L36)
- 43:31 PC 1440：主界面、变化展开与资料入口原主干像素一致 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L43)
- 43:31 PC 901：主界面、变化展开与资料入口原主干像素一致 · 桌面（端别）、手机（像素对照） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L43)
- 49:1 正式HTML变化设计参考截图，仅作为视觉对照 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L49)
- 51:1 入口与角标共享只读比较，稀疏变化仅显示真实目标角标 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L51)
- 57:1 真实撤回消费快照后隐藏旧角标，刷新不会恢复失效数量 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L57)
- 62:1 变化直达具体物品：子抽屉真实点击、原生Esc分层及安全回焦 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/mobile-turn-changes.spec.ts#L62)

**`e2e/npc-memory.spec.ts`**

- 75:1 手动仅一人一批；普通界面不暴露身份、原文、总结和秘密条数；来源完整且刷新不重复收费 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/npc-memory.spec.ts#L75)
- 127:1 跨标签拒绝重复付费；取消/迟到/429不删除来源，明确手动重试可成功 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/npc-memory.spec.ts#L127)
- 156:1 公开自动维护开关不授权NPC额外收费；新正式回合和下一轮三阶段不退化 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/npc-memory.spec.ts#L156)
- 185:3 完整批次不缩减且必须选定NPC：A超长、B也超长不请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/npc-memory.spec.ts#L185)
- 185:3 完整批次不缩减且必须选定NPC：A超长、B正常只整理B · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/npc-memory.spec.ts#L185)

**`e2e/opening-time.spec.ts`**

- 96:4 开局时间待定→候选→首次发送正式确立：2022年12月31日晚上开始。 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L96)
- 96:4 开局时间待定→候选→首次发送正式确立：希望设定在2015年。 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L96)
- 96:4 开局时间待定→候选→首次发送正式确立：故事发生在2015年夏天。 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L96)
- 96:4 开局时间待定→候选→首次发送正式确立：无时间设定 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L96)
- 96:4 开局时间待定→候选→首次发送正式确立：角色成长于重庆，故事发生在2008年夏天。 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L96)
- 121:1 Variables 非法日期不能保存或启动 World；刷新零请求，主动恢复复用正文完成开局 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L121)
- 142:1 相对年份和履历完整交给同一次Story，不以中文正则阻断创角 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L142)
- 150:1 年代优先指令完整传入Story；程序不二次判定自然语言年代 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L150)
- 161:46 M8最小开局empty：正文无时间锚点，Variables 设置唯一时间窗，正式结算后继续下一回合 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L161)
- 161:46 M8最小开局item：正文无时间锚点，Variables 设置唯一时间窗，正式结算后继续下一回合 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L161)
- 161:46 M8最小开局npc：正文无时间锚点，Variables 设置唯一时间窗，正式结算后继续下一回合 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/opening-time.spec.ts#L161)

**`e2e/pr120-integration.spec.ts`**

- 81:1 整合：抽屉打开时真实输入发送、失败恢复、取消和原子结算/刷新 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/pr120-integration.spec.ts#L81)

**`e2e/remote-announcement.spec.ts`**

- 7:1 远程公告迟到仍更新打开的弹窗，顺序/免打扰/手动查看不变，零AI请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/remote-announcement.spec.ts#L7)
- 32:1 接口断网立即可用内置公告，首页照常加载 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/remote-announcement.spec.ts#L32)

**`e2e/story-runtime.spec.ts`**

- 197:1 真实开局流式分片、资料面板不打断、只展示正文，草稿刷新与行动复制、快照统计 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L197)
- 271:1 有效正文草稿没有主动重生成入口，刷新后保持原稿且不请求模型 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L271)
- 280:1 快速重复点击、取消重试、迟到请求与切档隔离、刷新保留空草稿 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L280)
- 296:1 已有 regular 草稿生成正确模式，没有草稿时不自动创建下一回合 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L296)
- 319:1 长篇流式阅读自动跟随、手动上滚暂停、恢复跟随，移动端无横向溢出 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L319)
- 349:1 P6：完整文本与原生思考在统一原文查看，正文/存档隔离，刷新清除临时资料 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L349)
- 372:1 P6：截断请求不保存正文，明确预算诊断；失败重试无原生输出依然成功 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L372)
- 386:1 Story精确诊断：1268/1500字符直接可见，可复制单条，原文仍可查看且不自动重试 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L386)
- 412:1 Story标签与变量规划诊断分别定位；只有玩家明确重试才再次请求，合法原协议仍成功 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L412)
- 445:1 Story后置凭证拒绝同步到原文面板，诊断与原文均不泄露密钥 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L445)
- 455:1 Story保存版本冲突保留原DataError处理，原文面板显示具体失败而非校验成功 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/story-runtime.spec.ts#L455)

**`e2e/time-preflight.spec.ts`**

- 80:40 长睡眠interrupt=false：真实三阶段、候选时间、正式结算及刷新 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L80)
- 80:40 长睡眠interrupt=true：真实三阶段、候选时间、正式结算及刷新 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L80)
- 93:1 变量失败与刷新恢复保留正文和候选，不提供主动Roll也不推进正式时间 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L93)
- 105:1 取消和迟到不推进时间；显式恢复纯正文不推演关闭的阶段 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L105)
- 121:56 最新时间规则chat：无时间词估时或玩家明确的只读过去视角，真实正式提交 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L121)
- 121:56 最新时间规则drink：无时间词估时或玩家明确的只读过去视角，真实正式提交 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L121)
- 121:56 最新时间规则past：无时间词估时或玩家明确的只读过去视角，真实正式提交 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L121)
- 136:57 合法零耗时可正式提交，不制造固定步长：切换到陈宁的视角，描述他现在正在做的事情 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L136)
- 136:57 合法零耗时可正式提交，不制造固定步长：喝一口可乐 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/time-preflight.spec.ts#L136)

**`e2e/turn-coordinator.spec.ts`**

- 150:3 opening 一次点击依次完成三阶段；真实快照、候选与移动布局 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L150)
- 150:3 regular 一次点击依次完成三阶段；真实快照、候选与移动布局 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L150)
- 192:3 variables 失败保留上游；刷新后恢复只请求失败及后续阶段 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L192)
- 192:3 world 失败保留上游；刷新后恢复只请求失败及后续阶段 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L192)
- 216:1 瞬时服务失败重试一次后完成，费用与次数可见 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L216)
- 235:1 取消世界后保留上游；快速双击不重复，旧回包不能推进新会话 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L235)
- 255:1 关闭两个阶段只生成并结算正文，重新启用不会重算已结算回合 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L255)
- 275:1 运行中切换开关不会改变本次冻结配置 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L275)
- 287:1 离开页面取消当前请求，不自动启动下游；再次打开可恢复 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L287)
- 302:1 其他标签持有会话时拒绝第二个自动工作流 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L302)
- 322:1 正文失败不启动下游，安全失败状态刷新后仍保留并可恢复 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L322)
- 340:1 只开启场外时按已有合法时钟结算，现场不请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L340)
- 351:1 P6完善：生成附近逐请求显示完整输入估算、真实usage与输出设置，不汇总三阶段 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/turn-coordinator.spec.ts#L351)

**`e2e/unreadable-saves.spec.ts`**

- 63:1 混合存档列表独立展示，坏记录不触发全局错误，正常存档都能进入且刷新保持 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/unreadable-saves.spec.ts#L63)
- 81:1 下载 JSON 完整保留坏记录、草稿和回执，读取下载不改库 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/unreadable-saves.spec.ts#L81)
- 95:1 二次确认取消不删数据，确认后只删选中的三类记录，刷新不再出现 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/unreadable-saves.spec.ts#L95)
- 110:1 只有坏记录时不显示空档状态、不能继续游戏，正常删除流程仍可用 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/unreadable-saves.spec.ts#L110)
- 125:1 存储整体不可用时封面和存档馆各只有一处提示，可查看原因并重试 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/unreadable-saves.spec.ts#L125)
- 148:1 列表请求失败明确提示，手动刷新恢复而不是把数据库错误当作坏记录 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/unreadable-saves.spec.ts#L148)
- 162:1 导出和删除失败分别可定位且保留全部记录；重试删除成功后清除错误 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/unreadable-saves.spec.ts#L162)

**`e2e/variable-runtime.spec.ts`**

- 129:1 变量正常生成、真实独立路由/模块/usage，完整候选主动查看，刷新仍保留候选且正式资金不变 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L129)
- 180:1 正文未完成不能运行；双阶段关闭后仅补算变量，正文不 Roll，世界不执行 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L180)
- 220:1 错误 JSON 安全失败可重试；取消、重复点击和切档迟到不串档 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L220)
- 269:1 角色对白后换行的客观消费可保存候选，不改变正式资金 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L269)
- 297:1 场景冲突隔离；合法离场可主动更新未结算候选 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L297)
- 349:3 小说否定由模型判断；真正非法数据可隔离并可主动更新：不是主角已经用现金支付30元吃饭 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L349)
- 349:3 小说否定由模型判断；真正非法数据可隔离并可主动更新：不是同事和主角一起走进社区诊所 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L349)
- 349:3 小说否定由模型判断；真正非法数据可隔离并可主动更新：主角没用现金支付30元吃饭 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L349)
- 349:3 小说否定由模型判断；真正非法数据可隔离并可主动更新：并非同事和主角一起走进社区诊所 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L349)
- 408:1 正式文本命令映射NPC状态、私人记忆与消费；已启用JSON Mode仍为文本请求，候选不提前结算 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/variable-runtime.spec.ts#L408)

**`e2e/workflow-banner-scroll.spec.ts`**

- 25:1 电脑端：错误横幅可关闭，新错误会重新出现；日志上滚轮可以滚动诊断区 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-banner-scroll.spec.ts#L25)

**`e2e/workflow-feedback.spec.ts`**

- 201:1 PC 收起条三段可 Tab 聚焦，Enter/Space/点击打开对应阶段且不发请求 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L201)
- 220:1 PC 标签页：鼠标、Tab、方向键与 Home/End；候选明细和完整 JSON 需主动展开 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L220)
- 266:1 PC 阶段开关独立于导航；“前往阶段开关”聚焦对应开关；面板无键盘陷阱，收起后焦点回到详情 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L266)
- 290:51 PC 未结算候选与正式结算清晰区分：ready · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L290)
- 290:51 PC 未结算候选与正式结算清晰区分：settled · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L290)
- 312:1 PC 失败状态：阶段标记、恢复入口、单阶段重试与诊断均可达 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L312)
- 326:1 手机非模态抽屉：两层导航、统一候选原文、诊断与只读绑定输入 · 桌面（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/workflow-feedback.spec.ts#L326)

**`e2e/world-handoff.spec.ts`**

- 70:1 真实浏览器：世界成果/交接只是候选，正式原子提交后生效且完整人物永久保留 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-handoff.spec.ts#L70)
- 102:111 世界交接 event-report：隔离非法命令且仅结算合法同批更新 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-handoff.spec.ts#L102)
- 102:111 世界交接 mixed-result：隔离非法命令且仅结算合法同批更新 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-handoff.spec.ts#L102)
- 102:111 世界交接 refused-confirmation：隔离非法命令且仅结算合法同批更新 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-handoff.spec.ts#L102)
- 102:111 世界交接 unindexed-history：隔离非法命令且仅结算合法同批更新 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-handoff.spec.ts#L102)
- 152:1 旧联系人登记保留但不冒充已知电话，刷新后档案仍保留 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-handoff.spec.ts#L152)
- 162:1 V10 之前的旧档不可读也不迁移，原始数据原样保留 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-handoff.spec.ts#L162)

**`e2e/world-runtime.spec.ts`**

- 112:1 真实迎检准备文本：隔离无效行动者，保留同批事件，明确重生成后可恢复任务 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-runtime.spec.ts#L112)
- 147:1 世界生成、补算、只读查看与刷新恢复，真实路由和快照；正式世界不变 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-runtime.spec.ts#L147)
- 199:1 双开关关闭后只补算世界，无变量时明确预览；不 Roll 正文 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-runtime.spec.ts#L199)
- 234:1 错误输出可重试；取消后新请求不受旧回包影响；世界生成中其他阶段禁止执行 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-runtime.spec.ts#L234)
- 277:1 隔离非法地点与事件预结案；保留独立更新，可重生成双任务和预计时间 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-runtime.spec.ts#L277)

**`e2e/world-sidebar-dock.spec.ts`**

- 7:1 电脑端世界资料栏：资料顺序，设置与返回首页固定在栏底 · 手机（端别） [代码](https://github.com/WJT111222/HeiJinWangChao/blob/70bae25d13ce60efec0bb50e11fb95c033a79fe4/e2e/world-sidebar-dock.spec.ts#L7)

</details>
