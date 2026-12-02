import { DomainCommandSchema, type DomainCommand } from '../../domain/commands';
import { systemFlowTextOperations } from '../../domain/systemFlow/protocol';
import type { ParsedVariableCommand } from '../../parsers/variableText';
import { diagnosticForRule, diagnosticForSchema } from './diagnostics';
import { failed, type ExecutionResult } from './model';


export function compileSystemOperation(command: ParsedVariableCommand, common: { commandId: string; evidence: string },
  enabled: boolean): ExecutionResult<DomainCommand> | undefined {
  const [root, field] = command.path.nodes;
  if (root.name !== 'system') return undefined;
  if (command.path.nodes.length !== 2 || field?.kind !== 'field' || !Object.hasOwn(systemFlowTextOperations, field.name))
    return failed('unsupported_path');
  if (!enabled) return failed('permission_denied');
  if (command.operation !== 'set') return failed('unsupported_operation');
  const value = command.value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return failed('type_mismatch');
  if (['commandId', 'type', 'evidence'].some(key => Object.hasOwn(value, key)))
    return failed('type_mismatch', null, [], diagnosticForRule(command, 'reserved_field'));
  const type = systemFlowTextOperations[field.name as keyof typeof systemFlowTextOperations];
  const { reason, ...rest } = value;
  const raw = type === 'AdjustSystemStat' ? { ...rest, ...common, type, evidence: reason } : { ...value, ...common, type };
  const parsed = DomainCommandSchema.safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : failed('type_mismatch', null, [], diagnosticForSchema(command, parsed.error));
}
