// Run on the shipped JSON after a build. Metrics are for developers, never game or CI gates.
import { log } from 'node:console';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { memoryUsage, version } from 'node:process';
import { gzipSync } from 'node:zlib';
import { createSearch } from '../src/assistant/search.ts';
import { questions } from '../src/tests/assistant-questions.ts';
import { playerQuestions } from '../src/tests/assistant-player-questions.ts';

const read = name => readFileSync('dist/assistant-knowledge/' + name + '.json');
const bytes = read('catalog');
const heap = () => { globalThis.gc(); return memoryUsage().heapUsed; };
const baseline = heap();
const start = performance.now();
const catalog = JSON.parse(bytes);
const search = createSearch(catalog.entries);
const coldMs = performance.now() - start;
const heapDelta = heap() - baseline;
const details = new Map();
let shardBytes = 0, largestShard = 0;
for (const hash of Object.values(catalog.shards)) {
  const data = read(hash);
  shardBytes += data.length;
  largestShard = Math.max(largestShard, data.length);
  for (const item of JSON.parse(data).knowledge) details.set(item.id, item);
}

const results = questions.map(({ query, id, source }) => {
  const hits = search(query);
  const rank = hits.findIndex(hit => hit.id === id) + 1;
  const sourced = rank > 0 && details.get(id)?.sources.some(link => link.split('#')[0] === source);
  return { query, id, rank, sourced, first: hits[0]?.id };
});
const known = results.filter(item => item.id);
const negatives = results.filter(item => !item.id);
const samples = [];
for (let round = 0; round < 10; round++) {
  for (const { query } of questions) {
    const then = performance.now();
    search(query);
    samples.push(performance.now() - then);
  }
}
samples.sort((a, b) => a - b);
const percentile = p => samples[Math.ceil(samples.length * p) - 1];
log({
  node: version, game: catalog.version, buildId: catalog.buildId, revision: catalog.revision,
  entries: catalog.entries.length, historical: catalog.entries.filter(item => item.historical).length,
  capabilities: catalog.capabilities.length, shards: Object.keys(catalog.shards).length,
  catalogBytes: bytes.length, gzipBytes: gzipSync(bytes).length, shardBytes, largestShard,
  heapDelta, coldMs, samples: samples.length, p50: percentile(0.50), p95: percentile(0.95),
  known: known.length, top1: known.filter(item => item.rank === 1).length,
  top5: known.filter(item => item.rank > 0).length, sourcedTop5: known.filter(item => item.sourced).length,
  negatives: negatives.length, empty: negatives.filter(item => !item.first).length,
  byKind: Object.fromEntries([...new Set(catalog.entries.map(item => item.id.split(':')[0]))]
    .map(kind => [kind, catalog.entries.filter(item => item.id.startsWith(kind + ':')).length])),
});
log('Review', results.filter(item => item.id ? item.rank !== 1 || !item.sourced : item.first));

const heldOut = playerQuestions.map(({ query, id, report }) => ({
  report, id, rank: search(query).findIndex(hit => hit.id === id) + 1,
}));
log('Player questions', {
  count: heldOut.length,
  top1: heldOut.filter(row => row.rank === 1).length,
  top5: heldOut.filter(row => row.rank > 0).length,
  review: heldOut.filter(row => row.rank !== 1),
});
