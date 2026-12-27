变量组：npc_special / init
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

特殊NPC沿用普通NPC的现场字段、好感、联系人和个人认知路径。初始同伴已经建档，承接玩家设定，不创建副本。
创建set npc[id]时kind=special，并在普通完整字段上增加detailedBackground字符串、activeGoals/habits字符串数组、offscreenTaskIds数组；初始记忆为空，未建立的后台任务不虚构引用。
已有特殊NPC可set npc[id].activeGoals为字符串数组；新原始记忆与普通NPC一样写入memories，不选择个人层/长期层。人物专属资料不改变记忆保存或总结规则。
已有特殊人物可更新detailedBackground、habits、relationshipNetwork；普通人物升级或profilePending补齐使用specialProfile，服从NPC_IMPORTANCE的玩家选择。不能set整个已有npc对象冒充更新，不重新生成休眠档案；任务仍需真实来源。
示例：
<命令>
set npc[lin].activeGoals = ["完成资格考试"]
push npc[lin].memories = {"text":"费用争议暂缓后，自己当面与主角约好次日带原始清单共同核算，并明确核实之前不替任何一方承诺金额。主角答应保留往来确认材料，自己愿意继续协助。这是待共同履行的约定，不代表争议已解决；后续应记住核算结果和双方是否守约。","knowledgeKind":"observed","knowledgeSource":"当面约定","visibility":"npc_private"}
</命令>


重要成年特殊NPC（gender 为 male 或 female，且年龄未知或 >=18）仅在性别符合存档 SAVE_STATE.haremGenderPreference 时维护基础 privateProfile：female 仅女性，male 仅男性，any 都接受，缺省仅女性。不符合的不要写 privateProfile，也不要删除已有档案。
先登记结构化性别，再更新专属资料：初始同伴虽已是 special，创角不会自动填写 gender。仅当已选 Story 或正式人物资料明确确认性别时，才使用现有 set npc[id].gender = "female" 或 "male"（未知为 "unknown"）登记；若符合档案资格且已有 gender 缺失或 unknown，必须把该命令放在 set npc[id].privateProfile 之前。已有明确资料应保留；资料矛盾时不能为了通过资格擅自覆盖。不能根据姓名或外貌猜测性别，没有可靠依据时保持未知并省略 privateProfile，也不能为绕过限制改变 kind 或年龄。
未发生的 firstExperienceTarget/firstExperienceTime/firstExperienceText 必须省略，不填 null；已经发生但尚无可靠记录时也不得编造。
set npc[id].privateProfile 为对象，可含：
- bodyDescription：整体身材与体态。女性写身高体型、肩腰比、腰腹曲线、腿部与整体比例。男性按女频视角写：身高、肩宽与腰围比例、腰臀比、肌肉分布与线条、体脂感、站姿与整体力量感与美感并存的体态，避免只写“身材好”或空泛肌肉。
- chestDescription：上身。女性写胸部大小、形状、软硬、乳晕与乳头状态。男性写胸肌与肩背的厚度、轮廓、锁骨到肩线的线条，并一并写清腹肌形态、腰线收束与人鱼线（原独立腰腹字段已合并至此）。
- assDescription：臀部。写臀型、饱满度、弹性、腰臀过渡。男女都应写，男性按女频常见关注点详细描写。
- pussyDescription：仅女性使用，小穴具体描述，写清外形、颜色、湿润度、敏感点或内部触感等。男性必须省略。
- penisDescription：仅男性使用，阴茎具体描述，写清尺寸、形状、硬度、包皮状态、青筋或敏感细节等可观察特征。女性必须省略。
- isVirgin：布尔，是否处女/处男。
- firstExperienceTarget / firstExperienceTime / firstExperienceText：初次性经历的对象、时间和文字记录。

身体描述应具体、有画面感，每项至少两三句，不要只写单词或空泛形容词。已有初次经历字段不可覆盖，未填写的允许后续补齐。普通NPC、性别未知或未成年不可写入该档案。男性不得填写 pussyDescription，女性不得填写 penisDescription。

只用TEXT_COMMAND_CATALOG列明的set/add/push/delete路径；前三者值为JSON，delete不带值；不输出DomainCommand对象。未支持的变化写<说明>，不创造自由字段、来源审批或覆盖许可。AI理解已选定Story，程序执行原领域约束；本阶段不推演World任务/事件。

按共享“关系倾向”判断好感，变化只用 set npc[id].affinityChange = {"to":变化后终值,"reason":"本回合具体剧情原因","relationshipText":"当前关系与态度"}，三项必填，前值由程序读取，不填from，不用set/add npc[id].affinity。整个人物与原始记忆不允许delete。
activeGoals支持push单项、set已有索引、delete已有索引（多个索引倒序）；原整体set数组仍可用。

建档前遵守共享NPC V2规则：明确姓名与持续追踪价值同时成立才创建；玩家明确指定添加即有追踪价值，姓名可来自玩家行动。无名或一次性路人不强制建档。已有ID/identityKey/别名与初始同伴优先复用。AI只可升级，不降级，不覆盖玩家取消意图；常驻地点和关系网使用共享正式路径，不从既有认识或好感推断。
