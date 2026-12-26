import type { NotedError } from './notedErrors.ts';

/** What the server adds to the bug report (GET /api/report): this list and nothing else. */
export type ServerFacts = {
  program: { version: string; deployment: 'local' | 'windows' | 'docker'; os: string; node: string };
  scope: { days: number; images: number; dbBytes: number };
  backup: {
    local: { at: string; ok: boolean; lastOk: string | null } | null;
    targets: number;
    failed: number;
    lastOk: string | null;
  };
  errors: NotedError[];
};
