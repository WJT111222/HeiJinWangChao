import { promptOverrides } from '../../prompts/overrides';
import type { AiMessage } from '../../services/ai/protocols';

export function assemblyText(messages: readonly AiMessage[]) {
  return messages.map((message, index) => '[' + (index + 1) + ' · ' + message.role + ']\n' + message.content).join('\n\n');
}

export async function copyPromptText(text: string, setNotice: (notice: string) => void) {
  try { await navigator.clipboard.writeText(text); setNotice('已复制。'); }
  catch { setNotice('未能访问剪贴板，可选中文本复制。'); }
}

// 点击时重新读取覆盖。老版小剧场只作回退，显式空字符串仍然优先。
export function downloadPromptScheme(theater: string | undefined) {
  const next = { ...(theater === undefined ? {} : { 'theater.novel': theater }), ...promptOverrides() };
  const url = URL.createObjectURL(new Blob([JSON.stringify({ overrides: next }, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'heijin-prompt-overrides.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
