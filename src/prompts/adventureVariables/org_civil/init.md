变量组：民间组织 / init
依据城市客观格局和已有记录建立有实际作用的组织。宗旨、成员、支持者与活动范围按原民间结构，不夸大公共影响。
新组织用set organizations[id]与目录中的本类对象；先确认稳定ID，引用用实际已存在的档案。
遵守共享“势力组织当前状态”：已有组织用set organizations[id].state局部更新missionText/supportersText/membershipText/activities/activityAreaText/publicInfluenceText及共通字段；不重新set整个已有实体。主动核对并记录有依据的变化。管理层、稀疏关系、明确NPC关联与金额依据遵守共享协议。与主角关系仍用set organizations[id].protagonistRelation={relation,reason}，未接触可为闻所未闻。
示例：
<命令>
set organizations[org_local] = {"kind":"civil","name":"地方民间组织","description":"本幕涉及的组织","protagonistRelation":"闻所未闻","relationHistory":[],"keyNpcIds":[],"currentTaskIds":[],"activities":[]}
set organizations[org_local].state = {"membershipText":"活动结束后志愿者队伍维持稳定"}
</命令>

只用TEXT_COMMAND_CATALOG，未支持的变化写<说明>，后台行动交给World。
