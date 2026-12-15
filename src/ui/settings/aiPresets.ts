import { classifyAiAddress, isLoopbackAiHostname } from '../../services/ai/address';
import { compatibleBases } from '../../services/ai/compatibleEndpoints';
import { defaultUrls } from '../../services/ai/configuration';
import type { Channel, Protocol } from '../../services/ai/configuration';

export type PresetId = 'openai' | 'claude' | 'gemini' | 'vertex' | 'deepseek' | 'compat' | 'local' | keyof typeof compatibleBases;
export interface Preset { id: PresetId; label: string; sub: string; protocol: Protocol; url: string; name: string; official: boolean }
export const localUrl = 'http://localhost:11434/v1';
export const presets: readonly Preset[] = [
  { id: 'openai', label: 'OpenAI', sub: '官方', protocol: 'openai', url: defaultUrls.openai, name: 'OpenAI 官方', official: true },
  { id: 'claude', label: 'Claude', sub: '官方', protocol: 'anthropic', url: defaultUrls.anthropic, name: 'Claude 官方', official: true },
  { id: 'gemini', label: 'Gemini', sub: '官方', protocol: 'gemini', url: defaultUrls.gemini, name: 'Gemini 官方', official: true },
  { id: 'vertex', label: 'Google Vertex AI', sub: 'Google Cloud', protocol: 'vertex', url: defaultUrls.vertex, name: 'Google Vertex AI', official: true },
  { id: 'deepseek', label: 'DeepSeek', sub: '官方', protocol: 'deepseek', url: defaultUrls.deepseek, name: 'DeepSeek 官方', official: true },
  { id: 'qianfan', label: '百度千帆', sub: '千帆 V2', protocol: 'openai', url: compatibleBases.qianfan, name: '百度千帆', official: true },
  { id: 'ark', label: '火山方舟', sub: '普通 API', protocol: 'openai', url: compatibleBases.ark, name: '火山方舟', official: true },
  { id: 'arkPlan', label: '方舟 Agent Plan', sub: '套餐专属', protocol: 'openai', url: compatibleBases.arkPlan, name: '方舟 Agent Plan', official: true },
  { id: 'openrouter', label: 'OpenRouter', sub: 'OpenAI 兼容', protocol: 'openai', url: compatibleBases.openrouter, name: 'OpenRouter', official: true },
  { id: 'compat', label: 'OpenAI 兼容', sub: '中转／其他', protocol: 'openai', url: '', name: 'OpenAI 兼容', official: false },
  { id: 'local', label: '本地模型', sub: 'Ollama 等', protocol: 'openai', url: localUrl, name: '本地模型', official: false },
];
export const presetById = (id: PresetId) => presets.find((preset) => preset.id === id)!;
export const protocolNames: Record<Protocol, string> = { openai: 'OpenAI 兼容', anthropic: 'Claude 格式', gemini: 'Gemini 格式', vertex: 'Vertex AI', deepseek: 'DeepSeek 格式' };

const trim = (url: string) => url.trim().replace(/\/+$/, '');
/** 由已保存的协议与地址推断服务商；只用于显示与快捷切换。 */
export function detectPreset(channel: Pick<Channel, 'protocol' | 'baseUrl'>): PresetId {
  if (channel.protocol === 'vertex') return 'vertex';
  // 以真实地址为准：只有地址就是官方地址时才算官方，DeepSeek 格式的中转地址按「OpenAI 兼容」显示。
  const official = presets.find((preset) => preset.official && preset.protocol === channel.protocol && trim(preset.url) === trim(channel.baseUrl));
  if (official) return official.id;
  const address = classifyAiAddress(channel.baseUrl);
  if (address === 'loopback' || (address === 'local' && channel.protocol === 'openai') ||
      (address === 'https' && isLoopbackAiHostname(new URL(channel.baseUrl).hostname))) return 'local';
  return 'compat';
}
export function validEndpoint(value: string) {
  return classifyAiAddress(value) !== undefined;
}
