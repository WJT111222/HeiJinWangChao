import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataError } from '../domain/common';
import { openSaveDatabase, saveDatabaseOpenMessage } from '../services/storage/saveDatabaseOpen';

afterEach(() => vi.useRealTimers());

describe('opening the save database', () => {
  it('retries transient failures at increasing intervals and returns the open connection', async () => {
    vi.useFakeTimers();
    const lost = new DOMException('Connection to Indexed Database server lost.', 'UnknownError');
    const connection = {};
    const open = vi.fn<() => Promise<object>>()
      .mockRejectedValueOnce(lost).mockRejectedValueOnce(lost).mockResolvedValueOnce(connection);
    const diagnostic = vi.fn();
    const result = openSaveDatabase(open, new AbortController().signal, diagnostic);

    await vi.advanceTimersByTimeAsync(0);
    expect(open).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(299);
    expect(open).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(open).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(open).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe(connection);
    expect(open).toHaveBeenCalledTimes(3);
    expect(diagnostic.mock.calls).toEqual([1, 2].map(attempt => [{ attempt, name: lost.name, message: lost.message, userAgent: navigator.userAgent }]));
  });

  it('stops after two retries and records the final error', async () => {
    vi.useFakeTimers();
    const blockedStorage = new DOMException('Access denied', 'SecurityError');
    const quotaExceeded = new DOMException('No free space', 'QuotaExceededError');
    const unknown = new Error('Unclassified database failure');
    const open = vi.fn<() => Promise<never>>()
      .mockRejectedValueOnce(blockedStorage).mockRejectedValueOnce(quotaExceeded).mockRejectedValueOnce(unknown);
    const diagnostic = vi.fn();
    const result = expect(openSaveDatabase(open, new AbortController().signal, diagnostic)).rejects.toBe(unknown);
    await vi.runAllTimersAsync();
    await result;
    expect(open).toHaveBeenCalledTimes(3);
    expect(diagnostic).toHaveBeenLastCalledWith({ attempt: 3, name: 'Error', message: unknown.message, userAgent: navigator.userAgent });
  });

  it.each(['STORAGE_BLOCKED', 'STORAGE_SCHEMA'])('preserves the %s error without retrying', async code => {
    vi.useFakeTimers();
    const error = new DataError(code, '原有处理提示');
    const open = vi.fn().mockRejectedValue(error);
    const diagnostic = vi.fn();
    const result = expect(openSaveDatabase(open, new AbortController().signal, diagnostic)).rejects.toBe(error);
    await vi.runAllTimersAsync();
    await result;
    expect(open).toHaveBeenCalledTimes(1);
    expect(diagnostic).toHaveBeenCalledWith({ attempt: 1, name: error.name, message: error.message, userAgent: navigator.userAgent });
    expect(saveDatabaseOpenMessage(error)).toBe(error.message);
  });

  it('does not retry an obsolete client against an upgraded database', async () => {
    const error = new DOMException('A newer database exists', 'VersionError');
    const open = vi.fn().mockRejectedValue(error);
    await expect(openSaveDatabase(open, new AbortController().signal, vi.fn())).rejects.toBe(error);
    expect(open).toHaveBeenCalledTimes(1);
    expect(saveDatabaseOpenMessage(error)).toContain('旧版无法读取');
  });

  it('cancels a pending retry when the opening flow is disposed', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const open = vi.fn().mockRejectedValue(new Error('open failed'));
    const result = expect(openSaveDatabase(open, controller.signal, vi.fn())).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await vi.runAllTimersAsync();
    await result;
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('save database open guidance', () => {
  it.each([
    [new DOMException('Access denied', 'SecurityError'), '无痕或隐私浏览'],
    [new Error('IndexedDB is unavailable in private browsing mode'), '无痕或隐私浏览'],
    [new DOMException('A newer database exists', 'VersionError'), '请刷新并使用新版游戏，原存档未修改'],
    [new DOMException('No free space', 'QuotaExceededError'), '存储空间不足'],
    [new DOMException('Internal DB error', 'UnknownError'), '请关闭浏览器后重新打开'],
    [new Error('Connection to Indexed Database server lost.'), '请关闭浏览器后重新打开'],
    [new DOMException('Unexpected transaction abort', 'AbortError'), '请检查浏览器存储权限后重试'],
    [null, '请检查浏览器存储权限后重试'],
  ])('provides guidance for %s', (error, message) => {
    expect(saveDatabaseOpenMessage(error)).toContain(message);
  });
});
