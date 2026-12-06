变量组：官方机构 / update
普通回合可以创建首次遇到的重要组织，已有组织按稳定ID更新关系，不重建。机构遵守法定职权和管辖，不强迫填写黑帮式资金/地盘字段。
新组织用set organizations[id]与目录中的本类对象；先确认稳定ID，引用用实际已存在的档案。
遵守共享“势力组织当前状态”：已有组织用set organizations[id].state局部更新jurisdictionText/lawfulPowers/cases/administrativeAffairs/enforcementCapacityText/publicTrustText/internalStatus及共通字段；不重新set整个已有实体。主动核对并记录有依据的变化。管理层、稀疏关系、明确NPC关联与金额依据遵守共享协议。与主角关系仍用set organizations[id].protagonistRelation={relation,reason}，未接触可为闻所未闻。
主势力仅现场阶段写。玩家明示指定或加入，当回合bind；缺失组织先建档，类型不明用civil。创角预设直接绑定；已有明确归属且剧情有认可、接纳或受命，也可绑定，无须仪式。听说、合作、普通雇佣和职业往来不绑定。用protagonistRelation的faction（action=bind、position取原话/背景/成员、bondText写依据），改绑自动解除旧势力，明确退出或解除用unbind。主角在剧情里真实得知该组织据点/产业或内情时，push organizations[id].protagonistKnown={category:holding|intel,text,source,knowledgeKind:observed|reported,locationId?,statusText?}，id和时间由程序填写。
只用TEXT_COMMAND_CATALOG，未支持的变化写<说明>，后台行动交给World。
