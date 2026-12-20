import { IDBFactory } from 'fake-indexeddb';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { confirmManualCity, InternationalCitySchema } from '../domain/cities/international';
import { AiClient } from '../services/ai/client';
import { completeCreation } from '../services/ai/creationCompletion';
import { writeDocument } from '../services/local/documents';
import { SaveRepository } from '../services/storage/saveRepository';
import {
  beginInternationalCity, cancelInternationalCity, confirmInternationalCity, creationCurrencyLabel,
  creationScope, editManualCity, hasCandidateWorldviewEdit, internationalCityIssue, switchCreationScope,
} from '../ui/creation/cityDraft';
import { CreationReview } from '../ui/creation/CreationReview';
import { readCreationDraft } from '../ui/creation/draftStorage';
import {
  buildCreationState, createProfileSave, creationClock, creationKey, CreationSchema, creationStep, newCreation,
  type Creation,
} from '../ui/creation/model';
import { applyOpeningPack, OpeningPackSchema, openingSettings } from '../ui/creation/openingPacks';
import { creationCompletionInput, creationEdition } from '../ui/creation/useCreationCompletion';
import { defaultSettings } from '../ui/settings/model';
import { authoredCompanions } from './fixtures/initialCompanions';
import { talentAi, talentJson } from './fixtures/talentAi';
import phase2 from './fixtures/phase2Creation.json';

const tokyo = InternationalCitySchema.parse(phase2.pack.settings.customCity);
const suzhou = { id: 'cn-320500', name: '苏州', region: '江苏' };
function domestic(): Creation {
  return {
    ...newCreation(), step: creationStep.city, city: 'custom', customCity: suzhou, cityConfirmed: true,
    cityIntro: '江南古城', playMode: 'adventure', cityWorldview: '园林与茶馆', worldviewConfirmed: true,
    initialScale: { coreNpc: 12 }, pendingDifficulty: { selected: 'hardcore' },
    person: phase2.pack.settings.person, customProfession: '馆员', companions: authoredCompanions.slice(0, 1),
  };
}

function refresh(form: Creation) {
  let raw = '';
  writeDocument({ setItem: (_, value) => { raw = value; } }, creationKey, CreationSchema, form);
  return readCreationDraft({ getItem: key => key === creationKey ? raw : null })!.form;
}

function review(form: Creation, mobile = false) {
  return renderToStaticMarkup(<CreationReview form={form} difficulty="standard" mobile={mobile}
    onEdit={() => {}} onBirthdayChange={() => {}} />);
}

it('空白国际页不会带入国内身份，反复切换和刷新分别保留城市介绍、世界观和共同资料', () => {
  const original = domestic();
  const empty = refresh(switchCreationScope(original, 'international'));
  expect(creationScope(empty)).toBe('international');
  expect(empty).toMatchObject({ city: 'custom', cityConfirmed: false });
  expect(empty.customCity).toBeUndefined();
  expect(empty.cityIntro).toBeUndefined();
  expect(empty.cityWorldview).toBeUndefined();
  expect(creationEdition(empty)).toBe('v3');
  expect(internationalCityIssue(empty)).toContain('请选择');
  expect(() => buildCreationState(empty, defaultSettings())).toThrow(/请选择/);
  expect(() => openingSettings(empty)).toThrow(/请选择/);
  const candidate = beginInternationalCity(empty, tokyo);
  const selected = confirmInternationalCity({ ...candidate, cityIntro: '沿线公寓', cityWorldview: '改造中的商店街' }, tokyo);
  let current = selected;
  for (let i = 0; i < 5; i++) {
    const china = refresh(switchCreationScope(current, 'china'));
    expect(china).toMatchObject(original);
    expect(creationEdition(china)).toBe('v2');
    expect(review(china)).not.toContain('沿线公寓');
    current = refresh(switchCreationScope(china, 'international'));
    expect(current).toEqual(selected);
    expect(current.worldviewConfirmed).toBeUndefined();
    expect(creationEdition(current)).toBe('v3');
  }
  expect(internationalCityIssue(current)).toBeUndefined();
  expect(review(current)).not.toContain('江南古城');
  expect(buildCreationState(current, defaultSettings()).playMode).toMatchObject({ cityWorldview: '改造中的商店街' });
});

it('连续预览、更换、切回和取消以身份为准，不串用同名城市介绍或覆盖已确认起点', () => {
  const selected = { ...confirmInternationalCity(domestic(), tokyo), cityIntro: '原介绍' };
  const sameName = { ...tokyo, id: 'geo-gn-9999991' };
  const first = beginInternationalCity(selected, sameName);
  expect(first.cityIntro).toBe('');
  expect(internationalCityIssue(first)).toContain('确认');
  expect(() => openingSettings(first)).toThrow(/确认/);
  expect(() => buildCreationState(first, defaultSettings())).toThrow(/确认/);
  const second = beginInternationalCity({ ...first, cityIntro: '候选介绍' }, { ...tokyo, id: 'geo-gn-9999992' });
  expect(second.cityIntro).toBe('');
  expect(beginInternationalCity(second, tokyo).cityIntro).toBe('原介绍');
  const editing = { ...second, cityTimeZoneDraft: 'America/' };
  const reloaded = refresh(switchCreationScope(refresh(switchCreationScope(editing, 'china')), 'international'));
  expect(reloaded.cityTimeZoneDraft).toBe('America/');
  expect(beginInternationalCity(reloaded, tokyo).cityTimeZoneDraft).toBeUndefined();
  expect(editManualCity(reloaded, { name: '' }).cityTimeZoneDraft).toBeUndefined();
  expect(confirmInternationalCity(reloaded, tokyo).cityTimeZoneDraft).toBeUndefined();
  expect(cancelInternationalCity(reloaded)).toEqual(selected);
  const original = confirmInternationalCity(beginInternationalCity(selected, tokyo), tokyo);
  expect(original.cityIntro).toBe('原介绍');
});

it('换城时手写或 AI 改写的世界观可随取消恢复，也可明确保留改稿', async () => {
  const selected = { ...confirmInternationalCity(domestic(), tokyo), cityIntro: '东京介绍',
    cityWorldview: '东京商店街', worldviewConfirmed: true };
  const london = InternationalCitySchema.parse({ id: 'geo-gn-2643743', name: '伦敦', region: '英国',
    geography: { source: 'geonames', dataVersion: '3.0.2', country: { code: 'GB', name: '英国' }, timeZone: 'Europe/London' } });
  const directory = beginInternationalCity(selected, london);
  expect(hasCandidateWorldviewEdit(directory)).toBe(false);
  const manual = editManualCity(selected, { name: london.name, country: london.geography.country });
  const input = creationCompletionInput('worldview', manual)!;
  expect(input).toMatchObject({ cityName: london.name });
  const { config, vault } = talentAi();
  const result = await completeCreation(input, config, vault, {
    officialEdition: creationEdition(manual), signal: new AbortController().signal,
  }, new AiClient(async () => talentJson('deepseek', '伦敦码头')));
  if (result.kind !== 'worldview') throw new Error('未生成城市世界观');
  for (const edited of [{ ...directory, cityWorldview: '伦敦旧街' }, { ...manual, cityWorldview: result.text }]) {
    const china = refresh(switchCreationScope({ ...edited, initialScale: { coreNpc: 7 } }, 'china'));
    expect(china.cityWorldview).toBe(domestic().cityWorldview);
    const current = refresh(switchCreationScope(china, 'international'));
    expect(hasCandidateWorldviewEdit(current)).toBe(true);
    const restored = cancelInternationalCity(current);
    expect(restored).toEqual({ ...selected, initialScale: { coreNpc: 7 } });
    expect(openingSettings(restored).cityWorldview).toBe(selected.cityWorldview);
    expect(buildCreationState(restored, defaultSettings()).playMode).toMatchObject({ cityWorldview: selected.cityWorldview });
    expect(cancelInternationalCity(current, 'keep')).toEqual({ ...restored, cityWorldview: edited.cityWorldview });
  }
});

it('首次选城与同城校时不撤销世界观，替换已有城市可还原空白原稿', () => {
  const first = beginInternationalCity(domestic(), tokyo);
  const selected = confirmInternationalCity(first, tokyo);
  const zone = beginInternationalCity(selected, tokyo);
  for (const current of [first, zone]) {
    const edited = refresh({ ...current, cityWorldview: '东京商店街' });
    expect(hasCandidateWorldviewEdit(edited)).toBe(false);
    expect(cancelInternationalCity(edited).cityWorldview).toBe(edited.cityWorldview);
  }
  const other = refresh({ ...editManualCity(selected, { name: '京都' }), cityWorldview: '京都旧巷' });
  expect(hasCandidateWorldviewEdit(other)).toBe(true);
  expect(cancelInternationalCity(other)).toEqual(selected);
  expect(confirmInternationalCity(other, confirmManualCity({ name: '京都', country: tokyo.geography.country,
    timeZone: 'Asia/Tokyo' })).cityWorldview).toBe('京都旧巷');
});

it('未填完的手填地点不产生 ID，跨入口、刷新后可取消，正式确认及修正时区沿用一个本地身份', async () => {
  const selected = { ...confirmInternationalCity(domestic(), tokyo), cityIntro: '目录资料' };
  const fields = { name: tokyo.name, country: tokyo.geography.country, localName: '東京',
    admin1: { code: 'manual', name: '関東' }, timeZone: 'Asia/' };
  const initial = editManualCity(selected, { name: '' });
  const manual = editManualCity({ ...initial, cityIntro: '手填资料' }, fields);
  const restored = refresh(switchCreationScope(refresh(switchCreationScope(manual, 'china')), 'international'));
  expect(restored).toMatchObject({ manualCityDraft: fields, cityIntro: '手填资料' });
  expect(restored.customCity).toBeUndefined();
  expect(cancelInternationalCity(restored)).toEqual(selected);
  expect(() => openingSettings(restored)).toThrow(/确认/);
  const city = confirmManualCity({ ...fields, timeZone: undefined });
  const unresolved = confirmInternationalCity(restored, city);
  expect(city.id).toMatch(/^geo-local-/);
  expect(city.geography).not.toHaveProperty('coordinates');
  expect(internationalCityIssue(unresolved)).toContain('时区');
  const imported = applyOpeningPack({ ...phase2.pack, version: 1, settings: openingSettings(unresolved) });
  const unsupported = confirmInternationalCity(imported, { ...city, geography: { ...city.geography, timeZone: 'Unknown/Zone' } });
  expect(internationalCityIssue(refresh(unsupported))).toContain('不支持');
  const repo = await SaveRepository.open('manual', new IDBFactory());
  try {
    for (const blocked of [imported, unsupported])
      await expect(createProfileSave(repo, blocked, defaultSettings())).rejects.toThrow(/时区/);
    expect(await repo.list()).toEqual([]);
    const corrected = refresh(confirmInternationalCity(unsupported, { ...city, geography: { ...city.geography, timeZone: 'Asia/Tokyo' } }));
    expect(internationalCityIssue(corrected)).toBeUndefined();
    expect(corrected).toMatchObject({ cityIntro: '手填资料', customCity: { id: city.id } });
    const state = await createProfileSave(repo, corrected, defaultSettings());
    expect(state).toMatchObject({ openingCityId: city.id, timeZone: 'Asia/Tokyo' });
    expect(state).not.toHaveProperty('openingCityProfile.geography.coordinates');
    expect(await createProfileSave(repo, refresh(corrected), defaultSettings())).toEqual(state);
    expect(await repo.list()).toHaveLength(1);
  } finally { repo.close(); }
});

it.each(['v2', 'v3', undefined] as const)('版本偏好 %s 与当前城市进入开局包和新档，其他草稿和时钟留在表单', async officialEdition => {
  const initial = confirmInternationalCity({ ...domestic(), officialEdition }, tokyo);
  const china = refresh(switchCreationScope(initial, 'china'));
  expect(creationEdition(china)).toBe(officialEdition ?? 'v2');
  const official = openingSettings({ ...china, city: 'shanghai' });
  expect(official).not.toHaveProperty('customCity');
  expect(official).not.toHaveProperty('cityIntro');
  expect(JSON.stringify(official)).not.toContain(tokyo.id);
  const reselection = beginInternationalCity(switchCreationScope(china, 'international'), tokyo);
  const selected = refresh(confirmInternationalCity(reselection, tokyo));
  const pack = OpeningPackSchema.parse({ ...phase2.pack, settings: openingSettings(selected) });
  for (const field of ['cityDraft', 'internationalBeforeEdit', 'manualCityDraft', 'cityTimeZoneDraft', 'clockMode', 'worldClock']) {
    expect(pack.settings).not.toHaveProperty(field);
    expect(OpeningPackSchema.safeParse({ ...pack, settings: { ...pack.settings, [field]: {} } }).success).toBe(false);
  }
  expect(JSON.stringify(pack)).not.toContain(suzhou.id);
  const first = applyOpeningPack(pack), second = applyOpeningPack(pack);
  expect(first.saveId).not.toBe(second.saveId);
  expect(creationScope(first)).toBe('international');
  expect(first.officialEdition).toBe(officialEdition);
  expect(creationEdition(first)).toBe(officialEdition ?? 'v3');
  const repo = await SaveRepository.open('edition', new IDBFactory());
  try {
    for (const form of [china, selected, first, second]) {
      const draft = form === china ? { ...china, saveId: 'china' } : form;
      const state = await createProfileSave(repo, draft, defaultSettings());
      expect(await repo.readOfficialEdition(state.saveId)).toBe(creationEdition(draft));
      expect(state.openingCityId).toBe(draft.customCity!.id);
      expect(state).not.toHaveProperty('cityDraft');
      expect(state).not.toHaveProperty('clockMode');
      expect(Object.keys(state.locations)).not.toContain(form === china ? tokyo.id : suzhou.id);
    }
  } finally { repo.close(); }
});

it('二期已定草稿与旧包按稳定身份恢复，原时钟和已确认版本不随切换变化', () => {
  const pack = OpeningPackSchema.parse(phase2.pack);
  const legacy = CreationSchema.parse({ ...phase2.draft, ...phase2.pack.settings, officialEdition: 'v2' });
  const old = refresh(switchCreationScope(refresh(switchCreationScope(legacy, 'china')), 'international'));
  expect(old.worldClock).toBe(legacy.worldClock);
  expect(old).not.toHaveProperty('clockMode');
  expect(creationClock(old)).toBe(creationClock(legacy));
  expect(review(old)).toContain('UTC+08:00（旧草稿）');
  expect(review(old)).toContain('V2.0 · 现代中国');
  expect(creationCurrencyLabel(old)).toContain('JPY');
  const applied = applyOpeningPack(pack);
  expect(openingSettings(applied)).toEqual(phase2.pack.settings);
  expect(creationScope(applied)).toBe('international');
  expect(editManualCity(applied, { name: '' }).cityDraft?.scope).toBe('international');
  expect(applied.clockMode).toBe('local');
  expect(creationCurrencyLabel(applied)).toContain('开局时间确定后');
  for (const mobile of [true, false]) {
    const html = review(applied, mobile);
    for (const text of ['国际开局', tokyo.name, tokyo.region, 'Asia/Tokyo', 'V3.0 · 全球篇']) expect(html).toContain(text);
    expect(html).not.toMatch(/旧草稿|JPY|CNY|USD/);
  }
});

it('历史草稿和开局包改选国内官方卡后，原国际自选值只在国际页显示', () => {
  const old = OpeningPackSchema.parse({ ...phase2.pack, settings: {
    ...phase2.pack.settings, city: 'shanghai', cityIntro: '旧东京介绍',
  } });
  const legacy = CreationSchema.parse({ ...phase2.draft, ...old.settings });
  for (const form of [refresh(legacy), applyOpeningPack(old)]) {
    expect(form.city).toBe('shanghai');
    expect(form.customCity).toBeUndefined();
    expect(creationScope(form)).toBe('china');
    expect(creationEdition(form)).toBe('v2');
    expect(JSON.stringify(openingSettings(form))).not.toContain(tokyo.id);
    const restored = switchCreationScope(form, 'international');
    expect(restored).toMatchObject({ customCity: tokyo, cityIntro: '旧东京介绍' });
    expect(creationEdition(restored)).toBe('v3');
  }
});

it('台湾、港澳及多币共用地区的确认资料与有效日期一致，不以名称猜测', () => {
  for (const [id, zone, code] of [
    ['cn-963000', 'Asia/Taipei', 'TWD'], ['cn-810000', 'Asia/Hong_Kong', 'HKD'], ['cn-820000', 'Asia/Macau', 'MOP'],
  ]) {
    const china = { ...domestic(), customCity: { id, name: tokyo.name, region: tokyo.region } };
    const html = review(china);
    for (const text of ['中国开局', 'V2.0 · 现代中国', zone, code]) expect(html).toContain(text);
    expect(html).not.toContain(tokyo.name);
  }
  const panama = confirmManualCity({ name: 'Panamá', country: { code: 'PA', name: '巴拿马' }, timeZone: 'America/Panama' });
  const dated = { ...confirmInternationalCity(domestic(), panama), openingTimePending: undefined, worldClock: '2026-12-20T14:00:00-05:00' };
  expect(creationCurrencyLabel(dated)).toContain('暂无唯一建议');
  expect(review(dated)).not.toMatch(/USD|CNY/);
});
