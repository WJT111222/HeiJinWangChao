// SPDX-License-Identifier: GPL-3.0-only
// Extracted unchanged from Meowssiah-2.1.9-3.json OutputPreprocessing.script.
export const originalOutputPreprocessing = ({ buffer, final, state = {} }) => {
  let out = String(buffer ?? '');
  // 若模型在调用工具前犯蠢先吐了野生 <think>...</think>，在闭合或收尾时直接从源头剥除
  if (out.includes('<think_nya') || out.includes('<report_nya') || final) {
    out = out.replace(
      /(?<!<!--\s*)<think(?:\s[^>]*)?>(?:(?!(?:<think_nya|<report_nya))[\s\S])*?(?:<\/think>(?!\s*-->)|(?=<(?:think_nya|report_nya)~?>))\s*/gi,
      ''
    );
  }
  return {
    output: out,
    hold: '',
    state: { ...state, accepted: true },
  };
};
