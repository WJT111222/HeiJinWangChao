import { version as gameVersion } from '../../package.json';
import { createSearch, type SearchOptions } from './search';
import { catalogFormat, type Capability, type Catalog, type Shard } from './types';

async function loadAsset(file: string) {
  const response = await fetch(import.meta.env.BASE_URL + 'assistant-knowledge/' + file, { cache: 'no-cache' });
  if (!response.ok) throw new Error(String(response.status));
  const asset = await response.json();
  if (asset.version !== gameVersion) throw new Error('Knowledge belongs to another game version');
  return asset;
}

type AssetLoader = (file: string) => Promise<unknown>;

function openCatalog(index: Catalog, load: AssetLoader) {
  if (index.format !== catalogFormat || !index.buildId || index.buildId !== import.meta.env.VITE_ASSISTANT_BUILD ||
    !index.revision || !index.version || !index.shards ||
    !Array.isArray(index.capabilities) || index.capabilities.some(item => !item?.id)) throw new Error('Unsupported assistant catalog');
  const search = createSearch(index.entries);
  const cache = new Map<string, Promise<unknown>>();
  const version = { version: index.version, buildId: index.buildId, revision: index.revision };
  return {
    ...version,
    search,
    discover(domain?: string, kind?: Capability['kind']) {
      return index.capabilities.filter(item => (!domain || item.domain === domain) && (!kind || item.kind === kind));
    },
    async read(id: string) {
      const entry = index.entries.find(row => row.id === id);
      if (!entry) return;
      const hash = index.shards[entry.domain];
      if (!/^[a-f0-9]{24}$/.test(hash)) return;
      let pending = cache.get(hash);
      if (!pending) {
        pending = Promise.resolve().then(() => load(hash + '.json'));
        cache.set(hash, pending);
      }
      try {
        const shard = await pending as Shard;
        if (shard.version === index.version && shard.buildId === index.buildId &&
          shard.digest === hash && shard.domain === entry.domain) {
          const detail = shard.knowledge.find(row => row.id === id && row.domain === entry.domain);
          if (detail) return { ...version, detail };
        }
      } catch {
        // Missing files and offline reads are local to this lookup. A later user request can retry.
      }
      if (cache.get(hash) === pending) cache.delete(hash);
    },
  };
}

/** Open once per assistant session. A refresh swaps the whole snapshot, including pending reads. */
export function createLibrary(load: AssetLoader = loadAsset) {
  type Snapshot = ReturnType<typeof openCatalog>;
  let current: Promise<Snapshot | undefined> | undefined;

  function open() {
    if (current) return current;
    const pending = Promise.resolve().then(() => load('catalog.json'))
      .then(data => openCatalog(data as Catalog, load))
      .catch(() => {
        if (current === pending) current = undefined;
        return undefined;
      });
    current = pending;
    return pending;
  }

  return {
    refresh() {
      current = undefined;
      const promise = open();
      return promise.then(snapshot => current === promise ? snapshot?.revision : undefined);
    },
    async search(query: string, options?: SearchOptions) {
      const promise = open();
      const snapshot = await promise;
      if (!snapshot || current !== promise) return;
      try {
        return { version: snapshot.version, buildId: snapshot.buildId, revision: snapshot.revision, hits: snapshot.search(query, options) };
      } catch {
        return undefined;
      }
    },
    async read(id: string, revision?: string) {
      const promise = open();
      const snapshot = await promise;
      if (!snapshot || current !== promise || (revision && snapshot.revision !== revision)) return;
      const result = await snapshot.read(id);
      return current === promise ? result : undefined;
    },
    async discover(domain?: string, kind?: Capability['kind']) {
      const promise = open();
      const snapshot = await promise;
      return current === promise ? snapshot?.discover(domain, kind) : undefined;
    },
  };
}
