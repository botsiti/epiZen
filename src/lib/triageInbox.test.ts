import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { linkResolver } from './links';
import { extractNoteRelationships } from './relationships';
import {
  attachLinkToCapture,
  buildEvergreenNoteFromCapture,
  collectTriageItems,
  createTriageInboxIndex,
  isCaptureProcessed,
  markCaptureTriageField,
  markNoteTriageField,
  undoCaptureTriageField,
  undoNoteTriageField,
  type TriageCaptureItem,
} from './triageInbox';

const note = (path: string, modified = 1_700_000_000_000): VaultFile => ({ path, kind: 'note', modified });

describe('triageInbox projection', () => {
  it('aggregates unprocessed daily captures within 30 days and excludes older or triaged/dismissed captures', () => {
    const files: VaultFile[] = [
      note('Daily/2026-12-20.md'),
      note('Daily/2026-11-21.md'), // exactly 30th day inclusive (Nov 21 .. Dec 20)
      note('Daily/2026-11-20.md'), // 31 days ago -> outside 30-day window
    ];
    const periodicNotes = new Map<string, string>([
      ['day:2026-12-20', 'Daily/2026-12-20.md'],
      ['day:2026-11-21', 'Daily/2026-11-21.md'],
      ['day:2026-11-20', 'Daily/2026-11-20.md'],
    ]);
    const texts = new Map<string, string>([
      [
        'Daily/2026-12-20.md',
        [
          '---',
          'date: 2026-12-20',
          '---',
          '### Captures',
          '- 09:15 Compounding clarity beats raw note volume #systems [captured:: 2026-12-20T09:15:00Z] ^cap-aaa111222333',
          '- 10:00 Already sorted idea [triaged:: true] [captured:: 2026-12-20T10:00:00Z] ^cap-bbb111222333',
          '- 11:00 Dismissed link [dismissed:: true] [captured:: 2026-12-20T11:00:00Z] ^cap-ccc111222333',
        ].join('\n'),
      ],
      [
        'Daily/2026-11-21.md',
        ['### Captures', '- 08:00 Boundary day capture [captured:: 2026-11-21T08:00:00Z] ^cap-ddd111222333'].join('\n'),
      ],
      [
        'Daily/2026-11-20.md',
        ['### Captures', '- 08:00 Stale capture outside window [captured:: 2026-11-20T08:00:00Z] ^cap-eee111222333'].join('\n'),
      ],
    ]);

    const items = collectTriageItems({
      files,
      texts,
      periodicNotes,
      todayIso: '2026-12-20',
      zone: 'UTC',
    });

    expect(items).toHaveLength(2);
    expect(items.every((item) => item.kind === 'capture')).toBe(true);
    expect(items[0]?.title).toBe('Compounding clarity beats raw note volume');
    expect((items[0] as TriageCaptureItem).dayIso).toBe('2026-12-20');
    expect(items[1]?.title).toBe('Boundary day capture');
  });

  it('aggregates inbox and clipped notes lacking _organized: true and ignores organized/dismissed/ordinary notes', () => {
    const files: VaultFile[] = [
      note('Inbox/Rough clip.md', 1_760_000_000_000),
      note('Inbox/Done note.md', 1_760_000_000_000),
      note('Inbox/Dismissed note.md', 1_760_000_000_000),
      note('Notes/Clipped Article.md', 1_760_000_100_000),
      note('Notes/Tagged Triage.md', 1_760_000_050_000),
      note('Notes/Regular Evergreen.md', 1_760_000_200_000),
      note('Notes/Plain No Frontmatter.md', 1_760_000_300_000),
    ];
    const texts = new Map<string, string>([
      ['Inbox/Rough clip.md', 'Unstructured thought waiting in inbox.'],
      ['Inbox/Done note.md', '---\n_organized: true\n---\nAlready processed.'],
      ['Inbox/Dismissed note.md', '---\n_dismissed: true\n---\nKept as archive.'],
      ['Notes/Clipped Article.md', '---\nclipped_at: 2026-12-19T12:00:00Z\nsource_url: https://example.org/essay\n---\nKey excerpt from the essay.'],
      ['Notes/Tagged Triage.md', '---\ntags: [triage, reading]\n---\nNeeds synthesis.'],
      ['Notes/Regular Evergreen.md', '---\nmaturity: evergreen\n---\nEvergreen note without inbox markers.'],
      ['Notes/Plain No Frontmatter.md', 'Ordinary note outside Inbox.'],
    ]);

    const items = collectTriageItems({
      files,
      texts,
      periodicNotes: new Map(),
      todayIso: '2026-12-20',
      inboxFolder: 'Inbox',
    });

    const paths = items.map((item) => item.path).sort();
    expect(paths).toEqual(['Inbox/Rough clip.md', 'Notes/Clipped Article.md', 'Notes/Tagged Triage.md']);
  });

  it('keeps cached result references stable and incrementally updates only changed paths', () => {
    const index = createTriageInboxIndex();
    const files: VaultFile[] = [note('Inbox/One.md', 100), note('Notes/Unrelated.md', 200)];
    const periodicNotes = new Map<string, string>();
    const texts = new Map<string, string>([
      ['Inbox/One.md', 'Draft note'],
      ['Notes/Unrelated.md', 'Ordinary prose'],
    ]);

    const first = index({ files, texts, periodicNotes, todayIso: '2026-12-20', zone: 'UTC' });
    const sameRef = index({ files, texts, periodicNotes, todayIso: '2026-12-20', zone: 'UTC' });
    expect(sameRef).toBe(first);

    const texts2 = new Map(texts);
    texts2.set('Notes/Unrelated.md', 'Updated ordinary prose');
    const afterUnrelated = index({ files, texts: texts2, periodicNotes, todayIso: '2026-12-20', zone: 'UTC' });
    expect(afterUnrelated).toHaveLength(1);
    expect(afterUnrelated[0]).toBe(first[0]);
  });
});

describe('triageInbox mutations & undo', () => {
  it('marks a daily capture [triaged:: true] before ^block-id and cleanly undoes byte-for-byte', () => {
    const source = [
      '### Captures',
      '- 09:30 Atomic notes gain power through typed links #pkm [captured:: 2026-12-20T09:30:00Z] ^cap-123456abcdef',
      '- 10:00 Second capture [captured:: 2026-12-20T10:00:00Z] ^cap-fedcba654321',
    ].join('\n');
    const ref = {
      line: 1,
      raw: '- 09:30 Atomic notes gain power through typed links #pkm [captured:: 2026-12-20T09:30:00Z] ^cap-123456abcdef',
      blockId: 'cap-123456abcdef',
    };

    const { text: triaged, undo } = markCaptureTriageField(source, 'Daily/2026-12-20.md', ref, 'triaged');
    expect(triaged).toContain('[triaged:: true] ^cap-123456abcdef');
    expect(isCaptureProcessed(triaged.split('\n')[1]!)).toBe(true);

    const restored = undoCaptureTriageField(triaged, undo);
    expect(restored).toBe(source);
  });

  it('refuses capture triage if the bullet changed on disk since it was read', () => {
    const source = ['### Captures', '- 09:30 Edited externally ^cap-123456abcdef'].join('\n');
    const staleRef = { line: 1, raw: '- 09:30 Original text ^cap-123456abcdef', blockId: 'cap-123456abcdef' };
    expect(() => markCaptureTriageField(source, 'Daily/2026-12-20.md', staleRef, 'triaged')).toThrow(/changed on disk/i);
  });

  it('marks a capture dismissed without deleting prose and supports undo', () => {
    const source = ['### Captures', '- 14:10 Interesting podcast quote ^cap-abc123def456'].join('\n');
    const ref = { line: 1, raw: '- 14:10 Interesting podcast quote ^cap-abc123def456', blockId: 'cap-abc123def456' };
    const { text: dismissed, undo } = markCaptureTriageField(source, 'Daily/2026-12-20.md', ref, 'dismissed');
    expect(dismissed).toContain('Interesting podcast quote');
    expect(dismissed).toContain('[dismissed:: true] ^cap-abc123def456');
    expect(undoCaptureTriageField(dismissed, undo)).toBe(source);
  });

  it('attaches a wikilink to a capture before trailing tags, [captured::], and ^block-id', () => {
    const source = [
      '### Captures',
      '- 09:30 Spaced repetition for concepts #learning [captured:: 2026-12-20T09:30:00Z] ^cap-999888777666',
    ].join('\n');
    const ref = {
      line: 1,
      raw: '- 09:30 Spaced repetition for concepts #learning [captured:: 2026-12-20T09:30:00Z] ^cap-999888777666',
      blockId: 'cap-999888777666',
    };
    const linked = attachLinkToCapture(source, ref, 'Memory Systems');
    expect(linked).toBe(
      [
        '### Captures',
        '- 09:30 Spaced repetition for concepts [[Memory Systems]] #learning [captured:: 2026-12-20T09:30:00Z] ^cap-999888777666',
      ].join('\n'),
    );
  });

  it('marks notes _organized: true with or without existing frontmatter and cleanly undoes', () => {
    const withFm = '---\ntitle: Clipped\n# preserve comment\n---\r\n\r\nBody text.';
    const withFmLf = withFm.replace(/\r\n/g, '\n');
    const res1 = markNoteTriageField(withFmLf, 'Inbox/Clipped.md', '_organized');
    expect(res1.text).toBe('---\ntitle: Clipped\n# preserve comment\n_organized: true\n---\n\nBody text.');
    expect(undoNoteTriageField(res1.text, res1.undo)).toBe(withFmLf);

    const noFm = 'Just raw prose in inbox.\nSecond line.';
    const res2 = markNoteTriageField(noFm, 'Inbox/Raw.md', '_organized');
    expect(res2.text).toBe('---\n_organized: true\n---\n\nJust raw prose in inbox.\nSecond line.');
    expect(undoNoteTriageField(res2.text, res2.undo)).toBe(noFm);

    const dismissed = markNoteTriageField(withFmLf, 'Inbox/Clipped.md', '_dismissed');
    expect(dismissed.text).toContain('_dismissed: true');
    expect(dismissed.text).toContain('Body text.');
    expect(undoNoteTriageField(dismissed.text, dismissed.undo)).toBe(withFmLf);
  });

  it('promotes a capture to an Evergreen note with maturity, from_daily, typed relationships, and collision avoidance', () => {
    const capture: Pick<TriageCaptureItem, 'dayIso' | 'title' | 'draftBody' | 'url'> = {
      dayIso: '2026-12-20',
      title: 'Small Feedback Loops',
      draftBody: 'Short loops compound learning faster than big plans.',
    };
    const existingFiles: VaultFile[] = [
      note('Notes/Small Feedback Loops.md'),
      note('Notes/Systems Thinking.md'),
      note('Notes/Compounding.md'),
    ];
    const resolve = linkResolver(existingFiles);
    const existingPaths = new Set(existingFiles.map((f) => f.path));

    const built = buildEvergreenNoteFromCapture(
      capture,
      {
        title: 'Small Feedback Loops',
        folder: 'Notes',
        maturity: 'budding',
        relationships: [
          { field: 'belongs_to', target: 'Systems Thinking' },
          { field: 'related_to', target: 'Compounding' },
        ],
      },
      existingPaths,
      resolve,
    );

    expect(built.path).toBe('Notes/Small Feedback Loops (2).md');
    expect(built.deduplicated).toBe(true);
    expect(built.text).toContain('maturity: budding');
    expect(built.text).toContain('from_daily: "[[2026-12-20]]"');
    expect(built.text).toContain('_organized: true');
    expect(built.text).toContain('# Small Feedback Loops');
    expect(built.text).toContain('Short loops compound learning faster than big plans.');

    const rels = extractNoteRelationships(built.path, built.text, resolve);
    expect(rels.map((r) => [r.field, r.rawTarget])).toEqual([
      ['from_daily', '2026-12-20'],
      ['belongs_to', 'Systems Thinking'],
      ['related_to', 'Compounding'],
    ]);
  });
});

describe('triageInbox hardening (BOM frontmatter, undo conflict check, identity-preserving cache)', () => {
  it('handles UTF-8 BOM frontmatter cleanly and refuses undo when _organized was externally edited', () => {
    const bomNote = '\uFEFF---\nrating: 85\n---\n\n# Clipped\nBody.';
    const marked = markNoteTriageField(bomNote, 'Inbox/Clipped.md', '_organized');
    expect(marked.text.startsWith('\uFEFF---\n')).toBe(true);
    expect(marked.text.match(/^\uFEFF?---$/gm)?.length).toBe(2);
    expect(marked.text).toContain('_organized: true');

    // External user edit changes `_organized: true` to `_organized: false`
    const modified = marked.text.replace('_organized: true', '_organized: false');
    expect(() => undoNoteTriageField(modified, marked.undo)).toThrow(/changed on disk/i);

    // Unmodified note undoes cleanly and preserves BOM
    const undone = undoNoteTriageField(marked.text, marked.undo);
    expect(undone).toBe(bomNote);
  });

  it('preflight markCaptureTriageField detects conflicting daily capture edits before Evergreen creation', () => {
    const originalDay = '### Captures\n- Feedback loops matter [captured:: 2026-12-20T09:00] ^cap1\n';
    const ref = { line: 1, raw: '- Feedback loops matter [captured:: 2026-12-20T09:00] ^cap1', blockId: 'cap1' };
    // Valid capture preflight passes
    expect(markCaptureTriageField(originalDay, 'Daily/2026-12-20.md', ref, 'triaged').text).toContain('[triaged:: true]');
    // Externally deleted/changed capture fails preflight before createNote would run
    const changedDay = '### Captures\n- Completely different bullet ^other\n';
    expect(() => markCaptureTriageField(changedDay, 'Daily/2026-12-20.md', ref, 'triaged')).toThrow();
  });

  it('returns the exact same result reference when unrelated notes change', () => {
    const index = createTriageInboxIndex();
    const files = [
      note('Inbox/Clip.md'),
      note('Notes/Unrelated.md'),
    ];
    const texts = new Map<string, string>([
      ['Inbox/Clip.md', '---\nclipped: true\n---\nClipped body'],
      ['Notes/Unrelated.md', 'Plain note'],
    ]);
    const resolve = linkResolver(files);
    const first = index({ files, texts, periodicNotes: new Map(), todayIso: '2026-12-20', resolve });
    expect(first).toHaveLength(1);

    const nextTexts = new Map(texts);
    nextTexts.set('Notes/Unrelated.md', 'Plain note edited');
    const second = index({ files, texts: nextTexts, periodicNotes: new Map(), todayIso: '2026-12-20', resolve });
    expect(second).toBe(first);
  });
});
