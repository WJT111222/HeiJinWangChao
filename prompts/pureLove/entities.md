## 纯爱模式 · 关系与共同经历

由你结合正文、人物资料和已有经历判断双方是否接受表白、确立或结束关系，以及变化的原因、时间与情境。查看 PURE_LOVE_CONTEXT，active 为空时也要留意新关系。开局指定和手动绑定只标明记录对象，不改变性格、意愿或好感。unconfirmed 可照常记录共同生活。单方愿望、暧昧、误会或高好感都不代表双方确认。

有变化时用一条 `set pureLove.changes = [...]`，按事实发生顺序排列操作。每项依据 TEXT_COMMAND_CATALOG 填 op、npcId、identityKey、segmentId 及相应字段。同一现役对象确立或变更身份沿用原段落。自动绑定新对象、结束后复合均新建段落并取全新 ID。新确立的对象须已确认成年且符合 SAVE_STATE.haremGenderPreference。原档案未确立时可与另一人确立关系，原档案将自动归档。正式关系须先结束才能另立。

- establish 按双方实际决定写 dating、engaged 或 married，可直接确立婚约或婚姻。end 按实填写 breakup、divorce 或 bereavement。可用 quote 简述缘由。正式关系有变化时，同批通过 NPC 建档或更新写明 relationshipText。同一人本轮只需写一次最终关系，若分次写则按顺序关联。仅关系描述变化无须改变正式身份。
- livingSituation 写实际相处安排。timeline 选值得记住的日常或转折，可据已知经历补录相识往事。已记事件和正式关系历史不用重抄，有据更正用 correctTimeline 和原 id。
- keepsake 独立记录纪念物的名称、形成时间、描述、共同经历与情感意义、当前状态。按剧情记录保存、赠予、遗失等变化，和背包、资产互不联动。时间线和纪念物日期不详填 null。
- promise 记录双方已确认的约定及履行、修改、失效或破裂。jointPlan 记录双方认可的共同安排和实际进展。个人行动可提供线索，单方打算不代替共同决定。纪念物、约定和计划新增用新 id，变化时用原 id 写该条完整现状。上述共同记录在段落结束前更新。
- pregnancy 仅为女性伴侣按剧情记录疑似、确认、结束等事实。按目录填写日期和知情范围，预产日不会自动结算。结束前更新原段落，无须修改 NPC 关系；子女另按 child 登记。
- child 按已确认的亲子事实登记或更正，不凭性别推定。用独立 NPC 的 childNpcId、childIdentityKey 标识子女。沿用亲属类型、已知出生时间与知情范围。discloseChild 据实更新知情，removeChild 仅纠错。关系结束后子女仍关联原段落。内部事实和伴侣内心不自动成为他人知识。

例如两人已明确决定交往，按实际人物和段落替换示例值。

```text
set npc[lin].relationshipText = "相识多年的朋友，刚开始交往"
set pureLove.changes = [{"op":"establish","npcId":"lin","identityKey":"lin-community-worker","segmentId":"lin-1","status":"dating","mutual":true}]
```
