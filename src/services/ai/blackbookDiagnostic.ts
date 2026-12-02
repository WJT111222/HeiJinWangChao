import { z } from 'zod';

export const blackbookOperations = {
  'blackbook-refresh': '小黑书刷新',
  'blackbook-posts': '小黑书帖子生成',
} as const;
export type BlackbookOperation = keyof typeof blackbookOperations;

export const auxiliaryModelOperations = { ...blackbookOperations, 'system-shop-refresh': '系统商城进货' } as const;
export type AuxiliaryModelOperation = keyof typeof auxiliaryModelOperations;
export function isAuxiliaryModelOperation(stage: string): stage is AuxiliaryModelOperation {
  return Object.hasOwn(auxiliaryModelOperations, stage);
}

export function isBlackbookOperation(stage: string): stage is BlackbookOperation {
  return stage === 'blackbook-refresh' || stage === 'blackbook-posts';
}

export const blackbookSteps = {
  request: '模型请求',
  json: '模型文本 JSON 解析',
  structure: '帖子结构',
  timeline: '存档或时间线状态',
  state_read: '读取存档状态',
  cache_read: '读取帖子缓存',
  cache_save: '保存帖子缓存',
  preparation: '准备手机操作',
} as const;
export type BlackbookStep = keyof typeof blackbookSteps;

export const blackbookDiagnosticSchema = z.strictObject({
  step: z.enum(Object.keys(blackbookSteps) as BlackbookStep[]),
  issues: z.array(z.strictObject({
    path: z.string().regex(/^(?:\$|[A-Za-z0-9_.[\]-]{1,160})$/),
    code: z.enum(['invalid_type', 'too_small', 'too_big', 'invalid_format', 'unrecognized_keys',
      'post_count', 'constraint']),
    expectedType: z.enum(['string', 'number', 'boolean', 'object', 'array', 'integer', 'null', 'undefined', 'other']).optional(),
    actualType: z.enum(['string', 'number', 'boolean', 'object', 'array', 'integer', 'null', 'undefined', 'other']).optional(),
    expectedCount: z.number().int().nonnegative().optional(),
    actualCount: z.number().int().nonnegative().optional(),
    indexBound: z.number().int().nonnegative().optional(),
  })).max(8).optional(),
});
export type BlackbookDiagnostic = z.infer<typeof blackbookDiagnosticSchema>;
