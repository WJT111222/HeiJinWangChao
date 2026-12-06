import type { PackageOverride } from '../package';

export const oracleId = 'meowssiah';
export const oracleDefinition = { id: oracleId, title: '小猫之神', author: 'SoliUmbra',
  version: '2.1.9-3-de11f37ef969fefdfebbe7a006be4f7a309c4cac3fa4e41e59ffe52e9f76d16b', lockedOff: [] };

export const previousOracleVersion = '3.0-Preview-01.301-694da4858898712482670b68d220ccedcdd8d748203c355af381b068d44b0d16';
export const legacyOracleVersion = '3.0-Preview-01.301-3d76d24b5bb83f058372d1b55d2d51367182ced3748595c6f76ede5b69192a0b';
export function upgradeOraclePreferences(preferences: PackageOverride): PackageOverride {
  if (preferences.version !== previousOracleVersion && preferences.version !== legacyOracleVersion) return preferences;
  const entries = { ...preferences.entries };
  if (preferences.version === legacyOracleVersion) {
    const id = 'eb65ec28-14a7-401c-887a-e6e22c3295c9';
    const oldDefault = '在剧情中穿插角色的内心活动，格式如下\n<details><summary>内心-角色名</summary>\n内心话\n</details>';
    if (entries[id]?.content === oldDefault) {
      entries[id] = { ...entries[id] };
      delete entries[id].content;
    }
  }
  return { ...preferences, entries, version: oracleDefinition.version };
}
