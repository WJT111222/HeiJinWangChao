import { internationalCurrencySuggestion } from '../../domain/cities/currency';
import type { InternationalCity } from '../../domain/cities/international';
import { builtInCurrencies } from '../../domain/economy/money';
import { isSupportedTimeZone } from '../../domain/localTime';
import { openingCityScope, openingCurrencySuggestion } from '../../domain/openingCity';
import { creationClock, creationStep, defaultCity, requireConfirmedCityZone, validateStep, type Creation } from './model';

type CityDraft = NonNullable<Creation['cityDraft']>;
type Scope = CityDraft['scope'];
export type ManualCityDraft = NonNullable<Creation['manualCityDraft']>;

function initialCity(scope: Scope): CityDraft['inactive'] {
  return { city: scope === 'china' ? defaultCity : 'custom', cityConfirmed: false };
}

/** 旧草稿和开局包只有当前城市。空白自选卡片才需要另记所在入口。 */
export function creationScope(form: Creation): Scope {
  if (form.city !== 'custom') return 'china';
  const city = form.customCity;
  if (city) return openingCityScope({ openingCityId: city.id, openingCityProfile: city }) ?? 'china';
  return form.manualCityDraft ? 'international' : form.cityDraft?.scope ?? 'china';
}

export function switchCreationScope(form: Creation, scope: Scope): Creation {
  if (creationScope(form) === scope) return form;
  const { cityDraft, city, customCity, cityIntro, cityConfirmed, cityWorldview, worldviewConfirmed,
    manualCityDraft, internationalBeforeEdit, cityTimeZoneDraft, ...shared } = form;
  const inactive = { city, customCity, cityIntro, cityConfirmed, cityWorldview, worldviewConfirmed,
    manualCityDraft, internationalBeforeEdit, cityTimeZoneDraft };
  const next = cityDraft?.inactive ?? initialCity(scope);
  return { ...shared, ...next, cityDraft: { scope, inactive } };
}

function beforeEdit(form: Creation, nextId?: string) {
  const { customCity, cityIntro, cityConfirmed } = form;
  const original: NonNullable<Creation['internationalBeforeEdit']> = form.internationalBeforeEdit ?? {
    customCity: customCity && 'geography' in customCity ? customCity : undefined, cityIntro, cityConfirmed,
  };
  // 第一次换城才记录原稿。同城校时期间改写的世界观也属于原城。
  if (!original.customCity || original.worldview || original.customCity.id === nextId) return original;
  return { ...original, worldview: { cityWorldview: form.cityWorldview, worldviewConfirmed: form.worldviewConfirmed } };
}

function introFor(form: Creation, city: InternationalCity) {
  if (form.customCity?.id === city.id) return form.cityIntro;
  const original = form.internationalBeforeEdit;
  return original?.customCity?.id === city.id ? original.cityIntro : '';
}

/** 连续浏览只替换候选。取消时始终回到这轮编辑前，不把上一座城市的介绍附到下一座。 */
export function beginInternationalCity(form: Creation, city: InternationalCity): Creation {
  const current = switchCreationScope(form, 'international');
  const original = beforeEdit(current, city.id);
  return {
    ...current, city: 'custom', cityConfirmed: false, internationalBeforeEdit: original, manualCityDraft: undefined,
    customCity: original.customCity?.id === city.id ? original.customCity : city, cityIntro: introFor(current, city),
    cityTimeZoneDraft: undefined,
  };
}

export function editManualCity(form: Creation, fields: ManualCityDraft): Creation {
  const current = switchCreationScope(form, 'international');
  const previous = current.manualCityDraft;
  // 当地名称仅作别名显示。换国家沿用清空时区的规则，同国内换城允许确认原值。
  if (previous && previous.country?.code !== fields.country?.code && (previous.timeZone || previous.timeZonePending)) {
    fields = { ...fields, timeZone: '', timeZonePending: undefined };
  } else if (previous?.timeZone?.trim() && fields.timeZone === previous.timeZone &&
    (previous.admin1?.code !== fields.admin1?.code || previous.name.trim() !== fields.name.trim())) {
    fields = { ...fields, timeZonePending: true };
  }
  return {
    ...current, city: 'custom', cityConfirmed: false, internationalBeforeEdit: beforeEdit(current),
    cityDraft: current.cityDraft ?? { scope: 'international', inactive: initialCity('china') },
    customCity: undefined, manualCityDraft: fields, cityTimeZoneDraft: undefined,
    cityIntro: current.manualCityDraft ? current.cityIntro : '',
  };
}

export function confirmInternationalCity(form: Creation, city: InternationalCity): Creation {
  const current = switchCreationScope(form, 'international');
  requireConfirmedCityZone(current);
  return {
    ...current, city: 'custom', customCity: city, cityConfirmed: true,
    cityIntro: current.manualCityDraft && city.geography.source === 'manual' ? current.cityIntro : introFor(current, city),
    internationalBeforeEdit: undefined, manualCityDraft: undefined, cityTimeZoneDraft: undefined,
  };
}

export function hasCandidateWorldviewEdit(form: Creation): boolean {
  const saved = form.internationalBeforeEdit?.worldview;
  return !!saved && (saved.cityWorldview ?? '') !== (form.cityWorldview ?? '');
}

export function cancelInternationalCity(form: Creation, worldview: 'restore' | 'keep' = 'restore'): Creation {
  const original = form.internationalBeforeEdit;
  if (!original) return form;
  const saved = worldview === 'restore' && original.worldview;
  return {
    ...form, customCity: original.customCity, cityConfirmed: original.cityConfirmed, cityIntro: original.cityIntro,
    ...(saved && { cityWorldview: saved.cityWorldview, worldviewConfirmed: saved.worldviewConfirmed }),
    internationalBeforeEdit: undefined, manualCityDraft: undefined, cityTimeZoneDraft: undefined,
  };
}

/** 旧开局包可保留未知时区。只有继续开局时才需要玩家确认。 */
export function internationalCityIssue(form: Creation) {
  if (creationScope(form) !== 'international') return;
  try {
    validateStep(form, creationStep.city);
  } catch (error) {
    return error instanceof Error ? error.message : '请确认国际开局的起点。';
  }
  if (!form.openingTimePending && !form.clockMode) return;
  const zone = form.customCity && 'geography' in form.customCity && form.customCity.geography.timeZone;
  if (!zone) return '请确认开局城市的时区。';
  if (!isSupportedTimeZone(zone)) return '当前浏览器不支持此时区，请核对 IANA 标识或更新浏览器。';
}

export function creationCurrencyLabel(form: Creation): string {
  const city = form.city === 'custom' ? form.customCity : undefined;
  if (creationScope(form) === 'international') {
    const code = form.customCity && 'geography' in form.customCity
      ? form.customCity.geography.country.code : form.manualCityDraft?.country?.code;
    if (!code) return '待选择城市';
    if (!creationClock(form)) return '开局时间确定后确认';
    // 与建档一致。旧草稿按原时钟字符串上的日期查表，不用年龄计算时的东八区日期。
    const currency = internationalCurrencySuggestion(code, form.worldClock);
    return currency ? `${currency.name}（${currency.id}）` : '暂无唯一建议，可在开局偏好中指定';
  }
  if (form.city === 'custom' && !city) return '待选择城市';
  const currency = openingCurrencySuggestion(city?.id ?? form.city) ?? builtInCurrencies.CNY;
  return `${currency.name}（${currency.id}）`;
}
