import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { BirthDateSchema, birthdayForAge, daysUntilBirthday, personAge } from '../domain/birthdays';
import { commitCommands, type DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { validateVariableEdit } from '../domain/playerVariables';
import { openingTimeBase, pendingOpeningClock } from '../domain/openingTime';
import { detachNpcReferences } from '../domain/npc/removal';
import { legacyBirthdayAnchor, migrateSave } from '../services/storage/migrations';
import { sharedContext } from '../prompts/sharedContext';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseTextVariables, parseWorld } from '../services/validation/aiOutputs';
import { game, npc } from './fixtures/game';
import { npcRemovalGame } from './fixtures/npcRemoval';
import { completeDraft, submission } from './fixtures/turn';

const birthday = { year: 1996, month: 10, day: 19 };
const tick = { type: 'SetWorldClock', commandId: 'clock', evidence: '已过午夜。', worldClock: '2026-10-18T16:00:00Z' } as const;
const evidence = '核对生日、近况与地点档案。';
const profile = { type: 'UpdateNpcProfile', commandId: 'profile-update', npcId: 'colleague', expectedRevision: 1,
  evidence, changes: { appearance: '换了短发', temperament: '比以前耐心', skills: ['维修钟表'] } } as const;
const place = { type: 'UpdateLocation', commandId: 'place-update', locationId: 'chongqing', expectedRevision: 1,
  evidence, changes: { name: '重庆城区', description: '临江建筑已修葺。', parentId: 'country' } } as const;

function current() {
  const state = npcRemovalGame();
  state.worldClock = '2026-10-18T23:59:00+08:00';
  state.protagonist.age = 29;
  state.protagonist.birthDate = birthday;
  state.npc.colleague.age = 29;
  state.npc.colleague.birthDate = birthday;
  state.locations.country = { id: 'country', name: '中国' };
  return state;
}

it('按游戏时钟所在的中国日历推进人物年龄，闰日交给程序处理', () => {
  const before = current();
  const after = commitCommands(before, 'birthday', before.revision, [tick]);
  expect(personAge(before.protagonist, before.worldClock)).toBe(29);
  expect(after.protagonist.age).toBe(30);
  expect(after.npc.colleague.age).toBe(30);
  expect(after.protagonist.birthDate).toEqual(birthday);
  expect(daysUntilBirthday(birthday, before.worldClock)).toBe(1);
  expect(daysUntilBirthday(birthday, after.worldClock)).toBe(0);
  const leap = { year: 2000, month: 2, day: 29 };
  expect(personAge({ birthDate: leap }, '2026-02-28T23:59:00+08:00')).toBe(25);
  expect(personAge({ birthDate: leap }, '2026-03-01T00:00:00+08:00')).toBe(26);
  expect(daysUntilBirthday(leap, '2026-02-28T23:59:00+08:00')).toBe(1);
  expect(BirthDateSchema.safeParse({ ...leap, year: 2026 }).success).toBe(false);
  expect(BirthDateSchema.safeParse({ month: 2, day: 29 }).success).toBe(true);

  const yearless = game();
  yearless.worldClock = '2026-02-28T23:59:00+08:00';
  yearless.protagonist.birthDate = { month: 2, day: 29 };
  const yearlessAfter = commitCommands(yearless, 'leap-birthday', yearless.revision, [
    { ...tick, worldClock: '2026-03-01T00:00:00+08:00' },
  ]);
  expect(yearlessAfter.protagonist.age).toBe(31);
  expect(yearlessAfter.protagonist.birthDate).toEqual({ month: 2, day: 29 });
});

it('保留玩家编辑年龄的功能，改年龄时重算出生年份', () => {
  const state = current();
  const draft = structuredClone(state);
  draft.protagonist.age = 40;
  delete draft.npc.colleague.age;
  const edited = validateVariableEdit(state, draft);
  expect(personAge(edited.protagonist, edited.worldClock)).toBe(40);
  expect(edited.protagonist.birthDate).toEqual({ year: 1985, month: 10, day: 19 });
  expect(edited.npc.colleague.birthDate).toEqual({ month: 10, day: 19 });
  expect(edited.npc.colleague.age).toBeUndefined();
});

it('V13 读取后补生日并保留年龄，多次读取一致；待定开局留到正式时间再补年份', () => {
  const old = legacyMoneyFixture({ ...current(), schemaVersion: 13 });
  delete old.protagonist.birthDate;
  delete old.npc.colleague.birthDate;
  const migrated = migrateSave(old);
  expect(migrated.schemaVersion).toBe(17);
  expect(migrated.protagonist.birthDate).toEqual(birthdayForAge('save-a:protagonist', 29, old.worldClock));
  expect(personAge(migrated.protagonist, old.worldClock)).toBe(29);
  expect(personAge(migrated.npc.colleague, old.worldClock)).toBe(29);
  expect(migrated.npc.core.birthDate?.year).toBeUndefined();
  expect(migrated.npc.core.age).toBeUndefined();
  expect(migrateSave(old)).toEqual(migrated);
  expect(old.protagonist.birthDate).toBeUndefined();

  const pending = game();
  pending.worldClock = pendingOpeningClock;
  pending.openingTimePending = true;
  pending.protagonist.birthDate = { month: 8, day: 29 };
  const at = '1931-10-01T08:00:00+08:00';
  const draft = rerollStory(createTurnDraft('save-a', 0, 'opening', 'opening', ''), {
    turnKind: 'opening', narrative: '新的一天。', summary: '', variableGuide: [
      { group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify({ startAt: at, endAt: at }) },
    ],
  });
  const opened = openingTimeBase(pending, draft);
  expect(opened.protagonist.birthDate).toEqual({ year: 1901, month: 8, day: 29 });
  expect(opened.protagonist.age).toBe(30);
  expect(pending.protagonist.birthDate).toEqual({ month: 8, day: 29 });
});

it('NPC 建档可使用已知生日，旧候选缺生日时仍可按年龄补齐', () => {
  const state = game();
  const create = (character: ReturnType<typeof npc>): DomainCommand => ({
    type: 'CreateNpc', commandId: 'new-' + character.id, evidence, npc: character,
  });
  const updated = commitCommands(state, 'characters', 0, [
    create({ ...npc('explicit'), kind: 'special', name: '已知生日', birthDate: birthday, age: 35,
      detailedBackground: '人物履历有出生日期记录', activeGoals: [], habits: [], offscreenTaskIds: [], longTermMemories: [] }),
    create({ ...npc('estimated'), name: '原有年龄', age: 41 }),
    create({ ...npc('unknown'), name: '年龄未明', birthDate: { month: 2, day: 29 } }),
  ]);
  expect(updated.npc.explicit).toMatchObject({ birthDate: birthday, age: 29 });
  expect(updated.npc.estimated.birthDate?.year).toBeDefined();
  expect(updated.npc.estimated.age).toBe(41);
  expect(updated.npc.unknown.birthDate).toEqual({ month: 2, day: 29 });
  expect(updated.npc.unknown.age).toBeUndefined();
  expect(() => commitCommands(state, 'future', 0, [
    create({ ...npc('future'), birthDate: { year: 2099, month: 4, day: 5 } }),
  ])).toThrow(expect.objectContaining({ code: 'BIRTH_DATE' }));
});

it('旧日年龄修订和已有生日优先于估算，V14 更正不覆盖旧快照', () => {
  const prior = current();
  const active = structuredClone(prior);
  active.worldClock = '2028-12-24T23:59:00+08:00';
  active.protagonist.age = 45;
  active.npc.colleague.age = 45;
  delete active.protagonist.birthDate;
  delete active.npc.colleague.birthDate;
  const migrated = migrateSave(legacyMoneyFixture({ ...active, schemaVersion: 13 }));
  const originalAnchor = structuredClone(migrated.legacyBirthdayBaseline);
  const corrected = structuredClone(migrated);
  corrected.protagonist.birthDate = { year: 1983, month: 9, day: 29 };
  detachNpcReferences(corrected, 'colleague');
  expect(migrateSave(corrected, legacyBirthdayAnchor(migrated))).toEqual(corrected);
  expect(sharedContext(corrected, 5, '', false).SAVE_STATE).not.toHaveProperty('legacyBirthdayBaseline');

  delete prior.protagonist.birthDate;
  prior.protagonist.age = 30;
  const restored = migrateSave(legacyMoneyFixture({ ...prior, schemaVersion: 13 }), legacyBirthdayAnchor(corrected));
  expect(restored.protagonist).toMatchObject({ age: 30,
    birthDate: birthdayForAge('save-a:protagonist', 30, prior.worldClock) });
  expect(restored.npc.colleague).toMatchObject({ birthDate: birthday, age: 29 });
  expect(corrected.legacyBirthdayBaseline).toEqual(originalAnchor);

  delete prior.npc.colleague.birthDate;
  prior.npc.colleague.age = 45;
  const returned = migrateSave(legacyMoneyFixture({ ...prior, schemaVersion: 13 }), legacyBirthdayAnchor(corrected));
  expect(returned.npc.colleague.birthDate).toEqual(migrated.npc.colleague.birthDate);
  expect(returned.npc.colleague.age).toBe(personAge(migrated.npc.colleague, prior.worldClock));

  prior.npc.colleague.identityKey = 'different-colleague';
  const different = migrateSave(legacyMoneyFixture({ ...prior, schemaVersion: 13 }), legacyBirthdayAnchor(corrected));
  expect(different.npc.colleague).toMatchObject({ age: 45,
    birthDate: birthdayForAge('save-a:different-colleague', 45, prior.worldClock) });
});

it('文本指令更正生日与人物近况和地点，沿用原身份和地点引用', async () => {
  const state = current();
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'profile-set', 'regular', ''), {
    turnKind: 'regular', narrative: evidence, summary: '', variableGuide: [],
  });
  const result = await parseTextVariables(`<thinking></thinking><说明></说明><命令>
set protagonist.birthDate = {"year":1996,"month":10,"day":18}
set protagonist.appearance = "穿戴整齐"
set protagonist.personality = "更有耐心"
set npc[colleague].birthDate = {"month":10,"day":20}
set npc[colleague].appearance = "换了短发"
set npc[colleague].temperament = "比以前耐心"
set npc[colleague].skills = ["维修钟表"]
set locations[chongqing].state = {"name":"重庆城区","description":"临江建筑已修葺。","parentId":"country"}
</命令>`, state, draft);
  const next = commitCommands(state, draft.turnId, state.revision, result.commands);
  expect(next.protagonist).toMatchObject({ age: 30, birthDate: { year: 1996, month: 10, day: 18 },
    appearance: '穿戴整齐', personality: '更有耐心', locationId: 'chongqing' });
  expect(next.npc.colleague).toMatchObject({ age: 29, birthDate: { year: 1996, month: 10, day: 20 }, ...profile.changes });
  expect(next.locations.chongqing).toEqual({ id: 'chongqing', ...place.changes });
});

it('现场变量在跨年后补未知年龄，保留生日月日与其他人物的已知年龄', async () => {
  const state = current();
  state.worldClock = '2026-12-31T23:55:00+08:00';
  state.npc.colleague.age = undefined;
  state.npc.colleague.birthDate = { month: 1, day: 1 };
  state.npc.core.birthDate = { year: 1998, month: 3, day: 14 };
  const existing = migrateSave(state);
  expect(existing.npc.core.age).toBe(28);
  const at = '2027-01-01T00:05:00+08:00';
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'age-fill', 'regular', '', true, false, false), {
    turnKind: 'regular', narrative: '跨过元旦零点，许舟提起今天刚满三十岁。', summary: '', variableGuide: [],
  });
  const result = await parseTextVariables(`<thinking></thinking><说明></说明><命令>
set npc[colleague].age = 30
set npc[core].age = 46
set worldClock = "${at}"
</命令>`, existing, draft);
  const next = commitCommands(existing, draft.turnId, state.revision, result.commands);
  expect(next.npc.colleague).toMatchObject({ age: 30, birthDate: { year: 1997, month: 1, day: 1 } });
  expect(next.npc.core).toMatchObject({ age: 28, birthDate: { year: 1998, month: 3, day: 14 } });
  expect(migrateSave(next).npc).toEqual(next.npc);
  expect(commitCommands(next, 'next-birthday', next.revision, [
    { ...tick, worldClock: '2028-01-01T00:00:00+08:00' },
  ]).npc.colleague.age).toBe(31);
});

it('越权、失效 ID、无效日期、大幅越龄和非法地点关系不写入存档', () => {
  const state = current();
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'world-protected', 'regular', ''), {
    turnKind: 'regular', narrative: evidence, summary: '', variableGuide: [],
  });
  const apply = (command: DomainCommand) => commitCommands(state, 'invalid', state.revision, [command]);
  expect(() => apply({ ...profile, changes: { ...profile.changes, skills: [...profile.changes.skills] }, npcId: 'unknown' }))
    .toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  expect(() => apply({ ...profile, changes: { appearance: '不存在的角色' }, npcId: 'toString' }))
    .toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  expect(() => apply({ ...place, locationId: 'unknown' })).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  expect(() => apply({ ...place, locationId: 'toString' })).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  expect(() => apply({ ...place, changes: { parentId: 'unknown' } })).toThrow('地点引用不存在');
  expect(() => apply({ ...place, changes: { parentId: 'chongqing' } })).toThrow('地点层级存在环');
  const hero = { type: 'UpdateProtagonist', commandId: 'hero', protagonistId: state.protagonist.id, expectedRevision: state.revision, evidence } as const;
  expect(() => apply({ ...hero, protagonistId: 'unknown', changes: { appearance: '假冒' } })).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  expect(() => apply({ ...hero, changes: { birthDate: { year: 1996, month: 2, day: 30 } } })).toThrow();
  expect(() => apply({ ...hero, changes: { birthDate: { year: 1986, month: 1, day: 1 } } }))
    .toThrow(expect.objectContaining({ code: 'BIRTH_DATE' }));
  for (const command of [profile, place, { ...hero, changes: { personality: '不获授权的变更' } }])
    expect(() => parseWorld(JSON.stringify({ worldCommands: [command], eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [] }), state, draft))
      .toThrow(expect.objectContaining({ code: 'permission' }));
  expect(state.protagonist.birthDate).toEqual(birthday);
  expect(state.locations.chongqing.name).toBe('重庆');
});

it('正式回合撤回恢复时钟、生日、年龄、人物描述和地点', async () => {
  const state = current();
  state.npc.core.birthDate = { month: 9, day: 18 };
  const draft = createTurnDraft(state.saveId, state.revision, 'birthday-turn', 'regular', '');
  const repo = await SaveRepository.open('birthday-undo', new IDBFactory());
  try {
    const entry = { state, draft };
    await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    const initial = await repo.loadGame(state.saveId);
    await repo.bindTurnAction(initial.draft!, '核对生日和近况', true, true, true, initial.instance);
    const ready = await completeDraft(repo, {
      narrative: evidence,
      variables: {
        commands: [tick, { ...profile, changes: { ...profile.changes, skills: [...profile.changes.skills] } }, place,
          { type: 'UpdateNpcProfile', commandId: 'fill-core-age', expectedRevision: state.revision, npcId: 'core',
            evidence: '核对人物的周岁。', changes: { age: 36 } },
          { type: 'UpdateProtagonist', commandId: 'new-look', expectedRevision: state.revision, protagonistId: state.protagonist.id,
            evidence, changes: { appearance: '留了新发型', birthDate: { ...birthday, day: 18 } } }],
        rejectedSuggestions: [], unresolved: [],
      },
      world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] },
    });
    const committed = await repo.commitTurn(submission(ready, ''), initial.instance);
    expect(committed.state.protagonist).toMatchObject({ age: 30, birthDate: { ...birthday, day: 18 }, appearance: '留了新发型' });
    expect(committed.state.npc.colleague).toMatchObject({ age: 30, ...profile.changes });
    expect(committed.state.npc.core).toMatchObject({ age: 36, birthDate: { year: 1990, month: 9, day: 18 } });
    expect((await repo.loadGame(state.saveId)).state.npc.core).toEqual(committed.state.npc.core);
    expect(committed.state.locations.chongqing).toMatchObject(place.changes);
    const restored = await repo.undoTurn({ saveId: state.saveId, expectedRevision: committed.state.revision,
      expectedDraft: committed.draft, operationId: 'undo-birthday' });
    expect(restored.state.worldClock).toBe(state.worldClock);
    expect(restored.state.protagonist).toEqual(state.protagonist);
    expect(restored.state.npc).toEqual(state.npc);
    expect(restored.state.locations).toEqual(state.locations);
  } finally {
    repo.close();
  }
});
