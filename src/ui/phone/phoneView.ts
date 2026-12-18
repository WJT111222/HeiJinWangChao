import type { GameState } from '../../domain/state';
import { chinaCalendar } from '../../domain/openingTime';
import { daysUntilBirthday } from '../../domain/birthdays';
import { hasPhoneContact } from '../../domain/npc/contacts';
import { activeMembers } from '../../domain/harem/schema';
import { factionView } from '../panels/factionView';
import type { CurrencyRegistry } from '../../domain/economy/money';
import { money, recordMoney } from '../panels/playerView';
import type { PlayerView } from '../panels/playerView';

export function phoneMoney(cents: number | null) {
  return cents === null ? money(null) : '¥' + money(cents).replace(/ 元$/, '');
}

export function phoneRecordMoney(minor: number | null, currencyId: string, currencies: CurrencyRegistry) {
  return currencyId === 'CNY' ? phoneMoney(minor) : recordMoney(minor, currencyId, currencies);
}

export function phoneDate(time: string) {
  const date = chinaCalendar(time);
  return date.month + '月' + date.day + '日';
}

export function phoneDateTime(at: string) {
  const { hour, minute } = chinaCalendar(at);
  return phoneDate(at) + ' ' + String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

const dayMs = 86_400_000;
const gameDay = (time: string) => Math.floor((Date.parse(time) + 8 * 3_600_000) / dayMs);
export function loanReminderDays(settings?: import('../settings/model').Settings['phone']) {
  return settings?.loanReminderDays ?? 3;
}

export function upcomingLoans(state: GameState) {
  if (state.openingTimePending) return [];
  const today = gameDay(state.worldClock);
  return Object.values(state.economy.debts)
    .flatMap((debt) => {
      if (debt.status !== 'active' || !debt.dueAt || debt.outstanding === 0) return [];
      const days = gameDay(debt.dueAt) - today;
      return [
        {
          debt,
          dueAt: debt.dueAt,
          days,
          key: JSON.stringify([state.saveId, state.createdAt, debt.id, Date.parse(debt.dueAt)]),
          deadline: days === 0 ? '今日到期' : days < 0 ? '已逾期 ' + -days + ' 天' : days + ' 天后到期',
        },
      ];
    })
    .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.debt.id.localeCompare(b.debt.id));
}

export function contactBirthdayReminders(state: GameState, instance: string | null = null) {
  if (state.openingTimePending) return [];
  const { year, month, day } = chinaCalendar(state.worldClock);
  return Object.values(state.npc).flatMap(person => {
    if (!person.birthDate || !hasPhoneContact(state, person.id)) return [];
    const days = daysUntilBirthday(person.birthDate, state.worldClock);
    if (days !== 0 && days !== 1) return [];
    return [{
      npcId: person.id,
      title: `${person.name} · ${days ? '明天生日' : '今天生日'}`,
      date: `${person.birthDate.month}月${person.birthDate.day}日`,
      days,
      // 今天与前一天分别计一次未读，回合推进与多标签刷新不重复计数。
      key: 'birthday:' + JSON.stringify([state.saveId, state.createdAt, instance, person.id, year, month, day,
        person.birthDate.month, person.birthDate.day]),
    }];
  }).sort((a, b) => a.days - b.days || a.npcId.localeCompare(b.npcId));
}

export function contactGroups(view: PlayerView) {
  const harem = new Set(view.harem ? activeMembers(view.harem).map((m) => m.id) : []);
  // playerView has already removed undisclosed parentage. Use the same public membership as the dossier.
  const children = new Set(view.harem?.children.map((row) => row.childNpcId));
  const parents = new Set(view.harem?.children.map((row) => row.parentNpcId));
  const org = factionView(view);
  const members = new Set(
    org && [...org.otherPeople, ...org.departments.flatMap((d) => d.people)].map((p) => p.id),
  );
  const groups: Record<'家人' | '后宫' | '我的势力' | '其他', PlayerView['npc']> = {
    家人: [],
    后宫: [],
    我的势力: [],
    其他: [],
  };
  for (const p of view.npc) {
    if (!p.inPhoneContacts) continue;
    const group = children.has(p.id)
      ? '家人'
      : harem.has(p.id)
        ? '后宫'
        : parents.has(p.id)
          ? '家人'
          : members.has(p.id)
            ? '我的势力'
            : '其他';
    groups[group].push(p);
  }
  return groups;
}
