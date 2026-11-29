// Only the offline sampler uses these alternative encodings.
import assert from 'node:assert/strict';

const selectionDefaults = {
  referenced: false, organizationDuty: false, taskIds: [], eventIds: [],
  rawCount: 0, selectedRawCount: 0, summaryCount: 0, omittedCoveredRawCount: 0,
};

function sparseSelection(selection) {
  const entries = Object.entries(selection).map(([id, original]) => {
    const retained = Object.fromEntries(Object.entries(original).filter(([key, value]) =>
      !Object.hasOwn(selectionDefaults, key) || JSON.stringify(value) !== JSON.stringify(selectionDefaults[key])));
    assert.deepEqual({ ...selectionDefaults, ...retained }, original);
    return [id, retained];
  });
  return { defaults: selectionDefaults, byId: Object.fromEntries(entries) };
}

// Preserve ordered membership and any field that differs from the projected person.
function importanceReferences(context) {
  const defaults = { playerPreference: 'automatic', profilePending: false, canRestoreProfile: false };
  const records = context.NPC_IMPORTANCE.map(original => {
    const person = context.SAVE_STATE.npc[original.npcId];
    const derived = {
      ...defaults,
      npcId: original.npcId, identityKey: person.identityKey, kind: person.kind,
      playerPreference: person.importancePreference ?? defaults.playerPreference,
      profilePending: Boolean(person.profilePending),
    };
    const overrides = Object.fromEntries(Object.entries(original).filter(([key, value]) => derived[key] !== value));
    assert.deepEqual({ ...derived, ...overrides }, original);
    return Object.keys(overrides).length ? { npcId: original.npcId, ...overrides } : original.npcId;
  });
  return { source: 'SAVE_STATE.npc', defaults, records };
}

export function adventureBreakdown(messages, context, { inspectBudget, contextMessage, contextStatistics, characterCount }) {
  const inspection = inspectBudget(messages);
  assert.equal(inspection.reconciliation.characters, 0);
  assert.equal(inspection.reconciliation.bytes, 0);
  assert.deepEqual(inspection.parseWarnings, []);

  const index = messages.findIndex(message => message.content.startsWith('<GAME_CONTEXT>'));
  assert.equal(contextMessage(context), messages[index].content);
  const original = contextStatistics(messages);

  function componentSizes(object) {
    // Use the same escaping as the composer. Exclude the key and delimiters of the wrapping object.
    const sizes = Object.entries(object).map(([key, value]) => {
      const serialized = contextMessage({ value }).slice('<GAME_CONTEXT>\n{"value":'.length, -'}\n</GAME_CONTEXT>'.length);
      return [key, characterCount(serialized)];
    });
    return Object.fromEntries(sizes.sort((a, b) => b[1] - a[1]));
  }

  function potential(mutate) {
    const copy = globalThis.structuredClone(context);
    mutate(copy);
    const alternative = messages.with(index, { ...messages[index], content: contextMessage(copy) });
    const next = contextStatistics(alternative);
    return { characters: original.characters - next.characters, estimatedTokens: original.estimatedTokens - next.estimatedTokens };
  }

  const people = Object.values(context.NPC_CONTEXT.selection);
  const archive = context.SAVE_STATE.timeline;
  const terminal = Object.values(context.SAVE_STATE.events).filter(event => ['resolved', 'cancelled'].includes(event.status));
  return {
    categories: Object.fromEntries(inspection.categories.filter(row => row.characters).map(row => [row.id, row.characters])),
    components: componentSizes(context),
    saveComponents: componentSizes(context.SAVE_STATE),
    repeatedRepresentationChars: inspection.repeatedRepresentation.characters,
    largestDuplicateGroups: inspection.duplicates.toSorted((a, b) => b.extraCharacters - a.extraCharacters).slice(0, 4)
      .map(row => ({
        identity: row.identity, first: row.locations[0], second: row.locations[1],
        count: row.occurrences, exact: row.exactContent, extraCharacters: row.extraCharacters,
      })),
    projection: {
      expandedPeople: people.filter(p => p.expanded).length, compactPeople: people.filter(p => !p.expanded).length,
      fullHistory: archive.filter(entry => 'summary' in entry).length, indexHistory: archive.filter(entry => !('summary' in entry)).length,
      terminalEvents: terminal.length, terminalFull: terminal.filter(event => 'backgroundText' in event).length,
      longMemories: context.SAVE_STATE.memories.long.length, recent: inspection.counts.recent,
      organizationDuty: people.filter(p => p.organizationDuty).length,
      recalledTurns: context.MEMORY_CONTEXT.recalledTurns.map(turn => turn.turnId),
    },
    hypothetical: {
      sparseSelection: potential(copy => { copy.NPC_CONTEXT.selection = sparseSelection(copy.NPC_CONTEXT.selection); }),
      ...(context.NPC_IMPORTANCE ? { importanceReferences: potential(copy => { copy.NPC_IMPORTANCE = importanceReferences(copy); }) } : {}),
    },
  };
}
