import { openingEdition } from '../../domain/worldbook/mainWorldbook';
import { useLayoutEffect, useRef, useState } from 'react';
import type { CustomTalentFields } from '../../domain/protagonist/customTalent';
import { completeCreation } from '../../services/ai/creationCompletion';
import type { CreationCompletionInput } from '../../services/ai/creationCompletion';
import { readAiConfig } from '../../services/ai/configuration';
import { CredentialVault } from '../../services/ai/credentials';
import { AiError } from '../../services/ai/errors';
import { cityRegion } from '../../domain/cities/international';
import { creationScope } from './cityDraft';
import { creationCompanions, creationCityName, creationCustomCity, creationStep, cities, professionName } from './model';
import { cityIntroTooLong, openingCityIntroLimit } from '../../domain/openingCity';
import type { CompanionDraft, Creation } from './model';

export function creationEdition(form: Creation) {
  return openingEdition(creationScope(form), form.officialEdition);
}

export type CompletionField = Exclude<CreationCompletionInput['kind'], 'talent'>;
type CompletionKey = CompletionField | `companion:${string}`;
type Attempt = { controller: AbortController; basis: string; field: CompletionField; companionId?: string };
type Status = { pending: true } | { error: string };
const steps: Record<CompletionField, number> = {
  system: creationStep.playMode,
  city: creationStep.city,
  worldview: creationStep.city,
  appearance: creationStep.protagonist,
  personality: creationStep.protagonist,
  background: creationStep.protagonist,
  profession: creationStep.profession,
  companion: creationStep.companion,
};

const undetermined = '尚未确定';
const known = (text: string | undefined) => text?.trim() ? text : undetermined;

// 城市步骤可为正在编辑的候选写介绍或起草世界观，无须为手填地点提前生成 ID。
function customCityForCompletion(form: Creation) {
  if (form.city !== 'custom') return;
  const manual = form.manualCityDraft;
  if (!manual) return creationCustomCity(form);
  const name = manual.name.trim();
  if (name && manual.country) return { name, region: cityRegion({ country: manual.country, admin1: manual.admin1 }) };
}

function confirmedCity(form: Creation) {
  if (!form.cityConfirmed) return undetermined;
  if (form.city !== 'custom') return creationCityName(form);
  const city = creationCustomCity(form);
  if (!city) return undetermined;
  return 'geography' in city ? `${city.name}（${city.region}）` : city.name;
}

export function creationCompletionInput(field: CompletionField, form: Creation, companionId?: string): CreationCompletionInput | undefined {
  if (steps[field] !== form.step) return;
  const { name, age, gender, appearance, personality } = form.person;
  const person = { name: known(name), age: known(age), gender: known(gender) };
  const city = confirmedCity(form);
  switch (field) {
    case 'system':
      return form.systemConfig && { kind: field, person, config: form.systemConfig, ...(form.systemIdea?.trim() ? { idea: form.systemIdea } : {}),
        city, profession: known(professionName(form)), background: known(form.background) };
    case 'worldview': {
      if (form.playMode !== 'adventure') return;
      const companions = creationCompanions(form).map(row => row.fields);
      const international = creationScope(form) === 'international';
      const custom = form.cityConfirmed || international ? customCityForCompletion(form) : undefined;
      const cityName = custom?.name ?? city;
      const cityDescription = custom ? [custom.region, form.cityIntro].filter(Boolean).join(' · ')
        : cityName === undetermined ? undetermined : cities.find(row => row.id === form.city)?.description ?? '';
      const defaultEra = international ? '现代' : '现代中国';
      return { kind: field, action: form.cityWorldview?.trim() ? 'expand' : 'draft', person, cityName, cityDescription,
        era: form.openingTimePending ? `由玩家开局设定决定，默认${defaultEra}` : form.worldClock,
        profession: known(professionName(form)), background: known(form.background), opening: known(form.openingPreference),
        initialScale: form.initialScale,
        companion: companions.length ? JSON.stringify(companions.length === 1 ? companions[0] : companions) : undetermined,
        brief: form.cityWorldview ?? '' };
    }
    case 'appearance': return { kind: field, person, appearance };
    case 'personality': return { kind: field, person, personality };
    case 'background': return { kind: field, person, city, background: form.background, profession: known(professionName(form)), personality: known(personality) };
    case 'companion': {
      const companions = creationCompanions(form);
      const row = companionId === undefined ? companions[0] : companions.find(row => row.id === companionId);
      if (!row) return;
      return { kind: field, person, brief: row.brief ?? '', companion: row.fields,
        city, profession: known(professionName(form)), background: known(form.background) };
    }
    case 'city': {
      const custom = customCityForCompletion(form);
      return custom && { kind: field, person, cityName: custom.name, cityRegion: custom.region, cityIntro: form.cityIntro ?? '' };
    }
    case 'profession':
      if (form.profession === 'custom' && form.customProfession.trim()) return {
        kind: field,
        person,
        profession: form.customProfession,
        ...(city !== undetermined && creationScope(form) === 'international' ? { city } : {}),
        professionDescription: form.professionDescription ?? '',
        professionSkills: form.skills,
        professionLongTermImpact: form.professionLongTermImpact ?? '',
      };
  }
}

// 两个同名地点的请求内容可能完全相同。取消与结果归属仍按本地身份判定。
function cityBasis(form: Creation) {
  return [creationScope(form), form.city === 'custom' ? form.customCity?.id : form.city, form.manualCityDraft, form.cityConfirmed];
}

function basisFor(form: Creation, input: CreationCompletionInput | undefined) {
  const template = input?.kind === 'appearance' ? form.appearanceTemplate
    : input?.kind === 'personality' ? form.personalityTemplate : undefined;
  return JSON.stringify([form.saveId, form.step, template, input, cityBasis(form), creationEdition(form)]);
}

function failureMessage(error: unknown) {
  if (error instanceof AiError) {
    if (error.details?.fieldPath?.startsWith('worldbook.') || error.details?.fieldPath?.startsWith('channel.vertex')) return error.message;
    if (error.code === 'configuration' || error.code === 'credentials')
      return '请检查正文模型设置和凭证。';
    if (error.code === 'timeout') return '生成超时，请重试。';
    if (error.code === 'output_limit') return error.details?.fieldPath === 'creation.reasoning_output_limit'
      ? '模型思考耗尽了输出预算，未返回有效补全内容。请检查正文渠道的输出上限。'
      : '生成达到正文渠道的输出上限，补全未完成。';
    if (error.code === 'empty') return '上游没有返回可用的补全内容。';
    if (error.details?.fieldPath === 'creation.protocol_finish' || error.code === 'invalid_json')
      return '上游响应协议异常，请检查渠道与模型。';
    if (error.code === 'invalid_output') return '返回内容格式不正确，请重试。';
    if (error.code === 'network' || error.code === 'stream_interrupted') return '补全响应传输失败，请检查连接后重试。';
    if (error.code === 'authorization') return '正文模型授权失败，请检查凭证。';
  }
  return 'AI 补全失败，请重试。';
}

export function useCreationCompletion(
  form: Creation, saveForm: (next: Creation) => void, busy: boolean, timeoutSeconds?: number,
) {
  const latest = useRef(form), attempts = useRef(new Map<CompletionKey, Attempt>());
  const [statuses, setStatuses] = useState<Partial<Record<CompletionKey, Status>>>({});

  function invalidate(next: Creation, stop = false) {
    const reset = next.saveId !== latest.current.saveId || next.step !== latest.current.step;
    latest.current = next;
    const invalidated: CompletionKey[] = [];
    for (const [key, attempt] of attempts.current) {
      if (stop || attempt.basis !== basisFor(next, creationCompletionInput(attempt.field, next, attempt.companionId))) {
        attempt.controller.abort();
        attempts.current.delete(key);
        invalidated.push(key);
      }
    }
    if (reset || invalidated.length) setStatuses(current => {
      if (reset) return {};
      const next = { ...current };
      for (const field of invalidated) delete next[field];
      return next;
    });
  }

  useLayoutEffect(() => { invalidate(form, busy); });
  useLayoutEffect(() => {
    const active = attempts.current;
    return () => {
      for (const { controller } of active.values()) controller.abort();
      active.clear();
    };
  }, []);

  function changeForm(next: Creation) {
    // Capture user writes synchronously, including edits that return to the old value before React renders.
    if (statuses.system && 'error' in statuses.system && next.systemConfig !== latest.current.systemConfig)
      setStatuses(current => ({ ...current, system: undefined }));
    for (const field of ['city', 'worldview'] as const) {
      const status = statuses[field];
      if (status && 'error' in status &&
          basisFor(latest.current, creationCompletionInput(field, latest.current)) !== basisFor(next, creationCompletionInput(field, next)))
        setStatuses(current => ({ ...current, [field]: undefined }));
    }
    invalidate(next);
    saveForm(next);
  }

  async function generate(field: CompletionField, regenerate = false, companionId?: string) {
    const id = field === 'companion' ? companionId ?? creationCompanions(latest.current)[0]?.id : undefined;
    const key: CompletionKey = id ? `companion:${id}` : field;
    const input = creationCompletionInput(field, latest.current, id);
    if (busy || attempts.current.has(key)) return;
    if (!input) {
      if (field === 'city' && latest.current.manualCityDraft)
        setStatuses(current => ({ ...current, city: { error: '请先选择国家或地区，并填写城市或聚落名称。' } }));
      return;
    }
    const controller = new AbortController();
    const attempt = { controller, basis: basisFor(latest.current, input), field, companionId: id };
    attempts.current.set(key, attempt);
    setStatuses(current => ({ ...current, [key]: { pending: true } }));
    const isCurrent = () => attempts.current.get(key) === attempt && !controller.signal.aborted;
    let status: Status | undefined;
    try {
      const request = input.kind === 'worldview' && regenerate ? { ...input, action:'regenerate' as const } : input;
      const result = await completeCreation(request, readAiConfig(localStorage), new CredentialVault(sessionStorage, localStorage), {
        signal: controller.signal, timeoutSeconds,
        officialEdition: creationEdition(latest.current),
        worldbookContext: [
          latest.current.playMode === 'adventure' ? latest.current.cityWorldview : undefined,
          latest.current.cityConfirmed ? creationCityName(latest.current) : undefined,
          latest.current.cityIntro, latest.current.background, latest.current.openingPreference, professionName(latest.current),
        ].filter((text): text is string => !!text && !Object.values(request).includes(text)),
      });
      const current = latest.current;
      if (!isCurrent() || attempt.basis !== basisFor(current, creationCompletionInput(field, current, id))) return;
      attempts.current.delete(key);
      if (result.kind === 'profession') changeForm({
        ...current,
        professionDescription: result.fields.professionDescription,
        skills: result.fields.professionSkills.join('\n'),
        skillsSource: 'manual',
        professionLongTermImpact: result.fields.professionLongTermImpact,
      });
      else if (result.kind === 'system') changeForm({ ...current, systemConfig: result.config });
      else if (result.kind === 'worldview') changeForm({ ...current, cityWorldview: result.text });
      else if (result.kind === 'background') changeForm({ ...current, background: result.text });
      else if (result.kind === 'companion') {
        const companions = creationCompanions(current).map(row => {
          if (row.id !== id) return row;
          const fields = { ...row.fields };
          for (const key of Object.keys(result.fields) as (keyof CompanionDraft['fields'])[]) {
            const value = result.fields[key];
            if (value !== undefined && !fields[key].trim()) fields[key] = value;
          }
          return { ...row, fields };
        });
        changeForm({ ...current, companions });
      }
      else if (result.kind === 'city') {
        if (cityIntroTooLong(result.text)) { status = { error: `生成的介绍超过 ${openingCityIntroLimit} 字，请重试或手动精简。` }; return; }
        changeForm({ ...current, cityIntro: result.text });
      }
      else if (result.kind === 'appearance' || result.kind === 'personality')
        changeForm({ ...current, person: { ...current.person, [result.kind]: result.text } });
    } catch (error) {
      if (isCurrent()) status = { error: failureMessage(error) };
    } finally {
      if (isCurrent()) attempts.current.delete(key);
      if (!controller.signal.aborted) setStatuses(current => ({ ...current, [key]: status }));
    }
  }

  return { changeForm, generate, statuses, cancelPending: () => invalidate(latest.current, true) };
}

export const talentIdeaLimit = 1500;

export function talentCompletionInput(
  form: Creation, fields: CustomTalentFields, idea: string, regenerate = false,
): Extract<CreationCompletionInput, { kind: 'talent' }> {
  const { name, age, gender } = form.person;
  // 编辑已有天赋时也只传七个可写字段，排除库 ID、版本及其他编辑状态。
  const { coreDomain, mechanismName, introduction, mechanism, longTermImpact, boundary } = fields;
  return {
    kind: 'talent',
    action: regenerate ? 'regenerate' : 'fill',
    draft: { name: fields.name, coreDomain, mechanismName, introduction, mechanism, longTermImpact, boundary },
    idea,
    person: { name: known(name), age: known(age), gender: known(gender) },
    city: confirmedCity(form),
    profession: known(professionName(form)),
    background: known(form.background),
    era: form.openingTimePending ? known(form.openingPreference) : form.worldClock,
    worldview: form.playMode === 'adventure' ? known(form.cityWorldview) : undetermined,
  };
}

type TalentEditor = {
  form: Creation;
  fields: CustomTalentFields;
  idea: string;
  editorKey: string;
  onApply: (fields: CustomTalentFields) => void;
  busy?: boolean;
  timeoutSeconds?: number;
};
type TalentFeedback = { basis: string; status: 'pending' | 'success' | 'error' | 'cancelled'; error?: string };

/** 只更新打开的编辑器，补全本身不改创角表单、开局天赋或全局天赋库。 */
export function useTalentCompletion({ form, fields, idea, editorKey, onApply, busy, timeoutSeconds }: TalentEditor) {
  const active = useRef<AbortController | null>(null);
  const [feedback, setFeedback] = useState<TalentFeedback>();
  const input = talentCompletionInput(form, fields, idea);
  const worldbookContext = [form.city === 'custom' && form.cityIntro, form.openingPreference]
    .filter((text): text is string => !!text && text !== input.era);
  const basisForDraft = (draft: CustomTalentFields) => JSON.stringify([
    form.saveId, form.step, form.talentId, form.customTalent?.id, editorKey, { ...input, draft }, worldbookContext, cityBasis(form), creationEdition(form),
  ]);
  const basis = basisForDraft(input.draft);

  function cancel() {
    if (!active.current) return;
    active.current.abort();
    active.current = null;
    setFeedback({ status: 'cancelled', basis });
  }

  useLayoutEffect(() => {
    if (feedback?.status === 'pending' && (busy || feedback.basis !== basis)) cancel();
    else if (feedback && feedback.basis !== basis) setFeedback(undefined);
  });
  useLayoutEffect(() => () => active.current?.abort(), []);

  async function generate(regenerate = false) {
    if (busy || active.current || (!regenerate && Object.values(input.draft).every(value => value.trim()))) return;
    const controller = new AbortController();
    active.current = controller;
    setFeedback({ status: 'pending', basis });
    try {
      const request = regenerate ? { ...input, action: 'regenerate' as const } : input;
      const result = await completeCreation(request, readAiConfig(localStorage), new CredentialVault(sessionStorage, localStorage), {
        signal: controller.signal, timeoutSeconds, worldbookContext, officialEdition: creationEdition(form),
      });
      if (controller.signal.aborted) return;
      if (result.kind !== 'talent') throw new AiError('invalid_output');
      onApply(result.fields);
      setFeedback({ status: 'success', basis: basisForDraft(result.fields) });
    } catch (error) {
      if (!controller.signal.aborted) setFeedback({ status: 'error', basis, error: failureMessage(error) });
    } finally {
      if (active.current === controller) active.current = null;
    }
  }
  return { generate, cancel, status: feedback?.status ?? 'idle' as const, error: feedback?.error };
}
