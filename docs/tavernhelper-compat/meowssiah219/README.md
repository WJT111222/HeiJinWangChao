# 小猫之神 2.1.9-3 独立适配

在「设置 → 文学预设」中，`小猫之神` 和 `小猫之神 · 2.1.9-3` 是两个可分别选择的版本。旧版保留原 ID、发行资源、设置与方案；新版使用独立 ID、资源和方案存储键。切换版本不会迁移或覆盖另一版的设置。

新版原件 `Meowssiah-2.1.9-3.json` 的 SHA-256 为 `1158d862e2dfbfd0a045ff48f1187fa70ac5f8eb4f9d1bc203a661984bcc4f42`。适配后的资源保留 54 个排入正文顺序表的条目中的 50 个，以及 8 条正则记录和两份默认禁用的原脚本；4 个输出格式条目由黑金王朝正文协议接管。[逐条映射](inventory.md)与[来源摘要](../../../experiments/meowssiah219/SOURCES.json)记录资源变化。可运行 `python3 scripts/adapt-meowssiah-219.py src/presets/meowssiah219/v2.1.9-3.json` 重建新版资源和摘要。

两个版本沿用游戏内正式存档事务。新版使用独立的隔离正文处理器，静态执行原件的 `FinalRequestProcessing` 与 `OutputPreprocessing` 函数。原件生成的消息、工具声明和调用顺序交给新版专属出站适配器按 OpenAI、DeepSeek、Gemini、Claude 各自协议编码，正文仍由 `soliumbra_reply.game_content` 交付。此链路只在新版正文阶段启用，其他生成阶段和旧版链路不受影响。原件的两份 TavernHelper 辅助脚本仍默认禁用。

请求处理器的缓存留在页面内存中，不写入正式游戏存档；页面刷新或时间线不连续时重建。模型若调用 `context`，其结果由本地提供，随后的模型继续请求与用量分别记录，并服从同一次生成取消信号。新版原件、来源摘要、作者声明、处理器源码和 GPLv3 许可在控制台单独提供。[作者声明](AUTHOR.txt)与[第三方署名](../../../THIRD_PARTY_NOTICES.md)随仓库保留。
