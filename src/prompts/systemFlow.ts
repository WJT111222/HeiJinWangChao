import { hasSystemCapability } from '../domain/systemFlow/capabilities';
import { systemFlowTextOperations } from '../domain/systemFlow/protocol';
import { systemFlags } from '../domain/systemFlow/rules';
import { systemDeliveryFormat, systemPriceRanges } from '../domain/systemFlow/schema';
import type { ComposeInput } from './context';
import { contextMessage } from './contextMessage';

const taskPayload = (targetFields = '') =>
  '{task:{id,kind:"normal"|"checkin",' + targetFields + 'goal,condition,deadline,reward:{points,deliveries:[]},startsAt?,locationId?}}';
const textPaths = {
  proposeTask: taskPayload(),
  resolveTask: '{taskId,outcome:"completed"|"failed"|"cancelled"}',
  updateTask: '{taskId,changes:{goal?,condition?,deadline?,startsAt?,locationId?,reward?:{points,deliveries:[]}}}',
  adjustStat: '{statId,delta,reason}',
  restockShop: '{products:[{id,name,description,price,delivery}]}',
} satisfies Record<keyof typeof systemFlowTextOperations, string>;

export function systemFlowBlock(input: ComposeInput, rule: string): string {
  const { state, stage } = input;
  const system = state.system!; // selected exclusively by the system-bound manifest activation
  const { name, personality, restrictions, stats, pointSources, taskRules, rewardCaps } = system;
  const activeTasks = system.tasks.filter(task => task.status === 'active');
  const doll = hasSystemCapability(system.templateId, 'privateCompanion') ? system.specialFeatures.doll : undefined;
  const person = doll?.npcId ? state.npc[doll.npcId] : undefined;
  const data = { name, personality, restrictions, stats, activeTasks, ...(doll ? { doll: {
    npcId: doll.npcId, name: person?.name ?? doll.name, appearance: person?.appearance ?? doll.appearance,
    personality: person?.temperament ?? doll.personality, affinity: person?.affinity,
  } } : {}) };
  let block: Record<string, unknown>;
  if (stage === 'story') {
    const lastTurn = state.journal.at(-1)?.turnId;
    const recent = system.records.filter(row => row.turnId ? row.turnId === lastTurn
      : row.afterTurnNumber === state.turnNumber || (lastTurn !== undefined && row.afterStoryTurnId === lastTurn));
    block = {
      rule, ...data,
      notices: recent.map(({ kind, at, text }) => ({ kind, at: state.openingTimePending ? undefined : at, text })),
    };
  } else {
    const { canIssue, needsStock } = systemFlags(system, state.worldClock);
    const entries = Object.entries(textPaths).flatMap(([path, value]) => {
      if (path === 'proposeTask' && !canIssue || path === 'updateTask' && !activeTasks.length || path === 'restockShop' && !needsStock ||
          path === 'adjustStat' && !stats.some(stat => stat.id !== 'points')) return [];
      const schema = path === 'proposeTask' && hasSystemCapability(system.templateId, 'adultWomenOnlyTasks')
        ? taskPayload('npcId,participantNpcIds?,') : value;
      return [`set system.${path} = ${schema}`];
    });
    block = {
      rule,
      ...data, pointSources, taskRules, rewardCaps, canIssue, needsStock,
      commands: entries, ...(needsStock ? { suggestedPriceRange: systemPriceRanges[system.templateId] } : {}),
      ...(canIssue || needsStock || activeTasks.length ? { delivery: systemDeliveryFormat, moneyCapUnit: '每种货币单独累计该币种的整数最小单位额度' } : {}),
    };
  }
  // Keep freeform player text literal through template and literary-preset processing.
  return contextMessage(block, 'SYSTEM_FLOW')
    .replaceAll('{{', '\\u007b\\u007b').replaceAll('[[WAVE_CONTEXT_', '\\u005b[WAVE_CONTEXT_');
}
