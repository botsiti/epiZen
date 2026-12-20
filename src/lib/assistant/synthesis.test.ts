import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../api';
import { createLinkIndex } from '../linkIndex';
import { linkResolver } from '../links';
import { createRelationshipIndex, extractNoteRelationships } from '../relationships';
import {
  appendSynthesisSection,
  buildEvergreenFromSynthesis,
  buildSynthesisContext,
  buildSynthesisPrompt,
  insertSynthesisAtCursor,
  PROPOSE_NOTE_SYNTHESIS_TOOL,
  runInlineSynthesis,
  SYNTHESIS_PRESETS,
  type SynthesisPort,
} from './synthesis';

const note = (path: string): VaultFile => ({ path, kind: 'note' });

describe('inline synthesis context assembly & token budget', () => {
  it('assembles linked neighborhood (outgoing typed, automatic inverses, backlinks) and enforces token budget truncation', () => {
    const files: VaultFile[] = [
      note('Notes/Core.md'),
      note('Notes/Parent.md'),
      note('Notes/Child.md'),
      note('Notes/Backlinker.md'),
      note('Notes/LongNeighbor.md'),
    ];
    const texts = new Map<string, string>([
      ['Notes/Core.md', '---\nbelongs_to: "[[Parent]]"\nrelated_to: "[[LongNeighbor]]"\n---\nCore thesis about feedback loops.'],
      ['Notes/Parent.md', 'Systems thinking fundamentals and leverage points.'],
      ['Notes/Child.md', '---\nbelongs_to: "[[Core]]"\n---\nConcrete example of a daily review loop.'],
      ['Notes/Backlinker.md', 'Mentions [[Core]] directly in prose body.'],
      ['Notes/LongNeighbor.md', 'Detailed essay. '.repeat(400)],
    ]);

    const resolve = linkResolver(files);
    const links = createLinkIndex()(texts, files, false, resolve);
    const relationships = createRelationshipIndex()(texts, files, resolve);

    const bundle = buildSynthesisContext({
      notePath: 'Notes/Core.md',
      noteText: texts.get('Notes/Core.md')!,
      selection: 'feedback loops',
      files,
      texts,
      links,
      relationships,
      maxTokens: 320,
    });

    expect(bundle.centerTitle).toBe('Core');
    expect(bundle.selection).toBe('feedback loops');
    expect(bundle.neighbors.map((n) => n.title)).toContain('Parent');
    expect(bundle.neighbors.map((n) => n.title)).toContain('Child');
    expect(bundle.neighbors.some((n) => n.relation.includes('outgoing'))).toBe(true);
    expect(bundle.neighbors.some((n) => n.relation.includes('inverse'))).toBe(true);
    expect(bundle.truncated).toBe(true);
    expect(bundle.estimatedTokens).toBeLessThanOrEqual(320);
  });

  it('gathers periodic daily captures and summaries on Weekly/Monthly notes within the token cap', () => {
    const files: VaultFile[] = [
      note('Weekly/2026-W51.md'),
      note('Daily/2026-12-18.md'),
      note('Daily/2026-12-19.md'),
      note('Daily/2026-11-01.md'), // outside week
    ];
    const texts = new Map<string, string>([
      ['Weekly/2026-W51.md', '# Week 51 Review\n\nReflecting on momentum.'],
      [
        'Daily/2026-12-18.md',
        '> [!tldr]\n> Deep focus morning.\n\n### Captures\n- 09:00 Write fewer, sharper notes [captured:: 2026-12-18T09:00:00Z] ^cap-111111111111',
      ],
      [
        'Daily/2026-12-19.md',
        '> [!tldr]\n> Strong review cadence.\n\n### Captures\n- 11:00 Connect daily captures to Evergreen hubs [captured:: 2026-12-19T11:00:00Z] ^cap-222222222222',
      ],
      ['Daily/2026-11-01.md', '### Captures\n- 08:00 Old November note'],
    ]);
    const periodicNotes = new Map<string, string>([
      ['day:2026-12-18', 'Daily/2026-12-18.md'],
      ['day:2026-12-19', 'Daily/2026-12-19.md'],
      ['day:2026-11-01', 'Daily/2026-11-01.md'],
    ]);
    const resolve = linkResolver(files);
    const links = createLinkIndex()(texts, files, false, resolve);
    const relationships = createRelationshipIndex()(texts, files, resolve);

    const bundle = buildSynthesisContext({
      notePath: 'Weekly/2026-W51.md',
      noteText: texts.get('Weekly/2026-W51.md')!,
      files,
      texts,
      links,
      relationships,
      periodicNotes,
      activePeriod: { period: 'week', date: new Date(2026, 11, 18) },
      zone: 'UTC',
      maxTokens: 2000,
    });

    expect(bundle.periodicSnippets.map((s) => s.dayIso)).toEqual(['2026-12-19', '2026-12-18']);
    expect(bundle.periodicSnippets[0]?.summary).toBe('Strong review cadence.');
    expect(bundle.periodicSnippets[0]?.captures[0]).toContain('Connect daily captures to Evergreen hubs');
    expect(bundle.periodicSnippets.some((s) => s.dayIso === '2026-11-01')).toBe(false);
  });

  it('builds preset and custom prompt payloads with all 4 wisdom presets available', () => {
    expect(SYNTHESIS_PRESETS.map((p) => p.id)).toEqual(['neighborhood', 'distill', 'tensions', 'evergreen']);
    const context = {
      centerPath: 'Notes/Core.md',
      centerTitle: 'Core',
      activeBody: 'Body',
      neighbors: [],
      periodicSnippets: [],
      includedSources: [],
      estimatedTokens: 10,
      maxTokens: 6000,
      truncated: false,
    };
    const prompt = buildSynthesisPrompt(context, {
      preset: 'tensions',
      customPrompt: 'Focus on decision speed vs accuracy.',
    });
    expect(prompt.instructions).toContain(PROPOSE_NOTE_SYNTHESIS_TOOL);
    expect(prompt.instructions).toContain('tensions');
    expect(prompt.instructions).toContain('Focus on decision speed vs accuracy.');
    expect(prompt.userPayload).toContain('"preset":"tensions"');
  });
});

describe('inline synthesis runner & output mutations', () => {
  const baseContext = {
    centerPath: 'Notes/Core.md',
    centerTitle: 'Core',
    activeBody: 'Short body.',
    neighbors: [],
    periodicSnippets: [],
    includedSources: [],
    estimatedTokens: 12,
    maxTokens: 6000,
    truncated: false,
  };

  it('returns a calm setup hint without faking output when AI is disabled or unconfigured', async () => {
    const port: SynthesisPort = {
      connection: vi.fn(() => Promise.resolve({ configured: false })),
      respond: vi.fn(() => Promise.resolve({})),
    };

    const disabled = await runInlineSynthesis(
      {
        context: baseContext,
        preset: 'neighborhood',
        settings: { enabled: false, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' },
      },
      port,
    );
    expect(disabled.status).toBe('unconfigured');
    expect(port.respond).not.toHaveBeenCalled();

    const notConnected = await runInlineSynthesis(
      {
        context: baseContext,
        preset: 'neighborhood',
        settings: { enabled: true, provider: 'openai', model: 'gpt-6.1-sol', effort: 'default' },
      },
      port,
    );
    expect(notConnected.status).toBe('unconfigured');
    if (notConnected.status === 'unconfigured') {
      expect(notConnected.message).toContain('Keychain');
    }
    expect(port.respond).not.toHaveBeenCalled();
  });

  it('parses structured synthesis tool output when provider is configured', async () => {
    const port: SynthesisPort = {
      connection: vi.fn(() => Promise.resolve({ configured: true })),
      respond: vi.fn(() =>
        Promise.resolve({
          output: [
            {
              type: 'function_call',
              call_id: 'call-1',
              name: PROPOSE_NOTE_SYNTHESIS_TOOL,
              arguments: JSON.stringify({
                title: 'Compounding Feedback Loops',
                summary: 'Connects daily cadence with Evergreen synthesis.',
                markdown: 'Small feedback loops compound when distilled weekly into [[Systems Thinking]].',
              }),
            },
          ],
        }),
      ),
    };

    const result = await runInlineSynthesis(
      {
        context: baseContext,
        preset: 'evergreen',
        settings: { enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium' },
      },
      port,
    );

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.output.title).toBe('Compounding Feedback Loops');
      expect(result.output.markdown).toContain('[[Systems Thinking]]');
    }
  });

  it('supports Insert at cursor, Append section, and Create Evergreen note auto-linked via related_to', () => {
    const inserted = insertSynthesisAtCursor('First paragraph.\n\nSecond paragraph.', { from: 0, to: 16 }, 'Synthesized insight.');
    expect(inserted).toBe('First paragraph.\n\nSynthesized insight.\n\nSecond paragraph.');

    const appended = appendSynthesisSection('# Daily\n\nNotes here.', 'Key Takeaways', '- First point');
    expect(appended).toBe('# Daily\n\nNotes here.\n\n## Key Takeaways\n\n- First point\n');

    const files = [note('Notes/Core.md')];
    const resolve = linkResolver(files);
    const created = buildEvergreenFromSynthesis(
      {
        title: 'Feedback Principle',
        markdown: 'Short loops improve judgment.',
        sourcePath: 'Notes/Core.md',
        folder: 'Notes',
      },
      new Set(files.map((f) => f.path)),
      resolve,
    );

    expect(created.path).toBe('Notes/Feedback Principle.md');
    expect(created.text).toContain('maturity: seedling');
    expect(created.text).toContain('_organized: true');
    const rels = extractNoteRelationships(created.path, created.text, resolve);
    expect(rels).toHaveLength(1);
    expect(rels[0]?.field).toBe('related_to');
    expect(rels[0]?.rawTarget).toBe('Core');
  });
});
