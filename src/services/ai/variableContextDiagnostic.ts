import { z } from 'zod';
import { DataError } from '../../domain/common';
import { unexpectedException, unexpectedExceptionSchema } from './unexpectedException';

const locations = {
  'workflow.input': 'input',
  'workflow.snapshot': 'request_snapshot',
  'workflow.draft': 'draft_preparation',
  'workflow.worldview': 'worldview',
  'workflow.progress': 'request_preparation',
  'workflow.domains': 'domain_selection',
  'runtime.preferences': 'prompt_setup',
  'runtime.snapshot': 'request_snapshot',
  'runtime.prepare': 'request_preparation',
  'input.save': 'input',
  'input.settings': 'input',
  'input.draft': 'input',
  'input.binding': 'input',
  'input.clone': 'input',
  'composer.modules': 'prompt_setup',
  'composer.resource': 'prompt_assembly',
  'composer.assemble': 'prompt_assembly',
  'context.turn': 'context_projection',
  'context.entities': 'entity_projection',
  'context.shared': 'shared_context',
  'shared.recall': 'shared_context',
  'shared.npc': 'shared_context',
  'composer.stable_json': 'serialization',
  'composer.dynamic_json': 'serialization',
} as const;

export type VariableContextLocation = keyof typeof locations;
const location = z.custom<VariableContextLocation>(value => typeof value === 'string' && Object.hasOwn(locations, value));
export const variableContextDiagnosticSchema = z.strictObject({
  location,
  phase: z.enum(Array.from(new Set(Object.values(locations)))),
  exception: z.union([unexpectedExceptionSchema.shape.name, z.enum(['SchemaError', 'DataError'])]),
}).refine(value => locations[value.location] === value.phase, { path: ['phase'] });

const observations = new WeakMap<object, z.infer<typeof variableContextDiagnosticSchema>>();

// Keep the innermost known site. Store enum values only, never the source exception.
export function markVariableContextFailure(error: unknown, location: VariableContextLocation, cause = error) {
  const target = typeof error === 'object' && error !== null ? error : new Error();
  if (!observations.has(target)) {
    const exception = cause instanceof z.ZodError ? 'SchemaError'
      : cause instanceof DataError ? 'DataError' : unexpectedException(cause).name;
    observations.set(target, { location, phase: locations[location], exception });
  }
  return target;
}

export function withVariableContext<T>(stage: string, location: VariableContextLocation, action: () => T): T {
  if (stage !== 'variables') return action();
  try { return action(); }
  catch (error) { throw markVariableContextFailure(error, location); }
}

export function readVariableContextFailure(error: unknown) {
  return typeof error === 'object' && error !== null ? observations.get(error) : undefined;
}
