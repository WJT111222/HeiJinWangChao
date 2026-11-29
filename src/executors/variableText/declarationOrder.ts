import type { ParsedVariableCommand } from '../../parsers/variableText';
import { normalizeSourcePath } from './sourceSemantics';

/** A new NPC's adjacent descriptive assignment can follow its declaration when the
 * declaration supplies no competing value. Return source indices for IDs and diagnostics. */
export function entityDeclarationOrder(ast: readonly ParsedVariableCommand[], allowed: ReadonlySet<string>) {
  const order = ast.map((_, i) => i);
  for (let i = 1; i < ast.length; i++) {
    const creator = normalizeSourcePath(ast[i]), update = normalizeSourcePath(ast[i - 1]);
    const [root, id] = creator.path.nodes, [subject, target, field] = update.path.nodes;
    if (creator.operation !== 'set' || root.name !== 'npc' || creator.path.nodes.length !== 2 ||
        id?.kind !== 'id' || !allowed.has(id.id) || !creator.value || typeof creator.value !== 'object' || Array.isArray(creator.value)) continue;
    if (creator.source.start.line === update.source.end.line + 1 && update.operation === 'set' && subject.name === 'npc' && target?.kind === 'id' && target.id === id.id &&
        update.path.nodes.length === 3 && field?.kind === 'field' && field.name === 'healthText' &&
        typeof update.value === 'string' && !Object.hasOwn(creator.value, field.name)) {
      order[i - 1] = i;
      order[i] = i - 1;
    }
  }
  return order;
}
