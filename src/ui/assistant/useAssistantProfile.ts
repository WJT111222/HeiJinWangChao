import { useCallback, useEffect, useRef, useState } from 'react';
import { readAssistantProfile, writeAssistantProfile, type AssistantProfileState } from '../../assistant/threads';

export function useAssistantProfile(initial: AssistantProfileState) {
  const [profile, setProfile] = useState(initial);
  const channel = useRef<BroadcastChannel | null>(null);
  const generation = useRef(0);
  const reload = useCallback(async (known?: AssistantProfileState) => {
    const ticket = ++generation.current;
    try {
      const state = await readAssistantProfile(known?.custom);
      if (ticket === generation.current) setProfile(old => old.active === state.active &&
        old.custom?.revision === state.custom?.revision ? old : state);
      return state;
    } catch {
      // Keep the current in-memory selection if local storage becomes unavailable.
    }
  }, []);
  useEffect(() => {
    const refresh = () => void reload();
    try {
      channel.current = new BroadcastChannel('heijin.assistant.profile');
      channel.current.onmessage = refresh;
    } catch { /* Focus and the task refresh also pick up changes without BroadcastChannel. */ }
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    void reload(initial);
    return () => {
      generation.current++;
      channel.current?.close();
      channel.current = null;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [initial, reload]);
  async function isCurrent() {
    const latest = await reload(profile);
    if (!latest) return true;
    return latest.active === profile.active && (!latest.active ||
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
