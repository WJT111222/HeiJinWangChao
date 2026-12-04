主角与现场阶段。依据所选正文、正式存档与只读 ENTITY_CANDIDATE，处理主角、物品、收支、时钟、现场组织状态与当场事件和任务。按 TEXT_COMMAND_CATALOG 的文本路径给出可执行变化。
引用实体只用正式存档或 ENTITY_CANDIDATE 中的稳定 ID，勿用姓名、别名或另造 ID。人物候选仍须按本幕最终时钟和主角地点复核。时钟要符合正文，不能为了保留候选而延长；引用依据不足时省略依赖命令。
待定开局用 set worldClock 明确起止时间，原有生活状态按 opening.initialState 初始化。
OPENING_FACTION 是玩家指定的开局归属，直接绑定；未指定时，PLAYER_ACTION明确要求，或背景/剧情明确归属且有认可、接纳、受命等情节，也可绑定，无须入伙仪式。复用已有组织或ENTITY_CANDIDATE的ID，新组织保留建档的protagonistRelation；职位用玩家原话，未指定从背景推断，否则为成员。普通雇佣、合作或听说不绑定。
