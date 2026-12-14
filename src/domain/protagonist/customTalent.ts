import { z } from 'zod';
import { getTalentDefinition, type TalentId } from './talents';

// 与输入框 maxLength 一致，按 UTF-16 码元计算。保留原文和分段，不把创作构思写入快照。
export const talentFieldLimits = {
  name: 48,
  coreDomain: 120,
  mechanismName: 80,
  introduction: 2000,
  mechanism: 2000,
  longTermImpact: 1500,
  boundary: 1500,
} as const;

const text = (max: number) => z.string().max(max).refine(value => value.trim().length > 0, '请填写内容');
export const CustomTalentFieldsSchema = z.strictObject({
  name: text(talentFieldLimits.name),
  coreDomain: text(talentFieldLimits.coreDomain),
  mechanismName: text(talentFieldLimits.mechanismName),
  introduction: text(talentFieldLimits.introduction),
  mechanism: text(talentFieldLimits.mechanism),
  longTermImpact: text(talentFieldLimits.longTermImpact),
  boundary: text(talentFieldLimits.boundary),
});
export type CustomTalentFields = z.infer<typeof CustomTalentFieldsSchema>;
export const CustomTalentIdSchema = z.templateLiteral(['custom:', z.uuidv4()]);
export type CustomTalentId = z.infer<typeof CustomTalentIdSchema>;
export function createTalentId(): CustomTalentId {
  return `custom:${crypto.randomUUID()}`;
}
export const CustomTalentSchema = CustomTalentFieldsSchema.extend({ id: CustomTalentIdSchema });
export type CustomTalent = z.infer<typeof CustomTalentSchema>;

type TalentChoice = { talentId?: TalentId; customTalent?: CustomTalent };

export function singleTalent(choice: TalentChoice) {
  return choice.talentId === undefined || choice.customTalent === undefined;
}

/** 官方天赋以目录为准，自定义天赋只读当前表单或存档里的完整定义。 */
export function selectedTalent(choice: TalentChoice) {
  return choice.customTalent ?? getTalentDefinition(choice.talentId);
}

/** 只比较经过 Schema 解析的完整定义，同一 ID 也可能在库里有过改动。 */
export function sameCustomTalent(a?: CustomTalent, b?: CustomTalent) {
  if (!a || !b) return a === b;
  return (Object.keys(CustomTalentSchema.shape) as (keyof CustomTalent)[]).every(key => a[key] === b[key]);
}
