import { SettlementFieldSchema } from '../../domain/updateSettlement';
import type { SkippedUpdate, UpdateDetail } from '../../domain/updateSettlement';
import { AiError } from '../ai/errors';

// A mandatory common input failed; trying smaller optional groups cannot repair it.
export class BatchBasisFailure { constructor(readonly error: AiError) {} }

export interface UpdateUnit<T> {
  input: T;
  position: Omit<SkippedUpdate, 'reason'>;
  writes: readonly string[];
  refs: readonly string[];
  atomicKeys?: readonly string[];
  atomicRefs?: readonly string[];
  verifyAfter?: readonly number[];
  invalid?: 'syntax' | 'schema' | 'dependency' | 'permission';
}

export function settlementField(paths: readonly (string | undefined)[]) {
  for (const path of paths) for (const part of path?.split('.').reverse() ?? []) {
    const field = SettlementFieldSchema.safeParse(part);
    if (field.success) return field.data;
  }
}

export { structuredRefs } from '../../domain/commandRefs';

function failureDetail(error: AiError): UpdateDetail {
  const { fieldPath, valuePath, commandType, expectedType, actualType, eventEntryReason, dependencyReason, worldRule, domainRule, validationRule } = error.details ?? {};
  const executionCode = /^text\.([a-z_]+)$/u.exec(fieldPath ?? '')?.[1];
  const path = valuePath ?? (executionCode ? undefined : fieldPath);
  const rule = eventEntryReason ?? dependencyReason ?? domainRule ?? worldRule ?? validationRule;
  return { code: executionCode ?? error.code, ...(rule ? { rule } : {}), ...(commandType ? { command: commandType } : {}),
    ...(path ? { path: path.slice(0, 180) } : {}), ...(expectedType ? { expected: expectedType } : {}), ...(actualType ? { actual: actualType } : {}) };
}

function isolationGroups<T>(units: readonly UpdateUnit<T>[]) {
  const group = new Map(units.map(unit => [unit, new Set([unit])]));
  const owners = new Map<string, UpdateUnit<T>>();
  const sharedWrites = new Map<string, UpdateUnit<T>>();
  function join(left: UpdateUnit<T>, right: UpdateUnit<T>) {
    const a = group.get(left)!, b = group.get(right)!;
    if (a === b) return;
    for (const unit of b) {
      a.add(unit);
      group.set(unit, a);
    }
  }
  function joinWriters(unit: UpdateUnit<T>, table: Map<string, UpdateUnit<T>>, keys: readonly string[]) {
    for (const key of keys) {
      const prior = table.get(key);
      if (prior) join(prior, unit);
      else table.set(key, unit);
    }
  }
  for (const unit of units) {
    joinWriters(unit, owners, unit.writes);
    joinWriters(unit, sharedWrites, unit.atomicKeys ?? []);
  }
  for (const unit of units) for (const ref of unit.atomicRefs ?? []) {
    const owner = owners.get(ref);
    if (owner) join(owner, unit);
  }

  const groups = [...new Set(units.map(unit => group.get(unit)!))];
  type Group = typeof groups[number];
  const dependencies = new Map(groups.map(members => [members, new Set<Group>()]));
  for (const unit of units) for (const ref of unit.refs) {
    const prior = owners.get(ref);
    if (prior && group.get(prior) !== group.get(unit)) dependencies.get(group.get(unit)!)!.add(group.get(prior)!);
  }

  // Condense strongly connected references before testing any prefix. A cycle in
  // this graph means "verify together"; the domain still decides whether it is legal.
  const reverse = new Map(groups.map(members => [members, new Set<Group>()]));
  for (const [members, prerequisites] of dependencies)
    for (const prior of prerequisites) reverse.get(prior)!.add(members);
  const finished: Group[] = [], seen = new Set<Group>();
  function visit(members: Group) {
    if (seen.has(members)) return;
    seen.add(members);
    for (const prior of dependencies.get(members)!) visit(prior);
    finished.push(members);
  }
  groups.forEach(visit);
  seen.clear();
  const cyclic = new Map<Group, Group>();
  function collect(members: Group, component: Group) {
    if (seen.has(members)) return;
    seen.add(members);
    cyclic.set(members, component);
    for (const unit of members) component.add(unit);
    for (const next of reverse.get(members)!) collect(next, component);
  }
  for (const members of [...finished].reverse()) if (!seen.has(members)) collect(members, new Set());

  // Prerequisites first for trials, original text/World order for execution.
  const ordered = [...new Set(finished.map(members => cyclic.get(members)!))];
  const condensed = new Map(ordered.map(members => [members, new Set<Group>()]));
  for (const [members, prerequisites] of dependencies) {
    const component = cyclic.get(members)!;
    for (const prior of prerequisites) {
      const prerequisite = cyclic.get(prior)!;
      if (component !== prerequisite) condensed.get(component)!.add(prerequisite);
    }
    for (const unit of members) group.set(unit, component);
  }
  // Scene counterparts may be satisfied by other legal writes or by the base.
  // Use these hints for trial order. Only entity dependencies propagate rejection.
  const byIndex = new Map(units.map(unit => [unit.position.commandIndex, unit]));
  const earlier = new Map(ordered.map(members => [members, new Set<Group>()]));
  for (const unit of units) for (const index of unit.verifyAfter ?? []) {
    const prior = byIndex.get(index);
    if (prior && group.get(prior) !== group.get(unit)) earlier.get(group.get(unit)!)!.add(group.get(prior)!);
  }
  seen.clear();
  const topological: Group[] = [];
  function order(members: Group) {
    if (seen.has(members)) return;
    seen.add(members);
    for (const prior of condensed.get(members)!) order(prior);
    for (const prior of earlier.get(members)!) order(prior);
    topological.push(members);
  }
  ordered.forEach(order);
  return { group, dependencies: condensed, ordered: topological };
}

function reason(error: AiError): SkippedUpdate['reason'] {
  const detail = String(error.details?.worldRule ?? error.details?.domainRule ?? '');
  if (detail === 'system_task_deadline') return 'system_task_deadline';
  if (detail === 'entity_dependency') return 'dependency';
  if (error.code === 'variable_text_syntax') return 'syntax';
  if (/time|clock/u.test(detail) || error.code === 'time_data' || error.code === 'time_preflight') return 'time';
  if (/permission|ownership/u.test(detail) || error.code === 'permission') return 'permission';
  if (detail === 'npc_creation_order' || /reference|missing/u.test(detail)) return 'reference';
  if (/duplicate|conflict/u.test(detail) || error.code === 'candidate_conflict') return 'conflict';
  if (/schema|structure/u.test(detail) || error.code === 'schema_fields') return 'schema';
  return 'constraint';
}

function isCandidateFailure(error: unknown): error is AiError {
  return error instanceof AiError && error.details?.domainRule !== 'revision_conflict' &&
    error.details?.fieldPath !== 'text.revision_conflict' && error.details?.worldRule !== 'request_basis' &&
    ['schema_fields','invalid_output','time_data','time_preflight','data_integrity','amount_balance','permission',
      'candidate_conflict','event_entry','money_unit','variable_text_syntax'].includes(error.code);
}

/** Each attempt is against the original snapshot and uses the same strict batch verifier. */
export async function isolateUpdates<T, R>(units: readonly UpdateUnit<T>[],
  verify: (selected: readonly UpdateUnit<T>[]) => R | Promise<R>) {
  const { group: byUnit, dependencies, ordered } = isolationGroups(units);
  const skipped: SkippedUpdate[] = [];
  const active = new Set(units);
  function remove(group: Set<UpdateUnit<T>>, primary: UpdateUnit<T>, why: SkippedUpdate['reason'], error?: AiError, dependency?: number) {
    const field = settlementField([error?.details?.valuePath, error?.details?.fieldPath]);
    const cause = dependency ?? primary.position.commandIndex;
    for (const unit of group) if (active.delete(unit)) {
      const detail = unit.invalid ? unit.position.detail : { ...unit.position.detail,
        ...(unit === primary && error ? failureDetail(error) : {}),
        ...(unit.position.commandIndex === cause ? {} : { dependsOn: cause }) };
      skipped.push({ ...unit.position, ...(unit === primary && field ? { field } : {}), reason: unit.invalid ?? (unit === primary ? why : 'dependency'),
        ...(detail && Object.keys(detail).length ? { detail } : {}) });
    }
    for (const dependent of ordered) {
      if (dependencies.get(dependent)?.has(group) && [...dependent].some(unit => active.has(unit)))
        remove(dependent, [...dependent][0], 'dependency', undefined, cause);
    }
  }
  for (const group of ordered) {
    const invalid = [...group].find(unit => active.has(unit) && unit.invalid);
    if (invalid) remove(group, invalid, invalid.invalid!);
  }
  const finish = (result: R) => ({ result, skipped: skipped.sort((a, b) => a.commandIndex - b.commandIndex) });
  while (true) {
    const selected = units.filter(unit => active.has(unit));
    try { return finish(await verify(selected)); }
    catch (error) {
      if (!isCandidateFailure(error) || selected.length === 0) throw error;
      const index = error.details?.commandIndex;
      const primary = typeof index === 'number' ? selected[index] : undefined;
      if (primary) {
        const group = byUnit.get(primary)!;
        remove(group, primary, reason(error), error);
        continue;
      }
      // Unattributed constraints may be temporary. Retry pending groups after
      // a successful addition before deciding what cannot be part of the verified result.
      const accepted = new Set<UpdateUnit<T>>();
      const failures = new Map<Set<UpdateUnit<T>>, { error: AiError; primary?: UpdateUnit<T> }>();
      let result = await verify([]);
      let progress: boolean;
      do {
        progress = false;
        for (const group of ordered) {
          if (![...group].some(unit => active.has(unit) && !accepted.has(unit))) continue;
          if ([...dependencies.get(group)!].some(prior => ![...prior].every(unit => accepted.has(unit)))) continue;
          const attempted = units.filter(unit => accepted.has(unit) || group.has(unit));
          try {
            result = await verify(attempted);
            for (const unit of group) accepted.add(unit);
            progress = true;
          } catch (failure) {
            if (!isCandidateFailure(failure)) throw failure;
            const index = failure.details?.commandIndex;
            const primary = typeof index === 'number' ? attempted[index] : undefined;
            failures.set(group, { error: failure, primary });
          }
        }
      } while (progress);
      for (const group of ordered) {
        const first = [...group].find(unit => active.has(unit) && !accepted.has(unit));
        if (!first) continue;
        const failure = failures.get(group);
        const primary = failure?.primary && group.has(failure.primary) ? failure.primary : first;
        // An unattributed batch error is useful, but cannot identify a field on one command.
        const evidence = failure && (failure.primary === primary || !failure.primary)
          ? failure.primary ? failure.error : new AiError(failure.error.code, undefined, {
            worldRule: failure.error.details?.worldRule, domainRule: failure.error.details?.domainRule,
          }) : undefined;
        remove(group, primary, failure ? reason(failure.error) : 'dependency', evidence);
      }
      return finish(result);
    }
  }
}
