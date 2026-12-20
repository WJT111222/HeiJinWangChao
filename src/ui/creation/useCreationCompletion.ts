import { openingEdition } from '../../domain/worldbook/mainWorldbook';
import { useLayoutEffect, useRef, useState } from 'react';
import type { CustomTalentFields } from '../../domain/protagonist/customTalent';
import { completeCreation } from '../../services/ai/creationCompletion';
import type { CreationCompletionInput } from '../../services/ai/creationCompletion';
import { readAiConfig } from '../../services/ai/configuration';
import { CredentialVault } from '../../services/ai/credentials';
import { AiError } from '../../services/ai/errors';
import { creationCompanions, creationCityName, creationCustomCity, creationStep, cities, professionName } from './model';
import { cityIntroTooLong, openingCityIntroLimit } from '../../domain/openingCity';
import type { CompanionDraft, Creation } from './model';

export function creationEdition(form: Creation) {
  const city = form.city === 'custom' ? creationCustomCity(form) : undefined;
  return openingEdition(city && 'geography' in city ? 'international' : 'china', form.officialEdition);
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

export function creationCompletionInput(field: CompletionField, form: Creation, companionId?: string): CreationCompletionInput | undefined {
  if (steps[field] !== form.step) return;
  const { name, age, gender, appearance, personality } = form.person;
  const person = { name: known(name), age: known(age), gender: known(gender) };
  const cityName = form.cityConfirmed ? known(creationCityName(form)) : undetermined;
  switch (field) {
    case 'system':
      return form.systemConfig && { kind: field, person, config: form.systemConfig, ...(form.systemIdea?.trim() ? { idea: form.systemIdea } : {}),
        city: cityName, profession: known(professionName(form)), background: known(form.background) };
    case 'worldview': {
      if (form.playMode !== 'adventure') return;
      const companions = creationCompanions(form).map(row => row.fields);
      return { kind: field, action: form.cityWorldview?.trim() ? 'expand' : 'draft', person, cityName,
        cityDescription: cityName === undetermined ? undetermined : form.city === 'custom' ? [form.customCity?.region, form.cityIntro].filter(Boolean).join(' · ') : cities.find(city => city.id === form.city)?.description ?? '',
        era: form.openingTimePending ? '由玩家开局设定决定，默认现代中国' : form.worldClock,
        profession: known(professionName(form)), background: known(form.background), opening: known(form.openingPreference),
        initialScale: form.initialScale,
        companion: companions.length ? JSON.stringify(companions.length === 1 ? companions[0] : companions) : undetermined,
        brief: form.cityWorldview ?? '' };
    }
    case 'appearance': return { kind: field, person, appearance };
    case 'personality': return { kind: field, person, personality };
    case 'background': return { kind: field, person, city: cityName, background: form.background, profession: known(professionName(form)), personality: known(personality) };
    case 'companion': {
      const companions = creationCompanions(form);
      const row = companionId === undefined ? companions[0] : companions.find(row => row.id === companionId);
      if (!row) return;
      return { kind: field, person, brief: row.brief ?? '', companion: row.fields,
        city: cityName, profession: known(professionName(form)), background: known(form.background) };
    }
    case 'city':
      // 绑定城市身份：换城市后旧请求的结果不会写进新城市。
      { const city = form.city === 'custom' ? creationCustomCity(form) : undefined;
        return city && { kind: field, person, cityName: city.name, cityRegion: city.region, cityIntro: form.cityIntro ?? '' }; }
    case 'profession':
      if (form.profession === 'custom' && form.customProfession.trim()) return {
        kind: field,
        person,
        profession: form.customProfession,
        professionDescription: form.professionDescription ?? '',
        professionSkills: form.skills,
        professionLongTermImpact: form.professionLongTermImpact ?? '',
      };
  }
}

function basisFor(form: Creation, input: CreationCompletionInput | undefined) {
  const template = input?.kind === 'appearance' ? form.appearanceTemplate
    : input?.kind === 'personality' ? form.personalityTemplate : undefined;
  return JSON.stringify([form.saveId, form.step, template, input, creationEdition(form)]);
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
    if (statuses.worldview && 'error' in statuses.worldview &&
        basisFor(latest.current, creationCompletionInput('worldview', latest.current)) !== basisFor(next, creationCompletionInput('worldview', next)))
      setStatuses(current => ({ ...current, worldview: undefined }));
    invalidate(next);
    saveForm(next);
  }

  async function generate(field: CompletionField, regenerate = false, companionId?: string) {
    const id = field === 'companion' ? companionId ?? creationCompanions(latest.current)[0]?.id : undefined;
    const key: CompletionKey = id ? `companion:${id}` : field;
    const input = creationCompletionInput(field, latest.current, id);
    if (!input || busy || attempts.current.has(key)) return;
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
    city: form.cityConfirmed ? known(creationCityName(form)) : undetermined,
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
    form.saveId, form.step, form.talentId, form.customTalent?.id, editorKey, { ...input, draft }, worldbookContext, creationEdition(form),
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
