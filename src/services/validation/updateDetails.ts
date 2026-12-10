import type { GameState } from '../../domain/state';
import type { UpdateDetail } from '../../domain/updateSettlement';
import { describeDomainUpdate, knownUpdateField, object, updateFields, updateTarget } from '../../domain/updateDetails';
import { DomainCommandSchema, type DomainCommand } from '../../domain/commands';
import { redactKnownCredentials } from '../ai/inspection';
import { cleanFeedbackText } from '../feedback/textSafety';
import type { VariableStatement } from '../../parsers/variableText/isolation';
import { safeWorldPath } from './worldDiagnostics';

type Nodes = NonNullable<VariableStatement['ast']>['path']['nodes'];
type Kind = NonNullable<UpdateDetail['target']>['kind'];
const rootKinds: Readonly<Partial<Record<string, Kind>>> = {
  npc: 'npc', locations: 'location', organizations: 'organization', items: 'item', tasks: 'task', events: 'event',
  protagonist: 'protagonist', system: 'system', economy: 'economy', worldClock: 'scene',
  weatherText: 'scene', environmentText: 'scene', opening: 'scene',
};
const assetKinds: Readonly<Partial<Record<string, Kind>>> = {
  properties: 'asset', vehicles: 'asset', otherAssets: 'asset', incomes: 'income', debts: 'debt',
};
const containers = new Set(['npc', 'location', 'organization', 'item', 'task', 'event', 'entry', 'vehicle', 'property',
  'asset', 'income', 'debt', 'system', 'value', 'profile', 'members', 'departments', 'portfolio', 'relations']);
const commandTypes = new Set<string>(DomainCommandSchema.options.map(option => option.shape.type.value));
const hidden = '［资料已隐藏］';

export function cleanUpdateText(text: string, secrets: readonly string[] = []) {
  const decoded = (value: string) => {
    try { return decodeURIComponent(value); } catch { return value; }
  };
  const clean = cleanFeedbackText(redactKnownCredentials(text, secrets));
  // Keep the original spelling of display names. Encoded sensitive values are
  // replaced entirely instead of publishing the decoded form.
  const candidate = decoded(text).normalize('NFKC').replace(/\\u([0-9a-f]{4})/gi, (_match, code: string) =>
    String.fromCharCode(Number.parseInt(code, 16)));
  return clean !== text ? clean : cleanFeedbackText(redactKnownCredentials(candidate, secrets)) !== candidate ? hidden : clean;
}

function outline(value: unknown, depth = 0): unknown {
  if (!value || typeof value !== 'object' || depth >= 4) return hidden;
  if (Array.isArray(value)) return value.slice(0, 3).map(entry => outline(entry, depth + 1));
  return Object.fromEntries(Object.entries(value).filter(([key]) => knownUpdateField(key) || containers.has(key))
    .slice(0, 12).map(([key, entry]) => [key, outline(entry, depth + 1)]));
}

function safeDetail(detail: UpdateDetail, summary: string | undefined, secrets: readonly string[]): UpdateDetail {
  if (detail.target) {
    const { id, name } = detail.target;
    if (id && (!name || cleanUpdateText(id, secrets) !== id)) delete detail.target.id;
    if (name) detail.target.name = cleanUpdateText(name, secrets).slice(0, 80);
  }
  return { ...detail, ...(summary ? { source: summary.slice(0, 360) } : {}), ...(summary && summary.length > 360 ? { shortened: true } : {}) };
}

export function worldUpdateDetails(state: GameState, input: unknown, secrets: readonly string[], path?: readonly PropertyKey[]) {
  const value = object(input);
  const type = typeof value.type === 'string' && commandTypes.has(value.type) ? value.type as DomainCommand['type'] : undefined;
  try {
    const detail = describeDomainUpdate(state, input, type);
    if (path) detail.path = safeWorldPath(path).slice(0, 180);
    if (path && detail.target) detail.target = updateTarget(state, detail.target.kind, detail.target.id);
    return safeDetail(detail, type && !path ? type + ' ' + JSON.stringify(outline(input)) : undefined, secrets);
  } catch { return {}; }
}

function textDetails(state: GameState, input: VariableStatement, nodes: readonly Nodes[number][], secrets: readonly string[]): UpdateDetail {
  const [root, second, third] = nodes;
  const name = root && 'name' in root ? root.name : '';
  const account = name === 'economy' && second?.kind === 'field' && Object.hasOwn(assetKinds, second.name) ? assetKinds[second.name] : undefined;
  const kind = account ?? (Object.hasOwn(rootKinds, name) ? rootKinds[name] : undefined);
  const keyed = account ? third : second;
  const target = kind ? updateTarget(state, kind, keyed?.kind === 'id' ? keyed.id : undefined) : undefined;
  const propertyFields = nodes.slice(1).filter(node => node.kind === 'field').map(node => node.name);
  const value = object(input.ast?.value);
  const wholeRecord = keyed?.kind === 'id' && nodes.at(-1) === keyed;
  const nameValue = value.name ?? value.title ?? value.goal;
  if (target && !target.name && kind !== 'npc' && kind !== 'event' && wholeRecord && typeof nameValue === 'string')
    target.name = nameValue.slice(0, 80);
  const operation = input.ast?.operation ?? /^\s*(set|add|push|delete)\s/u.exec(input.text)?.[1];
  const action = operation === 'delete' ? 'delete' : operation === 'add' ? 'adjust' : operation === 'push' ? 'append'
    : operation === 'set' ? wholeRecord ? 'set' : 'edit' : undefined;
  const fields = updateFields([...propertyFields, ...Object.keys(value)]);
  const path = nodes.map((node, index) => node.kind === 'id' ? '[id]' : node.kind === 'index' ? `[${node.index}]`
    : index === 0 ? Object.hasOwn(rootKinds, name) ? name : '字段'
      : `.${knownUpdateField(node.name) || Object.hasOwn(assetKinds, node.name) ? node.name : '字段'}`).join('').slice(0, 180);
  const summary = input.ast && path && !path.includes('字段') ? `${operation} ${path}${operation === 'delete' ? '' : ' = ' + JSON.stringify(outline(input.ast.value))}` : undefined;
  return safeDetail({ action, ...(input.ast ? { target } : {}), ...(fields.length ? { fields } : {}), ...(path ? { path } : {}) }, summary, secrets);
}

export function textUpdateDetails(state: GameState, input: VariableStatement, nodes: readonly Nodes[number][], secrets: readonly string[]): UpdateDetail {
  try { return textDetails(state, input, nodes, secrets); } catch { return {}; }
}

export function safeInspectionPath(path: string | undefined) {
  return path?.replace(/[A-Za-z][A-Za-z0-9_]*/gu, key =>
    key === 'id' || knownUpdateField(key) || Object.hasOwn(rootKinds, key) || Object.hasOwn(assetKinds, key)
    || safeWorldPath([key]) === key ? key : '字段').replace(/[^A-Za-z0-9_.\[\]字段]/gu, '').slice(0, 180);
}

export const knownInspectionCommand = (command: string | undefined) => command && commandTypes.has(command) ? command : undefined;

/** Rebuild imported summaries from fixed identifiers and values redacted on every level. */
export function cleanInspectionSummary(source: string | undefined) {
  const match = /^([A-Za-z]+)(?: ([A-Za-z][A-Za-z0-9_]*(?:(?:\[(?:id|\d+)\])|(?:\.[A-Za-z][A-Za-z0-9_]*))*))?(?: =)?(?: (.+))?$/u.exec(source ?? '');
  if (!match) return;
  const [, operation, path, value] = match;
  if (!commandTypes.has(operation) && !['set', 'add', 'push', 'delete'].includes(operation)) return;
  if (path && !path.split(/\.|\[/u).filter(part => !part.endsWith(']'))
    .every(part => knownUpdateField(part) || Object.hasOwn(rootKinds, part) || Object.hasOwn(assetKinds, part))) return;
  try {
    return [operation, path, value === undefined ? undefined : (path ? '= ' : '') + JSON.stringify(outline(JSON.parse(value)))].filter(Boolean).join(' ').slice(0, 360);
  } catch { return; }
}
