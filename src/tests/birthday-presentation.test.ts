import { expect, it } from 'vitest';
import { composePrompt } from '../prompts/composer';
import { buildCreationState, creationBirthday, editCreationAge, editCreationBirthday, newCreation } from '../ui/creation/model';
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

it('创角只提取本档案人物的生日，亲属生日不会写进主角或同伴档案', () => {
  const form = newCreation();
  form.person = { name: '林舟', age: '25', gender: '男性', appearance: '', personality: '' };
  form.customProfession = '教师';
  const generated = creationBirthday(form);
  form.background = '父亲出生于 1970 年 8 月 12 日，我今年 25 岁。林舟的母亲于 1975 年 6 月 10 日出生。';
  expect(creationBirthday(form)).toEqual(generated);
  form.background += '\n林舟于公历 2001 年 9 月 10 日出生。我的生日是 9 月 10 日。';
  expect(creationBirthday(form)).toEqual({ year: 2001, month: 9, day: 10 });

  form.hasCompanion = true;
  form.companion.name = '许舟';
  form.companion.relationship = '朋友';
  form.companion.background = '姐姐的生日是 1999 年 8 月 5 日。';
  expect(buildCreationState(form, defaultSettings()).npc.companion.birthDate?.year).toBeUndefined();
  form.companion.background += '\n许舟的出生日期：2000 年 5 月 6 日。';
  expect(buildCreationState(form, defaultSettings()).npc.companion.birthDate).toEqual({ year: 2000, month: 5, day: 6 });
});

it('开局时间待定时改年龄会保留生日月日，开局时间已知时最后一次手动编辑生效', () => {
  const form = newCreation();
  form.person = { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' };
  form.customProfession = '教师';
  form.person = editCreationBirthday(form, { year: 1996, month: 10, day: 19 });
  expect(editCreationAge(form, '30').birthDate).toEqual({ year: 1996, month: 10, day: 19 });
  form.person = editCreationAge(form, '34');
  expect(buildCreationState(form, defaultSettings()).protagonist).toMatchObject({ age: 34, birthDate: { month: 10, day: 19 } });
  expect(creationBirthday(form)?.year).toBeUndefined();

  delete form.openingTimePending;
  form.worldClock = '2026-10-18T12:00:00+08:00';
  expect(creationBirthday(form)).toEqual({ year: 1991, month: 10, day: 19 });
  form.person = editCreationBirthday(form, { year: 2000, month: 2, day: 29 });
  expect(form.person.age).toBe('26');
  form.person = editCreationAge(form, '25');
  expect(creationBirthday(form)).toEqual({ month: 2, day: 29 });
  expect(buildCreationState(form, defaultSettings()).protagonist).toMatchObject({ age: 25, birthDate: { month: 2, day: 29 } });
});

it('手动改年龄也覆盖背景生日年份，保留生日月日和背景原文', () => {
  const form = newCreation();
  form.person = { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' };
  form.customProfession = '教师';
  form.background = '我出生于1996年10月19日。';
  expect(creationBirthday(form)).toEqual({ year: 1996, month: 10, day: 19 });

  form.person = editCreationAge(form, '34');
  expect(creationBirthday(form)).toEqual({ month: 10, day: 19 });
  delete form.openingTimePending;
  form.worldClock = '2026-10-18T12:00:00+08:00';
  expect(buildCreationState(form, defaultSettings()).protagonist).toMatchObject({
    age: 34, birthDate: { year: 1991, month: 10, day: 19 }, background: '我出生于1996年10月19日。',
  });
});

it('按正式世界时钟展示年龄，正文只提示近期已接触人物的生日', async () => {
  const state = game();
  state.protagonist.birthDate = { year: 1996, month: 10, day: 20 };
  state.protagonist.age = 29;
  state.npc.first = { ...npc('first'), name: '许舟', onScene: false, appearedInStory: true,
    birthDate: { year: 2000, month: 10, day: 18 }, age: 26 };
  state.npc.former = { ...npc('former'), name: '旧日同事', onScene: false, lastInteractionAt: '2026-10-11T10:00:00+08:00',
    birthDate: { month: 10, day: 19 } };
  state.npc.anonymous = { ...npc('anonymous'), name: '尚未接触', onScene: false, birthDate: { month: 10, day: 18 } };
  state.npc.withoutYear = { ...npc('withoutYear'), name: '未知年龄', birthDate: { month: 10, day: 25 } };
  state.npc.later = { ...npc('later'), birthDate: { month: 10, day: 26 } };
  const input = { stage: 'story' as const, mode: 'regular' as const, state, settings: defaultSettings(), userInput: '继续' };
  const context = sentContext((await composePrompt(input)).messages);
  expect(context.UPCOMING_BIRTHDAYS).toMatchObject({ people: [
    { id: 'first', days: 0 }, { id: 'former', days: 1 }, { id: 'hero', days: 2 }, { id: 'withoutYear', days: 7 },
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
