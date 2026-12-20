/** Public definitions only. No player state, callbacks or executable tools. */
export interface Knowledge {
  id: string;
  domain: string;
  title: string;
  aliases?: readonly string[];
  summary: string;
  sources: readonly string[];
  conditions?: readonly string[];
  related?: readonly string[];
  historical?: boolean;
}

export interface Capability {
  id: string;
  domain: string;
  kind: 'read' | 'action';
  description: string;
  sources: readonly string[];
  conditions?: readonly string[];
  related?: readonly string[];
}

export interface Contribution {
  knowledge?: readonly Knowledge[];
  capabilities?: readonly Capability[];
}

export type Entry = Pick<Knowledge, 'id' | 'domain' | 'title' | 'aliases' | 'historical'>;

export const catalogFormat = 2;

export interface Catalog {
  format: number;
  version: string;
  buildId: string;
  revision: string;
  shards: Record<string, string>;
  entries: Entry[];
  capabilities: Capability[];
}

export interface Shard {
  version: string;
  buildId: string;
  domain: string;
  digest: string;
  knowledge: Knowledge[];
}
