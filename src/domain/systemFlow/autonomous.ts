import { isInitialCompanion } from '../npc/initialCompanions';
import { requireData } from '../common';
import { preflightClock } from '../localTime';
import type { DomainCommand } from '../commands';
import { pendingOpeningClock } from '../openingTime';
import type { GameState } from '../state';
import { hasSystemCapability } from './capabilities';
import { addSystemRecord, systemPoints } from './records';
import type { SystemState, SystemTask } from './schema';

export function isAdultWoman(npc?: { age?: number; gender?: string }) {
  return npc?.gender === 'female' && npc.age !== undefined && npc.age >= 18;
}

export function checkRedParticipants(state: GameState, task: Pick<SystemTask, 'npcId' | 'participantNpcIds'>) {
  if (!hasSystemCapability(state.system?.templateId, 'adultWomenOnlyTasks')) return;
  const ids = [task.npcId, ...(task.participantNpcIds ?? [])];
  requireData(ids.every(id => id && Object.hasOwn(state.npc, id) && isAdultWoman(state.npc[id])),
    'SYSTEM_TASK_TARGET', '红颜任务的目标和参与者须引用已明确成年的女性人物');
}

const hourMs = 3_600_000;
function elapsed(start: string, end: string, hours: number, zone?: string) {
  const interval = Math.max(1, Math.round(hours * hourMs));
  const startMs = Date.parse(start);
  const periods = Math.max(0, Math.floor((Date.parse(end) - startMs) / interval));
  if (!periods) return { periods, anchor: start };
  const at = startMs + periods * interval;
  // This is an internal last-paid boundary. Do not relabel old cursors or lose
  // fractional progress when the current runtime lacks a historical offset.
  const local = zone ? preflightClock(at, zone) : undefined;
  return { periods, anchor: local ?? new Date(at).toISOString() };
}

export function settleAttentionDecay(state: GameState, start: string, turnId: string) {
  const system = state.system;
  if (!hasSystemCapability(system?.templateId, 'attentionDecay') || start === pendingOpeningClock || state.openingTimePending) return;
  const stat = system.stats.find(s => s.id === 'attention');
  if (!stat) return;
  const progress = system.sourceProgress ??= {};
  const { periods, anchor } = elapsed(progress.decayAt ?? start, state.worldClock, 24, state.timeZone);
  progress.decayAt = anchor;
  const previous = stat.value;
  // Daily integer rounding is the same whether one turn covers a day or a whole year.
  for (let days = periods; days > 0 && stat.value > stat.min; days--)
    stat.value = stat.min + Math.floor((stat.value - stat.min) * 4 / 5);
  if (previous !== stat.value)
    addSystemRecord(state, 'stat', `经过 ${periods} 个游戏日，关注度从 ${previous} 衰减到 ${stat.value}。`, { turnId, source: 'decay' });
}

function credit(system: SystemState, amount: number) {
  const points = systemPoints(system);
  const awarded = Math.min(points.max - points.value, amount);
  points.value += awarded;
  return awarded;
}

/** Only a formal scene projection calls this. Saved cursors preserve elapsed fractions and paid tiers. */
export function settleSystemSources(state: GameState, before: GameState, turnId: string, accepted: readonly DomainCommand[] = []) {
  const system = state.system;
  if (!system || before.openingTimePending || state.openingTimePending) return;
  settleAttentionDecay(state, before.worldClock, turnId);
  const levels = system.pointSources.filter(s => s.kind === 'affinity');
  if (levels.length) {
    const peaks = new Map<string, number>();
    for (const command of accepted) {
      if (command.type === 'UpdateNpc' && command.affinityChange) {
        const { from, to } = command.affinityChange;
        peaks.set(command.npcId, Math.max(from ?? -100, to, peaks.get(command.npcId) ?? -100));
      } else if (command.type === 'CreateNpc') peaks.set(command.npc.id, command.npc.affinity);
    }
    const progress = system.sourceProgress ??= {};
    const claimed = progress.affinity ??= {};
    for (const npc of Object.values(state.npc)) {
      if (hasSystemCapability(system.templateId, 'companionOnlyAffinity') && npc.id !== system.specialFeatures.doll?.npcId) continue;
      if (hasSystemCapability(system.templateId, 'adultWomenOnlyAffinity') && !isAdultWoman(npc)) continue;
      if (isInitialCompanion(state, npc.id) && !npc.affinityConfirmed) continue;
      const paid = Object.hasOwn(claimed, npc.id) ? claimed[npc.id] : [];
      for (const level of levels) {
        if (Math.max(peaks.get(npc.id) ?? -100, npc.affinity) < level.threshold || paid.includes(level.threshold)) continue;
        const amount = credit(system, level.points);
        paid.push(level.threshold);
        claimed[npc.id] = paid;
        addSystemRecord(state, 'stat', `${npc.name}的好感首次达到 ${level.threshold} 档，积分 +${amount}。`, { turnId, source: 'affinity' });
      }
    }
  }
  system.pointSources.forEach((source, index) => {
    if (source.kind !== 'periodic') return;
    const progress = system.sourceProgress ??= {};
    const cursors = progress.periodic ??= {};
    const { periods, anchor } = elapsed(cursors[index] ?? before.worldClock, state.worldClock, source.intervalHours, state.timeZone);
    cursors[index] = anchor;
    if (periods) {
      const amount = credit(system, periods * source.points);
      addSystemRecord(state, 'stat', `定时发放 ${periods} 期，积分 +${amount}。`, { turnId, source: 'periodic' });
    }
  });
}
