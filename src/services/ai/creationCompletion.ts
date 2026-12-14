import { modelJsonOptions } from './modelJsonOptions';
import type { JsonRepairOptions } from '../validation/jsonSyntax';
import { carryFailureDiagnostic } from './failureDiagnostic';
import { customStatIds } from '../../domain/systemFlow/configEditing';
import { CustomTalentFieldsSchema, talentFieldLimits, type CustomTalentFields } from '../../domain/protagonist/customTalent';
import { systemLimits, type SystemConfig } from '../../domain/systemFlow/schema';
import { conservativeTokens } from '../../domain/worldbook/triggerSupport';
import { scaleCountingRule, type OpeningScale } from '../../domain/openingScale';
import { officialTexts, prepareWorldbookRequest, settingText } from '../worldbook/injection';
import { loadMainWorldview } from '../worldbook/mainWorldview';
import { z } from 'zod';
import { readEffectivePrompt } from '../../prompts/loader';
import { readModelJson } from '../validation/embeddedJson';
import { unwrapCodeFence } from '../validation/codeFence';
import { AiClient } from './client';
import type { AiConfig } from './configuration';
import { responseCredentialCheck, type CredentialVault } from './credentials';
import { AiError } from './errors';
import { channelSnapshot, resolveModelRoute } from './snapshot';

export type CreationCompletionInput = { person: Readonly<{ name: string; age: string; gender: string }> } & (
  | { kind: 'system'; idea?: string; config: SystemConfig; city: string; profession: string; background: string }
  | { kind: 'talent'; action: 'fill' | 'regenerate'; draft: CustomTalentFields; idea: string;
      city: string; profession: string; era: string; background: string; worldview: string }
  | { kind: 'appearance'; appearance: string }
  | { kind: 'personality'; personality: string }
  | { kind: 'background'; background: string; profession: string; personality: string; city?: string }
  | { kind: 'profession'; profession: string; professionDescription: string; professionSkills: string; professionLongTermImpact: string }
  | { kind: 'companion'; brief: string; companion: Readonly<Record<keyof typeof companionResult.shape, string>>; city: string; profession: string; background: string }
  /** 自定义开局城市的地域介绍；城市身份已由本地行政区划目录确认，模型只写介绍。 */
  | { kind: 'worldview'; initialScale?: OpeningScale; action: 'draft' | 'expand' | 'regenerate'; cityName: string; cityDescription: string; era: string; profession: string; background: string; opening: string; companion: string; brief: string }
  | { kind: 'city'; cityName: string; cityRegion: string; cityIntro: string }
);

const nonempty = z.string().trim().min(1);
const professionResult = z.strictObject({
  professionDescription: nonempty,
  professionSkills: z.array(nonempty.refine(skill => !/[\r\n\u2028\u2029]/u.test(skill))).min(1),
  professionLongTermImpact: nonempty,
});
const companionText = nonempty.optional().catch(undefined);
function readCompanionAge(value: number | string) {
  const amount = typeof value === 'number' ? value : Number(value.normalize('NFKC').match(/-?\d+(?:\.\d+)?/u)?.[0]);
  const age = Math.trunc(amount);
  return amount >= 0 && Number.isSafeInteger(age) ? String(age) : undefined;
}
const companionResult = z.object({
  name: companionText,
  age: z.union([z.number(), z.string()]).transform(readCompanionAge).optional().catch(undefined),
  identity: companionText,
  relationship: companionText,
  appearance: companionText,
  personality: companionText,
  skills: z.array(companionText).transform(items => items.filter(item => item !== undefined).join('\n') || undefined)
    .optional().catch(undefined),
  background: companionText,
}).refine(fields => Object.values(fields).some(value => value !== undefined));

const defaultBudget = { talent: 4096, appearance: 2048, personality: 2048, profession: 4096, background: 4096, city: 2048, system: 4096, companion: 4096 };
function outputBudget(kind: keyof typeof defaultBudget, fields: Record<string, unknown>) {
  const relevantField = { talent: 'idea', background: 'background', city: 'cityIntro', companion: 'brief' } as const;
  const briefField = kind in relevantField ? relevantField[kind as keyof typeof relevantField] : undefined;
  const briefs = Object.entries(fields).filter(([key]) => !briefField || key === briefField);
  let characters = 0, skills = 0;
  for (const [, text] of briefs) {
    if (typeof text !== 'string') continue;
    for (const match of text.matchAll(/(\d{1,6})\s*(?:个\s*)?(?:汉字|字)(?![\p{N}])/gu))
      characters += Number(match[1]);
    if (kind === 'profession') {
      for (const match of text.matchAll(/(?:技能\s*(?:数量|共|为|[:：])?\s*(\d{1,5})\s*项|(\d{1,5})\s*项\s*(?:职业)?技能)/gu))
        skills = Math.max(skills, Number(match[1] ?? match[2]));
    }
  }
  // Budget units allow for CJK tokenization, JSON overhead and provider reasoning.
  // The existing channel limit remains the upper bound if one was set.
  // 天赋填空仍需返回七字段完整对象，为长篇手稿的原文和待补内容一起预留空间。
  const copyBudget = kind === 'talent' && fields.action === 'fill' ? conservativeTokens(JSON.stringify(fields.draft)) + 2048 : 0;
  return Math.min(1_000_000, Math.max(defaultBudget[kind], characters * 4 + skills * 96 + 768, copyBudget));
}

function parseProfession(text: string, repair: JsonRepairOptions) {
  const checked = readModelJson(text, professionResult, repair);
  if (checked.kind !== 'valid') throw new AiError('invalid_output');
  return checked.data;
}

type CreationCompletionOutput = (
  | { kind: 'system'; config: SystemConfig }
  | { kind: 'talent'; fields: CustomTalentFields; config?: never }
  | { kind: 'profession'; fields: z.infer<typeof professionResult>; config?: never }
  | { kind: 'companion'; fields: z.infer<typeof companionResult>; config?: never }
  | { kind: Exclude<CreationCompletionInput['kind'], 'system' | 'profession' | 'companion' | 'talent'>; text: string; config?: never }
) & { jsonRepaired?: true };

export async function completeCreation(
  input: CreationCompletionInput,
  config: AiConfig,
  vault: CredentialVault,
  options: { signal: AbortSignal; timeoutSeconds?: number; worldbookContext?: readonly string[] },
  client = new AiClient(),
): Promise<CreationCompletionOutput> {
  const { kind, person, ...fields } = input;
  if (input.kind === 'profession' && !input.profession.trim()) throw new AiError('configuration');
  if (input.kind === 'city' && !input.cityName.trim()) throw new AiError('configuration');
  const { channel, model } = resolveModelRoute(config, 'story');
  const budget = kind === 'worldview' ? undefined : outputBudget(kind, fields);
  const snapshot = channelSnapshot(budget === undefined ? channel : {
    ...channel,
    parameters: { ...channel.parameters, maxOutputTokens: Math.min(channel.parameters.maxOutputTokens ?? budget, budget) },
  }, vault, model, 'story');
  const containsCredential = responseCredentialCheck(config, vault);
  if ([...Object.values(person), ...Object.values(fields)].some(value => typeof value === 'string' && containsCredential(value))) throw new AiError('credentials');

  if (input.kind === 'talent' && Object.values(input.draft).some(containsCredential)) throw new AiError('credentials');
  if (input.kind === 'system' && containsCredential(JSON.stringify(input.config))) throw new AiError('credentials');
  if (input.kind === 'companion' && Object.values(input.companion).some(containsCredential)) throw new AiError('credentials');
  const prompt = await readEffectivePrompt(`creation.${kind}`);
  const view = await loadMainWorldview();
  const foundation = { official: await officialTexts(view), books: view.books };
  if (options.signal.aborted) throw new AiError('cancelled');
  const payload = kind === 'city' ? {...fields, foundation} : { person, ...fields, foundation,
    ...(input.kind === 'talent' ? { limits: talentFieldLimits } : {}),
    ...(input.kind === 'system' ? { limits: systemLimits, ...(input.config.templateId === 'custom' ? { customStatIds } : {}) } : {}),
    ...(kind === 'worldview' ? { initialScale: input.initialScale ?? {}, scaleCountingRule } : {}) };
  const messages = [
    ...(prompt.trim() ? [{ role: 'system' as const, content: prompt }] : []),
    { role: 'user' as const, content: JSON.stringify(payload) },
  ];
  // The extra context is for keyword matching only. Keep it out of the request payload.
  const { worldbookContext, ...requestOptions } = options;
  const textToScan = settingText([input,worldbookContext]);
  const { playerWorldbook, verifyWire } = await prepareWorldbookRequest({
    channel:'creation.' + kind, view, messages, creation:true, signal:options.signal,
    output:snapshot.channel.parameters.maxOutputTokens,
    scan:{messages:[textToScan],messageCount:1,seed:'creation:' + kind + ':' + textToScan.length},
  });
  const response = await client.generate(snapshot, messages, { ...requestOptions, stream: false, recordInspection: false, playerWorldbook, verifyWire });
  const text = response.text.trim();
  if (!text || containsCredential(text)) throw new AiError('invalid_output');
  let jsonRepaired: true | undefined;
  const repair = modelJsonOptions(response, () => { jsonRepaired = true; });
  const observation = () => jsonRepaired ? { jsonRepaired } : {};
  try {
    if (kind === 'system') {
      const { applySystemCompletion } = await import('./systemCreationCompletion');
      const completed = applySystemCompletion(text, input.config, repair);
      if (containsCredential(JSON.stringify(completed))) throw new AiError('invalid_output');
      return { kind: input.kind, config: completed, ...observation() };
    }
    if (kind === 'talent') {
      // 验证完整回复后再填空。即使模型改写已填内容，也始终保留玩家原文与段落。
      const checked = readModelJson(text, CustomTalentFieldsSchema, repair);
      if (checked.kind !== 'valid' || Object.values(checked.data).some(containsCredential))
        throw new AiError('invalid_output');
      const fields = checked.data;
      if (input.action === 'fill') {
        for (const key of Object.keys(fields) as (keyof CustomTalentFields)[])
          if (input.draft[key].trim()) fields[key] = input.draft[key];
      }
      return { kind, fields, ...observation() };
    }
    if (kind === 'profession') {
      const fields = parseProfession(text, repair);
      if (containsCredential(fields.professionDescription) || containsCredential(fields.professionLongTermImpact)
        || fields.professionSkills.some(containsCredential))
        throw new AiError('invalid_output');
      return { kind, fields, ...observation() };
    }
    if (kind === 'companion') {
      const checked = readModelJson(text, companionResult, repair);
      if (checked.kind !== 'valid' || Object.values(checked.data).some(value => value !== undefined && containsCredential(value)))
        throw new AiError('invalid_output');
      return { kind, fields: checked.data, ...observation() };
    }
    if (kind === 'worldview') return { kind, text };
    const unwrapped = unwrapCodeFence(text);
    if (unwrapped !== text) {
      const body = unwrapped.trim();
      if (!body) throw new AiError('invalid_output');
      try { JSON.parse(body); }
      catch { return { kind, text: body }; }
      throw new AiError('invalid_output');
    }
    if (text.startsWith('```') || text.startsWith('{') || text.startsWith('[')) throw new AiError('invalid_output');
    return { kind, text };
  } catch (error) {
    carryFailureDiagnostic(response, error);
    throw error;
  }
}
