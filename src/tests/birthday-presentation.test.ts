import { expect, it } from 'vitest';
import { composePrompt } from '../prompts/composer';
import { buildCreationState, creationBirthday, newCreation } from '../ui/creation/model';
import { playerView } from '../ui/panels/playerView';
import { contactBirthdayReminders } from '../ui/phone/phoneView';
import { defaultSettings } from '../ui/settings/model';
import { sentContext } from './fixtures/contextAssertions';
import { game, npc } from './fixtures/game';

it('创角预览固定生成生日；明确的背景生日与手动修改可写入存档', () => {
  const form = newCreation();
  form.person = { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' };
  form.customProfession = '教师';
  const generated = creationBirthday(form);
  expect(generated).toMatchObject({ month: expect.any(Number), day: expect.any(Number) });
  expect(generated?.year).toBeUndefined();
  expect(creationBirthday(JSON.parse(JSON.stringify(form)))).toEqual(generated);
  form.background = '2018年9月10日任教，生日是1996年10月19日，每年10月19日出生纪念。';
  expect(creationBirthday(form)).toEqual({ year: 1996, month: 10, day: 19 });
  form.person.birthDate = { month: 7, day: 6 };
  expect(buildCreationState(form, defaultSettings()).protagonist.birthDate).toEqual({ month: 7, day: 6 });

  delete form.openingTimePending;
  form.worldClock = '2026-10-18T22:00:00+08:00';
  form.person.birthDate = { year: 1996, month: 10, day: 19 };
  form.hasCompanion = true;
  form.companion.name = '许舟';
  form.companion.relationship = '朋友';
  const state = buildCreationState(form, defaultSettings());
  expect(state.protagonist.age).toBe(29);
  expect(state.npc.companion).toMatchObject({ birthDate: { month: expect.any(Number), day: expect.any(Number) } });
  expect(state.npc.companion.birthDate?.year).toBeUndefined();
  expect(state.npc.companion.age).toBeUndefined();
});

it('按正式世界时钟展示年龄，正文只提示近期已接触人物的生日', async () => {
  const state = game();
  state.protagonist.birthDate = { year: 1996, month: 10, day: 20 };
  state.protagonist.age = 29;
  state.npc.first = { ...npc('first'), name: '许舟', onScene: false, appearedInStory: true,
    birthDate: { year: 2000, month: 10, day: 18 }, age: 26 };
  state.npc.anonymous = { ...npc('anonymous'), name: '尚未接触', onScene: false, birthDate: { month: 10, day: 18 } };
  state.npc.withoutYear = { ...npc('withoutYear'), name: '未知年龄', birthDate: { month: 10, day: 25 } };
  state.npc.later = { ...npc('later'), birthDate: { month: 10, day: 26 } };
  const input = { stage: 'story' as const, mode: 'regular' as const, state, settings: defaultSettings(), userInput: '继续' };
  const context = sentContext((await composePrompt(input)).messages);
  expect(context.UPCOMING_BIRTHDAYS).toMatchObject({ people: [
    { id: 'first', days: 0 }, { id: 'hero', days: 2 }, { id: 'withoutYear', days: 7 },
  ] });
  expect(playerView(state).npc.find(person => person.id === 'first')?.age).toBe(26);
  expect(playerView(state).npc.find(person => person.id === 'withoutYear')?.age).toBeUndefined();
});

it('手机只提醒联系人同一生日的前一天和当天，未读标识按民用日期与存档实例区分', () => {
  const state = game();
  state.npc.colleague = { ...npc('colleague'), name: '许舟', phoneContact: { status: 'known' },
    birthDate: { month: 1, day: 1 } };
  state.npc.stranger = { ...npc('stranger'), phoneContact: { status: 'unknown' }, birthDate: { month: 1, day: 1 } };
  state.worldClock = '2026-12-30T16:30:00Z';
  const tomorrow = contactBirthdayReminders(state, 'first');
  expect(tomorrow).toHaveLength(1);
  expect(tomorrow[0]).toMatchObject({ npcId: 'colleague', title: '许舟 · 明天生日', days: 1 });
  state.worldClock = '2026-12-31T15:50:00Z';
  expect(contactBirthdayReminders(state, 'first')).toEqual(tomorrow);
  expect(contactBirthdayReminders(state, 'replacement')[0].key).not.toBe(tomorrow[0].key);

  state.worldClock = '2026-12-31T16:00:00Z';
  const today = contactBirthdayReminders(state, 'first');
  expect(today).toHaveLength(1);
  expect(today[0]).toMatchObject({ npcId: 'colleague', title: '许舟 · 今天生日', days: 0 });
  expect(today[0].key).not.toBe(tomorrow[0].key);
  state.worldClock = '2027-01-02T08:00:00+08:00';
  expect(contactBirthdayReminders(state)).toEqual([]);
});
