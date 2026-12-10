import { aiConfigKey, readAiConfig, saveAiConfig } from './configuration';
import { CredentialVault } from './credentials';
import { withAiSaveLock } from './settingsWriteLock';
import { secretFor, type RequestSnapshot } from './snapshot';

/** A late response may update the same channel without overwriting a newer settings edit. */
export async function persistAutomaticRelay(snapshot: RequestSnapshot): Promise<boolean> {
  const captured = snapshot.channel;
  if (captured.generationRoute === 'relay') return false;
  try {
    return await withAiSaveLock((publish, registerUndo) => {
      const latest = readAiConfig(localStorage);
      const channel = latest.channels.find(item => item.id === captured.id);
      if (!channel || channel.baseUrl !== captured.baseUrl || channel.protocol !== captured.protocol
          || channel.generationRoute !== captured.generationRoute) return false;
      const vault = new CredentialVault(sessionStorage, localStorage);
      if (vault.get(channel.id) !== secretFor(snapshot)) return false;

      const original = localStorage.getItem(aiConfigKey);
      if (original === null) return false;
      registerUndo(() => {
        try {
          if (localStorage.getItem(aiConfigKey) !== original) localStorage.setItem(aiConfigKey, original);
          if (localStorage.getItem(aiConfigKey) === original) return;
        } catch { /* The shared fence reports unverified restoration. */ }
        return '保存失败：浏览器无法恢复原配置。';
      });
      saveAiConfig(localStorage, {
        ...latest,
        channels: latest.channels.map(item => item.id === channel.id ? { ...item, generationRoute: 'relay' } : item),
      });
      publish();
      return true;
    });
  } catch {
    // The generated response remains usable when preference storage is unavailable.
    return false;
  }
}
