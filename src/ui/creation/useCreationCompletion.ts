import { useLayoutEffect, useRef, useState } from 'react';
import { completeCreation } from '../../services/ai/creationCompletion';
import type { CreationCompletionInput } from '../../services/ai/creationCompletion';
import { readAiConfig } from '../../services/ai/configuration';
import { CredentialVault } from '../../services/ai/credentials';
import { AiError } from '../../services/ai/errors';
import { creationCityName, creationCustomCity, creationStep, cities, professionName } from './model';
import { cityIntroTooLong, openingCityIntroLimit } from '../../domain/openingCity';
import type { Creation } from './model';

type Field = CreationCompletionInput['kind'];
type Attempt = { controller: AbortController; basis: string };
type Status = { pending: true } | { error: string };
const steps: Record<Field, number> = {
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

export function creationCompletionInput(field: Field, form: Creation): CreationCompletionInput | undefined {
  if (steps[field] !== form.step) return;
  const { name, age, gender, appearance, personality } = form.person;
  const person = { name: known(name), age: known(age), gender: known(gender) };
  const cityName = form.cityConfirmed ? known(creationCityName(form)) : undetermined;
  switch (field) {
    case 'system':
      return form.systemConfig && { kind: field, person, config: form.systemConfig, ...(form.systemIdea?.trim() ? { idea: form.systemIdea } : {}),
        city: cityName, profession: known(professionName(form)), background: known(form.background) };
    case 'worldview':
      if (form.playMode !== 'adventure') return;
      return { kind: field, action: form.cityWorldview?.trim() ? 'expand' : 'draft', person, cityName,
        cityDescription: cityName === undetermined ? undetermined : form.city === 'custom' ? [form.customCity?.region, form.cityIntro].filter(Boolean).join(' · ') : cities.find(city => city.id === form.city)?.description ?? '',
        era: form.openingTimePending ? '由玩家开局设定决定，默认现代中国' : form.worldClock,
        profession: known(professionName(form)), background: known(form.background), opening: known(form.openingPreference),
        initialScale: form.initialScale,
        companion: form.hasCompanion ? JSON.stringify(form.companion) : undetermined, brief: form.cityWorldview ?? '' };
    case 'appearance': return { kind: field, person, appearance };
    case 'personality': return { kind: field, person, personality };
    case 'background': return { kind: field, person, city: cityName, background: form.background, profession: known(professionName(form)), personality: known(personality) };
    case 'companion':
      if (!form.hasCompanion) return;
      return { kind: field, person, brief: form.companionBrief ?? '', companion: form.companion,
        city: cityName, profession: known(professionName(form)), background: known(form.background) };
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
  return JSON.stringify([form.saveId, form.step, template, input]);
}

function failureMessage(error: unknown) {
  if (error instanceof AiError) {
    if (error.code === 'configuration' || error.code === 'credentials')
      return '请检查正文模型设置和凭证。';
    if (error.code === 'timeout') return '生成超时，请重试。';
    if (error.code === 'output_limit') return '生成未完成，请检查正文渠道的输出上限。';
    if (['invalid_output', 'invalid_json', 'empty'].includes(error.code)) return '返回内容格式不正确，请重试。';
    if (error.code === 'authorization') return '正文模型授权失败，请检查凭证。';
  }
  return 'AI 补全失败，请重试。';
}

export function useCreationCompletion(
  form: Creation, saveForm: (next: Creation) => void, busy: boolean, timeoutSeconds?: number,
) {
  const latest = useRef(form), attempts = useRef(new Map<Field, Attempt>());
  const [statuses, setStatuses] = useState<Partial<Record<Field, Status>>>({});

  function invalidate(next: Creation, stop = false) {
    const reset = next.saveId !== latest.current.saveId || next.step !== latest.current.step;
    latest.current = next;
    const invalidated: Field[] = [];
    for (const [field, attempt] of attempts.current) {
      if (stop || attempt.basis !== basisFor(next, creationCompletionInput(field, next))) {
        attempt.controller.abort();
        attempts.current.delete(field);
        invalidated.push(field);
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

  async function generate(field: Field, regenerate = false) {
    const input = creationCompletionInput(field, latest.current);
    if (!input || busy || attempts.current.has(field)) return;
    const controller = new AbortController();
    const attempt = { controller, basis: basisFor(latest.current, input) };
    attempts.current.set(field, attempt);
    setStatuses(current => ({ ...current, [field]: { pending: true } }));
    const isCurrent = () => attempts.current.get(field) === attempt && !controller.signal.aborted;
    let status: Status | undefined;
    try {
      const request = input.kind === 'worldview' && regenerate ? { ...input, action:'regenerate' as const } : input;
      const result = await completeCreation(request, readAiConfig(localStorage), new CredentialVault(sessionStorage, localStorage), {
        signal: controller.signal, timeoutSeconds,
      });
      const current = latest.current;
      if (!isCurrent() || attempt.basis !== basisFor(current, creationCompletionInput(field, current))) return;
      attempts.current.delete(field);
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
        const companion = { ...current.companion };
        for (const key of Object.keys(result.fields) as (keyof Creation['companion'])[]) {
          const value = result.fields[key];
          if (value !== undefined && !companion[key].trim()) companion[key] = value;
        }
        changeForm({ ...current, companion });
      }
      else if (result.kind === 'city') {
        if (cityIntroTooLong(result.text)) { status = { error: `生成的介绍超过 ${openingCityIntroLimit} 字，请重试或手动精简。` }; return; }
        changeForm({ ...current, cityIntro: result.text });
      }
      else changeForm({ ...current, person: { ...current.person, [result.kind]: result.text } });
    } catch (error) {
      if (isCurrent()) status = { error: failureMessage(error) };
    } finally {
      if (isCurrent()) attempts.current.delete(field);
      if (!controller.signal.aborted) setStatuses(current => ({ ...current, [field]: status }));
    }
  }

  return { changeForm, generate, statuses, cancelPending: () => invalidate(latest.current, true) };
}
