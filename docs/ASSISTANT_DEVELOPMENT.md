# 助手扩展指南

当前只有两个可选身份，默认浮生和一位玩家自定义助手。玩家从智能助手窗口顶部的名字进入“助手与形象”。所有字段都可以留空。“恢复默认配置”先重置草稿，点“保存并使用”才生效。切换、改名、换头像和重置都保留会话。确认删除会清理该自定义助手在本浏览器首页和所有存档中的会话，不影响已经完成的游戏操作。

## 新增角色时从哪里改

| 关注点 | 入口 | 约定 |
| --- | --- | --- |
| 名称与配置 | [character.ts](../src/assistant/character.ts) | 显示名可以重复和修改。自定义助手使用稳定 UUID，配置每次保存更新 revision。名称为空时用“自定义助手”。 |
| 身份、人格、语言 | [prompts.ts](../src/assistant/prompts.ts) 的 `characterLayers` | 浮生从三个定稿资源原样读取。自定义字段逐项回退，沿用凭据脱敏。初始问候语、头像和角色 ID 不作为设定送入模型。 |
| 选择与呈现 | [CharacterPicker](../src/ui/assistant/CharacterPicker.tsx)、[CharacterEditor](../src/ui/assistant/CharacterEditor.tsx)、[Introduction](../src/ui/assistant/Introduction.tsx)、[CharacterAvatar](../src/ui/assistant/CharacterAvatar.tsx) | 保留单个游戏入口。手机用纵向初见页和全屏编辑，桌面用左右分栏。上传走现有位图校验，以 ArrayBuffer 和 MIME 类型存入本机助手库，展示时创建 Blob，同一头像的 URL 在最后一个展示组件卸载时释放。 |
| 会话与生命周期 | [threads.ts](../src/assistant/threads.ts)、[useAssistantProfile](../src/ui/assistant/useAssistantProfile.ts)、[AssistantDialog](../src/ui/assistant/AssistantDialog.tsx)、[useAssistant](../src/ui/assistant/useAssistant.ts) | 切换身份或存档实例重建会话控制器。修改同一角色只更新设定并停止旧任务。选择器保留打开时的配置版本，写入在同一事务中比对。 |
| 知识与工具 | [assistantKnowledge.ts](../src/assistant/settings/assistantKnowledge.ts)、[session.ts](../src/assistant/session.ts) | 只登记公开的功能说明、别名和来源。使用原有能力注册。程序只将本次玩家问题与本会话的相关记录用于委托判断，角色字段不进入授权参数。 |

后续增加官方角色时，先给每个官方角色分配不可变的标识，单独保存其定稿文本和经确认的形象。将当前单槽的 `active` 选择映射成角色标识，兼容旧记录中未配置、浮生和自定义三种状态。为新官方角色划分独立会话键，保留浮生原键、自定义 UUID 及精确删除范围。选择、显示与三层文本根据同一个标识解析。只有自定义槽需要玩家编辑和删除入口。

新增业务能力时在业务模块登记知识、工具及其处理器。所有角色共用 `readSession → runTask`、模型快照、会话召回、工具协议、操作回执与撤销机制。不要在模型适配器、权限判断或游戏生成请求内追加角色分支。助手的私有字段不会写入正式提示词、世界书、剧情和游戏备份。

## 验证

- 运行 `npm test -- src/tests/custom-assistant src/tests/assistant`，核对旧会话键、删除回滚、过期保存和五协议的实际系统消息。对同一次工具调用分别给出假设、不同金额和准确委托，核对余额及回执。
- 运行 `npm run test:e2e -- e2e/assistant-*.spec.ts --workers=1 --retries=0 --forbid-only` 和 `npx playwright test -c playwright.assistant-webkit.config.ts`。模型使用 Mock。检查跨档、同 ID 覆盖导入、刷新、切换时的待处理任务、模型请求计数、长提示词与触控布局。
- 运行 `npm run prompts:check` 和 `npm run check`，再核对双端核心关卡。浮生的定稿、原有会话和游戏生成请求基线均应保持不变。详见[设计与实拍](AI_ASSISTANT_DESIGN.md#109-自定义助手)。
