// 独立留出题。根据公开 Issue / PR 中的玩家反馈改写，只保留问题，不复制玩家数据或日志。
// 预期为能展开核实的参考资料，不代表足以诊断该玩家的实时故障。编号相对本仓库。
export const playerQuestions = [
  { report: 186, query: '同一个组织一到动态世界就提示 scene_write_conflict，哪里冲突了？', id: 'worldRule:scene_write_conflict' },
  { report: 193, query: '玩了好几个回合，世界老报 invalid_output，能解释下这个报错吗？', id: 'error:invalid_output' },
  { report: 194, query: '事件明明入场了，怎么还说 event_entry，跟正文有关系吗？', id: 'worldRule:event_entry' },
  { report: 204, query: '回档以后任务目标多一个空格就给我报 task_immutable，这是什么意思？', id: 'worldRule:task_immutable' },
  { report: 253, query: '钱都扣过了，买下的庄园却没记上，房产在存档的哪个表？', id: 'variable:/economy/properties' },
  { report: 220, query: '口胡一下就一路平推了，剧情难度有没有防口胡的档位？', id: 'prompt:writing.difficulty_standard' },
  { report: 166, query: '正文已经出来了，卡在场外与网络，怎么继续才不用再跑一遍正文？', id: 'feature:resumeWorld' },
  { report: 154, query: '手机上一个渠道都选不到，服务器地址和密钥先去哪填？', id: 'page:channels' },
  { report: 257, query: '还在往外出字就说请求超时，超时和重试的时间要在哪儿调？', id: 'page:timing' },
  { report: 415, query: '我用的 DeepSeek，选哪个协议才能走它自己的格式？', id: 'protocol:deepseek' },
  { report: 296, query: '文末的行动选项怎么老是出错，给我看一下规定格式的提示词原文。', id: 'prompt:writing.action_options' },
  { report: 333, query: '没写开头标签只写了结束标签，官方的正文输出协议是怎么写的？', id: 'prompt:shared.06_story_output' },
] as const;
