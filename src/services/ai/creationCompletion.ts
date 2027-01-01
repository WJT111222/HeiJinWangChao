import type { OfficialEdition } from '../../domain/worldbook/mainWorldbook';
import { modelJsonOptions } from './modelJsonOptions';
import type { JsonRepairOptions } from '../validation/jsonSyntax';
import { carryFailureDiagnostic } from './failureDiagnostic';
import { hasSystemCapability } from '../../domain/systemFlow/capabilities';
import { customStatIds } from '../../domain/systemFlow/configEditing';
import { CustomTalentFieldsSchema, talentFieldLimits, type CustomTalentFields } from '../../domain/protagonist/customTalent';
import { systemLimits, type SystemConfig } from '../../domain/systemFlow/schema';
import { scaleCountingRule, type OpeningScale } from '../../domain/openingScale';
import { officialTexts, prepareWorldbookRequest, settingText } from '../worldbook/injection';
import { loadMainWorldview } from '../worldbook/mainWorldview';
import { z } from 'zod';
import { readEffectivePrompt } from '../../prompts/loader';
import { readModelJson } from '../validation/embeddedJson';
import { unwrapCodeFence } from '../validation/codeFence';
import { AiClient, type AiResponse } from './client';
import { observeCreation } from './creationObservation';
import type { AiConfig } from './configuration';
import { channelCredentials, responseCredentialCheck, type CredentialVault } from './credentials';
import { AiError } from './errors';
import { channelSnapshot, resolveModelRoute } from './snapshot';

export type CreationCompletionInput = { person: Readonly<{ name: string; age: string; gender: string }> } & (
  | { kind: 'system'; idea?: string; config: SystemConfig; city: string; profession: string; background: string }
  | { kind: 'talent'; action: 'fill' | 'regenerate'; draft: CustomTalentFields; idea: string;
      city: string; profession: string; era: string; background: string; worldview: string }
  | { kind: 'appearance'; appearance: string }
  | { kind: 'personality'; personality: string }
  | { kind: 'background'; background: string; profession: string; personality: string; city?: string }
  | { kind: 'profession'; profession: string; professionDescription: string; professionSkills: string; professionLongTermImpact: string; city?: string }
  | { kind: 'companion'; brief: string; companion: Readonly<Record<keyof typeof companionResult.shape, string>>; city: string; profession: string; background: string }
  | { kind: 'worldview'; initialScale?: OpeningScale; action: 'draft' | 'expand' | 'regenerate'; cityName: string; cityDescription: string; era: string; profession: string; background: string; opening: string; companion: string; brief: string }
  /** 只写介绍。城市名和地区取自当前目录项或手填草稿，补全不确认城市身份。 */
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
  options: { signal: AbortSignal; timeoutSeconds?: number; worldbookContext?: readonly string[]; officialEdition?: OfficialEdition },
  client = new AiClient(),
): Promise<CreationCompletionOutput> {
  const { kind, person, ...fields } = input;
  if (input.kind === 'profession' && !input.profession.trim()) throw new AiError('configuration');
  if (input.kind === 'city' && !input.cityName.trim()) throw new AiError('configuration');
  const { channel, model } = resolveModelRoute(config, 'story');
  const snapshot = channelSnapshot(channel, vault, model, 'story');
  const containsCredential = responseCredentialCheck(config, vault);
  if ([...Object.values(person), ...Object.values(fields)].some(value => typeof value === 'string' && containsCredential(value))) throw new AiError('credentials');

  if (input.kind === 'talent' && Object.values(input.draft).some(containsCredential)) throw new AiError('credentials');
  if (input.kind === 'system' && containsCredential(JSON.stringify(input.config))) throw new AiError('credentials');
  if (input.kind === 'companion' && Object.values(input.companion).some(containsCredential)) throw new AiError('credentials');
  const prompt = await readEffectivePrompt(`creation.${kind}`);
  const { worldbookContext, officialEdition, ...requestOptions } = options;
  const view = await loadMainWorldview(officialEdition);
  const foundation = { official: await officialTexts(view), books: view.books };
  if (options.signal.aborted) throw new AiError('cancelled');
  const payload = kind === 'city' ? {...fields, foundation} : { person, ...fields, foundation,
    ...(input.kind === 'talent' ? { limits: talentFieldLimits } : {}),
    ...(input.kind === 'system' ? { limits: systemLimits, ...(hasSystemCapability(input.config.templateId, 'customStats') ? { customStatIds } : {}) } : {}),
    ...(kind === 'worldview' ? { initialScale: input.initialScale ?? {}, scaleCountingRule } : {}) };
  const messages = [
    ...(prompt.trim() ? [{ role: 'system' as const, content: prompt }] : []),
    { role: 'user' as const, content: JSON.stringify(payload) },
  ];
  // The extra context is for keyword matching only. Keep it out of the request payload.
  const textToScan = settingText([input,worldbookContext]);
  const { playerWorldbook } = await prepareWorldbookRequest({
    channel:'creation.' + kind, view, messages, creation:true, signal:options.signal,
    output:snapshot.channel.parameters.maxOutputTokens,
    scan:{messages:[textToScan],messageCount:1,seed:'creation:' + kind + ':' + textToScan.length},
  });
  const observation = observeCreation(kind, snapshot, channelCredentials(config, vault));
  let response: AiResponse | undefined;
  let jsonRepaired: true | undefined;
  try {
    response = await client.generate(snapshot, messages, {
      ...requestOptions, ...observation?.options, stream: false, creationCompletion: true,
      recordInspection: Boolean(observation), playerWorldbook,
    });
    const text = response.text.trim();
    if (!text) throw new AiError('empty');
    if (containsCredential(text)) throw new AiError('invalid_output');
    const result = await readCompletion(input, text, containsCredential, modelJsonOptions(response, () => { jsonRepaired = true; }));
    observation?.validated(response, jsonRepaired);
    return jsonRepaired ? { ...result, jsonRepaired } : result;
  } catch (error) {
    if (response) carryFailureDiagnostic(response, error);
    observation?.failed(error, response);
    throw error;
  }
}

async function readCompletion(input: CreationCompletionInput, text: string, containsCredential: (text: string) => boolean,
  repair: JsonRepairOptions): Promise<CreationCompletionOutput> {
  const { kind } = input;
  if (kind === 'system') {
    const { applySystemCompletion } = await import('./systemCreationCompletion');
    const completed = applySystemCompletion(text, input.config, repair);
    if (containsCredential(JSON.stringify(completed))) throw new AiError('invalid_output');
    return { kind: input.kind, config: completed };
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
    return { kind, fields };
  }
  if (kind === 'profession') {
    const fields = parseProfession(text, repair);
    if (containsCredential(fields.professionDescription) || containsCredential(fields.professionLongTermImpact)
      || fields.professionSkills.some(containsCredential))
      throw new AiError('invalid_output');
    return { kind, fields };
  }
  if (kind === 'companion') {
    const checked = readModelJson(text, companionResult, repair);
    if (checked.kind !== 'valid' || Object.values(checked.data).some(value => value !== undefined && containsCredential(value)))
      throw new AiError('invalid_output');
    return { kind, fields: checked.data };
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
}
