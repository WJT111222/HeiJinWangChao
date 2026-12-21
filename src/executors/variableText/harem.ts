import { z } from 'zod';
import type { DomainCommand } from '../../domain/commands';
import { IdSchema, TextSchema } from '../../domain/common';
import { currentStanding, standingScore } from '../../domain/harem/schema';
import type { GameState } from '../../domain/state';
import type { ParsedVariableCommand, PathNode } from '../../parsers/variableText';
import { diagnosticForRule, diagnosticForSchema } from './diagnostics';
import { failed } from './model';

export function haremPath(nodes: readonly PathNode[]) {
  const [root, subject, field] = nodes;
  if ((root?.kind !== 'root' && root?.kind !== 'field') || !subject) return;
  if (nodes.length === 2 && root.name === 'harem' && subject.kind === 'field') {
    if (subject.name === 'changes') return { kind: 'changes' } as const;
    if (subject.name === 'members') return { kind: 'members' } as const;
  }
  if (nodes.length === 3 && root.name === 'npc' && subject.kind === 'id' &&
      field?.kind === 'field' && field.name === 'statusValue') return { kind: 'standing', npcId: subject.id } as const;
}

const memberInput = z.strictObject({
  npcId: IdSchema, identityKey: TextSchema, statusValue: standingScore, reason: TextSchema.optional(),
});

/** Compatibility inputs still produce the same strictly validated household operations. */
export function haremAlias(command: ParsedVariableCommand, path: NonNullable<ReturnType<typeof haremPath>>,
  base: GameState, preceding: readonly DomainCommand[]) {
  if (path.kind === 'members') {
    if (command.operation !== 'push') return failed('unsupported_operation');
    const input = memberInput.safeParse(command.value);
    if (!input.success) return failed('type_mismatch', null, [], diagnosticForSchema(command, input.error));
    const { npcId, identityKey, statusValue, reason } = input.data;
    return { ok: true as const, value: [{ op: 'join', npcId, identityKey, to: statusValue,
      reason: reason ?? '兼容明确的后宫成员登记指令' }] };
  }
  if (path.kind !== 'standing' || command.operation !== 'set') return failed('unsupported_operation');
  const { npcId } = path;
  const member = Object.hasOwn(base.harem?.members ?? {}, npcId) ? base.harem!.members[npcId] : undefined;
  let from = member ? currentStanding(member) : null;
  for (const previous of preceding) if (previous.type === 'ApplyHaremChanges') {
    for (const edit of previous.changes) if ('npcId' in edit && edit.npcId === npcId) {
      if (edit.op === 'join' && from === null || edit.op === 'score' && from === edit.from) from = edit.to;
      else if (edit.op === 'leave' && from === edit.from) from = null;
    }
  }
  if (from === null) return failed('unsupported_path', null, [], { ...diagnosticForRule(command, 'domain_schema'),
    domainRule: 'harem_join_required', commandType: 'ApplyHaremChanges' });
  return { ok: true as const, value: [{ op: 'score', npcId, from, to: command.value, reason: '兼容后宫地位更新指令' }] };
}
