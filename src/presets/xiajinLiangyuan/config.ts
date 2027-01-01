import type { PackageOverride } from '../package';

export const xiajinId = 'xia-jin-liang-yuan-41-beta';
export const xiajinExcludedIds: readonly string[] = [
  '30ef9d7d-cf90-403d-8c2e-b65dbca95507',
  '46bc7e35-30c1-43c9-9468-1067e61223f0',
];

const reservedIds = new Set([...xiajinExcludedIds, 'SPresetSettings', 'f0cbc62f-a900-4b94-ac08-91557a7df4a4']);
const available = (id: string) => !reservedIds.has(id);

// The two templates each have a matching planning entry later in the list.
export const xiajinTemplates = {
  prefill: ['cf32fcb8-7908-4b51-b77e-04287c073a01', '687d4771-4059-40cd-97d3-a932bcfbf6d8'],
  plain: ['3696c722-69a7-42a7-954b-0baa2a23f6bf', 'ad679b89-5796-4785-9eca-552ed9b4eb76'],
} as const;
export const xiajinLengthId = '196fb03f-7154-426b-bd88-16091b2af706';
export const xiajinPerspectiveId = '00f3f09a-aa8e-40c1-9a56-121a960b2f62';

export const xiajinGroups = [
  { label: '文学风格', choices: [
    ['463344af-9dd7-4aee-854a-f5d453d399ec', 'Mj 基础文风'],
    ['0c8afae7-0d1e-48c3-bf35-ddcabc6fa253', '轻小说'],
    ['63b24dc2-4ac7-4795-ab4a-b86584f4243b', '奇幻浪漫'],
  ] },
  { label: '对白选择', choices: [
    ['0ec3332c-0878-453f-ac90-ea4528f97c1d', '多对白'],
    ['2de6e002-b9ee-4eac-9ad9-cb3c2f454779', '中对白'],
    ['2c51fba6-4766-4b73-9c03-410e01d81587', '少对白'],
  ] },
  { label: '转述方式', choices: [
    ['65e526c7-c5fe-4ac0-8fef-a3243c60f3ac', '不转述'],
    ['42ec3371-33fd-49f0-99c9-36d151957bb5', '半转述'],
    ['9bbeb33b-fe35-4cd0-b7b5-ba053d12b8a2', '全转述'],
  ] },
  { label: '玩家代言', choices: [
    ['c7072e10-48d7-43f1-bebd-68b358d05c90', '要抢话'],
    ['97e9c384-de1a-4ee9-b528-3ff90637c3d3', '半抢话'],
    ['1f550996-712c-46f6-ac45-4b3d9ed9c1cb', '防抢话'],
    ['b6a59cef-8dc0-4502-ae70-5da258e69db7', '不抢话 · 打电话的人'],
    ['b2fbceff-d6ff-45ba-85e4-76306e3d4454', '上帝视角'],
  ] },
  { label: '状态栏', choices: [
    ['af8916e3-8208-4ed0-961f-769f17ab37f8', '简要'],
    ['ca25223f-f7f0-4d3d-a3db-e64083b8df62', '简要（不易孕）'],
    ['8a8fa199-4373-4796-8140-fb3c96a3d47a', '详细'],
  ] },
  { label: '剧情建议', choices: [
    ['1d3ed2b9-1987-45db-a848-4c9a01c9e092', 'Mj 剧情选项'],
    ['4a32b5a3-535d-46d7-8b68-efa9aaf358f2', '续写建议'],
    ['dea14ab9-985b-4106-a1c8-2500df598bdc', '行动建议'],
  ] },
] as const;
const groups = xiajinGroups.map(group => group.choices.map(([id]): string => id));
const { prefill, plain } = xiajinTemplates;
const templateOrder: string[] = [prefill[0], plain[0], prefill[1], plain[1]];

function setEnabled(edit: PackageOverride, id: string, enabled: boolean) {
  if (!edit.entryOrder || edit.entryOrder.includes(id)) {
    edit.entries[id] = { ...edit.entries[id], enabled };
  }
}

// Both the quick controls and the ordered list write normal entry overrides.
// Disabling a single row is allowed. A positive selection clears its alternatives.
export function toggleXiajinEntry(edit: PackageOverride, id: string, on: boolean): PackageOverride {
  const next = { ...edit, entries: { ...edit.entries } };
  if (!available(id) || (edit.entryOrder && !edit.entryOrder.includes(id))) return edit;
  if (on && templateOrder.includes(id)) {
    const usePrefill = prefill.some(key => key === id);
    for (const key of templateOrder) setEnabled(next, key, prefill.some(k => k === key) === usePrefill);
  } else {
    const group = groups.find(ids => ids.includes(id));
    if (on && group) for (const key of group) setEnabled(next, key, key === id);
    else setEnabled(next, id, on);
  }
  return next;
}

// Resolve externally supplied preferences without reloading the large JSON.
// Explicit choices beat package defaults. Last enabled wins within each group.
export function normalizeXiajinOverride(edit: PackageOverride): PackageOverride {
  const next: PackageOverride = {
    version: edit.version,
    entries: Object.fromEntries(Object.entries(edit.entries).filter(([id]) => available(id))),
    scripts: {},
    ...(edit.entryOrder && { entryOrder: [...new Set(edit.entryOrder.filter(available))] }),
    ...(edit.sampling && { sampling: edit.sampling }),
  };
  function selected(ids: string[]) {
    return (next.entryOrder ?? ids).filter(id => ids.includes(id) && next.entries[id]?.enabled).at(-1);
  }
  for (const ids of groups) {
    const active = selected(ids);
    if (active) for (const id of ids) setEnabled(next, id, active === id);
  }
  const active = selected(templateOrder);
  if (active) {
    const usePrefill = prefill.some(id => id === active);
    for (const id of templateOrder) {
      if (prefill.some(key => key === id) !== usePrefill) setEnabled(next, id, false);
      else if (next.entries[id]?.enabled === undefined) setEnabled(next, id, true);
    }
  }
  return next;
}
