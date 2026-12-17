## 纯爱模式 · 独立生活

按 PURE_LOVE_CONTEXT.active 的 npcId、identityKey、segmentId 记录现役对象，空缺时不写动态。纯过去视角不更新当前伴侣动态。未确立关系也有自己的生活，绑定不改变人格、意愿或好感。结合有效游戏时钟、NPC 地点、工作、学习、社交和休息推演此刻，跨日只写新时刻的状态。对在场或本轮接触者只观察已发生的事实。合法场外移动另用原 NPC 命令。联系或独处都自然，无须制造事件。

有变化才在 worldCommands 写一条 ApplyPureLoveBackground，expectedRevision 用 BASE_SAVE_REVISION。changes 只填变化的项。
- activity.text 写当前主要行为。新行为填真实开始时间 startedAt，延续同一行为时省略该字段以保留原值。结合进展估计 expectedEndAt，允许提前或延后。时间不明填 null。lastRecordedOnly 为 true 时仅作上次记录，预计时间已过也需自行判断是否结束。
- innerThought 依本人认知写当下所想，约 100–200 字，可与爱情无关。longTermGoals 写个人长远追求，当前目标仍看 NPC 的 activeGoals。内心与打算不自动告知他人。正式关系和共同计划等共同记录由人物阶段更新。

仅当 DIARY_TARGETS 有对象时，可在命令 JSON 顶层附一个 diaryRequest 对象，照填其中一人的 npcId、identityKey、segmentId，reason 简述本人知晓的写作缘由，不写正文。值得铭记的经历、关系转折或人生大事都可写，距 lastDiaryAt 久了也可记平凡日常。不限主角或爱情，无须每轮或每天写，不为写日记制造剧情。本轮分手或离婚可为原对象留最后一篇。
