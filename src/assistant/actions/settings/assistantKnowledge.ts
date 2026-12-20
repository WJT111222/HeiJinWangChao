import type { Capability, Contribution } from '../../types';

function action(id: string, description: string, source: string): Capability {
  return { id, description, kind: 'action', domain: 'settings',
    sources: ['src/assistant/actions/settings.ts#settingsActions', source] };
}

export const update = action('settings_update',
  '修改玩家指定的本机普通设置。只传要改的嵌套字段，如 prompts.perspective、runtime.timeoutSeconds、memory.summaries.short.prompt。写作偏好可能由文学预设接管。现有任务的参数快照不变。',
  'src/ui/settings/model.ts#SettingsSchema');
export const route = action('model_route_set',
  '更改指定任务的模型分配。stage 是任务名。用 model_routes 查已有渠道 ID。换渠道时省略 modelId 表示用其默认模型。非正文任务可传 follow=true 跟随上游，follow=false 恢复原独立选择。',
  'src/services/ai/configuration.ts#setModelRouteFollow');
export const parameters = action('channel_parameters_set',
  '改已有渠道的共享采样参数。只传玩家指定的字段，null 恢复默认。影响使用此渠道的所有任务，未改模型兼容选项。',
  'src/services/ai/configuration.ts#ChannelSchema');

export default { capabilities: [update, route, parameters] } satisfies Contribution;
