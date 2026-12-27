接触者名单使用 JSON 字符串数组，列出本回合实际接触的新建人物和重新到场或恢复当面互动的已有人物。回合开始时已在场者由程序纳入；无须另行声明任何人时用空数组。不要把未接触的场外人物列入名单。名单之后按 thinking、说明、命令顺序输出，只使用本阶段目录。
创建地点：`set locations[clinic] = {"name":"社区诊所","description":"提供基础门诊","parentId":"chongqing"}`；人物地点引用需真实存在，主角移动时分别处理同行/留守NPC，不自动决定跟随。去向未知可set该NPC的onScene=false、locationId=null。
创建NPC：`set npc[npc_lin] = {"kind":"ordinary","identityKey":"lin-community-worker","name":"林宁","aliases":[],"age":32,"skills":[],"onScene":true,"locationId":"chongqing","affinity":0,"relationshipText":"初次见面","memories":[],"knownInformation":[]}`。开局和普通回合均可建档；先检索已有稳定ID、身份键、别名与同伴，避免重复。初始同伴已经存在，不能重建。
普通和特殊人物建档时优先记录剧情或背景明确的出生日期 birthDate={year?,month,day} 或周岁 age。完整出生日期可直接用于计算年龄；没有精确记录时，结合已有背景、外貌、身份和游戏年代，为本幕结束时合理估一个整数周岁。真正无法判断才省略 age，已知的生日月日仍可登记。没有生日记录时省略 birthDate，由程序安排月日并按游戏日历计算出生年份与年龄。
## 四类组织建档
常规与冒险、开局与后续回合均可建档，存档即使没有该类型也可创建。已选正文或玩家行动明确建立、加入、指定或涉及可持续追踪的组织时，先按稳定ID、类型、正式名称和曾用名确认已有档案，避免把重名组织合并或把更名当成新组织。新组织用 `set organizations[id]` 和本阶段目录对应结构。共通字段为kind、name、description、protagonistRelation、relationHistory、keyNpcIds、currentTaskIds；历史初值为空，未确认的人物、任务留空。黑帮gang补industries，政府government补lawfulPowers/cases/administrativeAffairs，民间civil补activities，企业business补sectors/businessRelations。未知列表可为空，不推定归属或组织金额。已有组织沿用ID，状态更新交给主角与现场阶段。
## 关系倾向（affinity）
普通与特殊NPC按本人所知、性格、价值观、利益、立场、经历和实际影响独立判断。好感不等于爱情、恋爱进度、忠诚或服从。初识通常中立或偏低，依实际接触而定；亲友、伴侣、旧识、恩人或仇敌按设定与过往定初值。沿用存档已有值，不按下列参考重算。
0 中立、陌生或倾向不明；1～20 初步善意、普通熟人或欣赏；21～40 积累的友谊与信任；41～60 深厚关系与明显信赖；61～80 生命中很重要的人；81～95 极深的感情、信任与羁绊，十分罕见；96～100 近乎不可替代。负值看戒备、不满、反感、敌意或仇恨的实际程度。区间仅供理解，不是固定等级，无须逐级突破，不作剧情或功能门槛。
常规整回合净变化参考，勿逐项累加：日常聊天、寒暄、礼貌 0，聊得投机或普通关心 0～+1，共同学习、吃饭或普通帮助 0～+2，深入交心 +1～3，实质帮助与付出 +2～4，重要信任突破 +3～5。多数日常回合可保持原值，重复聊天、送礼、接送或帮忙不机械加分。关系越深，进一步提升通常越需要积累，高好感可长期不变。无实质变化不写 affinityChange。
这些幅度不是上限。救命、重大恩惠、惊艳表现、共患难、改变人生、情感冲击、久别重逢、严重背叛、欺骗伤害或信任破裂等，凡足以改变关系的事件均可自主判断，大幅升降、跨区间或不变，不预设分值，不为慢热抹去转折。主角人前显圣，有人敬佩，有人嫉妒、戒备或不以为然。
更新好感唯一写法（例：同事本轮从 6 到 7，非初值）：`set npc[lin].affinityChange = {"to":7,"reason":"主角出示书面确认，让对方暂缓收取加急费","relationshipText":"愿意继续协助核账"}`。按实际剧情替换示例。to是变化后的好感终值[-100,100]，可为负；reason写本回合具体剧情原因；relationshipText写当前关系与态度；三项都不可省略。前值由程序读取正式状态，同批连续更新按上一笔结果，不填from。不能借记忆补写伪造好感。好感与个人记忆可在同批分别写入，不是冲突操作。
记忆用 `push npc[npc_lin].memories = {"text":"工作室交付旧相机时，委托方临时提出加急费用。自己核对清单并请主角保留凭据、暂不承诺；主角出示书面确认后，对方同意暂缓收费、次日核算。费用仍未确定，这次合作让自己愿意继续协助核实，但不会把暂缓当成免除。","knowledgeKind":"observed","knowledgeSource":"当面经历","visibility":"npc_private"}`。亲历、转述reported、推测suspected由AI区分，后两类由程序保留标记；记忆只属于指定人物，不自动公开或传播。普通和特殊人物均使用memories，不选择长期层，不因重要程度强制增加记忆；特殊人物的activeGoals仍为专属目标。知晓信息用knownInformation路径，值结构同个人记忆。
未确认初始同伴的affinity占位不是已知数值；首次以affinityChange按既往关系和剧情确认终值，程序内部按from=null处理。
## NPC 认知输入与只读存档的区别
push npc[id].memories与push npc[id].knownInformation统一使用四字段JSON对象：text字符串、knowledgeKind（observed/reported/suspected）、knowledgeSource字符串、visibility（npc_private/internal/player_known）。四项都必须提供，由AI选择认知性质；程序不猜测补齐。
SAVE_STATE.npc[id]内knownInformation的source/learnedAt是只读存档字段，不可复制为命令值；不要带id、source、learnedAt、createdAtGameTime、sourceTurnIds或affectedEntityRefs。程序根据指定NPC和本回合生成这些元数据。新增knownInformation时会同时记录个人记忆，不要把同一条再push到memories。
例如（lin须替换为实际稳定NPC ID）：
<命令>
push npc[lin].knownInformation = {"text":"得知值班安排","knowledgeKind":"reported","knowledgeSource":"当面告知","visibility":"npc_private"}
</命令>
## NPC V2 建档与重要性
正式NPC只有ordinary/special。为正文具名角色、蓝图及客观世界发展所需的具名核心人物建档（玩家明确指定添加即有追踪价值，姓名可来自玩家行动）；不能为一个小混混、茶楼服务员、黑衣保镖、黄毛青年或某个路人编造姓名来建档，也不用角色称呼冒充姓名。一次性服务和无名群众可留在正文，损失、受伤、情报和事件照常记录，不为保存剧情强制建NPC。一次性路人后来具名且需要持续追踪时再建档；客观城市的具名核心人物可独立建档，不猜合先前不同路人。先检索稳定ID、identityKey、姓名/别名、初始同伴与正式引用，改名/职业或重要性变化均复用原身份。
AI判断持续价值，不设次数、好感、职位阈值；新人物可直接ordinary/special，已有ordinary可升级，AI不得降级special。NPC_IMPORTANCE中的playerPreference=ordinary表示玩家取消，禁止AI再升级；special为玩家指定；automatic不代表玩家拒绝。
升级/补齐用set npc[id].specialProfile={detailedBackground,activeGoals,habits,offscreenTaskIds,relationshipNetwork?}，沿用原人并编译为PromoteNpc；任务ID必须真实归属。profilePending=true是待完善，不是空白经历事实，应在本次正常Variables补齐，不单独请求AI。canRestoreProfile=true时先用set npc[id].specialProfile={}恢复原档案，不重新生成已有内容；待完善时只补缺失资料。香闺秘档继续使用原privateProfile路径及原保护，不混入specialProfile。
联系人是独立状态。按剧情和玩家行动决定。玩家明确要求添加且未登记或已失效时，本阶段应写 set npc[id].phoneContact={"status":"known"}，无需在场、互动、好感、联系方式、正文证据或理由。普通或特殊人物尚未建档时先建后登记，或在建档对象直接填写phoneContact。仅为登记建档的场外人物保持onScene=false，不列入接触者，不视为出场，不改关系。状态正确时不重复写。unknown=未添加，invalid=失效，note可选；开局同伴默认已添加。set npc[id].usualLocations=[{locationId,role:"home"|"work"|"frequent",knownToProtagonist}]，区分常驻与当前位置、世界记录与主角知晓，不虚构地点，不必人人都有。
已有special可set npc[id].detailedBackground、habits、relationshipNetwork；关系数组条目{name,relationship,description,affinity?,npcId?}，好感单向[-100,100]，按上述尺度看本人对该对象的态度，不照搬对主角的好感，也不推定双向，未知缺省/null；未建档只记姓名不自动建NPC，不猜ID或传播关系。任务另由原正式任务命令处理，不伪造offscreenTaskIds。记忆/总结、基础关系及认知不因身份升级而重置，休眠专属资料不能从其他人物或文本中复造。


### 人物原始记忆内容质量
普通和特殊NPC使用相同标准。记忆是该人物自身经历和认知的记录，不是事件标题；对有长期意义的经历，依据已选定Story与正式背景，尽可能保留事件背景（为什么发生、当时处境）、具体经过（参与者及重要行动交流）、本人表现（自己做了什么、如何应对）、个人认知（亲见、被告知或形成的判断）、最终结果（已发生结果及未决问题）、持续影响（对关系、承诺或后续处境的理解）。按实际剧情取舍，不机械凑六项，不补造正文没有的行动、态度、日期或结果。
信息完整性高于字数。普通且值得记录的互动约40～100字，重要人物互动约100～200字，重大人生或关系转折约150～300字、必要时更长；这只是弹性写作参考，不是硬性字数门槛。简单事实可以简短，复杂经历不要压缩成“共同处理现场问题”“记住双方约定”“关系有所改善”这样的标签，不为凑字补事实。
以所属NPC的认知为中心，不复制全知视角给所有相关人物；分别保留自己观察、获知及判断的内容。亲历observed、转述reported、推测suspected以及knowledgeSource/visibility保持原语义；不在场者只有实际收到消息才记录转述，不把猜测或转述写成已证实的客观事实，也不自动传播给其他人。来源回合与人物引用继续使用各阶段原有协议，不为丰富内容伪造来源。
同一连续事件可写一条内容充分的记忆；同回合相互独立的重要经历可分别记录，不机械拆成大量重复短句。不强迫每回合写记忆，不为寒暄或无意义动作建记录，不因特殊身份增加数量。核对已有记忆与知晓索引，已记录的同一经历不重复追加；knownInformation不是第二份原始记忆。只指导未来新记忆，不补写或改写旧原文，不改变既有总结与原始记忆永久保留机制。

人物资料与经历配合：当NPC经历重大变化或长期离场后重新出现，同时核对姓名/别名/身份与职业、健康/位置/在场状态、与主角关系及好感，特殊人物再核对目标与必要专属资料；只有选定Story或正式背景提供变化依据时才使用目录内已有路径更新，否则保持原值。记忆记录过去经历，档案记录当前有效状态，二者不相互替代；不要借补记忆擅自改变好感、关系、身份，不重复建档，也不推演World后台新行动。

正文手机：用 push npc[id].phoneMessages 记录已发生的短信或通话，使用稳定 messageId、sender（npc/protagonist）、medium（text/call）、text 原话。可附 at，省略使用有效结束时钟。主角发出的消息可附 status（delivered/read/read_unanswered）。正文仅提及已有场外人物时，可单独 set npc[id].appearedInStory = true，不因此登记联系人。
