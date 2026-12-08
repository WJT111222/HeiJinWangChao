import { variableTextLimits } from '../../parsers/variableText';
import { variableStatements } from '../../parsers/variableText/isolation';
import { readJsonValue } from '../../parsers/variableText/value';
import { AiError } from '../ai/errors';
import { jsonCommandReader } from './commandJson';
import { containsWorldDelivery } from './commandEnvelope';
import { readJsonSyntax } from './embeddedJson';
import type { JsonRepairOptions } from './jsonSyntax';
import { envelopeScanner, insertEnvelopeOpen, splitTopLevelBlocks, tagMarkup } from './topLevelEnvelope';
import { missingWorldBlock, worldJsonBlock } from './worldResponse';

const commandOrder = ['thinking', '说明', '命令'] as const;
const entityOrder = ['接触者', ...commandOrder] as const;
const scanCandidate = envelopeScanner(entityOrder, { jsonStrings: ['接触者', '命令'] });
type CandidateStage = 'entities' | 'variables' | 'world';

export function invalidCandidateEnvelope(stage: CandidateStage, text: string) {
  if (stage === 'world') return missingWorldBlock(new AiError('invalid_output', undefined, { fieldPath: 'worldEnvelope.commandBlock' }), text);
  return new AiError('variable_text_syntax', undefined, { variableStep: 'envelope', fieldPath: 'text.block_structure' });
}

function completeTextCommands(commands: string, missingOpen: boolean, missingClose: boolean, repair: JsonRepairOptions) {
  const readValue = jsonCommandReader(repair) ?? readJsonValue;
  const parsed = variableStatements(`<命令>${commands}</命令>`, readValue);
  if (!parsed.ok) return false;
  if (missingOpen && parsed.value[0] && !parsed.value[0].ast) return false;
  if (!missingClose) return true;

  // The statement parser can isolate a bad row. An incomplete operand at the
  // inferred end is instead evidence that the command block cannot be recovered.
  const last = parsed.value.at(-1);
  const assignment = !last?.ast && /^\s*(?:set|add|push|delete)[\t ]+[^\r\n=]+=/iu.exec(last?.text ?? '');
  if (!assignment || !last) return true;
  const value = readValue(last.text, assignment[0].length);
  return value.ok && !last.text.slice(value.value.endOffset).trim();
}

/** Return a parser input only for a recoverable envelope. The delivered text stays available for inspection. */
export function recoverCandidateEnvelope(text: string, stage: CandidateStage, repair?: JsonRepairOptions) {
  if (stage !== 'world' && text.length > variableTextLimits.inputLength) return;
  const { scan } = scanCandidate(text);
  if (!scan) return;
  const { tags, input, treatments } = scan;
  const order = stage === 'entities' ? entityOrder : commandOrder;

  let commandMissingOpen = false;
  for (const name of order) {
    const matches = tags.filter(tag => tag.name === name);
    if (matches.length !== 1 || !matches[0].close) continue;
    const index = tags.indexOf(matches[0]);
    const previous = tags[index - 1];
    // A gap after a known closing tag is bounded on both sides. An unclosed
    // preceding block does not establish where its contents stop.
    if (previous && !previous.close) return;
    insertEnvelopeOpen(scan, index, previous?.end ?? 0);
    if (name === '命令') commandMissingOpen = true;
  }

  const preface = input.slice(0, tags[0]?.start).trim();
  if (preface) {
    if (tagMarkup.test(preface) || (stage === 'world' && containsWorldDelivery(preface))) return;
    treatments.add('untagged_preface');
  }
  const { blocks, tailUnclosed, issue } = splitTopLevelBlocks(scan, {
    order, required: ['命令'],
    disabled: stage === 'entities' ? undefined : '接触者',
    allowUnclosed: () => true,
  });
  if (issue?.rule === 'order' || issue?.rule === 'nested') throw invalidCandidateEnvelope(stage, text);
  const commands = blocks?.['命令'];
  if (!blocks || commands === undefined || !treatments.size) return;
  if (blocks['接触者']?.includes('<') || order.some(name =>
    (name === 'thinking' || name === '说明') && tagMarkup.test(blocks[name] ?? ''))) return;
  if (tailUnclosed || commandMissingOpen) {
    const probeOptions = { ...repair, onRepaired: undefined };
    const complete = stage === 'world' ? readJsonSyntax(worldJsonBlock(commands), probeOptions)
      : completeTextCommands(commands, commandMissingOpen, tailUnclosed === true, probeOptions);
    if (!complete) return;
  }

  const normalized = order.flatMap(name => blocks[name] === undefined ? [] : [`<${name}>${blocks[name]}</${name}>`]).join('\n');
  return { text: normalized, envelope: [...treatments], commandBoundaryInferred: commandMissingOpen || tailUnclosed === true };
}
