import { useCallback, useEffect, useRef, useState } from 'react';
import { readAssistantProfile, writeAssistantProfile, type AssistantProfileState } from '../../assistant/threads';

export function useAssistantProfile() {
  const [profile, setProfile] = useState<AssistantProfileState>();
  const channel = useRef<BroadcastChannel | null>(null);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const ticket = ++generation.current;
    try {
      const state = await readAssistantProfile();
      if (ticket === generation.current) setProfile(old => old?.active === state.active &&
        old.custom?.revision === state.custom?.revision ? old : state);
      return state;
    } catch {
      // Unavailable storage must not prevent an in-memory conversation with the official assistant.
      if (ticket === generation.current) setProfile(previous => previous ?? { active: false });
    }
  }, []);
  useEffect(() => {
    try {
      channel.current = new BroadcastChannel('heijin.assistant.profile');
      channel.current.onmessage = reload;
    } catch { /* Focus and the task refresh also pick up changes without BroadcastChannel. */ }
    window.addEventListener('focus', reload);
    window.addEventListener('pageshow', reload);
    void reload();
    return () => {
      generation.current++;
      channel.current?.close();
      channel.current = null;
      window.removeEventListener('focus', reload);
      window.removeEventListener('pageshow', reload);
    };
  }, [reload]);
  async function isCurrent() {
    const latest = await reload();
    if (!latest) return true;
    return latest.active === profile?.active && (!latest.active ||
      latest.custom?.revision === profile.custom?.revision);
  }
  async function commit(previous: AssistantProfileState, next: AssistantProfileState) {
    await writeAssistantProfile(previous, next);
    generation.current++;
    setProfile(next);
    // Send an invalidation only, never the avatar, instructions or conversation history.
    channel.current?.postMessage('changed');
  }
  return { profile, commit, isCurrent };
}
