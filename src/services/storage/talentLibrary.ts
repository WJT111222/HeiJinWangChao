import { z } from 'zod';
import { CustomTalentSchema, sameCustomTalent, type CustomTalent } from '../../domain/protagonist/customTalent';
import { request, transaction } from './idb';

export const talentDatabaseName = 'heijinwangchao-talents';
const storeName = 'talents';
const changeKey = 'heijin.talents.changed';
export const maxCustomTalents = 256;
// 即使七个字段全部写成 JSON 的 \uXXXX 转义形式，也能原样导回。
export const maxTalentFileBytes = 64 * 1024;
const fileFormat = 'heijin-custom-talent';
const fileSchema = z.strictObject({
  format: z.literal(fileFormat),
  version: z.literal(1),
  talent: CustomTalentSchema,
});

type Failure = 'invalid' | 'conflict' | 'full' | 'unavailable' | 'version' | 'quota';

export class TalentLibraryError extends Error {
  constructor(readonly code: Failure, message: string) {
    super(message);
    this.name = 'TalentLibraryError';
  }
}

function validated(value: unknown): CustomTalent {
  const result = CustomTalentSchema.safeParse(value);
  if (!result.success) throw new TalentLibraryError('invalid', '请检查天赋标识、必填内容和各项字数。');
  return result.data;
}

export function exportTalentJson(talent: CustomTalent): string {
  return JSON.stringify({ format: fileFormat, version: 1, talent: validated(talent) }, null, 2);
}

function tooLarge() {
  return new TalentLibraryError('invalid', '单份天赋文件不能超过 64 KB。');
}

export function parseTalentJson(text: string): CustomTalent {
  if (text.length > maxTalentFileBytes || new TextEncoder().encode(text).length > maxTalentFileBytes) throw tooLarge();
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new TalentLibraryError('invalid', '文件不是有效的 JSON，请重新选择。'); }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) throw new TalentLibraryError('invalid', '天赋格式、版本或内容不符合要求，请选择本游戏导出的单份天赋文件。');
  return parsed.data.talent;
}

export async function readTalentFile(file: Blob): Promise<CustomTalent> {
  if (file.size > maxTalentFileBytes) throw tooLarge();
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new TalentLibraryError('invalid', '无法读取天赋文件，请重新选择。'); }
  return parseTalentJson(text);
}

// 天赋库只提供创角模板。正式存档和开局包直接持有定义，不从这里解引用。
async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  try {
    const open = indexedDB.open(talentDatabaseName, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(storeName, { keyPath: 'id' });
    const db = await request(open);
    db.onversionchange = () => db.close();
    try { return await transaction(db, [storeName], mode, tx => work(tx.objectStore(storeName))); }
    finally { db.close(); }
  } catch (error) {
    if (error instanceof TalentLibraryError) throw error;
    if (error instanceof DOMException && error.name === 'VersionError')
      throw new TalentLibraryError('version', '天赋库已升级，请使用新版游戏打开。');
    if (error instanceof DOMException && error.name === 'QuotaExceededError')
      throw new TalentLibraryError('quota', '本机存储空间不足，天赋未保存。');
    throw new TalentLibraryError('unavailable', '本机天赋库暂不可用，请检查浏览器存储权限后重试。');
  }
}

async function list(onInvalid?: (count: number) => void): Promise<CustomTalent[]> {
  const rows = await withStore('readonly', store => request<unknown[]>(store.getAll()));
  const talents: CustomTalent[] = [];
  for (const row of rows) {
    const parsed = CustomTalentSchema.safeParse(row);
    if (parsed.success) talents.push(parsed.data);
  }
  // 单条损坏不影响其他天赋，也不删除原记录。
  onInvalid?.(rows.length - talents.length);
  return talents.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

async function checkOriginal(store: IDBObjectStore, id: string, original?: CustomTalent) {
  const raw: unknown = await request(store.get(id));
  const current = raw === undefined ? undefined : validated(raw);
  if (original && (!current || !sameCustomTalent(current, original)))
    throw new TalentLibraryError('conflict', '这份天赋已在其他页面修改或删除，请重新打开或另存副本。');
  return current;
}

// 在同一写事务中读取、比对并写入。新建和导入都不能覆盖同标识的现有天赋。
async function save(next: CustomTalent, original?: CustomTalent): Promise<'created' | 'updated' | 'unchanged'> {
  const talent = validated(next);
  const expected = original === undefined ? undefined : validated(original);
  if (expected && expected.id !== talent.id) throw new TalentLibraryError('invalid', '编辑时不能更换天赋标识。');
  const result = await withStore('readwrite', async store => {
    const current = await checkOriginal(store, talent.id, expected);
    if (current) {
      if (sameCustomTalent(current, talent)) return 'unchanged';
      if (!expected) throw new TalentLibraryError('conflict', '库中已有标识相同、内容不同的天赋。可另存副本，保留原天赋。');
      await request(store.put(talent));
      return 'updated';
    }
    if (await request(store.count()) >= maxCustomTalents)
      throw new TalentLibraryError('full', `天赋库最多保存 ${maxCustomTalents} 份，请先导出并删除不再使用的天赋。`);
    await request(store.add(talent));
    return 'created';
  });
  if (result !== 'unchanged') announce();
  return result;
}

async function remove(original: CustomTalent): Promise<void> {
  const expected = validated(original);
  await withStore('readwrite', async store => {
    await checkOriginal(store, expected.id, expected);
    await request(store.delete(expected.id));
  });
  announce();
}

// 仅在事务成功提交后通知其他页面重新读取，不在 localStorage 留下天赋正文。
function announce() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(changeKey));
  try { window.localStorage.setItem(changeKey, crypto.randomUUID()); }
  catch { /* 禁用 localStorage 时，回到页面仍会重新读取。 */ }
}

function subscribe(refresh: () => void) {
  const storage = (event: StorageEvent) => { if (event.key === changeKey) refresh(); };
  window.addEventListener(changeKey, refresh);
  window.addEventListener('storage', storage);
  window.addEventListener('focus', refresh);
  return () => {
    window.removeEventListener(changeKey, refresh);
    window.removeEventListener('storage', storage);
    window.removeEventListener('focus', refresh);
  };
}

export const talentLibrary = { list, save, remove, subscribe };
