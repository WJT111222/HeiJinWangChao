import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { personAge } from '../domain/birthdays';
import { pendingOpeningClock } from '../domain/openingTime';
import { validateVariableEdit } from '../domain/playerVariables';
import { upcomingLoans } from '../ui/phone/phoneView';
import { phoneGame } from './fixtures/phone';
import { timePreflight } from '../domain/timePreflight';
import { confirmedClock } from '../domain/travelTime';
import { promptTime } from '../prompts/context';
import { npc } from './fixtures/game';
import { migrateSave } from '../services/storage/migrations';
import { SaveRepository } from '../services/storage/saveRepository';
import { readCreationDraft } from '../ui/creation/draftStorage';
import { buildCreationState, createProfileSave, creationBirthday, creationClock, creationKey, CreationSchema,
  editCreationBirthday, newCreation } from '../ui/creation/model';
import { applyOpeningPack, OpeningPackSchema, openingSettings } from '../ui/creation/openingPacks';
import { defaultSettings } from '../ui/settings/model';
import { dateTime } from '../ui/timeDisplay';
import phase2 from './fixtures/phase2Creation.json';
import { completeDraft, submission } from './fixtures/turn';

// Serialized by writeDocument and OpeningPackStore.save at 95190731.
// Keep these independent of the current client's newCreation() defaults.
const restore = (input: unknown) => readCreationDraft({
  getItem: key => key === creationKey ? JSON.stringify(input) : null,
})!.form;
const tokyo = phase2.pack.settings.customCity;
const birthday = phase2.draft.person.birthDate;

it.each([
  ['2025-12-31T16:30:00.000Z', '2026/01/01 00:30', 26],
  ['2025-12-31T16:30:00+00:00', '2026/01/01 00:30', 26],
  ['2026-01-01T00:30:00+08:00', '2026/01/01 00:30', 26],
  ['2025-12-31T11:30:00-05:00', '2026/01/01 00:30', 26],
  ['2025-12-31T22:15:00+05:45', '2026/01/01 00:30', 26],
  ['1988-07-01T15:30:00Z', '1988/07/01 23:30', 25],
  ['1880-01-01T00:30:00+08:00', '1880/01/01 00:30', 26],
] as const)('二期已定草稿 %s 恢复和再保存保留原串、生日和日历', (worldClock, display, age) => {
  const person = { ...phase2.draft.person, age: String(age), birthDate: { month: 1, day: 1 } };
  const form = restore(CreationSchema.parse(restore({ ...phase2.draft, worldClock, person })));
  expect(form).not.toHaveProperty('clockMode');
  expect(form.worldClock).toBe(worldClock);
  const birthDate = { ...birthday, year: Number(display.slice(0, 4)) - age };
  expect(creationBirthday(form)).toEqual(birthDate);
  expect(editCreationBirthday(form, birthDate).age).toBe(person.age);
  const saved = buildCreationState(form, defaultSettings());
  expect(saved).toMatchObject({ worldClock, openingCityId: 'chongqing', protagonist: { birthDate, age } });
  expect(saved).not.toHaveProperty('timeZone');
  expect(dateTime(saved.worldClock, saved.timeZone)).toBe(display);
  if (!worldClock.endsWith('Z')) expect(promptTime(saved).worldClock).toBe(worldClock);
  expect(personAge(saved.protagonist, saved.worldClock, saved)).toBe(age);
});

it.each(['2025-12-31T15:30:00Z', '2025-12-31T23:30:00+08:00', '2026-01-01T00:30:00+09:00'])(
  '二期东京 %s 在跨年边界保持原年龄、世界书和资产，正式结算沿用旧日历', async worldClock => {
    const form = restore({ ...phase2.draft, ...phase2.pack.settings, saveId: 'save-a', worldClock, officialEdition: 'v2' });
    const repo = await SaveRepository.open('v2', new IDBFactory());
    try {
      const saved = await createProfileSave(repo, form, defaultSettings());
      expect(await createProfileSave(repo, form, defaultSettings())).toEqual(saved);
      expect(saved).toMatchObject({ worldClock, openingCityId: tokyo.id,
        openingCityProfile: { geography: { ...tokyo.geography, currencySuggestion: { id: 'JPY' } } },
        protagonist: { age: 25, birthDate: birthday } });
      expect(saved).not.toHaveProperty('timeZone');
      expect(saved.economy.balances).toEqual({});
      const sent = worldClock.endsWith('Z') ? '2025-12-31T23:30:00+08:00' : worldClock;
    expect(promptTime(saved)).toEqual({ worldClock: sent, worldWeekday: '星期三' });
    expect(dateTime(saved.worldClock, saved.timeZone)).toBe('2025/12/31 23:30');
      const next = timePreflight(saved, '等一分钟').targetAt!;
      expect(next).toBe('2025-12-31T23:31:00+08:00');
      expect(() => confirmedClock(saved, '2026-01-01T12:00:00+07:00')).toThrow(/偏移/);
      const draft = await completeDraft(repo, { variables: {
        commands: [{ type: 'SetWorldClock', commandId: 'one', evidence: '一分钟', worldClock: next }],
        rejectedSuggestions: [], unresolved: [],
      } });
      const { state } = await repo.commitTurn(submission(draft));
      expect(await repo.load('save-a')).toEqual(state);
      expect(await repo.readOfficialEdition('save-a')).toBe('v2');
      expect(state).toMatchObject({ worldClock: next, protagonist: { age: 25, birthDate: birthday },
        turnNumber: 1, journal: [{ scene: { worldClock } }] });
      expect(state.economy).toEqual(saved.economy);
    } finally { repo.close(); }
  });

it('待定旧草稿和旧开局包均沿用新开局校验，新东京 +08 不能当作旧时刻', () => {
  const fromPack = applyOpeningPack(OpeningPackSchema.parse(phase2.pack));
  expect(openingSettings(fromPack)).toEqual(phase2.pack.settings);
  const pending = restore({ ...phase2.draft, ...phase2.pack.settings, openingTimePending: true, worldClock: pendingOpeningClock });
  for (const input of [pending, fromPack]) {
    const form = restore(input);
    expect(form.clockMode).toBe('local');
    expect(buildCreationState(form, defaultSettings())).toMatchObject({ openingTimePending: true, timeZone: 'Asia/Tokyo' });
    const local = { ...form, openingTimePending: undefined, worldClock: '2026-01-01T00:30:00+09:00' };
    expect(buildCreationState(local, defaultSettings())).toMatchObject({ worldClock: local.worldClock,
      timeZone: 'Asia/Tokyo', protagonist: { age: 26, birthDate: birthday } });
    for (const worldClock of ['2026-01-01T00:30:00+08:00', '2026-01-01T00:30:00Z'])
      expect(() => buildCreationState(restore({ ...local, worldClock }), defaultSettings())).toThrow(/偏移/);
  }
});

it('新建国内 +08 保留区域，历史夏令时与伦敦冬夏按当时规则，确认页与落盘一致', () => {
  const form = { ...restore(phase2.draft), clockMode: newCreation().clockMode };
  const local = (worldClock: string) => buildCreationState(restore({ ...form, worldClock }), defaultSettings());
  expect(local('2026-01-01T00:30:00+08:00').timeZone).toBe('Asia/Shanghai');
  form.person.birthDate = { year: 1963, month: 1, day: 1 };
  expect(() => local('1988-07-01T23:30:00+08:00')).toThrow(/偏移/);
  expect(local('1988-07-01T23:30:00+09:00').timeZone).toBe('Asia/Shanghai');
  const london = restore({ ...form, person: phase2.draft.person, city: 'custom', worldClock: '2025-12-31T16:30:00Z',
    customCity: { ...tokyo, name: 'London', id: 'geo-gn-2643743', region: 'London',
      geography: { timeZone: 'Europe/London', country: { code: 'GB', name: 'UK' }, source: 'geonames', dataVersion: '3.0.2' } } });
  expect(dateTime(creationClock(london)!)).toBe('2025/12/31 16:30 UTC+00:00');
  expect(editCreationBirthday(london, birthday).age).toBe('25');
  expect(buildCreationState(london, defaultSettings())).toMatchObject({
    worldClock: '2025-12-31T16:30:00+00:00', timeZone: 'Europe/London', protagonist: { age: 25 } });
  expect(() => buildCreationState({ ...london, worldClock: '2025-07-01T00:30:00Z' }, defaultSettings())).toThrow(/偏移/);
});

it('旧档零偏移按原日历复核伴侣生日，未到生日仍不可指定', () => {
  const form = restore({ ...phase2.draft, worldClock: '2025-12-31T16:30:00+00:00', relationshipMode: 'pureLove',
    companions: [{ id: 'companion', gender: 'female', openingPartner: {},
      fields: { ...phase2.draft.companion, name: '林溪', age: '18', relationship: '旧友', background: '生日为2008年1月1日' } }] });
  const state = buildCreationState(form, defaultSettings());
  expect(state.npc.companion).toMatchObject({ age: 18, birthDate: { year: 2008, month: 1, day: 1 } });
  expect(state.pureLove?.activeSegmentId).toBeTruthy();
  expect(() => buildCreationState({ ...form, worldClock: '2025-12-31T15:59:59+00:00' }, defaultSettings())).toThrow(/18 岁/);
});

it('旧待定国际档首次确认时用刚取得的时区计算年龄', () => {
  const state = buildCreationState(applyOpeningPack(OpeningPackSchema.parse(phase2.pack)), defaultSettings());
  delete state.timeZone;
  const fixed = validateVariableEdit(state, { ...state, worldClock: '2026-01-01T00:30:00+09:00' });
  expect(fixed).toMatchObject({ timeZone: 'Asia/Tokyo', protagonist: { birthDate: birthday, age: 26 } });
  expect(state.protagonist.age).toBe(25);
});

it('旧零偏移开局的当前日与到期日使用同一本地日历，不改变业务时刻', () => {
  const state = phoneGame();
  const dueAt = '2026-01-01T01:00:00+08:00';
  state.economy.debts.mortgage.dueAt = dueAt;
  state.worldClock = '2025-12-31T16:30:00+00:00';
  expect(upcomingLoans(state)[0]).toMatchObject({ days: 0, dueAt });
  expect(state.economy.debts.mortgage.dueAt).toBe(dueAt);
});

it('读回已定旧档时，仅缺失的同伴年龄按原开局日历补足', () => {
  const state = buildCreationState(restore({ ...phase2.draft, worldClock: '2025-12-31T16:30:00+00:00' }), defaultSettings());
  state.npc.friend = { ...npc('friend'), birthDate: birthday };
  const loaded = migrateSave(state);
  expect(loaded.npc.friend.age).toBe(26);
  expect(loaded.worldClock).toBe(state.worldClock);
  expect(state.npc.friend.age).toBeUndefined();
});
