import { z } from 'zod';
import type { GameState } from './state';

export const scaleKeys = ['government', 'business', 'civil', 'gang', 'coreNpc', 'worldEvent'] as const;
export const ScaleKeySchema = z.enum(scaleKeys);
export type ScaleKey = typeof scaleKeys[number];
export const scaleLabels: Record<ScaleKey, string> = {
  government: '官方势力', business: '商业势力', civil: '民间势力', gang: '地下势力',
  coreNpc: '初始核心 NPC', worldEvent: '初始世界事件',
};
export const scaleMaximum = { government: 32, business: 32, civil: 32, gang: 32, coreNpc: 64, worldEvent: 24 } as const;
function target(key: ScaleKey) {
  return z.number().int().min(key === 'government' ? 1 : 0).max(scaleMaximum[key]).optional();
}
// Missing keys are autonomous. An older adventure has no scale property.
export const OpeningScaleSchema = z.strictObject({
  government: target('government'), business: target('business'), civil: target('civil'), gang: target('gang'),
  coreNpc: target('coreNpc'), worldEvent: target('worldEvent'),
});
export type OpeningScale = z.infer<typeof OpeningScaleSchema>;
export const ScaleDifferenceSchema = z.strictObject({
  key: ScaleKeySchema, expected: z.number().int().nonnegative(), actual: z.number().int().nonnegative(),
});
export type ScaleDifference = z.infer<typeof ScaleDifferenceSchema>;

export const scaleCountingRule = '按不同正式 ID 计数。四类势力沿用组织 kind。coreNpc 只计 special 人物，排除玩家在创角配置的初始同伴，日常普通人物不计。worldEvent 只计至少有一名非主角行动者的城市主事件（eventKind=main），任务、子事件、个人日常与历史记录不计。';
export const scaleConflictRule = '若已明确的城市原稿和指定数量不能同时成立，保留原设定，在第一行单独写 CITY_SCALE_CONFLICT 加空格及冲突字段英文键。不要擅自删改既有组织或人物来凑数。';

export function declaredScaleConflict(text: string, scale?: OpeningScale) {
  const first = text.trimStart().split(/\r?\n/u, 1)[0].trim();
  return scaleKeys.find(key => scale?.[key] !== undefined && first === 'CITY_SCALE_CONFLICT ' + key);
}
// A standalone, labelled total is a player declaration. Prose, ranges, examples and plans
// are not parsed as exact numbers. Free-form conflicts can be reported by the generating stage.
export function blueprintScaleConflict(text: string, scale?: OpeningScale) {
  const reported = declaredScaleConflict(text, scale);
  if (!scale || reported) return reported;
  for (const line of text.split(/[\n。；;]/u)) {
    const declaration = /^\s*(官方势力|商业势力|民间势力|地下势力|初始核心\s*NPC|初始世界事件)(?:数量)?\s*[:：=]\s*(\d+)\s*(?:家|个|名|条|起)?\s*$/u.exec(line);
    if (!declaration) continue;
    const key = scaleKeys.find(key => scaleLabels[key].replace(/\s/gu, '') === declaration[1].replace(/\s/gu, ''));
    if (key && scale[key] !== undefined && scale[key] !== Number(declaration[2])) return key;
  }
}
export function openingPopulation(state: GameState): Record<ScaleKey, number> {
  const counts = { government: 0, business: 0, civil: 0, gang: 0, coreNpc: 0, worldEvent: 0 };
  for (const org of Object.values(state.organizations)) counts[org.kind]++;
  counts.coreNpc = Object.values(state.npc).filter(npc => npc.kind === 'special' && npc.id !== state.initialCompanionId).length;
  counts.worldEvent = Object.values(state.events).filter(event =>
    event.eventKind === 'main' && event.actorRefs.some(actor => actor.kind !== 'protagonist')).length;
  return counts;
}
export function scaleDifferences(scale: OpeningScale, state: GameState) {
  const actual = openingPopulation(state);
  return scaleKeys.flatMap(key => {
    const expected = scale[key];
    return expected === undefined || expected === actual[key] ? [] : [{ key, expected, actual: actual[key] }];
  });
}
export function describeDifferences(rows: readonly ScaleDifference[]) {
  return rows.map(({key, expected, actual}) =>
    `${scaleLabels[key]}要求 ${expected}，有效 ${actual}（${actual < expected ? '不足' : '超额'}）`).join('；');
}

export const CityScaleDiagnosticSchema = z.union([
  z.strictObject({ differences: z.array(ScaleDifferenceSchema).min(1).max(scaleKeys.length) }),
  z.strictObject({ blueprintConflict: ScaleKeySchema }),
]);
export type CityScaleDiagnostic = z.infer<typeof CityScaleDiagnosticSchema>;

export function describeScaleIssue(issue?: CityScaleDiagnostic) {
  if (!issue) return '';
  return 'differences' in issue ? describeDifferences(issue.differences) :
    scaleLabels[issue.blueprintConflict] + '的指定数量与城市原稿冲突。';
}

export function openingScaleIssue(state: GameState, plan?: string, unresolved: readonly string[] = []): CityScaleDiagnostic | undefined {
  const mode = state.playMode;
  if (mode?.kind !== 'adventure' || !mode.initialScale) return;
  const scale = mode.initialScale;
  const conflict = blueprintScaleConflict(mode.cityWorldview, scale) ?? declaredScaleConflict(plan ?? '', scale);
  if (conflict) return { blueprintConflict: conflict };
  for (const item of unresolved) {
    const key = declaredScaleConflict(item, scale);
    if (key) return { blueprintConflict: key };
  }
  const differences = scaleDifferences(scale, state);
  if (differences.length) return { differences };
}
