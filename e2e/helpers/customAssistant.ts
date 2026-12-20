import type { Page } from '@playwright/test';
import { chat } from './assistantActions';
import { expect } from './test';

export const picker = (page: Page) => page.getByRole('dialog', { name: '助手与形象', exact: true });
export const editor = (page: Page) => page.getByRole('dialog', { name: /^(创建|编辑)自定义助手$/ });

export async function choose(page: Page, action: string) {
  await chat(page).getByRole('button', { name: '切换助手', exact: true }).click();
  await picker(page).getByRole('button', { name: action, exact: true }).click();
  await expect(picker(page)).toBeHidden();
}

export async function saveCharacter(page: Page, name: string) {
  await editor(page).getByRole('button', { name: '保存并使用' }).click();
  await expect(editor(page)).toBeHidden();
  await expect(chat(page).getByRole('button', { name: '切换助手', exact: true })).toContainText(name || '自定义助手');
  await expect(chat(page).getByLabel('向助手提问')).toBeEditable();
  await chat(page).getByRole('checkbox', { name: '流式', exact: true }).uncheck();
}

export async function createCustom(page: Page, name: string, persona = '') {
  await choose(page, '创建自定义助手');
  await editor(page).getByLabel('助手名称', { exact: true }).fill(name);
  await editor(page).getByLabel('人格设定', { exact: true }).fill(persona);
  await saveCharacter(page, name);
}
