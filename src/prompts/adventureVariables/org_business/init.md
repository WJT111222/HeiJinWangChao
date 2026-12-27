变量组：企业与资本 / init
依据城市客观格局和已有记录建立有实际作用的组织。企业资产、流动性与个人账户分开，不把营业额当主角收入。
新组织用set organizations[id]与目录中的本类对象；先确认稳定ID，引用用实际已存在的档案。
遵守共享“势力组织当前状态”：已有组织用set organizations[id].state局部更新sectors/ownershipText/operatingStatus/businessRelations，必要的assetsEstimate/liquidityEstimate及共通字段；不重新set整个已有实体。主动核对并记录有依据的变化。管理层、稀疏关系、明确NPC关联与金额依据遵守共享协议。与主角关系仍用set organizations[id].protagonistRelation={relation,reason}，未接触可为闻所未闻。
示例：
<命令>
set organizations[org_local] = {"kind":"business","name":"地方企业与资本","description":"本幕涉及的组织","protagonistRelation":"闻所未闻","relationHistory":[],"keyNpcIds":[],"currentTaskIds":[],"sectors":[],"businessRelations":[]}
set organizations[org_local].state = {"operatingStatus":"已经完成已确认的业务整合，原业务继续经营"}
</命令>

只用TEXT_COMMAND_CATALOG，未支持的变化写<说明>，后台行动交给World。
