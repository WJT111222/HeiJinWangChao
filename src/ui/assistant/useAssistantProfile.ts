import { createContext, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { CustomAssistant } from '../../assistant/character';
import { readAssistantProfile, writeAssistantProfile, type AssistantProfileState } from '../../assistant/threads';

export const ActiveAssistant = createContext<CustomAssistant | undefined>(undefined);

export function useAssistantProfile() {
  const [profile, setProfile] = useState<AssistantProfileState>({ active: false });
  const channel = useRef<BroadcastChannel | null>(null);
  const generation = useRef(0);
  const reload = useCallback(async (known?: AssistantProfileState) => {
    const ticket = ++generation.current;
    try {
      const state = await readAssistantProfile(known?.custom);
      if (ticket === generation.current) setProfile(old => old.active === state.active &&
        old.custom?.id === state.custom?.id && old.custom?.revision === state.custom?.revision ? old : state);
      return state;
    } catch {
      // Keep the current in-memory selection if local storage becomes unavailable.
    }
  }, []);
  const sync = useEffectEvent(() => { void reload(profile); });
  useEffect(() => {
    const refresh = () => sync();
    try {
      channel.current = new BroadcastChannel('heijin.assistant.profile');
      channel.current.onmessage = refresh;
    } catch { /* Focus and the task refresh also pick up changes without BroadcastChannel. */ }
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    refresh();
    return () => {
      generation.current++;
      channel.current?.close();
      channel.current = null;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);
  const refresh = () => reload(profile);
  async function isCurrent() {
    const latest = await refresh();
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
  return { profile, commit, isCurrent, refresh };
}
