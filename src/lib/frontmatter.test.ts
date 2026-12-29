import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { clearParsedNoteCache, frontmatterHeader, formatValue, parseNote, tryParseSimpleYaml } from './frontmatter';

describe('parseNote', () => {
  it('splits Obsidian frontmatter from the body', () => {
    const note = parseNote('---\nmood: 7\ngenre:\n  - ambient\nlistened: 2025-10-15\n---\n# Day\n');
    expect(note.properties).toEqual({ mood: 7, genre: ['ambient'], listened: '2025-10-15' });
    expect(note.body).toBe('# Day\n');
    expect(note.error).toBeUndefined();
  });

  it('handles Windows line endings and empty frontmatter', () => {
    expect(parseNote('---\r\nmood: 7\r\n---\r\nbody').properties).toEqual({ mood: 7 });
    expect(parseNote('---\r\nmood: 7\r\n---\r\nbody').body).toBe('body');
    expect(parseNote('---\n---\nbody')).toEqual({ properties: {}, body: 'body' });
  });

  it('finds only whole closing fences and keeps exact offsets for mixed endings and a BOM', () => {
    for (const eol of ['\n', '\r\n']) {
      const header = ['title: Test', '---key: data', '----', '--- # not a closing fence', 'mood: 5'].join(eol);
      const prefix = '\uFEFF---' + eol + header + eol + '--- \t';
      expect(frontmatterHeader(prefix)).toEqual({ header, bodyStart: prefix.length });
      const full = prefix + eol + 'Body\n---\nEnd';
      expect(frontmatterHeader(full)).toEqual({ header, bodyStart: full.indexOf('Body') });
      expect(frontmatterHeader('---' + eol + header)).toBeUndefined();
      expect(frontmatterHeader('---' + eol + '---')).toEqual({ header: '', bodyStart: 6 + eol.length });
    }
  });

  it('leaves a note without frontmatter alone', () => {
    const text = 'Just text\n---\nnot: frontmatter\n---\n';
    expect(parseNote(text)).toEqual({ properties: {}, body: text });
  });

  it('shows the whole note when the YAML is broken, instead of hiding it', () => {
    const text = '---\nmood: [7\n---\nbody';
    const note = parseNote(text);
    expect(note.error).toBeTruthy();
    expect(note.body).toBe(text);
  });

  it('shares cached header parses across distinct note bodies without retaining or mixing bodies', () => {
    clearParsedNoteCache();
    const noteA = parseNote('---\nstatus: active\npriority: 2\n---\nBody Alpha');
    const noteB = parseNote('---\nstatus: active\npriority: 2\n---\nBody Beta');
    expect(noteA.properties).toEqual({ status: 'active', priority: 2 });
    expect(noteB.properties).toBe(noteA.properties);
    expect(noteA.body).toBe('Body Alpha');
    expect(noteB.body).toBe('Body Beta');
  });

  it('maintains 100% deep-equality parity with yaml.parse across simple and tricky YAML edge cases', () => {
    const corpus: string[] = [
      // Simple scalars & lists hitting fast path
      'title: Quiet Machinery\nrating: 80\npi: 3.1415\nneg: -42\nzero: 0\nflag: true\noff: false\nempty:\nblank: null\ntilde: ~\n',
      'Artist: Lattice & Loom\nYear: 2021\nlistened: 2026-09-15\ngenre:\n  - IDM\n  - Ambient\nfavorite tracks:\n  - Gearbox Lullaby\n',
      'tags: [design, craft, visual]\nemptyList: []\nquotedList: ["a", \'b\', "#craft"]\n',
      'createdAt: 2026-06-17T10:15:00Z\nlocal: 2026-06-15 18:05\nlabel: Hello, world\n',
      'single: \'true\'\ndouble: "123"\nwithHash: "#tag"\nyesWord: yes\nnoWord: no\nonWord: on\noffWord: off\n',
      'tags:\n- root-indent-1\n- root-indent-2\nstatus: active\n',
      '# leading comment\ntitle: Commented\n# mid comment\nrating: 95\n',
      'period: day\ndate: 2026-06-17\ndone:\nsleep:\nfocus:\nenergy:\nmood:\n',
      'decimalZero: 0.25\nnegDecimal: -0.5\nsemver: 1.2.3\npercent: 100%\n',
      // Complex YAML cases that MUST fall back cleanly to yaml.parse
      'escaped: "hello\\nworld"\nsingleEsc: \'it\'\'s fine\'\n',
      'multiline: |\n  line 1\n  line 2\n',
      'folded: >\n  hello\n  world\n',
      'continued: first line\n  second line\n',
      'nested:\n  a: 1\n  b: 2\n',
      'flowMap: { a: 1, b: 2 }\n',
      'anchor: &a foo\nalias: *a\n',
      'octal: 0o10\nhex: 0x10\nsci: 1e5\ninf: .inf\nnan: .nan\nnegZero: -0\nplus: +5\ntrailDot: 5.\n',
      'inlineComment: value # trailing comment\n',
      'colonInVal: "a: b"\nunquotedColon: a: b\n',
      'listNested:\n  - a: 1\n  - b: 2\n',
      'listEmpty:\n  -\n  - item\n',
      'trailingComma: [a, b,]\n',
      'tabbed:\n\t- a\n',
      'null: value\n',
      'url: https://example.com/a:b\n',
    ];

    // Verify fast path actually handles the first 9 realistic cases.
    for (let i = 0; i < 9; i += 1) {
      expect(tryParseSimpleYaml(corpus[i]!)).toBeDefined();
    }

    // Verify 100% parity with yaml.parse across EVERY case in the corpus!
    for (const header of corpus) {
      clearParsedNoteCache();
      const note = parseNote(`---\n${header}---\nBody\n`);
      let expectedData: unknown;
      let expectedError = false;
      try {
        expectedData = parseYaml(header);
      } catch {
        expectedError = true;
      }
      if (expectedError) {
        expect(note.error).toBeTruthy();
        expect(note.body).toBe(`---\n${header}---\nBody\n`);
      } else if (expectedData === null || expectedData === undefined) {
        expect(note.error).toBeUndefined();
        expect(note.properties).toEqual({});
      } else if (typeof expectedData !== 'object' || Array.isArray(expectedData)) {
        expect(note.error).toBeTruthy();
      } else {
        expect(note.error).toBeUndefined();
        expect(note.properties).toEqual(expectedData);
      }
    }

    // Duplicate keys must still error identically to yaml.parse.
    clearParsedNoteCache();
    const dup = parseNote('---\nkey: 1\nkey: 2\n---\nBody\n');
    expect(dup.error).toBeTruthy();
    expect(dup.body).toBe('---\nkey: 1\nkey: 2\n---\nBody\n');
  });

  it('eliminates the 10k-note LRU thrashing cliff (pass 2 completes in < 5ms)', () => {
    const notes: string[] = [];
    for (let i = 0; i < 10_000; i += 1) {
      notes.push(
        `---\ntitle: Note ${i}\nstatus: active\npriority: ${(i % 5) + 1}\ncreatedAt: 2026-06-${String((i % 28) + 1).padStart(2, '0')}T10:15:00Z\ntags:\n  - topic-${i % 20}\n  - performance\n---\n\nBody text for note ${i}.\n`,
      );
    }

    clearParsedNoteCache();
    for (const text of notes) {
      const parsed = parseNote(text);
      expect(parsed.error).toBeUndefined();
    }

    const start = performance.now();
    for (const text of notes) {
      parseNote(text);
    }
    const pass2Ms = performance.now() - start;
    const budgetMs = process.env.CI ? 25 : 5;
    expect(pass2Ms).toBeLessThan(budgetMs);
  });
});

describe('formatValue', () => {
  it('reads like the Obsidian properties panel', () => {
    expect(formatValue(['ambient', 'world'])).toBe('ambient, world');
    expect(formatValue(null)).toBe('—');
    expect(formatValue([])).toBe('—');
    expect(formatValue(71)).toBe('71');
  });
});
