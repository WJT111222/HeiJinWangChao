// Vite SSR/build only. The browser client imports neither the schemas nor the module graph.
import { version } from '../../package.json';
import { schemaKnowledge } from './schema';
import { definitionKnowledge } from './definitions';
import { registerKnowledge } from './registry';
import type { Contribution } from './types';

const modules = import.meta.glob<Contribution>(['../**/assistantKnowledge.ts', '!../tests/**'], {
  eager: true, import: 'default',
});

export const official = {
  version,
  ...registerKnowledge([{ knowledge: schemaKnowledge }, { knowledge: definitionKnowledge }, ...Object.values(modules)]),
};
