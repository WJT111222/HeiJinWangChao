变量组：企业与资本 / update
普通回合可以创建首次遇到的重要组织，已有组织按稳定ID更新关系，不重建。企业资产、流动性与个人账户分开，不把营业额当主角收入。
创建set organizations[id]使用原business类完整对象去掉id；四类不同字段保持独立。name/description/protagonistRelation及relationHistory、keyNpcIds、currentTaskIds是共通字段；NPC和任务引用须存在，未创建后台任务不虚构ID。
遵守共享“势力组织当前状态”：已有组织用set organizations[id].state局部更新sectors/ownershipText/operatingStatus/businessRelations，必要的assetsEstimate/liquidityEstimate及共通字段；不重新set整个已有实体。只有实际变化才更新；无变化不输出命令。管理层、稀疏关系、明确NPC关联与金额依据遵守共享协议。与主角关系仍用set organizations[id].protagonistRelation={relation,reason}，未接触可为闻所未闻。
主势力仅现场阶段写。玩家明示指定或加入，当回合bind；缺失组织先建档，类型不明用civil。创角预设直接绑定；已有明确归属且剧情有认可、接纳或受命，也可绑定，无须仪式。听说、合作、普通雇佣和职业往来不绑定。用protagonistRelation的faction（action=bind、position取原话/背景/成员、bondText写依据），改绑自动解除旧势力，明确退出或解除用unbind。主角在剧情里真实得知该组织据点/产业或内情时，push organizations[id].protagonistKnown={category:holding|intel,text,source,knowledgeKind:observed|reported,locationId?,statusText?}，id和时间由程序填写。
示例：
<命令>
set organizations[org_local] = {"kind":"business","name":"地方企业与资本","description":"本幕涉及的组织","protagonistRelation":"闻所未闻","relationHistory":[],"keyNpcIds":[],"currentTaskIds":[],"sectors":[],"businessRelations":[]}
set organizations[org_local].protagonistRelation = {"relation":"业务联系","reason":"本幕完成初次沟通"}
set organizations[org_local].state = {"operatingStatus":"已经完成已确认的业务整合，原业务继续经营"}
</命令>

只用TEXT_COMMAND_CATALOG列明的set/add/push/delete路径；前三者值为JSON，delete不带值；不输出DomainCommand对象。未支持的变化写<说明>，不创造自由字段、来源审批或覆盖许可。AI理解已选定Story，程序执行原领域约束；本阶段不推演World任务/事件。
