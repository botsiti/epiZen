import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import {
  appendCaptureToNote,
  collectVaultTags,
  findMentionTargets,
  formatCaptureEntry,
  formatOffsetIso,
} from './capture';
import { parseCapturesSection } from './dailyActivity';

const STARTER_DAY = `---
period: day
date: 2026-12-17
done:
sleep:
focus:
energy:
mood:
---

> [!tldr]+ Summary of the day
>

### Tasks

**Gratitude practice:**

### stream of consc
`;

const TS = Date.parse('2026-12-17T17:25:08-05:00');

describe('capture Markdown formatting and insertion', () => {
  it('formats offset-aware ISO timestamps and round-trips through parseCapturesSection', () => {
    const formatted = formatOffsetIso(TS, 'America/New_York');
    expect(formatted).toEqual({
      iso: '2026-12-17T17:25:08-05:00',
      dayIso: '2026-12-17',
      clock: '17:25',
    });

    const result = appendCaptureToNote(STARTER_DAY, {
      url: 'https://example.org/maps',
      urlTitle: 'Urban sound maps',
      tags: ['research'],
      capturedAt: TS,
      timeZone: 'America/New_York',
      blockId: 'cap-43c5a921abcd',
    });

    expect(result.text).toContain('### Captures\n\n- 17:25 [Urban sound maps](https://example.org/maps) #research [captured:: 2026-12-17T17:25:08-05:00] ^cap-43c5a921abcd\n\n### stream of consc\n');
    // Unrelated lines remain byte-identical
    expect(result.text.startsWith('---\nperiod: day\ndate: 2026-12-17\n')).toBe(true);
    expect(result.text).toContain('**Gratitude practice:**');

    // Round-trip via dailyActivity parser
    const parsed = parseCapturesSection(result.text, 'Calendar/2026-12-17.md', [], 'America/New_York');
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toMatchObject({
      title: 'Urban sound maps',
      subtitle: 'example.org',
      url: 'https://example.org/maps',
      clock: '17:25',
      tags: ['research'],
      blockId: 'cap-43c5a921abcd',
    });
  });

  it('appends to an existing ### Captures section preserving BOM, CRLF, Unicode, and unrelated text', () => {
    const crlfNote = '\uFEFF---\r\ndate: 2026-12-17\r\n---\r\n\r\n### Captures\r\n\r\n- 09:00 First note — café [captured:: 2026-12-17T09:00:00-05:00] ^cap-first\r\n\r\n### stream of consc\r\nKeep this untouched.\r\n';
    const next = appendCaptureToNote(crlfNote, {
      text: 'Ask @Alex about the recording',
      mentions: [{ handle: 'Alex', path: 'People/Alex.md' }],
      capturedAt: Date.parse('2026-12-17T17:31:04-05:00'),
      timeZone: 'America/New_York',
      blockId: 'cap-second',
    });

    expect(next.text.startsWith('\uFEFF')).toBe(true);
    expect(next.text.includes('\r\n')).toBe(true);
    expect(next.text.replace(/\r\n/g, '').includes('\n')).toBe(false);
    expect(next.text).toContain('- 09:00 First note — café [captured:: 2026-12-17T09:00:00-05:00] ^cap-first\r\n- 17:31 Ask [[People/Alex|@Alex]] about the recording [captured:: 2026-12-17T17:31:04-05:00] ^cap-second\r\n\r\n### stream of consc\r\nKeep this untouched.\r\n');
  });

  it('inserts ### Captures at safe end when no stream heading exists and leaves unresolved @mentions plain', () => {
    const plain = '# Project Alpha\n\nExisting notes.\n';
    const next = appendCaptureToNote(plain, {
      text: 'Ping @ghost and @Alex',
      mentions: [{ handle: 'Alex', path: 'People/Alex.md' }],
      capturedAt: TS,
      timeZone: 'UTC',
      blockId: 'cap-proj1',
    });
    expect(next.text).toContain('Existing notes.\n\n### Captures\n\n- 22:25 Ping @ghost and [[People/Alex|@Alex]] [captured:: 2026-12-17T22:25:08+00:00] ^cap-proj1\n');
  });

  it('neutralizes injected Markdown tasks, callouts, fences, HTML, and unrequested wikilinks', () => {
    const formatted = formatCaptureEntry({
      text: '- [ ] Fake task [[Secret]] <script>alert(1)</script>\n> [!tldr] Fake callout\n```js\nboom\n```',
      capturedAt: TS,
      timeZone: 'UTC',
      blockId: 'cap-safe1',
    });
    expect(formatted.entry).not.toMatch(/^- \d\d:\d\d - \[ \]/);
    expect(formatted.entry).not.toContain('[[Secret]]');
    expect(formatted.entry).not.toContain('<script>');
    expect(formatted.entry).not.toContain('> [!tldr]');
    expect(formatted.entry).not.toContain('```js');
  });

  it('rejects duplicate Captures headings, unclosed fences, mixed EOL, duplicate block IDs, and unsafe URLs', () => {
    const dupHeadings = '### Captures\n- one\n### Captures\n- two\n';
    expect(() => appendCaptureToNote(dupHeadings, { text: 'hi', capturedAt: TS })).toThrow(/more than one Captures/i);

    const openFence = '```ts\nconst x = 1;\n';
    expect(() => appendCaptureToNote(openFence, { text: 'hi', capturedAt: TS })).toThrow(/unclosed code fence/i);

    const mixedEol = 'line1\r\nline2\n';
    expect(() => appendCaptureToNote(mixedEol, { text: 'hi', capturedAt: TS })).toThrow(/mixed line endings/i);

    const existing = '### Captures\n\n- 17:25 Hi [captured:: 2026-12-17T17:25:08-05:00] ^cap-dup\n';
    expect(() => appendCaptureToNote(existing, { text: 'Hi', capturedAt: TS, blockId: 'cap-dup' })).toThrow(/already exists/i);

    expect(() => formatCaptureEntry({ url: 'https://user:pass@example.org', capturedAt: TS })).toThrow(/http or https/i);
    expect(() => formatCaptureEntry({ url: 'file:///etc/passwd', capturedAt: TS })).toThrow(/http or https/i);
  });

  it('collects vault tags and finds non-excluded mention targets', () => {
    const texts = new Map([
      ['Notes/A.md', '---\ntags: [ignored]\n---\nHello #research and #audio'],
      ['Notes/B.md', 'More #research'],
      ['Private/C.md', 'Secret #hidden'],
    ]);
    expect(collectVaultTags(texts, (p) => p.startsWith('Private/'))).toEqual(['research', 'audio']);

    const files: VaultFile[] = [
      { path: 'People/Alex.md', kind: 'note' },
      { path: 'People/Alicia.md', kind: 'note' },
      { path: 'Private/Alexander.md', kind: 'note' },
      { path: 'Assets/photo.png', kind: 'image' },
    ];
    expect(findMentionTargets(files, 'al', (p) => p.startsWith('Private/')).map((m) => m.path)).toEqual([
      'People/Alex.md',
      'People/Alicia.md',
    ]);
  });
});

describe('multi-file attachment captures', () => {
  it('formats multi-file PDF and image batches and round-trips through parseCapturesSection', () => {
    const files: VaultFile[] = [
      { path: 'Calendar/2026/days/_attachments/2026-12-17-1725-notes.pdf', kind: 'attachment' },
      { path: 'Calendar/2026/days/_attachments/2026-12-17-1725-sketch.png', kind: 'image' },
    ];
    const next = appendCaptureToNote(
      STARTER_DAY,
      {
        text: 'Field recordings and sketch',
        attachments: [
          { vaultPath: files[0]!.path, label: 'notes.pdf' },
          { vaultPath: files[1]!.path, label: 'sketch.png' },
        ],
        capturedAt: TS,
        timeZone: 'America/New_York',
        blockId: 'cap-batch1',
      },
      { fromPath: 'Calendar/2026/days/2026-12-17.md', fileDefaults: { linkFormat: 'shortest', wikilinks: true } },
    );
    expect(next.text).toContain('[[Calendar/2026/days/_attachments/2026-12-17-1725-notes.pdf|notes.pdf]] · [[Calendar/2026/days/_attachments/2026-12-17-1725-sketch.png|sketch.png]]');
    expect(next.text).toContain('\n  Field recordings and sketch\n');

    const parsed = parseCapturesSection(next.text, 'Calendar/2026/days/2026-12-17.md', files, 'America/New_York');
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]!.title).toBe('notes.pdf + 1 more');
    expect(parsed.items[0]!.attachments).toHaveLength(2);
    expect(parsed.items[0]!.caption).toBe('Field recordings and sketch');
  });
});

it('suggests highlighted words that are tags without suggesting their CSS colors', () => {
  const texts = new Map([
    ['Notes/A.md', '<span style="background: #ADCCFFA6">Tags:</span> #music'],
    ['Notes/B.md', '<mark style="color: #abcdef">#cafe</mark> #music `#code`'],
  ]);
  expect(collectVaultTags(texts)).toEqual(['music', 'cafe']);
});
