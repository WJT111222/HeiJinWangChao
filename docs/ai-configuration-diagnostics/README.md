# V1.5.0 AI 配置错误定位与修正指南

[PR #468 复审修订、修复前后实测与双端日夜截图](review/README.md)

[渠道默认模型 ID 修复入口、五协议验收与双端截图](default-model/README.md)

## 复现与根因

基线为 `main` 的 `242dbac0dfebd687d523a7e5c0bd53dd673335f5`。玩家原始记录只能确认自动工作流遇到配置错误，无法据此还原具体渠道、阶段或错误字段。下文用离线数据复现相同的诊断缺失，未取得玩家配置，也没有调用真实模型。

1. 自动入口 `useTurnGeneration` 读取本地配置。`readDocument` 负责读取、JSON 解析和 Schema 校验，原先抛出的存储、语法和结构异常在通用错误处理处缺乏配置语义。
2. `TurnCoordinator.generate` 冻结配置和凭证，核对存档、草稿和已完成的候选，再计算本回合需要的阶段。它在首次模型请求前依次调用 `requestSnapshot`。这时还没有 `onProgress`，所以捕获点只能知道外层为 `workflow`。这项预检能避免前面阶段已经消耗费用才发现下游缺配置，予以保留。
3. 原 `selectedModelRoute` 返回最终选择时丢失了跟随来源。`resolveModelRoute` 的配置校验失败、找不到渠道、缺少模型，以及 `channelSnapshot` 的部分失败都只抛通用错误。凭证在快照之前复制到内存时也可能读取失败。
4. `runtimeLogEvent` 和匿名反馈分别挑选安全字段。底层没有结构化原因时，日志和复制内容也无法解释缺失的是哪个阶段的哪项配置。预检时尚无出站请求，因此本次沿用 `AiError.details`，无需构造请求诊断、响应记录或失败回执。

### 同一类错误的日志对照

原始上报只有下列信息。

```json
[{"ref":1,"time":"2026-12-25T16:30:56.698Z","stage":"workflow","code":"configuration"}]
```

在模拟回合中，正文、人物与实体、主角与现场配置正常，场外与网络单独指定了渠道，阶段模型和渠道默认模型均为空。修复后的匿名预览结构如下。为方便比较沿用上例时间。

```json
[{
  "ref": 1,
  "time": "2026-12-25T16:30:56.698Z",
  "stage": "workflow",
  "code": "configuration",
  "configStage": "world",
  "configSource": "world",
  "configRule": "model_missing",
  "fieldPath": "routes.world.modelId",
  "routeMode": "independent"
}]
```

> 【场外与网络】尚未选择模型，渠道也没有默认模型。<br>
> 请前往「设置 → 模型分配 → 场外与网络」选择模型。

已有正文和候选时，只剩场外阶段需要运行。如果它跟随缺少模型的正文配置，则 `configStage` 保持 `world`，`configSource` 为 `story`，`routeMode` 为 `follow`，`fieldPath` 为 `routes.story.modelId`。

> 【场外与网络】当前跟随正文生成，尚未选择模型，渠道也没有默认模型。<br>
> 请前往「设置 → 模型分配 → 正文生成」选择模型。

## 完整文案对照

首行显示「【受影响阶段】」和下表原因。跟随模式在原因前加入「当前跟随实际来源，」，其中实际来源替换为界面中的任务名称。第二行显示「请前往『设置 → 目标』操作。」。「模型分配」定位到故障字段所属行。历史独立选择失效时，提示会说明当前跟随来源与此前保留的选择。「渠道与密钥」优先按本机校验得到的出错渠道定位，否则根据直接路由选中渠道。日志中不存储渠道标识。

| configRule | 玩家看到的原因 | 目标 | 操作 |
| --- | --- | --- | --- |
| `storage_unavailable` | 无法读取浏览器中的 AI 配置，请检查存储权限。 | 渠道与密钥 | 查看恢复说明 |
| `json_invalid` | 本地 AI 配置无法解析，原始数据已保留。 | 渠道与密钥 | 查看恢复说明 |
| `config_invalid` | 本地 AI 配置结构损坏或版本不兼容，原始数据已保留。 | 渠道与密钥或模型分配（路由表损坏） | 查看恢复说明 |
| `channels_empty` | 尚未添加 AI 渠道。 | 渠道与密钥 | 添加并配置渠道 |
| `channel_missing` | 尚未选择渠道。 | 模型分配 | 选择渠道 |
| `channel_not_found` | 指定的渠道已不存在，请重新选择。 | 模型分配 | 选择渠道 |
| `saved_channel_missing` | 此前保留的独立配置引用了已不存在的渠道。 | 模型分配中的原任务行 | 重新指定或清除失效的独立配置 |
| `channel_invalid` | 渠道资料不完整或格式不正确。 | 渠道与密钥 | 查看恢复说明 |
| `duplicate_channel` | 多个渠道使用了同一个内部标识。 | 渠道与密钥 | 查看恢复说明 |
| `channel_name` | 渠道名称不能为空，且最多为 100 个字符。 | 渠道与密钥 | 检查配置 |
| `base_url_missing` | 尚未填写 API 基础地址。 | 渠道与密钥 | 检查配置 |
| `base_url_invalid` | API 基础地址须使用 HTTP 或 HTTPS，且不能包含凭证、查询参数或片段。 | 渠道与密钥 | 检查配置 |
| `protocol_invalid` | 渠道的服务商协议无效。 | 渠道与密钥 | 查看恢复说明 |
| `route_invalid` | 模型分配不完整或来源无效。 | 模型分配 | 查看恢复说明 |
| `independent_incomplete` | 单独指定的渠道或模型配置不完整。 | 模型分配 | 查看恢复说明 |
| `follow_missing` | 找不到要跟随的模型配置。 | 模型分配 | 查看恢复说明 |
| `model_missing` | 尚未选择模型，渠道也没有默认模型。 | 模型分配 | 选择模型 |
| `model_whitespace` | 模型 ID 首尾有空白，请去掉空白。 | 模型分配或渠道与密钥（默认模型） | 检查配置 |
| `model_invalid` | 模型 ID 格式不正确，请检查控制字符和长度（最多 200 个字符）。 | 模型分配或渠道与密钥（默认模型） | 检查配置 |
| `api_key_missing` | 该渠道尚未填写 API 密钥。 | 渠道与密钥 | 补充密钥 |
| `credential_unavailable` | 当前会话无法读取凭证，请检查浏览器存储权限。 | 渠道与密钥 | 查看恢复说明 |
| `vertex_invalid` | Vertex AI 认证信息不完整，请检查认证方式、项目 ID 和区域。 | 渠道与密钥 | 检查配置 |
| `vertex_project` | Vertex AI 项目 ID 为空或格式不正确。 | 渠道与密钥 | 检查配置 |
| `vertex_location` | Vertex AI 区域为空或格式不正确。 | 渠道与密钥 | 检查配置 |
| `vertex_token_missing` | 该渠道尚未填写 Vertex AI 的 OAuth 访问令牌。 | 渠道与密钥 | 补充访问令牌 |
| `credential_in_address` | 服务地址中含有凭证，请移除并更换凭证。 | 渠道与密钥 | 检查配置 |
| `credential_in_model` | 模型 ID 中含有凭证，请移除并更换凭证。 | 模型分配或渠道与密钥（默认模型） | 检查配置 |
| `parameters_invalid` | 渠道参数配置不完整或格式不正确。 | 渠道与密钥 | 查看恢复说明 |
| `temperature_invalid` | 温度必须是 0 至 2 之间的数值。 | 渠道与密钥 | 检查配置 |
| `output_tokens_invalid` | 最大输出 Token 必须是 1 至 1000000 之间的整数。 | 渠道与密钥 | 检查配置 |
| `compatibility_invalid` | 渠道兼容选项无效，请核对高级设置。 | 渠道与密钥 | 查看恢复说明 |

`api_key_missing`、`credential_unavailable`、`vertex_token_missing` 沿用 `credentials`，其余表内规则使用 `configuration`。现有 HTTP 授权失败、协议、酒馆、续写、重试和中转诊断仍走各自的处理路径。没有用远端模型列表判断手填模型是否合法，也不推断模型可用性、账户余额或服务商授权。

## 修改文件与边界

| 文件 | 用途 |
| --- | --- |
| `src/services/ai/configDiagnostic.ts` | 诊断枚举、路径白名单、提示文案及跳转目标 |
| `src/services/ai/configuration.ts` | 区分读取与解析失败，为原有 Schema 问题定位字段，并记录最终路由来源 |
| `src/services/ai/errors.ts` | 组织原有错误码、结构化详情与固定文案 |
| `src/services/ai/credentials.ts` | 区分浏览器存储及凭证读取异常 |
| `src/services/ai/snapshot.ts`、`src/services/ai/vertex.ts` | 模型回退、渠道快照、Vertex 认证及误填凭证的错误归因 |
| `src/workflows/turnCoordinator.ts`、`src/workflows/stageRetry.ts` | 自动和手动入口冻结配置与复制凭证时保留诊断 |
| `src/workflows/storyStage.ts`、`src/workflows/variableStage.ts`、`src/workflows/worldStage.ts` | 手动阶段及运行时配置解析带上阶段 |
| `src/ui/game/useTurnGeneration.ts`、`src/ui/game/useStoryGeneration.ts`、`src/ui/game/useVariableGeneration.ts`、`src/ui/game/useWorldGeneration.ts` | 自动与手动生成从同一入口读取本机配置与凭证库 |
| `src/ui/game/runtimeLog.ts`、`src/services/feedback/report.ts`、`src/services/feedback/contract.ts` | 日志、匿名序列化及接收端共享枚举和白名单，兼容旧记录 |
| `src/ui/game/GameScreen.tsx`、`src/ui/game/MobileDiagnostics.tsx`、`src/ui/game/RuntimeLogPanel.tsx`、`src/ui/game/workflow-feedback.css` | 工作流提示、手机诊断、主动跳转、复制单条与全部错误 |
| `src/app/App.tsx`、`src/ui/settings/SettingsPanel.tsx`、`src/ui/settings/AiConnections.tsx` | 仅在打开设置时选页、定位阶段或渠道，沿用未保存草稿保护 |
| `src/tests/ai-configuration-diagnostics.test.ts`、`src/tests/turn-coordinator.test.ts` | 错误分类、隐私、原有非配置诊断和真实工作流测试 |
| `e2e/ai-configuration-diagnostics.spec.ts` | 双端 Mock 生成、修正与恢复、复制和匿名预览 |
| `docs/ai-configuration-diagnostics/README.md` 及下方 6 张 PNG | 调用链、文案和实拍证据 |

## 验收与复核

- 逐阶段清空渠道或模型，确认预检请求数为零、草稿不变。关闭场外阶段时无需提供对应模型。恢复后只请求尚未完成的阶段。
- 通过浏览器输入行动、触发预检、点击修正、尝试关闭未保存修改、继续编辑和保存。比较 IndexedDB 中完整草稿及正式存档。确认保存没有自动重发，玩家点击继续后四阶段各请求一次。
- 用 Mock 让场外阶段首次失败，保留正文、实体和现场候选，再改为跟随未选择模型的正文配置。继续时定位到正文行，打开并关闭设置后，草稿逐字段相同，没有追加模型请求。
- 对照单条复制、全部复制和匿名预览的五个配置字段。用合成凭证、渠道名、渠道 ID、URL、未知键名、异常原文和伪造诊断验证白名单。反馈只预览并在本地验证 Schema，没有提交真实反馈。
- 验证损坏 JSON 仍原样留在本地。允许在原设置页修正可安全读取的局部错误，主动保存前不写入。无法确认结构、版本、渠道身份或凭证时只显示保护提示，避免空草稿覆盖原文。
- 全局文档校验在逐阶段预检之前。共享或未使用的坏渠道若无法唯一归属，显示全局 AI 配置。已关闭或已完成阶段免除的是运行前快照要求，整个配置文档的原有结构校验仍然生效。
- 实际执行结果及 CI 链接随 PR 描述更新。全部模型响应使用 Mock 或离线模拟。未验证真实服务商的网络、模型权限、余额或额度。

### Chromium 实拍

| 界面 | 日间 | 夜间 |
| --- | --- | --- |
| 桌面工作流 | [日间](desktop-day-config-error.png) | [夜间](desktop-night-config-error.png) |
| 手机工作流 | [日间](mobile-day-workflow.png) | [夜间](mobile-night-workflow.png) |
| 手机运行日志 | [日间](mobile-day-config-error.png) | [夜间](mobile-night-config-error.png) |

手机运行日志沿用现有深色诊断面板。手机工作流截图展示相同提示和行动输入区在两种主题下的位置。长名称与 320 像素窄屏另有独立用例。
