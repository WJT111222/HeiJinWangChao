import type { Capability, Contribution } from '../../types';

export const promptEdit: Capability = {
  id: 'prompt_edit', kind: 'action', domain: 'settings',
  description: '按 prompt_read 的模块 id 覆盖玩家提示词。text 是新全文，空串表示置空，reset=true 恢复官方内容。仅修改本机覆盖。',
  sources: ['src/prompts/manifest.ts#editablePrompt', 'src/prompts/overrides.ts#savePromptOverrides'],
};
export const presetEdit: Capability = {
  id: 'preset_edit', kind: 'action', domain: 'settings',
  description: '按 preset_read 的预设 id 和条目 entry 编辑开关、名称、内容或位置（从 1 开始），动态槽位 content 只改前缀。reset 恢复该内置条目的名称、开关和文本。sampling 修改采样。select=true 同时切换正文预设，id=native 表示关闭，切换需玩家刷新后生效。',
  sources: ['src/presets/tavern/hostState.ts#storeEditorOverride', 'src/presets/tavern/hostState.ts#selectPresetOnRefresh'],
};

export default { capabilities: [promptEdit, presetEdit] } satisfies Contribution;
