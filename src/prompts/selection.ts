import { historicalPerspective } from '../domain/timePreflight';
import { historyCatalogReason } from './historyCatalog';
import { activeOfficialIds } from '../domain/worldbook/mainWorldbook';
import { promptManifest } from './manifest';
import type { PromptModule } from './manifest';
import type { ComposeInput } from './context';
import { AiError } from '../services/ai/errors';

export type SelectionInput = Pick<
  ComposeInput,
  'stage' | 'mode' | 'settings' | 'domains' | 'memoryTask' | 'cotAllowed' | 'worldview'
> & Partial<Pick<ComposeInput, 'state' | 'draft'>>;
export function moduleActivation(module: PromptModule, input: SelectionInput) {
  if (module.activation === 'never')
    return { status: 'not-applicable', reason: '参考/文档资源，永不注入' } as const;
  if (module.activation === 'creation-action')
    return { status: 'not-applicable', reason: '仅点击创角 AI 补全时使用' } as const;
  if (module.activation === 'diary-action')
    return { status: 'not-applicable', reason: '仅在纯爱模式独立生成伴侣日记时使用' } as const;
  if (module.activation === 'system-shop-action')
    return { status: 'not-applicable', reason: '仅手动刷新绑定系统的商城时使用' } as const;
  if (module.activation === 'phone-action')
    return { status: 'not-applicable', reason: module.templateId ? '仅对应系统的手机操作使用' : '仅点击小黑书刷新时使用' } as const;
  if (!module.applicableStages.includes(input.stage) || !module.modes.includes(input.mode))
    return { status: 'not-applicable', reason: '不适用当前阶段或回合模式' } as const;
  let enabled = false;
  let reason: string = module.activation;
  if (module.activation === 'system-bound' || module.activation === 'system-template') {
    const system = input.state?.system;
    enabled = Boolean(system && (!module.templateId || module.templateId === system.templateId)) && !(input.stage === 'variables' && input.state && input.draft && historicalPerspective(input.state, input.draft));
    reason = '当前存档已绑定系统，按回合与阶段加载';
  }
  if (module.activation === 'adventure-mode') {
    enabled = input.state?.playMode?.kind === 'adventure';
    reason = '当前存档的冒险模式';
  }
  if (module.activation === 'pure-love-mode') {
    enabled = input.state?.relationshipMode === 'pureLove';
    reason = '仅纯爱存档按阶段加载';
  }
  if (module.activation === 'always') {
    enabled = true;
    reason = '在所属阶段常驻，无关闭开关';
  }
  if (module.activation === 'phone-moment-actions') {
    enabled = input.settings.phone?.momentsEnabled !== false && Boolean(input.draft?.userInput && input.draft.momentPending?.length)
      && !(input.state && input.draft && historicalPerspective(input.state, input.draft));
    reason = '当前行动关联已排队的朋友圈操作';
  }
  if (module.activation === 'phone-moments') {
    enabled = input.settings.phone?.momentsEnabled !== false &&
      !(input.state && input.draft && historicalPerspective(input.state, input.draft));
    reason = '扩展功能 → 手机 → 朋友圈（回顾往事停用）';
  }
  if (module.activation === 'history-recording') {
    const use = input.state && input.draft && historyCatalogReason(input.state, input.draft);
    enabled = Boolean(use);
    reason = use || '需要回合上下文';
  }
  if (module.activation === 'main-worldbook') {
    enabled = activeOfficialIds(input.worldview).some(id => id === module.id);
    reason = '设置 → 世界书 → 内置主世界书';
  }
  if (module.activation === 'relevant-domain') {
    enabled = (input.domains ?? []).includes(module.domain!);
    reason = `相关变量域：${module.domain}`;
  }
  if (module.activation === 'memory-task') {
    enabled = module.id === input.memoryTask;
    reason = '仅在对应记忆维护任务激活';
  }
  if (module.activation === 'protocol-compatibility') {
    enabled = input.stage === 'story' && input.cotAllowed === true;
    reason = '正文完整格式确认历史；按既有渠道配置启用，不用模型名单';
  }
  if (module.activation === 'setting') {
    const [field, value] = module.toggle!.split(':');
    enabled =
      String(input.settings.prompts[field as keyof typeof input.settings.prompts]) === value;
    reason = `既有写作设置：${module.toggle}`;
  }
  return { status: enabled ? 'enabled' : 'disabled', reason } as const;
}
export function selectPromptModules(input: SelectionInput) {
  const knownDomains = new Set(promptManifest.modules.filter((m) => m.domain).map((m) => m.domain));
  if ((input.domains ?? []).some((domain) => !knownDomains.has(domain)))
    throw new AiError('configuration');
  if (
    input.stage === 'memory' &&
    !promptManifest.modules.some((m) => m.id === input.memoryTask && m.activation === 'memory-task')
  )
    throw new AiError('configuration');
  return promptManifest.modules.filter(
    (module) => moduleActivation(module, input).status === 'enabled',
  );
}

export function comparePromptModes(input: SelectionInput) {
  const opening = selectPromptModules({ ...input, mode: 'opening' });
  const regular = selectPromptModules({ ...input, mode: 'regular' });
  return {
    openingOnly: opening.filter((module) => !regular.some((other) => other.id === module.id)),
    regularOnly: regular.filter((module) => !opening.some((other) => other.id === module.id)),
    shared: opening.filter((module) => regular.some((other) => other.id === module.id)),
  };
}
