const ownerKey = 'heijin.background-music.owner.v1';
const duration = 10_000;

/** Only a visible tab may own the player. Web Locks release automatically when its document goes away. */
export class MusicOwnership {
  private id = crypto.randomUUID?.() ?? String(Math.random());
  private enabled = false;
  private owned = false;
  private waiting = false;
  private leases = Boolean(navigator.locks);
  private timer?: number;
  private unlock?: () => void;

  constructor(private change: (owned: boolean) => void) {}

  start() {
    window.addEventListener('storage', this.onStorage);
    window.addEventListener('pagehide', this.yield);
    document.addEventListener('visibilitychange', this.refresh);
    this.timer = window.setInterval(this.refresh, 2000);
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    this.refresh();
  }

  stop() {
    this.enabled = false;
    window.clearInterval(this.timer);
    window.removeEventListener('storage', this.onStorage);
    window.removeEventListener('pagehide', this.yield);
    document.removeEventListener('visibilitychange', this.refresh);
    this.yield();
  }

  private allowed() { return this.enabled && !document.hidden; }

  private update(owned: boolean) {
    if (this.owned === owned) return;
    this.owned = owned;
    this.change(owned);
  }

  private onStorage = (event: StorageEvent) => {
    if (event.key === ownerKey && !this.leases) this.refresh();
  };

  private yield = () => {
    this.update(false);
    this.unlock?.();
    if (!this.leases) {
      try {
        if (this.read()?.id === this.id) localStorage.removeItem(ownerKey);
      } catch { /* Storage can be unavailable in private browsing. */ }
    }
  };

  private read(): { id: string; until: number } | undefined {
    return JSON.parse(localStorage.getItem(ownerKey) ?? 'null') ?? undefined;
  }

  private refresh = () => {
    if (!this.allowed()) { this.yield(); return; }
    if (this.leases) {
      if (this.waiting || this.owned) return;
      this.waiting = true;
      void navigator.locks.request(ownerKey, { ifAvailable: true }, lock => {
        if (!lock || !this.allowed()) return;
        return new Promise<void>(resolve => {
          this.unlock = resolve;
          this.update(true);
        });
      }).catch(() => {
        this.leases = false;
        if (this.allowed()) this.fallback();
      }).finally(() => {
        this.waiting = false;
        this.unlock = undefined;
      });
      return;
    }
    this.fallback();
  };

  private fallback() {
    try {
      const previous = this.read();
      if (previous && previous.id !== this.id && previous.until > Date.now()) {
        this.update(false);
        return;
      }
      localStorage.setItem(ownerKey, JSON.stringify({ id: this.id, until: Date.now() + duration }));
      this.update(this.read()?.id === this.id);
    } catch {
      this.update(true);
    }
  }
}
