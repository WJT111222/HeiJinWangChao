import type { PackageOverride } from '../package';

export const oracle219Id = 'meowssiah-219';
export const oracle219Definition = { id: oracle219Id, title: '小猫之神 · 2.1.9-3', author: 'SoliUmbra',
  version: '2.1.9-3-4ba95a75d56de91116f36d3a60046645de38af820bbd9a3b88b99a3787fa18c6', lockedOff: [] };
export const previousOracle219Version = '2.1.9-3-0cd4742d0886ac7d509617c36a8337af7e6715fe51a103c1ec35fe15a27e204e';
export function upgradeOracle219Preferences(value: PackageOverride): PackageOverride {
  return value.version === previousOracle219Version ? { ...value, version: oracle219Definition.version } : value;
}
