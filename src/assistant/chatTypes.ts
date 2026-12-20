import type { Usage } from '../services/ai/protocols';

export type SourceLayer = 'save' | 'history' | 'memory' | 'diary' | 'candidate' | 'diagnostic' | 'request'
  | 'operation' | 'worldbook' | 'settings' | 'conversation';

export interface Evidence {
  layer?: SourceLayer;
  operation?: import('./actions').Operation;
  readAt?: string;
  owner?: { saveId: string; instance?: string; createdAt: string; turn: number; revision: number; draftRevision?: number };
  kind: 'official' | 'live' | 'missing';
  title: string;
  knowledgeId?: string;
  excerpt: string;
  references: readonly string[];
  version?: string;
  revision?: string;
  buildId?: string;
  historical?: boolean;
}

export interface Receipt {
  ref: string;
  tool: string;
  evidence: Evidence;
}

export interface Turn {
  id: string;
  question: string;
  answer: string;
  status: 'running' | 'done' | 'stopped' | 'failed';
  receipts: Receipt[];
  requests: number;
  usage?: Usage;
  model?: string;
  error?: string;
  replaces?: string;
}

export interface Thread {
  id: string;
  title: string;
  updatedAt: number;
  turns: Turn[];
}
