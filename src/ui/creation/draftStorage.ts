import { readDocument, writeDocument } from '../../services/local/documents';
import { CreationDraftSchema, CreationSchema, creationKey, type Creation } from './model';

export const legacyCreationKey = 'heijin.creation.v1';
const retiredKey = 'heijin.creation.v2.legacy-retired';
type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function readCreationDraft(storage: Pick<Storage, 'getItem'>) {
  const current = readDocument(storage, creationKey, CreationDraftSchema);
  if (current) return { form: current, legacy: false };
  if (storage.getItem(retiredKey) !== null) return;
  const legacy = readDocument(storage, legacyCreationKey, CreationDraftSchema);
  if (legacy) return { form: legacy, legacy: true };
}

// 在首次挂载后复制，不回写旧键，也不覆盖另一页已保存或主动清空的草稿。
export function copyLegacyDraft(storage: DraftStorage, form: Creation) {
  if (storage.getItem(creationKey) === null && storage.getItem(retiredKey) === null)
    writeDocument(storage, creationKey, CreationSchema, form);
}

export function clearCreationDraft(storage: DraftStorage) {
  // 建档或重置后，即使旧页又写入 v1，也不能把已结束的创角当作待恢复草稿。
  storage.setItem(retiredKey, '1');
  storage.removeItem(creationKey);
}
