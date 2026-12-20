import { useEffect, useMemo, useReducer } from 'react';
import type { GameState } from '../../domain/state';
import { hash53 } from '../../domain/worldbook/triggerSupport';
import { bookSources } from '../../domain/blackbook';
import { contactBirthdayReminders, loanReminderDays, upcomingLoans } from './phoneView';

const prefix = 'heijin.phone.loan-read.v1:';
const messagePrefix = 'heijin.phone.message-read.v1:';
const bookPrefix = 'book-feed:';
const volatileReads = new Set<string>();
const changed = 'heijin-phone-read';

function seen(key: string) {
  try {
    return volatileReads.has(key) || localStorage.getItem(key) === '1';
  } catch {
    return volatileReads.has(key);
  }
}

export function usePhoneReminders(state: GameState, instance: string | null = null, preferences?: import('../settings/model').Settings['phone']) {
  const loans = useMemo(() => upcomingLoans(state), [state]);
  const birthdays = useMemo(() => contactBirthdayReminders(state, instance), [state, instance]);
  const messages = useMemo(
    () =>
      Object.values(state.phone.threads)
        .flatMap((thread) =>
          thread.messages
            .filter((message) => message.sender === 'npc' && message.source !== 'chat')
            .map((message) => ({
              npcId: thread.npcId,
              message,
              key:
                messagePrefix +
                JSON.stringify([
                  state.saveId,
                  state.createdAt,
                  thread.npcId,
                  message.id,
                  message.sourceTurnId,
                  message.deliveredTurnId,
                ]),
            })),
        )
        .sort((a, b) => Date.parse(b.message.at) - Date.parse(a.message.at)),
    [state],
  );
  const bookTopics = useMemo(() => bookSources(state, instance).topics, [state, instance]);
  const topics = bookTopics.filter((s) => s.related);
  const bookRemindersEnabled = preferences?.blackbookNewPostReminders !== false;
  const moments = useMemo(() => {
    if (preferences?.momentsEnabled === false) return [];
    return (state.phone.moments ?? []).flatMap(post => {
      const identity = 'moment:' + JSON.stringify([state.saveId, state.createdAt, instance, post.id, post.at]);
      const own = post.author.kind === 'protagonist';
      return [
        ...(post.related && post.author.kind === 'npc' ? [{ key: identity + ':related', id: post.id, at: post.at,
          title: state.npc[post.author.id].name + ' · 与你有关', text: post.text }] : []),
        ...(own ? post.npcLikes.map(id => ({ key: identity + ':like:' + id, id: post.id, at: post.at,
          title: state.npc[id].name + ' · 赞了你的动态', text: post.text })) : []),
        ...post.npcComments.flatMap((row, i) => 'npcId' in row && (own || row.replyToCommentId) ? [{
          key: identity + ':comment:' + i + ':' + hash53(JSON.stringify(row)), id: post.id, at: row.at,
          title: state.npc[row.npcId].name + (row.replyToCommentId ? ' · 回复了你的评论' : ' · 评论了你的动态'), text: row.text,
        }] : []),
      ];
    }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [state, instance, preferences?.momentsEnabled]);
  const [readVersion, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith(prefix) || e.key.startsWith(messagePrefix)) refresh();
    };
    window.addEventListener('storage', storage);
    window.addEventListener(changed, refresh);
    return () => {
      window.removeEventListener('storage', storage);
      window.removeEventListener(changed, refresh);
    };
  }, []);
  const reminders = loans.filter((row) => row.days !== undefined && row.days <= loanReminderDays(preferences));
  const unread = reminders.filter((row) => !seen(prefix + row.key));
  const unreadBirthdays = birthdays.filter((row) => !seen(prefix + row.key));
  // Storage events invalidate the local read index even when the formal save is unchanged.
  const unreadMessages = useMemo(
    () => messages.filter((row) => !seen(row.key)),
    [messages, readVersion],
  );
  const unreadTopics = topics.filter((s) => !seen(prefix + s.key));
  const unreadMoments = moments.filter(row => !seen(prefix + row.key));
  function markRead(...keys: string[]) {
    for (const id of keys) {
      const key = id.startsWith(messagePrefix) ? id : prefix + id;
      try {
        localStorage.setItem(key, '1');
      } catch {
        volatileReads.add(key);
      }
    }
    window.dispatchEvent(new Event(changed));
  }
  return {
    birthdays, unreadBirthdays,
    moments, unreadMoments,
    messages,
    unreadMessages,
    unread,
    topics,
    unreadTopics,
    bookRemindersEnabled,
    newBookPosts: bookRemindersEnabled && bookTopics.some((topic) => !seen(prefix + bookPrefix + topic.key)),
    markBookRead(keys: string[]) {
      const unread = keys.map((key) => bookPrefix + key).filter((key) => !seen(prefix + key));
      if (unread.length) markRead(...unread);
    },
    unreadCount: unreadMessages.length + unread.length + (bookRemindersEnabled ? unreadTopics.length : 0) + unreadMoments.length + unreadBirthdays.length,
    loans,
    reminders,
    markRead,
  };
}
