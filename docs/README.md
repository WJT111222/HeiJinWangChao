# 《黑金王朝》文档索引

## V1.5.1 · 一城灯火，万般笔意

2026-12-31　[版本记录](../CHANGELOG.md#151) ｜ [发布说明](releases/v1.5.1.md) ｜ [游戏内公告](../announcements/current.json) ｜ [社区公告](releases/v1.5.1-community.md) ｜ [三端预览](releases/v1.5.1/README.md)

- [选择文学预设](../README.md#选择文学预设)　我即浪潮 · 1228 sexuelle、呼噜呼噜 v1.2.5、创世回廊 v0.91_3 的设置入口、旧版选择和自定义方案。
- [游玩指南](../README.md#游玩指南) ｜ [国际开局与时区复核](../README.md#选择开局和世界书) ｜ [人物联系与头像](../README.md#界面一览) ｜ [存档与备份](../README.md#存档与备份)
- [浮生权限](../README.md#遇见浮生) ｜ [故障协助与反馈范围](feedback/assistant-diagnostics.md) ｜ [AI 配置错误定位与修正](ai-configuration-diagnostics/README.md)

## V1.5.0 · 浮生相伴，万界启程

- [版本记录](../CHANGELOG.md#150) ｜ [发布说明](releases/v1.5.0.md) ｜ [游戏内公告归档](../announcements/history/1.5.0.json) ｜ [社区公告](releases/v1.5.0-community.md) ｜ [双端截图](releases/v1.5.0/README.md)
- [两条集成线的联合验收](releases/v1.5.0-integration.md) ｜ [助手设计历程](AI_ASSISTANT_DESIGN.md) ｜ [助手扩展](ASSISTANT_DEVELOPMENT.md) ｜ [全球化地理资料](globalization/README.md)

以下文档包含历史阶段报告。对应版本请以各篇的基准提交为准。

## 设计审查

- [TavernHelper 兼容运行时 · 预设接入与源码审计](tavernhelper-compat/README.md)

## 现行入口

- [项目介绍、运行及当前里程碑](../README.md)
- [自定义源码授权协议（中英对照）](../LICENSE.md) · [第三方来源与许可](../THIRD_PARTY_NOTICES.md) · [授权边界与待确认事项](LICENSE_AUDIT.md)
- [当前架构和状态安全边界](CURRENT_ARCHITECTURE.md)
- [动态世界事件生命周期（当前规则，替代Event的旧OR规则）](WORLD_EVENT_LIFECYCLE.md)
- [M6 API 模型列表兼容专项任务](API-MODEL-LIST-COMPATIBILITY.md)（主体已随 PR #27 合并；最终加固及真实服务边界见补充报告）
- [项目变更记录](../CHANGELOG.md)
- [三阶段上下文 V2：字段对照、回归与输入体量](THREE_STAGE_CONTEXT_V2.md)
- [三阶段共享记忆召回 V2：算法、来源、预算与200回合验证](SHARED_MEMORY_RECALL_V2.md)
- [三阶段上下文预算与检查器 V1：最终消息、重复体量与规模测量](CONTEXT_BUDGET_INSPECTOR_V1.md)
- [UI-2「城市长夜」设计、实施与验收](main-screen-city-night/IMPLEMENTATION.md)
- [UI-1「夜幕金印」实施报告与视觉验收](ui-night-seal/README.md)（Draft PR #76，待复审）
- [运行中的提示词结构](../src/prompts/README.md)、[Prompt 资源库与历史说明](../prompts/docs/README.md)
- [工作流模块与阶段说明](../src/workflows/README.md)

## 历史资料（只供追溯）

- [V0.1 游戏设计规范](黑金王朝_V0.1_游戏设计规范.md)
- [V0.1 技术开发与实施计划](黑金王朝_V0.1_技术开发与实施计划.md)
- 根目录 `DEVELOPMENT.md`、`M1-DEVELOPMENT.md`、`M2-DEVELOPMENT.md`、`M3-*-DEVELOPMENT.md`、`M4-*-DEVELOPMENT.md`、`M5-*-DEVELOPMENT.md` 是对应阶段的**完成时快照**，不是仍待执行的开发命令。

旧文若要求“强制灾难开局”“M5-P5/P6 尚未开发”或“所有 NPC 完整档案永不清理”，均以 PR #22/#23 的现行实现为准，不要从历史草案倒推当前行为。

## 尚未排期的未来产品需求

- [Issue #6：未来 15 项、三款永久免费 DLC](https://github.com/WJT111222/HeiJinWangChao/issues/6)
- [Issue #24：「我的势力」模块](https://github.com/WJT111222/HeiJinWangChao/issues/24)
- [Issue #8：M7 UI/UX 改版](https://github.com/WJT111222/HeiJinWangChao/issues/8)

**阅读原则**：当前源码 / 已合并 PR ＞ 历史设计文档。更改产品规则需要另立实施范围、测试与独立 PR；文档归档不授权自动开发。

- [三阶段工作流与全局反馈：设计稿、实现比对及回归报告](workflow-feedback/README.md)
