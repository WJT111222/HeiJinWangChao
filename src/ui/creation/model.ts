import { officialEditionSchema } from '../../domain/worldbook/mainWorldbook';
import { initializeSystemDoll } from '../../domain/systemFlow/doll';
import { SystemDraftConfigSchema } from '../../domain/systemFlow/schema';
import { createSystemConfig, initializeSystem } from '../../domain/systemFlow/templates';
import { OpeningScaleSchema } from '../../domain/openingScale';
import { z } from 'zod';
import { openingTimeZone, pendingOpeningClock } from '../../domain/openingTime';
import { isSupportedTimeZone, matchesTimeZone, worldCalendarClock } from '../../domain/localTime';
import { BirthDateSchema, birthdayForAge, fillBirthday, personAge, withBirthYear } from '../../domain/birthdays';
import type { BirthDate } from '../../domain/birthdays';
import { IdSchema, GameTimeSchema, requireData, DataError } from '../../domain/common';
import { createGameState, GameStateSchema } from '../../domain/state';
import { registerCurrency } from '../../domain/economy/money';
import { SpecialNpcSchema } from '../../domain/npc/schema';
import { haremGenderPreference, HaremGenderPreferenceSchema, haremJoinGenderAllowed } from '../../domain/harem/schema';
import { bindOpeningPartner } from '../../domain/pureLove/apply';
import { eligiblePartner } from '../../domain/pureLove/validation';
import { FormalStatusSchema, relationshipMode, RelationshipModeSchema } from '../../domain/pureLove/schema';
import { TalentIdSchema } from '../../domain/protagonist/talents';
import { CustomTalentSchema, singleTalent } from '../../domain/protagonist/customTalent';
import { createTurnDraft } from '../../domain/drafts';
import { fingerprint } from '../../domain/commands';
import { SaveRepository } from '../../services/storage/saveRepository';
import type { Settings } from '../settings/model';
import { STORY_DIFFICULTY_IDS } from '../settings/storyDifficulty';
import professions from './professions.json';
import { cityIntroTooLong, officialCityForCode, officialCityIds, openingCities, openingCityIntroLimit, openingCurrencySuggestion, openingCityTimeZone } from '../../domain/openingCity';
import type { OfficialCityId, OpeningCityProfile } from '../../domain/openingCity';
import { InternationalCitySchema } from '../../domain/cities/international';
import { internationalCurrencySuggestion } from '../../domain/cities/currency';
import { cnCityRegion, customCityIdPattern, findCnCity } from '../../domain/cities/catalog';

export { professions };
export const professionCategories = [...new Set(professions.map((job) => job.category))];
/** 创角城市卡：官方八城沿用存档身份（重庆、上海、哈尔滨、广州在前，新四城在后）。介绍来自领域配置。 */
export const cities = officialCityIds.map(id => ({ id, name: openingCities[id].name, label: openingCities[id].label, description: openingCities[id].intro }));
export type CreationCityId = OfficialCityId | 'custom';
const DomesticCityChoiceSchema = z.strictObject({
  id: z.string().regex(customCityIdPattern), name: z.string().trim().min(1).max(20), region: z.string().trim().min(1).max(40),
});
const CustomCityChoiceSchema = z.union([DomesticCityChoiceSchema, InternationalCitySchema]);
export type CustomCityChoice = z.infer<typeof CustomCityChoiceSchema>;
const placeLabel = z.strictObject({ code: z.string(), name: z.string() });
// 草稿允许空名称、尚未选定的国家和输入到一半的 IANA 标识。确认后才有城市身份。
const ManualCityDraftSchema = z.strictObject({
  name: z.string(), country: placeLabel.optional(), admin1: placeLabel.optional(),
  localName: z.string().optional(), timeZone: z.string().optional(), timeZonePending: z.literal(true).optional(),
});
const worldviewFields = { cityWorldview: z.string().optional(), worldviewConfirmed: z.boolean().optional() };
const cityFields = {
  city: z.enum(['chongqing', 'shanghai', 'harbin', 'guangzhou', 'beijing', 'hangzhou', 'changsha', 'sanya', 'custom']),
  cityConfirmed: z.boolean().optional(),
  customCity: CustomCityChoiceSchema.optional(),
  // 介绍在离开城市步骤时检查长度，超长输入也应能恢复。
  cityIntro: z.string().optional(),
  ...worldviewFields,
  manualCityDraft: ManualCityDraftSchema.optional(),
  cityTimeZoneDraft: z.string().optional(),
  internationalBeforeEdit: z.strictObject({
    customCity: InternationalCitySchema.optional(), cityIntro: z.string().optional(), cityConfirmed: z.boolean().optional(),
    worldview: z.strictObject(worldviewFields).optional(),
  }).optional(),
};
const PersonFormSchema = z.strictObject({
  name: z.string(),
  age: z.string(),
  birthDate: BirthDateSchema.optional(),
  gender: z.string(),
  appearance: z.string(),
  personality: z.string(),
});
export const creationStep = {
  playMode: 1, city: 2, protagonist: 3, profession: 4, companion: 5, confirm: 6,
} as const;
export const defaultCity = 'chongqing';
export const maxInitialCompanions = 3;
const openingTurnId = (saveId: string) => `opening-${saveId}`;
const CompanionFieldsSchema = z.strictObject({
  name: z.string(),
  age: z.string(),
  identity: z.string(),
  appearance: z.string(),
  personality: z.string(),
  skills: z.string(),
  background: z.string(),
  relationship: z.string(),
});
export const CompanionDraftSchema = z.strictObject({
  id: IdSchema,
  fields: CompanionFieldsSchema,
  brief: z.string().optional(),
  gender: SpecialNpcSchema.shape.gender,
  // 独立于 AI 补全的 fields。空对象只指定档案，已有正式关系须由玩家另行确认。
  openingPartner: z.strictObject({ status: FormalStatusSchema.optional() }).optional(),
});
export type CompanionDraft = z.infer<typeof CompanionDraftSchema>;
export const CreationSchema = z.strictObject({
  officialEdition: officialEditionSchema.optional(),
  version: z.literal(2),
  // 难度仍在确认建档时写入全局设置；此前只保留本次表单的选择和依据。
  pendingDifficulty: z.strictObject({
    selected: z.enum(STORY_DIFFICULTY_IDS), basedOn: z.enum(STORY_DIFFICULTY_IDS).optional(),
  }).optional(),
  playMode: z.enum(['exploration', 'adventure']).optional(),
  relationshipMode: RelationshipModeSchema.optional(),
  haremGenderPreference: HaremGenderPreferenceSchema.removeDefault().optional(),
  systemConfig: SystemDraftConfigSchema.optional(),
  systemIdea: z.string().optional(),
  initialScale: OpeningScaleSchema.optional(),
  saveId: IdSchema,
  worldClock: GameTimeSchema,
  // V2 只标识导航格式。三期以前已定时刻的草稿没有当地日历标记。
  clockMode: z.literal('local').optional(),
  openingTimePending: z.literal(true).optional(),
  step: z.number().int().min(creationStep.playMode).max(creationStep.confirm),
  person: PersonFormSchema,
  profession: z.string(),
  customProfession: z.string(),
  skills: z.string(),
  talentId: TalentIdSchema.optional(),
  customTalent: CustomTalentSchema.optional(),
  skillsSource: z.enum(['automatic', 'manual']).optional(),
  appearanceTemplate: z.string().optional(),
  personalityTemplate: z.string().optional(),
  professionCategory: z.string().optional(),
  professionDescription: z.string().optional(),
  professionLongTermImpact: z.string().optional(),
  customProfile: z.strictObject({
    name: z.string(), description: z.string(), skills: z.string(), longTermImpact: z.string(),
  }).optional(),
  ...cityFields,
  // 当前地域沿用原有表单字段。仅在切换地域时保留另一页，不复制其余创角资料。
  cityDraft: z.strictObject({
    scope: z.enum(['china', 'international']), inactive: z.strictObject(cityFields),
  }).optional(),
  background: z.string(),
  openingFaction: z.strictObject({ name: z.string(), position: z.string() }).optional(),
  hasCompanion: z.boolean(),
  companionBrief: z.string().optional(),
  companion: CompanionFieldsSchema,
  companions: z.array(CompanionDraftSchema).max(maxInitialCompanions)
    .refine(rows => new Set(rows.map(row => row.id)).size === rows.length, '同伴编辑卡片重复').optional(),
  openingPreference: z.string(),
}).refine(singleTalent, '只能选择一种开局天赋');
export type Creation = z.infer<typeof CreationSchema>;
export function creationCompanions(form: Creation): CompanionDraft[] {
  return form.companions ?? (form.hasCompanion
    ? [{ id: 'companion', fields: form.companion, brief: form.companionBrief }]
    : []);
}
export function selectOpeningPartner(cards: CompanionDraft[], id?: string): CompanionDraft[] {
  return cards.map(row => {
    if (row.id === id) return row.openingPartner ? row : { ...row, openingPartner: {} };
    if (!row.openingPartner) return row;
    const next = { ...row };
    delete next.openingPartner;
    return next;
  });
}
export function newCompanionDraft(fields: CompanionDraft['fields'], brief?: string, first = false): CompanionDraft {
  return { id: first ? 'companion' : 'companion-' + crypto.randomUUID(), fields: { ...fields }, brief };
}
export function blankCompanion(): CompanionDraft['fields'] {
  return { name: '', age: '', identity: '', appearance: '', personality: '', skills: '', background: '', relationship: '' };
}
export const creationKey = 'heijin.creation.v2';
// 二、三期可以从国际测试草稿改选国内官方卡。原界面会把上次自选值留在同一张表中。
// 恢复时仍以官方卡为当前选择，只把具有国际身份的备用资料移到另一入口。
export function restoreCityDraft(form: Creation): Creation {
  const { customCity, cityIntro } = form;
  if (form.cityDraft || form.city === 'custom' || !customCity || !('geography' in customCity)) return form;
  const restored = { ...form };
  delete restored.customCity;
  delete restored.cityIntro;
  restored.cityDraft = { scope: 'china', inactive: { city: 'custom', cityConfirmed: true, customCity, cityIntro } };
  return restored;
}
// 草稿内的版本表示导航格式，与隔离旧页面写入的存储键独立。
const legacySteps = [creationStep.protagonist, creationStep.profession, creationStep.city, creationStep.companion, creationStep.confirm];
export const CreationDraftSchema = z.strictObject(CreationSchema.shape).extend({
  version: z.unknown().optional(), step: z.unknown().optional(),
}).refine(singleTalent, '只能选择一种开局天赋').transform(({ version, step, ...fields }): Creation => {
  const index = CreationSchema.shape.step.safeParse(step);
  let restoredStep: number = creationStep.playMode;
  if (index.success) {
    if (version === 1) restoredStep = legacySteps[index.data - 1] ?? creationStep.playMode;
    if (version === 2) restoredStep = index.data;
  }
  // 旧草稿允许跳站；步号不能证明玩家选过默认城市，非默认城市本身可以证明。
  return restoreCityDraft({ ...fields, ...(fields.openingTimePending && { clockMode: 'local' }),
    version: 2, step: restoredStep, cityConfirmed: fields.cityConfirmed ?? fields.city !== defaultCity });
});
export function newCreation(): Creation {
  return {
    version: 2,
    saveId: crypto.randomUUID(),
    worldClock: pendingOpeningClock,
    clockMode: 'local',
    openingTimePending: true,
    step: creationStep.playMode,
    person: { name: '', age: '', gender: '', appearance: '', personality: '' },
    profession: 'custom',
    appearanceTemplate: 'custom',
    personalityTemplate: 'custom',
    professionDescription: '',
    professionLongTermImpact: '',
    customProfession: '',
    skills: '',
    skillsSource: 'automatic',
    city: defaultCity,
    cityConfirmed: false,
    background: '',
    hasCompanion: false,
    companion: blankCompanion(),
    openingPreference: '',
  };
}
const lines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
export function professionName(form: Creation) {
  return form.profession === 'custom' ? form.customProfession.trim() : form.profession;
}
export function professionProfile(form: Creation) {
  const preset = professions.find((job) => job.name === form.profession);
  const international = form.city === 'custom' && form.customCity && 'geography' in form.customCity;
  return {
    name: professionName(form),
    description: international && preset?.name === '刑警'
      ? preset.description.replace('公安机关', '当地警务机构')
      : preset?.description ?? form.professionDescription ?? '',
    skills: lines(form.skills),
    longTermImpact: preset?.longTermImpact ?? form.professionLongTermImpact ?? '',
  };
}
export function selectProfession(form: Creation, profession: string): Creation {
  if (form.profession === profession) return form;
  const previous = professions.find((job) => job.name === form.profession);
  const job = professions.find((job) => job.name === profession);
  const customProfile = form.profession === 'custom'
    ? { name: form.customProfession, description: form.professionDescription ?? '',
        skills: form.skills, longTermImpact: form.professionLongTermImpact ?? '' }
    : form.customProfile;
  if (profession === 'custom') return {
    ...form, profession, customProfile, customProfession: customProfile?.name ?? '',
    professionDescription: customProfile?.description ?? '',
    professionLongTermImpact: customProfile?.longTermImpact ?? '',
    skills: customProfile?.skills ?? '', skillsSource: 'manual',
  };
  const manual = form.skillsSource === 'manual' ||
    (form.skillsSource === undefined && form.skills !== '' && form.skills !== previous?.skills.join('\n'));
  return { ...form, profession, customProfile, professionCategory: job?.category,
    // 自由选择与预设各保留自己的技能；预设间保留玩家手工修改。
    skills: form.profession !== 'custom' && manual ? form.skills : job?.skills.join('\n') ?? '',
    skillsSource: form.profession !== 'custom' && manual ? 'manual' : 'automatic',
  };
}
function readAge(value: string) {
  const years = Number(value);
  return /^\d+$/.test(value.trim()) && Number.isSafeInteger(years) ? years : undefined;
}
function age(value: string) {
  const years = readAge(value);
  requireData(years !== undefined, 'AGE', '年龄请填写非负整数');
  return years;
}
function authoredBirthday(text: string, name: string, firstPerson = false): BirthDate | undefined {
  const date = String.raw`(?<!\d)(?:(\d{1,4})\s*(?:年|[-/])\s*)?(\d{1,2})\s*(?:月|[-/])\s*(\d{1,2})(?!\d)(?:\s*日)?`;
  const statements = new RegExp(String.raw`(?:(?:生日|出生日期)\s*(?:是|为|[：:])?\s*|出生(?:于|在)\s*|生于\s*)(?:公历\s*)?${date}|(?:公历\s*)?${date}\s*出生`, 'gu');
  const owners = [name.replace(/\s+/gu, ''), ...(firstPerson ? ['我', '本人'] : [])].filter(Boolean);
  const found = new Map<string, BirthDate>();
  for (const clause of text.split(/[，,。；;！？!?\n\r]/u)) {
    for (const entry of clause.matchAll(statements)) {
      const subject = clause.slice(0, entry.index).replace(/\s+/gu, '');
      // A bare birthday field in this profile is owned by the character. A stated subject must match them.
      if (subject && !owners.includes(subject) && !owners.includes(subject.replace(/[的于在]$/u, ''))) continue;
      const year = entry[1] ?? entry[4], month = entry[2] ?? entry[5], day = entry[3] ?? entry[6];
      const parsed = BirthDateSchema.safeParse({ ...(year ? { year: Number(year) } : {}), month: Number(month), day: Number(day) });
      if (parsed.success) found.set(JSON.stringify(parsed.data), parsed.data);
    }
  }
  const dates = [...found.values()];
  const first = dates.find(date => date.year !== undefined) ?? dates[0];
  if (first && dates.every(date => date.month === first.month && date.day === first.day
    && (date.year === undefined || date.year === first.year))) return first;
}
function specifiedCreationBirthday(form: Creation) {
  return form.person.birthDate ?? authoredBirthday(form.background, form.person.name, true);
}
// 仅用于确认页和生日计算。旧时钟原串仍用于建档和原有币种建议。
export function creationClock(form: Creation) {
  if (form.openingTimePending || Date.parse(form.worldClock) === Date.parse(pendingOpeningClock)) return;
  return form.clockMode === 'local' ? form.worldClock.replace(/Z$/, '+00:00') : worldCalendarClock(form.worldClock);
}
// Check the same age and preference as bindOpeningPartner before the player leaves the card.
export function openingPartnerIssue(form: Creation, { fields, gender }: CompanionDraft) {
  if (!gender || gender === 'unknown') return '请先选择同伴性别。';
  const clock = creationClock(form);
  const birthDate = clock ? authoredBirthday(fields.background, fields.name) : undefined;
  if (!eligiblePartner({ gender, age: readAge(fields.age), birthDate }, clock))
    return '请核对同伴年龄，只有已确认满 18 岁的同伴才能指定。';
  if (!haremJoinGenderAllowed(haremGenderPreference(form), gender))
    return '同伴性别与当前偏好不符，可在本页调整性别偏好。';
}
export function creationBirthday(form: Creation) {
  const date = specifiedCreationBirthday(form);
  const clock = creationClock(form);
  const knownAge = readAge(form.person.age);
  if (date) return withBirthYear(date, knownAge, clock);
  if (knownAge !== undefined) return birthdayForAge(`${form.saveId}:protagonist`, knownAge, clock);
}

export function editCreationAge(form: Creation, value: string): Creation['person'] {
  const person = { ...form.person, age: value };
  const years = readAge(value);
  if (years === undefined || years === readAge(form.person.age)) return person;
  const date = specifiedCreationBirthday(form);
  if (date?.year !== undefined) person.birthDate = { month: date.month, day: date.day };
  return person;
}

export function editCreationBirthday(form: Creation, birthDate: BirthDate): Creation['person'] {
  const clock = creationClock(form);
  const years = personAge({ birthDate }, clock);
  return { ...form.person, birthDate, ...(years !== undefined && years >= 0 ? { age: String(years) } : {}) };
}

export function requireConfirmedCityZone(form: Creation) {
  requireData(!form.manualCityDraft?.timeZonePending, 'CITY', '城市信息已变更，请重新确认当地时区。');
}

export function validateStep(form: Creation, step = form.step) {
  if (step === creationStep.protagonist) {
    requireData(
      form.person.name.trim() && ['男性', '女性'].includes(form.person.gender),
      'PROFILE',
      '请填写姓名并选择男性或女性',
    );
    age(form.person.age);
  }
  if (step === creationStep.profession)
    requireData(
      (form.profession === 'custom' && form.customProfession.trim()) ||
        professions.some((p) => p.name === form.profession),
      'PROFESSION',
      '请选择职业或填写自定义职业',
    );
  if (step === creationStep.city && form.city === 'custom') {
    requireConfirmedCityZone(form);
    requireData(!form.internationalBeforeEdit && !form.manualCityDraft && form.cityTimeZoneDraft === undefined,
      'CITY', '请确认国际开局的起点，或取消本次更换。');
    requireData(creationCustomCity(form), 'CITY',
      form.cityDraft?.scope === 'international' ? '请选择一座国际城市或手动填写。' : '请选择一座自定义城市');
    requireData(!cityIntroTooLong(form.cityIntro ?? ''), 'CITY', `城市介绍请控制在 ${openingCityIntroLimit} 字以内`);
  }
  if (step === creationStep.companion) {
    const companions = creationCompanions(form);
    requireData(companions.length <= maxInitialCompanions, 'COMPANION', '最多创建三名初始同伴');
    const selected = companions.filter(row => row.openingPartner);
    if (selected.length) {
      requireData(form.relationshipMode === 'pureLove', 'COMPANION', '只有纯爱模式可以指定开局伴侣');
      requireData(selected.length === 1, 'COMPANION', '开局只能指定一位伴侣');
      const issue = openingPartnerIssue(form, selected[0]);
      if (issue) throw new DataError('PARTNER_ELIGIBILITY', issue);
    }
    for (const { fields } of companions) {
      requireData(fields.name.trim() && fields.relationship.trim(), 'COMPANION', '请填写同伴姓名及与主角的关系');
      if (fields.age.trim()) age(fields.age);
    }
  }
}
export function validateCreation(form: Creation) {
  for (let step: number = creationStep.playMode; step < creationStep.confirm; step++) validateStep(form, step);
}
/** 国内选择仍用目录中的权威名称。国际选择可脱离目录版本恢复。 */
export function creationCustomCity(form: Pick<Creation, 'customCity'>) {
  if (form.customCity && 'geography' in form.customCity) return InternationalCitySchema.safeParse(form.customCity).data;
  const known = form.customCity && findCnCity(form.customCity.id);
  return known && { id: known.id, code: known.code, name: known.name, region: cnCityRegion(known) };
}
/** 国内目录中的官方八城映射回官方身份，国际自选保留独立快照。 */
export function creationCityChoice(form: Pick<Creation, 'city' | 'customCity' | 'cityIntro'>):
  { id: string; name: string; profile?: OpeningCityProfile } {
  if (form.city !== 'custom') return { id: form.city as string, name: openingCities[form.city].name, profile: undefined };
  const known = creationCustomCity(form);
  requireData(known, 'CITY', '请选择一座自定义城市');
  const official = 'code' in known ? officialCityForCode(known.code) : undefined;
  if (official) return { id: official as string, name: openingCities[official].name, profile: undefined };
  const intro = form.cityIntro?.trim();
  requireData(!intro || !cityIntroTooLong(intro), 'CITY', `城市介绍请控制在 ${openingCityIntroLimit} 字以内`);
  const profile = { name: known.name, region: known.region, ...(intro ? { intro } : {}) };
  return { id: known.id, name: known.name, profile: 'geography' in known ? { ...profile, geography: known.geography } : profile };
}
/** 创角各处显示用的城市名；自定义城市按目录取名，未选定时为空。 */
export const creationCityName = (form: Pick<Creation, 'city' | 'customCity'>) =>
  form.city === 'custom' ? creationCustomCity(form)?.name ?? '' : openingCities[form.city].name;
export function buildCreationState(form: Creation, settings: Settings) {
  validateCreation(form);
  const city = creationCityChoice(form);
  const geography = city.profile && 'geography' in city.profile ? city.profile.geography : undefined;
  const countryId = geography ? `geo-country-${geography.country.code}` : 'china';
  const clock = creationClock(form);
  requireData(form.openingTimePending || clock, 'OPENING_TIME', '请填写实际的开局时间。');
  const legacyClock = clock !== undefined && form.clockMode === undefined;
  const worldClock = legacyClock ? form.worldClock : clock;
  const timeZone = legacyClock ? undefined : openingCityTimeZone(city.id, city.profile);
  requireData(timeZone === undefined || isSupportedTimeZone(timeZone), 'TIME_ZONE',
    '当前浏览器不支持开局城市的时区，请核对所选地区或更新浏览器。');
  requireData(!clock || legacyClock || (timeZone && matchesTimeZone(clock, timeZone)), 'TIME_ZONE',
    '开局时间与当地偏移不符，请确认城市时区与故事日期。');
  const suggestedCurrency = geography
    ? internationalCurrencySuggestion(geography.country.code, worldClock)
    : openingCurrencySuggestion(city.id);
  if (geography && suggestedCurrency) geography.currencySuggestion = suggestedCurrency;
  const protagonistBirthday = { age: age(form.person.age), birthDate: creationBirthday(form) };
  fillBirthday(protagonistBirthday, `${form.saveId}:protagonist`, clock);
  const cards = creationCompanions(form);
  const companions = cards.map(({ id, fields, gender }) => {
    // The first card retains the issued ID. Additional cards keep their own IDs even if a sibling is removed.
    const identityKey = id === 'companion' ? `${form.saveId}:initial-companion` : `${form.saveId}:initial-companion:${id}`;
    const birthday = { age: fields.age.trim() ? age(fields.age) : undefined,
      birthDate: authoredBirthday(fields.background, fields.name) };
    fillBirthday(birthday, identityKey, clock);
    return SpecialNpcSchema.parse({
      id,
      identityKey,
      kind: 'special',
      name: fields.name,
      ...(gender ? { gender } : {}),
      ...birthday,
      identity: fields.identity,
      appearance: fields.appearance,
      temperament: fields.personality,
      background: fields.background,
      detailedBackground: fields.background,
      skills: lines(fields.skills),
      relationshipText: fields.relationship,
      affinity: 0,
      onScene: false,
      aliases: [],
      memories: [],
      knownInformation: [],
      activeGoals: [],
      habits: [],
      longTermMemories: [],
      offscreenTaskIds: [],
    });
  });
  const state = createGameState({
    saveId: form.saveId,
    relationshipMode: form.relationshipMode,
    title: `${form.person.name.trim()} · ${city.name}`,
    openingCityId: city.id,
    ...(geography || suggestedCurrency ? { balances: {} } : {}),
    ...(city.profile ? { openingCityProfile: city.profile } : {}),
    worldClock: worldClock ?? form.worldClock,
    timeZone,
    protagonist: {
      id: 'protagonist',
      name: form.person.name,
      ...protagonistBirthday,
      gender: form.person.gender,
      appearance: form.person.appearance,
      personality: form.person.personality,
      profession: professionName(form),
      professionDescription: professionProfile(form).description,
      professionLongTermImpact: professionProfile(form).longTermImpact,
      skills: professionProfile(form).skills,
      ...(form.talentId !== undefined ? { talentId: form.talentId } : {}),
      ...(form.customTalent !== undefined ? { customTalent: form.customTalent } : {}),
      background: form.background,
      healthText: '',
      emotionText: '',
      locationId: city.id,
      currentWear: { accessoryItemIds: [] },
    },
    locations: {
      [countryId]: { id: countryId, name: geography?.country.name ?? '中国' },
      [city.id]: { id: city.id, name: city.name, parentId: countryId },
    },
    companions,
  });
  if (suggestedCurrency)
    state.economy.currencies = registerCurrency(state.economy.currencies, suggestedCurrency);
  const config = form.systemConfig;
  if (config) {
    const template = createSystemConfig(config.templateId);
    const doll = config.specialFeatures.doll;
    state.system = initializeSystem({
      ...config, name: config.name.trim() || template.name,
      stats: config.stats.map((stat, i) => ({ ...stat, name: stat.name.trim() || (i ? `自定义数值 ${i}` : '积分') })),
      specialFeatures: template.specialFeatures.doll && doll ? { doll: { name: doll.name.trim() || template.specialFeatures.doll.name,
        appearance: doll.appearance, personality: doll.personality } } : {},
    });
    initializeSystemDoll(state);
  }
  const factionName = form.openingFaction?.name.trim();
  if (form.haremGenderPreference) state.haremGenderPreference = form.haremGenderPreference;
  state.openingInitializationPending = true;
  if (form.openingTimePending) state.openingTimePending = true;
  const selected = cards.find(row => row.openingPartner);
  if (selected?.openingPartner) {
    // Resolve the issued identity from this card's authored dossier before the single save write.
    const { npcId, identityKey } = state.initialCompanionProfiles![selected.id];
    bindOpeningPartner(state, { npcId, identityKey }, {
      turnId: openingTurnId(state.saveId), status: selected.openingPartner.status,
    });
  }
  return GameStateSchema.parse({
    ...state,
    ...(factionName ? { openingFaction: { name: factionName, position: form.openingFaction?.position.trim() || '' } } : {}),
    playMode: form.playMode === 'adventure'
      ? { kind: 'adventure', cityWorldview: form.cityWorldview ?? '', ...(form.initialScale && Object.keys(form.initialScale).length ? { initialScale: form.initialScale } : {}) }
      : { kind: 'exploration' },
    memories: { ...state.memories, immediateWindowSize: settings.memory.immediateWindowSize },
  });
}

export async function createProfileSave(
  repository: SaveRepository,
  form: Creation,
  settings: Settings,
) {
  const expected = buildCreationState(form, settings);
  // Drafts and packs may retain a manual city while its zone is still unknown.
  // Confirm it before creating the save, so the player can edit the same draft.
  openingTimeZone(expected);
  let state;
  try {
    state = await repository.create(expected, form.officialEdition);
  } catch (error) {
    // 同一创角草稿重试只补齐开局草稿，不重复建档，也不覆盖已存在的状态。
    if (!(error instanceof DataError) || error.code !== 'DUPLICATE_SAVE') throw error;
    state = await repository.load(form.saveId);
    // 旧版可能已建档但还未写入开局草稿。重试时沿用原存档。
    const comparable = { ...expected };
    if (state.timeZone === undefined) delete comparable.timeZone;
    if (!state.initialCompanionProfiles) delete comparable.initialCompanionProfiles;
    if (relationshipMode(comparable) === relationshipMode(state)) comparable.relationshipMode = state.relationshipMode;
    requireData(
      fingerprint({ ...state, createdAt: '', updatedAt: '' }) ===
        fingerprint({ ...comparable, createdAt: '', updatedAt: '' }),
      'CREATION_CONFLICT',
      '存档已存在且资料不同，请从首页读取',
    );
  }
  const existing = await repository.loadDraft(form.saveId);
  if (!existing)
    await repository.saveDraft(
      createTurnDraft(
        form.saveId,
        state.revision,
        openingTurnId(form.saveId),
        'opening',
        form.openingPreference,
        state.playMode?.kind === 'adventure' || settings.runtime.useVariableStage,
        state.playMode?.kind === 'adventure' || settings.runtime.useWorldStage,
        state.playMode?.kind === 'adventure' || settings.runtime.useEntityStage,
      ),
      null,
    );
  return state;
}
