import controls from '../resources/peinture-1203-controls.json';
import manifest from '../resources/peinture-1203-manifest.json';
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
