import { describe, expect, it } from 'vitest';
import { buildClientSnippet, CLIENT_IDS } from './clientSnippets';

describe('buildClientSnippet', () => {
  it('generates valid, generic copy-ready snippets for all 5 desktop clients in default and compact profiles', () => {
    for (const client of CLIENT_IDS) {
      const def = buildClientSnippet(client, 'default');
      const compact = buildClientSnippet(client, 'compact');
      expect(def.code.length).toBeGreaterThan(20);
      expect(compact.code).toContain('--profile');
      expect(compact.code).toContain('compact');
      expect(def.code).not.toContain('--profile');

      if (def.format === 'json') {
        const parsedDef = JSON.parse(def.code) as { mcpServers: { epizen: { args: string[] } } };
        const parsedCompact = JSON.parse(compact.code) as { mcpServers: { epizen: { args: string[] } } };
        expect(parsedDef.mcpServers.epizen.args).toHaveLength(2);
        expect(parsedCompact.mcpServers.epizen.args).toContain('--profile');
        expect(parsedCompact.mcpServers.epizen.args).toContain('compact');
      }

      // Generic output: never leaks personal paths, tokens, or hardware references
      for (const code of [def.code, compact.code]) {
        expect(code).not.toMatch(/\/Users\/|token|secret|stream\s*deck/i);
      }
    }
  });
});
