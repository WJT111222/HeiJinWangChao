# 《黑金王朝》V1.5.0 开局时间修复与验收

[第二轮人工复审](round-2/README.md) 覆盖旧国际档、原始正文诊断、#473 合流与 Worker 兼容矩阵。下文为第一轮记录。

[完整复盘、十五项排查与最小补报信息](investigation.md) · [旧金山回合数据](../../src/tests/fixtures/openingSanFrancisco.ts) · [双端实测脚本](../../e2e/opening-time-diagnostics.spec.ts)

玩家提供的双时钟和联合变更在同一构建上可以提交。**现有材料不足以还原这一次失败。** 已确认两处独立缺陷。开局时钟对象中本应忽略的抵达地点会参与依赖隔离，导致合法时钟被拒。另有多种错误共用旧规则，传到玩家和浮生时已经无法区分。此次只调整开局依赖提取顺序、错误传递与恢复入口，保留原有结算条件和时钟优先级。

## 失败原因与提示

保留原有阶段、错误码、领域规则和步骤。例如偏移冲突仍可见 `variables / time_data / opening_time_unavailable / simulation`。细因在 `diagnostic.openingTime.reason`。下表给出每个原因的主要文案和常规操作。画面按来源选用【主角与现场】或【开局时间】，技术字段只在详情中显示。

| 原因 | 反馈归类 | 玩家看到的原因与建议 |
| --- | --- | --- |
| `opening_missing` | 模型输出异常 | 未能确定开局时间。正文已保留，请重试当前阶段，或重新生成开局正文。 |
| `opening_unrecognized` | 证据不足 | 未识别到有效的开局时间命令。请重试当前阶段。 |
| `opening_format` | 模型输出异常 | 开局时间格式无法识别。请重试当前阶段。 |
| `opening_calendar` | 模型输出异常 | 开局日期不是有效的公历日期。请重试当前阶段。 |
| `opening_year` | 模型输出异常 | 开局年份不是合法公历年份。请重试当前阶段。 |
| `opening_json` | 模型输出异常 | 开局时间数据的 JSON 格式有误。请重试当前阶段。 |
| `opening_reversed` | 模型输出异常 | 开局结束时间早于开始时间。请重试当前阶段。 |
| `opening_duplicate` | 模型输出异常 | 开局时间命令过多，只需提供起点和终点。请重试当前阶段。正文路径提示「结构化开局时间重复」。 |
| `opening_zone_missing` | 存档或地理数据异常 | 开局城市缺少时区信息。请检查开局城市及时间设置。 |
| `opening_zone_invalid` | 存档或地理数据异常 | 开局城市的时区标识格式无效。请检查开局城市及时间设置。 |
| `opening_zone_unsupported` | 浏览器兼容异常 | 当前浏览器无法使用该时区。请核对时区标识，或更新浏览器后重试。 |
| `opening_offset` | 时间依据冲突 | 开局时间与当地时区不符。该日期当地应使用 UTC-07:00，收到的是 UTC-08:00。请重试当前阶段。 |
| `opening_gap` | 模型输出异常 | 当地时钟在切换时区偏移时跳过了这个时间。请重试当前阶段。 |
| `opening_timezone` | 证据不足 | 无法核实开局日期的当地时区与偏移。请重试当前阶段。 |
| `opening_geography` | 存档或地理数据异常 | 开局城市与存档中的地理信息不一致。请检查开局城市及时间设置。 |
| `opening_context` | 存档或地理数据异常 | 待定开局时间与回合状态不一致。请检查开局城市及时间设置。 |
| `opening_start_conflict` | 时间依据冲突 | 模型返回的时间早于已确定的开局时间。请重试当前阶段。 |
| `opening_clock_conflict` | 时间依据冲突 | 变量时钟与正文开局时间不一致。请重试当前阶段。 |
| `opening_protocol` | 模型输出异常 | 待定开局混用了普通回合时间声明。请重试当前阶段。 |
| `opening_candidate` | 游戏程序异常 | 已收到时间信息，但程序未能完成时间确认。正文已保留，请重试当前阶段或提交问题反馈。 |
| `opening_preflight` | 证据不足 | 开局时间未通过时间预检。请重试当前阶段。 |
| `opening_legacy` | 存档或地理数据异常 | 旧存档的时间偏移与原有时钟不兼容。请检查旧存档的时间设置，或提交问题反馈。 |
| `opening_unknown` | 证据不足 | 暂时无法确认开局时间。正文已保留，请重试当前阶段或提交问题反馈。 |

- 偏移一行用旧金山错误输入举例。仅在当地钟面能反查到唯一偏移时显示两项数值。回拨时两种偏移都可能成立，时区库不能精确表达的历史偏移也不猜。格式合规但引擎拒绝的时区，可能是标识不存在，也可能是引擎不支持。存档结构已在更早环节拒绝的数据不会经过开局校验。
- 关闭变量时，正文错误附「正文已保留，请重新生成开局正文，或启用主角与现场补算时间」。有停用的合法候选时提醒重新启用并复验。正文参考无法沿用时指明来源，建议重新生成正文。已指定起点不会被待定候选替换。
- 只有旧码时保留旧提示并按证据不足处理。运行日志仍随页面存在，刷新后从原草稿的安全失败摘要恢复操作，无法还原刷新前的细因。不会为保存诊断而写入新存档字段。

## 请求、费用与隐私

测试使用本地模拟的 DeepSeek 成功响应，不发起真实付费请求。保留 `stageRetry.ts` 的扩展重试排除项与手动恢复边界。旧规则涵盖正文、时区和候选失败，自动重新请求变量无法普遍解决这些问题。

| 玩家操作 | 新增模型请求 | 恢复结果 |
| --- | ---: | --- |
| 正常开局 | 4 | 正文、人物与实体、主角与现场、场外与网络各一次 |
| 开局地理校验在正文请求组装时失败 | 0 | 保留存档，提示检查城市 |
| 测试中的待定开局偏移不符 | 3 | 无场外请求，保留正文、实体、输入和创角资料。扩展重试开关两种状态均可停止 |
| 刷新、查日志或预览反馈 | 0 | 正式回合数及修订号不变 |
| 上述失败后主动重试主角与现场 | 2 | 仅补变量和场外，累计 5 次 |
| 上述失败后改为重写正文并继续 | 4 | 清除旧候选，用新正文的时间结算，累计 7 次 |

不改变文学预设、脚本、破甲词、世界书、提示词、模型协议、请求参数、基线、版本号、数据库版本或 CI 调度。匿名反馈沿用原授权和附件选项。新增诊断仅含枚举、布尔值、受限时钟数、经校验的存档时区和 UTC 偏移。无法确定命令总数时省略。无异常原文、剧情、人物、地点编号、密钥、渠道地址或存档标识。浮生、普通反馈与自动队列复用同一原因，统计按原因分组。服务端有严格字段校验，旧版反馈 Worker 可能拒收新格式，需要与前端匹配。本次未部署。

## 改动清单

以下路径相对仓库根目录，同一目录的文件合并列出。

| 路径 | 修改目的 |
| --- | --- |
| `src/domain/{openingTime,openingTimeDiagnostic,localTime,storyDiagnostics}.ts` | 复用正文规则，细分时间、地理与偏移错误，统一文案，复用当地钟面的候选偏移计算 |
| `src/parsers/variableText/isolation.ts` | 仅对能确定起始路径的损坏时钟 JSON 标注来源 |
| `src/executors/variableText/{aggregateDiagnostics,diagnostics}.ts` | 让细因穿过原有领域规则映射 |
| `src/services/validation/{partialOutputs,openingDiagnostic,aiOutputs,storyGuide,turnCommit}.ts` | 开局先取时间再收集依赖，标注解析、试算、已保存候选复验、关闭阶段与正式结算错误 |
| `src/services/ai/{failureDiagnostic,runtime}.ts` | 在请求组装与异常包装时保留受限诊断和同一条提示 |
| `src/ui/game/{GameScreen,MobileDiagnostics,RuntimeLogPanel}.tsx`、`runtimeLog.ts`、`mobile-workflow-content.css`、`workflow-feedback.css` | 状态、日志、详情、复制、主动重试入口及双端显示 |
| `src/assistant/faultRepair.ts`、`src/services/feedback/{contract,incidents,report}.ts` | 浮生、普通和自动反馈传递相同细因，沿用现有授权 |
| `src/feedback/{adminView,database,digest}.ts` | 后台展示、聚合及简报统计 |
| `src/tests/fixtures/openingSanFrancisco.ts`、`src/tests/{opening-time-case,opening-time-diagnostics,global-opening-time,disabled-stage-turns,feedback-incidents,anonymous-feedback}.test.ts` | 补全场景、时区、恢复、诊断和反馈回归 |
| `e2e/{opening-time-diagnostics,opening-time-recovery}.spec.ts` | 双端正常结算、恢复操作、请求计数、真实存档读回、反馈预览和点击授权 |
| `docs/opening-time-validation/` | 本文、复盘及浏览器截图 |

## 实测截图

下列 Chromium 桌面和移动视口截图使用合成数据。详细测试计数、最终 SHA 与 GitHub Actions 状态见本次 PR。

| 场景 | 桌面端 | 移动端 |
| --- | --- | --- |
| 旧金山首回合正式结算 | [日间](desktop-day-settled.png) | [日间](mobile-day-settled.png) |
| 原构建夜间提示 | [修复前](desktop-night-generic.png) | [修复前](mobile-night-generic.png) |
| 偏移错误与主动重试 | [日间](desktop-day-offset.png) · [夜间](desktop-night-offset.png) | [日间](mobile-day-offset.png) · [夜间](mobile-night-offset.png) |
| 浮生识别原因 | [日间](desktop-day-assistant.png) | [夜间](mobile-night-assistant.png) |
| 主动重试后完成结算 | [夜间](desktop-night-retried.png) | [夜间](mobile-night-retried.png) |
