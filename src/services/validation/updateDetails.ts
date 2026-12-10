import type { GameState } from '../../domain/state';
import type { UpdateDetail } from '../../domain/updateSettlement';
import { describeDomainUpdate, object, updateFields, updateTarget } from '../../domain/updateDetails';
import { DomainCommandSchema } from '../../domain/commands';
import { redactInspection, redactKnownCredentials } from '../ai/inspection';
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
const privateFields = new Set(['privateProfile', 'memories', 'longTermMemories', 'knownInformation', 'detailedBackground',
  'specialProfile', 'phoneContact', 'phoneMessages', 'memory', 'addToKnownInformation', 'knowledgeSource']);
const hiddenValue = '[内部资料已隐藏]';
const commandTypes = new Set<string>(DomainCommandSchema.options.map(option => option.shape.type.value));

export function cleanUpdateText(text: string, secrets: readonly string[] = []) {
  return cleanFeedbackText(redactKnownCredentials(text, secrets));
}

function safeDetail(detail: UpdateDetail, source: string, secrets: readonly string[]): UpdateDetail {
  if (detail.target) {
    const { id, name } = detail.target;
    if (id && (!name || cleanUpdateText(id, secrets) !== id)) {
      source = source.replaceAll(JSON.stringify(id), '"[未确认的对象]"').replaceAll(`[${id}]`, '[[未确认的对象]]');
      delete detail.target.id;
    }
    if (name) detail.target.name = cleanUpdateText(name, secrets).slice(0, 80);
  }
  const safe = cleanUpdateText(source.trim(), secrets);
  return { ...detail, ...(safe ? { source: safe.slice(0, 360) } : {}), ...(safe.length > 360 ? { shortened: true } : {}) };
}

export function worldUpdateDetails(state: GameState, input: unknown, secrets: readonly string[], path?: readonly PropertyKey[]) {
  const value = object(input);
  const type = typeof value.type === 'string' && commandTypes.has(value.type) ? value.type as import('../../domain/commands').DomainCommand['type'] : undefined;
  const detail = describeDomainUpdate(state, input, type);
  if (path) detail.path = safeWorldPath(path).slice(0, 180);
  const source = JSON.stringify(redactInspection(input, secrets), (key, value: unknown) => {
    if (privateFields.has(key)) return hiddenValue;
    if ((key === 'locationId' || key === 'parentId') && typeof value === 'string' && !Object.hasOwn(state.locations, value))
      return '[未确认的地点]';
    return value;
  });
  return safeDetail(detail, source ?? '', secrets);
}

export function textUpdateDetails(state: GameState, input: VariableStatement, nodes: readonly Nodes[number][], secrets: readonly string[]): UpdateDetail {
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
  if (target && !target.name && wholeRecord && typeof nameValue === 'string') target.name = nameValue.slice(0, 80);
  const operation = input.ast?.operation ?? /^\s*(set|add|push|delete)\s/u.exec(input.text)?.[1];
  const action = operation === 'delete' ? 'delete' : operation === 'add' ? 'adjust' : operation === 'push' ? 'append'
    : operation === 'set' ? wholeRecord ? 'set' : 'edit' : undefined;
  const fields = updateFields([...propertyFields, ...Object.keys(value)]);
  const path = nodes.map((node, index) => node.kind === 'id' ? '[id]' : node.kind === 'index' ? `[${node.index}]`
    : index === 0 ? Object.hasOwn(rootKinds, name) ? name : '字段'
      : `.${updateFields([node.name]).length || ['properties', 'vehicles', 'otherAssets', 'incomes', 'debts'].includes(node.name) ? node.name : '字段'}`).join('').slice(0, 180);
  const privateValue = propertyFields.some(field => privateFields.has(field))
    || [...privateFields].some(key => Object.hasOwn(value, key))
    || /["']?(?:privateProfile|phoneContact|phoneMessages|longTermMemories|knownInformation|specialProfile)["']?\s*:/u.test(input.text);
  const source = privateValue ? input.text.replace(/=\s*[\s\S]*$/u, () => '= ' + hiddenValue) : input.text;
  return safeDetail({ action, target, ...(fields.length ? { fields } : {}), ...(path ? { path } : {}) }, source, secrets);
}
