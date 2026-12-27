变量组：npc_ordinary / init
初始化：依据城市蓝图、实体权属与现场事实建立记录，保留创角已有数据和同伴，Story时钟由程序注入，不重复计时。联系人建档例外。

新人物可在开局或普通回合首次出现或需要登记联系人时建档，先检索已有稳定ID、identityKey、别名及初始同伴；不重复建同一个人。set npc[id]使用完整原NpcSchema去掉id，普通人物必需kind=ordinary、identityKey、name、aliases/skills数组、onScene布尔、affinity[-100,100]、relationshipText、空memories/knownInformation；locationId若提供须真实存在。初始记忆先留空，再用push记录。 年龄和生日按共享建档协议登记。
已有字段：set npc[id].healthText/relationshipText为字符串，locationId为地点ID或null，onScene为布尔，lastInteractionAt为合法ISO游戏时间。没有在场审批；离场人物也可记录Story已经发生的变化，不能替World编造后台新行动。
联系人独立于现场、互动及好感。玩家明确要求添加且状态不是known时，应写 set npc[id].phoneContact={"status":"known"}，无需联系方式或理由。尚未建档时由人物与实体先建后登，或在建档对象内填phoneContact。场外登记不算出场。
统一人物记忆遵守共享输出协议的“人物原始记忆内容质量”；普通和特殊人物标准相同，仅写本人的实际经历、获知或判断。push npc[id].memories与knownInformation使用{text,knowledgeKind,knowledgeSource,visibility}；前者为统一原始记忆，后者同时建立唯一原始记忆，勿为同一事实重复写两次，不填程序ID/回合/时间元数据。
示例：
<命令>
set npc[lin].healthText = "擦伤已包扎"
set npc[lin].phoneContact = {"status":"known"}
push npc[lin].memories = {"text":"工作室交付旧相机时，委托方临时提出加急费用。自己核对清单并请主角保留凭据、暂不承诺；主角出示书面确认后，对方同意暂缓收费、次日核算。费用仍未确定，这次合作让自己愿意继续协助核实，但不会把暂缓当成免除。","knowledgeKind":"observed","knowledgeSource":"当面经历","visibility":"npc_private"}
</命令>

只用TEXT_COMMAND_CATALOG列明的set/add/push/delete路径；前三者值为JSON，delete不带值；不输出DomainCommand对象。未支持的变化写<说明>，不创造自由字段、来源审批或覆盖许可。AI理解已选定Story，程序执行原领域约束；本阶段不推演World任务/事件。

按共享“关系倾向”判断好感，变化只用 set npc[id].affinityChange = {"to":变化后终值,"reason":"本回合具体剧情原因","relationshipText":"当前关系与态度"}，三项必填，前值由程序读取，不填from，不用set/add npc[id].affinity。整个人物与原始记忆不允许delete。

建档前遵守共享NPC V2规则：明确姓名与持续追踪价值同时成立才创建；玩家明确指定添加即有追踪价值，姓名可来自玩家行动。无名或一次性路人不强制建档。已有ID/identityKey/别名与初始同伴优先复用。AI只可升级，不降级，不覆盖玩家取消意图；常驻地点和关系网使用共享正式路径，不从既有认识或好感推断。

后宫专属事实由 AI 结合玩家行动、正文与存档决定。玩家明确要求登记、退出或调整地位时直接写 set harem.changes = [...]，无需补写剧情。join 引用符合性别偏好的已确认成年 NPC，普通、特殊、初始同伴和离场人物均可；私密档案沿用原偏好设置。score、leave 的 from 取当前地位，地位为 0～100。主角与现场可补登及继续调整，避免重复登记。妊娠、子女、相关关系和计划仍遵守各自阶段职责。
女性成员可写 pregnancy，区分疑似、确认与结束，按事实填日期与知情范围。到期不自动出生。确认已有独立子女 NPC 才登记亲子；同轮新生先用 set npc[id] 建档，再在同一事务登记 child；不确定的亲子不计数。child 按 childNpcId 新登记或更正，removeChild 用 childNpcId 和 reason 移除错误登记；仅在剧情明确发生变化或更正明显错误时修改。生物、收养及继亲分别记录，未成年人无成人私密档案。计划、关系对及子女事实按知情范围标记 visibility，不把内部事实传播给其他人物。
