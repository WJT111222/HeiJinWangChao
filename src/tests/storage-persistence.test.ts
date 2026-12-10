import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestStoragePersistence } from '../services/storage/storagePersistence';

afterEach(() => vi.unstubAllGlobals());

describe('browser storage persistence', () => {
  it('keeps an existing grant without requesting permission again', async () => {
    const persisted = vi.fn().mockResolvedValue(true);
    const persist = vi.fn();
    vi.stubGlobal('navigator', { storage: { persisted, persist } });

    await expect(requestStoragePersistence()).resolves.toBe('granted');
    expect(persisted).toHaveBeenCalledOnce();
    expect(persist).not.toHaveBeenCalled();
  });

  it.each([[true, 'granted'], [false, 'denied']] as const)(
    'requests persistence once when the browser responds %s', async (granted, result) => {
      const persisted = vi.fn().mockResolvedValue(false);
      const persist = vi.fn().mockResolvedValue(granted);
      vi.stubGlobal('navigator', { storage: { persisted, persist } });

      const request = requestStoragePersistence();
      expect(persisted).toHaveBeenCalledOnce();
      expect(persist).not.toHaveBeenCalled();
      await expect(request).resolves.toBe(result);
      expect(persist).toHaveBeenCalledOnce();
    },
  );

  it.each([undefined, {}])('reports unsupported storage without a request', async storage => {
    vi.stubGlobal('navigator', { storage });

    await expect(requestStoragePersistence()).resolves.toBe('unsupported');
  });

  it('reports unsupported when persistence cannot be requested', async () => {
    vi.stubGlobal('navigator', { storage: { persisted: vi.fn().mockResolvedValue(false) } });

    await expect(requestStoragePersistence()).resolves.toBe('unsupported');
  });

  it('treats a rejected browser request as denied', async () => {
    const persist = vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    vi.stubGlobal('navigator', { storage: { persisted: vi.fn().mockResolvedValue(false), persist } });

    await expect(requestStoragePersistence()).resolves.toBe('denied');
    expect(persist).toHaveBeenCalledOnce();
  });
});
