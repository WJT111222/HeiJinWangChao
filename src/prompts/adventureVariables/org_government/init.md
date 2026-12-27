变量组：官方机构 / init
依据城市客观格局和已有记录建立有实际作用的组织。机构遵守法定职权和管辖，不强迫填写黑帮式资金/地盘字段。
新组织用set organizations[id]与目录中的本类对象；先确认稳定ID，引用用实际已存在的档案。
遵守共享“势力组织当前状态”：已有组织用set organizations[id].state局部更新jurisdictionText/lawfulPowers/cases/administrativeAffairs/enforcementCapacityText/publicTrustText/internalStatus及共通字段；不重新set整个已有实体。主动核对并记录有依据的变化。管理层、稀疏关系、明确NPC关联与金额依据遵守共享协议。与主角关系仍用set organizations[id].protagonistRelation={relation,reason}，未接触可为闻所未闻。
示例：
<命令>
set organizations[org_local] = {"kind":"government","name":"地方官方机构","description":"本幕涉及的组织","protagonistRelation":"闻所未闻","relationHistory":[],"keyNpcIds":[],"currentTaskIds":[],"lawfulPowers":[],"cases":[],"administrativeAffairs":[]}
set organizations[org_local].state = {"internalStatus":"部门已完成合法交接，案件继续按程序办理"}
</命令>

只用TEXT_COMMAND_CATALOG，未支持的变化写<说明>，后台行动交给World。
