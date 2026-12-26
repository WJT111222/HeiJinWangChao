# PR #468 渠道默认模型 ID 手动修正验收

## 审查基准与复现

在 `da72088bae139c6711c6d43e12b200b8d777e706` 上，分别给五种协议保存带首尾空格的默认模型，通过游戏内的「发送 → 前往设置」进入修复草稿。桌面、手机各 5 次均命中 `model_whitespace`。原配置未改写，保存不可用，模型请求为零。见[十次浏览器记录](before.json)。

|基准页面|桌面|手机|默认模型输入框 / 清除键|
|---|---|---|---|
|OpenAI 兼容（Gemini、Anthropic、DeepSeek 同样缺入口）|[桌面](desktop-original-channel-openai.png)|[手机](mobile-original-channel-openai.png)|0 / 0|
|Vertex AI|[桌面](desktop-original-channel-vertex.png)|[手机](mobile-original-channel-vertex.png)|1 / 0|

原来的诊断能选中损坏的渠道。设置页会查找「默认模型 ID」输入框，但普通渠道仅在 Vertex AI 或专属配置下渲染该字段。「模型分配」编辑的是任务模型 `routes[stage].modelId`，无法修正 `channels[].defaultModel`。因此正式配置校验仍会拒绝保存。

## 修复后操作和结果

修复入口跟随**已保存的渠道 ID 和原始错误**。普通渠道的正常布局保持不变，Vertex AI 复用自己的单个输入框。玩家可直接改值或点「清除」。草稿的即时错误消失后，输入框仍保留。放弃修改可还原坏值，保存成功后退出修复状态。浮生专属编辑器沿用原入口。

|协议及初始条件|玩家操作和保存后结果|桌面|手机|
|---|---|---|---|
|OpenAI 兼容，首尾空格，场外与网络依赖默认模型|清除后保存仍禁用。进入模型分配为场外与网络填写 `world` 后保存，渠道默认模型为空|[日间](desktop-day-default-openai.png) · [清除后](desktop-day-default-missing.png)|[日间 320px](mobile-day-default-openai.png) · [清除后](mobile-day-default-missing.png)|
|Gemini，零宽字符 U+200B|连续输入 `fixed` 和 ` model`，中途不失焦，保存为 `fixed model`|[夜间](desktop-night-default-gemini.png)|[夜间](mobile-night-default-gemini.png)|
|Anthropic，未使用渠道，201 个字符|提示最多 200 个字符。改值后正常保存|[日间](desktop-day-default-anthropic.png)|[日间](mobile-day-default-anthropic.png)|
|DeepSeek，阶段均已指定模型|清除后直接保存，原任务模型不变|[夜间](desktop-night-default-deepseek.png)|[夜间](mobile-night-default-deepseek.png)|
|Vertex AI，控制字符 U+0001|改值后保存，修复前后各有一个输入框|[日间](desktop-day-default-vertex.png)|[日间](mobile-day-default-vertex.png)|

五组均从运行诊断进入对应渠道。测试夹具只构造初始错误和模拟模型响应，修正通过输入、点击、选择及保存完成。每组比较保存前后的完整配置、参数、其他渠道、独立和跟随路由、历史独立选择、两种浏览器存储中的凭证及专属配置。刷新后再次比较并调用正式读取入口。没有访问真实模型或验证示例模型在供应商处的可用性。

## 其他实际交互

- 两个渠道同时损坏时，修正一项仍无法保存。放弃后原值完整保留，逐个修正可一次保存。两个标签页同时编辑同一坏值时，后提交者收到冲突提示，先保存的版本保留。
- 原回合已有正文和候选时，修复返回后完整对比行动、草稿和正式存档。保存不触发生成，玩家主动继续才补跑场外。见[桌面原回合](desktop-night-default-return.png)和[手机原回合](mobile-night-default-return.png)。开局测试另行覆盖清除默认模型后重新填写并手动继续。
- 窄屏实测覆盖 320 × 640，模拟软键盘将可视高度收至 360。开发首轮 12 项中 11 项通过，1 项发现提示被保存栏遮挡，调整定位期间仍复现。聚焦时收起保存栏中重复的草稿说明，保留保存、放弃和错误反馈，按可视区域变化重新定位。原有可见性、控件命中及焦点断言保留。见[缩小可视区域](mobile-day-default-keyboard.png)。此项模拟可视区域变化，未使用实体手机键盘。设置沿用日夜共用的浅色纸张面板。

## 回归记录

|实际执行|结果|
|---|---|
|修复后的双端浏览器单轮|18/18 通过|
|同一套 9 个场景在两端分别连续五轮|桌面 45/45、手机 45/45，零重试。[逐项记录](five-runs.txt)|
|AI 配置、渠道、凭证、路由、诊断、反馈及工作流等专项|34 个测试文件，987/987 通过|

五轮复现命令为 `npm run test:e2e -- e2e/ai-configuration-diagnostics.spec.ts e2e/automatic-settlement.spec.ts --grep 默认模型修复 --repeat-each=5`。开局场景另由现有 `@ui-webkit` 分级任务执行。该提交的工程检查、其他浏览器回归及 GitHub 回执汇总在 [PR #468 验收报告](https://github.com/WJT111222/HeiJinWangChao/pull/468)。
