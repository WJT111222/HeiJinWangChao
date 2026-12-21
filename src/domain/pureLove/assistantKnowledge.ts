import type { Contribution } from '../../assistant/types';

export default {
  knowledge: [{
    id: 'feature:relationships', domain: 'relationships', title: '纯爱与后宫的存档关系',
    aliases: ['关系模式', '纯爱模式', '后宫模式', '共存', '互斥'],
    summary: '纯爱与后宫档案互斥。旧存档缺省按后宫模式读取。纯爱按关系段区分当前伴侣与历任伴侣。',
    sources: ['src/domain/pureLove/validation.ts#relationshipIssue', 'src/domain/pureLove/schema.ts#relationshipMode'],
    related: ['variable:/relationshipMode', 'variable:/pureLove/segments', 'variable:/harem/members'],
  }, {
    id: 'feature:diary', domain: 'relationships', title: '伴侣日记的自动写作条件',
    aliases: ['自动生成日记', '日记触发', '历任伴侣', '自动写日记'],
    conditions: ['纯爱模式', '自动写作未关闭'],
    summary: '自动写作可选对象包括当前伴侣及本回合分手或离婚的伴侣。还需身份等条件匹配。入选不保证生成，成功归档才计入最近日记时间。日记和自动写作开关在变量管理中只读。',
    sources: ['src/domain/pureLove/diaryRequest.ts#diaryTargets', 'src/domain/pureLove/diaryRequest.ts#lastDiaryAt',
      'src/services/storage/saveRepository.ts#savePlayerVariables'],
    related: ['route:diary', 'variable:/pureLove/diaries', 'variable:/pureLove/autoDiary', 'page:writing'],
  }],
  capabilities: [{
    id: 'diary_read', domain: 'relationships', kind: 'read', description: '按伴侣身份和关系段查询归档日记',
    conditions: ['纯爱存档'], sources: ['src/domain/pureLove/schema.ts#PureLoveSchema'], related: ['feature:diary'],
  }],
} satisfies Contribution;
