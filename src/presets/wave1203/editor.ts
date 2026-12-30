import controls from '../resources/peinture-1203-controls.json';
import manifest from '../resources/peinture-1203-manifest.json';
import manifest1228 from '../resources/peinture-1228-manifest.json';
import type { PackageOverride } from '../package';
import { editShieldMode, shieldMode, type ShieldMode } from './settings';

export const wave1203Editor = {
  id: manifest.id,
  controls,
  themed: true,
  fixedLength: false,
  customSlots: false,
  extra: {
    title: '浪潮护盾',
    label: '浪潮护盾模式',
    modes: [
      { id: 'deep', label: '全量防路由' },
      { id: 'standard', label: '只混淆头部' },
      { id: 'off', label: '关闭混淆' },
    ],
    read: (edits: PackageOverride) => shieldMode(edits),
    edit: (edits: PackageOverride, mode: string) => editShieldMode(edits, mode as ShieldMode),
  },
};

// Keep the shared menu separate from the resource's own prompt_order and default switches.
const removed1228 = new Set([
  'wave-prose-adjective-ban', 'wave-native-thinking-detour', 'wave-plan-context', 'wave-plan-viewpoint',
  'wave-plan-character', 'wave-plan-turn', 'wave-plan-style', 'wave-plan-check',
]);
// The console's exclusive group has a different order from the outbound entries.
const styles1228 = [
  'wave-style-light-novel', 'wave-style-japanese-fantasy', 'wave-style-chinese-campus',
  'wave-style-classical-vernacular', 'wave-style-xianxia', 'wave-style-xianzi', 'wave-style-urban',
  'wave-style-rural', 'wave-style-western', 'wave-style-old-europe', 'wave-style-contemporary-west',
  'wave-style-wuxia', 'wave-style-essay', 'wave-style-adaptive', 'wave-style-sensual',
  'wave-style-ear-whisper', 'wave-style-custom', 'wave-style-stream-of-consciousness',
];
// The custom template keeps its text editor in 自定义.
const styleSection = styles1228.filter(id => id !== 'wave-style-custom');
const added1228: Record<string, string[]> = {
  '篇幅与文风': styleSection,
  '亲密与形貌': ['wave-intimacy-real', 'wave-anchor-femboy-futa'],
  '原版其他条目': ['7dbc1f23-b9a1-4b64-9ca2-6328caac6ed0', 'e1e714fa-cda9-4922-b32e-5f10f030d508'],
};

export const wave1228Editor = {
  ...wave1203Editor,
  id: manifest1228.id,
  controls: {
    ...controls,
    sections: controls.sections.map(section => ({
      ...section,
      ids: [...section.ids.filter(id => !removed1228.has(id) && !styleSection.includes(id)), ...(added1228[section.name] ?? [])],
    })),
    groups: controls.groups.map(group => group.name === '文风' ? { ...group, ids: styles1228 } : group),
  },
};
