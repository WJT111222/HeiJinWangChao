import { storyActionOptionRange } from '../domain/storyContent';
import type { AiStage } from '../services/ai/configuration';

/**
 * 各阶段的「最终格式提醒」：拼在请求末尾、紧贴生成点的简短骨架。
 *
 * 掉格式的主要原因是输出协议写在系统消息里，与生成点之间隔着数千 token 的
 * 存档上下文，距离越远越容易被模型遗忘。这里只重复"输出长什么样"这一件事，
 * 不新增任何规则；内容必须与 shared/06~08 输出协议和解析器保持一致，改任何
 * 一方都要同步核对另一方（parseStoryEnvelope / VARIABLE_TEXT_V1 / World 命令块 JSON）。
 *
 * 正文骨架只示范标签和结构。创作说明放在标签外，避免被当作正文或选项。
 * src/tests/format-tail.test.ts 用正式解析器逐条锁定这些性质。
 */
export function formatTailMessage(
  stage: AiStage | 'memory',
  options: { actionOptions: boolean; minNarrativeChars?: number; maxNarrativeChars?: number; openingTime?: 'required' | 'reference' },
): string | undefined {
  if (stage === 'story') {
    const actionsSkeleton = options.actionOptions ? '\n<行动选项>\n</行动选项>' : '';
    const actionsRule = options.actionOptions
      ? `行动选项写 ${storyActionOptionRange.min}～${storyActionOptionRange.max} 行，每行一条短行动。`
      : '行动选项未启用，不要输出<行动选项>块。';
    const openingTimeRequired = options.openingTime === 'required';
    const guideSkeleton = options.openingTime ? '<变量规划>[{"group":"time","subjectHint":"time:opening","observedFact":{"startAt":"","endAt":""}}]</变量规划>' : '<变量规划>[]</变量规划>';
    const guideRule = options.openingTime === 'reference'
      ? '开局时间只作参考。已知本幕起止时间时按骨架填写唯一 time:opening，observedFact 为 JSON 对象。两个空字符串须替换为本幕实际 ISO 8601 时间（+08:00），结束不得早于开始。未能提供合法参考时由主角与现场确立。'
      : openingTimeRequired
      ? '<变量规划>必填，须为 JSON 数组，含唯一一条 time:opening，不能混用其他 time: 协议。该项 group 为 time，subjectHint 为 time:opening，observedFact 直接填 JSON 对象，包含 startAt、endAt。把两个空字符串换成本幕实际起止时间。起止均为合法公历日期时间（ISO 8601，+08:00），结束不得早于开始。'
      : '<变量规划>只作参考，可用文字或数组，也可留空或省略。';
    const lengthRule = options.minNarrativeChars === undefined ? '' : `<正文>纯文本不少于 ${options.minNarrativeChars} 字${options.maxNarrativeChars && options.maxNarrativeChars > options.minNarrativeChars ? `（目标约 ${options.minNarrativeChars}～${options.maxNarrativeChars} 字，写到自然收束点即可）` : ''}；`;
    return [
      '【最终格式提醒】从输出的第一个字符起就是协议内容，不加前言、解释或Markdown代码围栏。创作提纲（thinking 块）可选：不输出它时，第一个标签直接是正文块。顶层骨架如下（骨架之前不得输出文字，各区块按下方要求填入内容）：',
      '<thinking></thinking>',
      '<正文></正文>',
      '<短期记忆></短期记忆>',
      `${guideSkeleton}${actionsSkeleton}`,
      `要求：顶层标签顺序固定、各至多一次、打开必须闭合，各块内容中不得再出现顶层标签字面量。thinking 写创作提纲，正文写完整连续的小说，短期记忆写本回合事实摘要。${lengthRule}${guideRule}${actionsRule}写完最后一个闭合标签立即结束输出。`,
    ].join('\n');
  }
  if (stage === 'entities') return [
    '先声明本回合新接触人物的稳定 ID，再输出人物与实体阶段的文本命令。',
    '<接触者>[]</接触者>', '<thinking>人物变化依据</thinking>', '<说明>本轮变化</说明>', '<命令>', '</命令>',
  ].join('\n');
  if (stage === 'variables') {
    return [
      '【最终格式提醒】从输出的第一个字符起依次给出三个顶层区块，顺序固定、各一次、打开必须闭合，区块之外不得有任何文字或Markdown代码围栏。没有任何变化时的完整合法形状（占位文字换成真实内容）：',
      '<thinking>变量变化分析结论</thinking>',
      '<说明>',
      '- 本回合确认的变化与不能处理的事项',
      '</说明>',
      '<命令>',
      '</命令>',
      '有变化时在命令块内写指令：set / add / push / delete 每行一条，不夹杂其他文字；输出最后一个闭合标签后立即结束，不追加自检报告或解释。',
    ].join('\n');
  }
  if (stage === 'world') {
    return [
      '【最终格式提醒】依次给出三个顶层区块，只在命令块内放严格 JSON 对象，提供全部五个数组：',
      '<thinking>世界演进规划摘要</thinking>',
      '<说明>拟执行及未能处理的变化</说明>',
      '<命令>',
      '{"worldCommands":[],"taskCommands":[],"eventCommands":[],"visibleHooks":[],"unresolved":[]}',
      '</命令>',
      '先核对 EVENT_SCHEDULE 的到期事项。无变化时使用空数组，无法合法处理的事项写在说明中，保留其他完整更新。',
    ].join('\n');
  }
  return undefined;
}
