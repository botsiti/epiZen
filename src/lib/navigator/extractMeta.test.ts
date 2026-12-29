/* @vitest-environment node */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { NoteNavMeta, VaultFile } from '../api';
import { upsertTextMap } from '../vaultDelta';
import { createNavMetaIndex, extractNoteNavMeta, normalizeNavMeta } from './extractMeta';

function walkMarkdownFiles(root: string, dir = root, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdownFiles(root, full, out);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      out.push(relative(root, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

describe('extractNoteNavMeta (TS mirror of Rust vault_index)', () => {
  it('keeps incremental edits aligned after a fresh inventory, reorder or same-size replacement', () => {
    const read = createNavMetaIndex();
    const files: VaultFile[] = [{ path: 'One.md', kind: 'note' }, { path: 'Two.md', kind: 'note' }];
    const texts = new Map([['One.md', 'First'], ['Two.md', 'Second']]);
    const original = read(files, texts);
    expect(read(files.map((file) => ({ ...file })), new Map(texts))).toBe(original);
    const moved = [files[1]!, files[0]!];
    read(moved, texts);
    const edited = upsertTextMap(texts, 'One.md', 'Edited first');
    expect(read(moved, edited).get('One.md')?.excerpt).toBe('Edited first');
    expect(original.get('One.md')?.excerpt).toBe('First');
    const replaced: VaultFile[] = [{ path: 'New.md', kind: 'note' }, files[0]!];
    const refreshed = read(replaced, new Map(edited).set('New.md', 'New'));
    expect(refreshed.has('Two.md')).toBe(false);
    expect(refreshed.get('New.md')?.excerpt).toBe('New');
    const changedKind: VaultFile[] = [{ path: 'New.md', kind: 'image' }, files[0]!];
    expect([...read(changedKind, edited).keys()]).toEqual(['One.md']);
  });

  it('keeps real tags and highlighted words, omits color values, markup and tag-only preview lines', () => {
    const note = [
      '---\ntags: [frontmatter, cafe]\n---',
      '<span style="background:#ADCCFFA6">Tags:</span> #anxiety #psychology',
      '<mark title="a > b" style="background: #affad1">Keep this</mark> <span style="color:#ABF7F7A6">word</span> #real/tag. Привет!',
      '==Tags:== #ещё',
    ].join('\n');
    const meta = extractNoteNavMeta('Highlight.md', note);
    expect(meta.tags).toEqual(['frontmatter', 'cafe', 'anxiety', 'psychology', 'real/tag', 'ещё']);
    expect(meta.fmTagCount).toBe(2);
    expect(meta.excerpt).toBe('Keep this word #real/tag. Привет!');
    expect(extractNoteNavMeta('A.md', 'A < B and 3 > 2').excerpt).toBe('A < B and 3 > 2');
  });

  it('matches Rust extraction semantics for UTF-8 BOM, CRLF, comments, code, math, callouts, covers, tags and tasks', () => {
    const note = [
      '\uFEFF---',
      'title: "  Calm Liquid Glass  "',
      'createdAt: 2026-08-01T14:30:00Z',
      'status: active',
      'tags:',
      '  - "#design/macos"',
      '  - evergreen',
      '---',
      '<!-- secret comment #ignored -->',
      '%% obsidian comment #also-ignored %%',
      '> [!tldr]+ Summary',
      '> Quiet surfaces over [[Design System|matte paper]].',
      '',
      '![[cover-shot.png|320]]',
      '',
      '```rust',
      '// #not-a-tag',
      '- [ ] fake task inside code',
      '```',
      '$$',
      'x = #math_ignored',
      '$$',
      '- [ ] Ship navigator #ui/sidebar [minutes:: 45]',
      '- [x] Verify parity #design/macos https://example.com/#anchor',
      '',
    ].join('\r\n');

    const meta = extractNoteNavMeta('Design/Glass.md', note, {
      modified: 1_700_000_000_000,
      size: Buffer.byteLength(note, 'utf8'),
    });

    expect(meta.title).toBe('Calm Liquid Glass');
    expect(meta.fmCreatedMs).toBe(1_785_594_600_000);
    expect(meta.fmCreatedDay).toBe('2026-08-01');
    expect(meta.rawCover).toBe('cover-shot.png');
    expect(meta.tags).toEqual(['design/macos', 'evergreen', 'ui/sidebar']);
    expect(meta.fmTagCount).toBe(2);
    expect(meta.tasksTotal).toBe(2);
    expect(meta.tasksOpen).toBe(1);
    expect(meta.excerpt).toContain('Quiet surfaces over matte paper.');
    expect(meta.excerpt).not.toContain('[!tldr]');
    expect(meta.excerpt).not.toContain('not-a-tag');
    expect(meta.excerpt).not.toContain('secret comment');
    expect(meta.excerpt).not.toContain('obsidian comment');
    expect(meta.excerpt).not.toContain('minutes::');
    expect(Array.from(meta.excerpt).length).toBeLessThanOrEqual(220);
    expect(meta.props).toContainEqual(['status', 'active']);
  });

  it('handles malformed YAML safely without losing body tags, tasks or excerpt', () => {
    const note = '---\nnot valid yaml line\n---\n# Fallback Heading\n- [ ] Real task #recovery\n';
    const meta = extractNoteNavMeta('Broken.md', note, { modified: 10, size: note.length });
    expect(meta.title).toBeUndefined();
    expect(meta.props).toEqual([]);
    expect(meta.fmTagCount).toBe(0);
    expect(meta.tags).toEqual(['recovery']);
    expect(meta.tasksTotal).toBe(1);
    expect(meta.tasksOpen).toBe(1);
    expect(meta.excerpt).toContain('Fallback Heading');
  });

  it('uses frontmatter date for creation only on non-periodic notes', () => {
    const periodic = '---\ndate: 2026-08-01T21:11\ntags:\n  - Daily\n---\nDaily note.\n';
    const pMeta = extractNoteNavMeta('Calendar/01.08.2026.md', periodic, { modified: 1, size: 1 });
    expect(pMeta.fmCreatedDay).toBeUndefined();
    expect(pMeta.fmCreatedMs).toBeUndefined();

    const regular = '---\ndate: 2026-08-01\ntags: [essay]\n---\nEssay body.\n';
    const rMeta = extractNoteNavMeta('Notes/Essay.md', regular, { modified: 1, size: 1 });
    expect(rMeta.fmCreatedDay).toBe('2026-08-01');
    expect(rMeta.fmCreatedMs).toBeUndefined();
  });

  it('extracts all demo-vault fixtures cleanly and matches Rust reference expectations', () => {
    const demoRoot = resolve('demo-vault');
    const paths = walkMarkdownFiles(demoRoot).sort();
    expect(paths.length).toBeGreaterThan(50);

    const byPath = new Map<string, NoteNavMeta>();
    for (const rel of paths) {
      const full = join(demoRoot, rel);
      const text = readFileSync(full, 'utf8');
      const st = statSync(full);
      const meta = extractNoteNavMeta(rel, text, {
        modified: Math.trunc(st.mtimeMs),
        size: st.size,
      });
      expect(Array.from(meta.excerpt).length).toBeLessThanOrEqual(220);
      expect(meta.tasksOpen).toBeLessThanOrEqual(meta.tasksTotal);
      expect(meta.fmTagCount).toBeLessThanOrEqual(meta.tags.length);
      byPath.set(rel, meta);
    }

    const podcast = byPath.get('Rating/podcasts/Rhythm Without a Clock.md');
    expect(podcast?.rawCover).toBe('rhythm-without-a-clock.svg');
    expect(podcast?.excerpt).toContain('Two good questions in it.');
    expect(podcast?.props).toContainEqual(['Author', 'The Groove Hour']);

    const day = byPath.get('Calendar/2026/days 2026/01.08.2026.md');
    expect(day?.fmCreatedDay).toBeUndefined();
    expect(day?.tasksTotal).toBe(6);
    expect(day?.tasksOpen).toBe(2);
    expect(day?.tags).toContain('Daily');
    expect(day?.tags).toContain('daily/book');
    expect(day?.fmTagCount).toBe(1);
  });

  it('updates incrementally in O(delta) on create, edit, rename and delete at 5k/10k scale', () => {
    const count = 5_000;
    const files: VaultFile[] = [];
    const texts = new Map<string, string>();
    const seed = new Map<string, NoteNavMeta>();
    for (let i = 0; i < count; i += 1) {
      const path = `Folder${i % 20}/Note-${i}.md`;
      const text = `---\ntags: [area/a${i % 15}]\nstatus: active\n---\n# Note ${i}\nShort excerpt for note ${i}.\n- [ ] Task ${i}\n`;
      const modified = 1_700_000_000_000 + i * 1_000;
      const size = text.length;
      files.push({ path, kind: 'note', modified, size, created: modified });
      texts.set(path, text);
      seed.set(path, normalizeNavMeta({
        path,
        modified,
        size,
        excerpt: `Note ${i} Short excerpt for note ${i}. Task ${i}`,
        tags: [`area/a${i % 15}`],
        fmTagCount: 1,
        props: [['status', 'active']],
        tasksTotal: 1,
        tasksOpen: 1,
      }));
    }

    const readIndex = createNavMetaIndex();
    const initial = readIndex(files, texts, seed);
    expect(initial.size).toBe(count);
    // Reused seed reference without reparsing.
    expect(initial.get('Folder0/Note-0.md')).toBe(seed.get('Folder0/Note-0.md'));

    // Single-note edit O(delta)
    const editedPath = 'Folder0/Note-0.md';
    const editedText = '---\ntags: [updated]\n---\nUpdated prose body.\n- [x] Done\n';
    const nextFiles = files.map((f) =>
      f.path === editedPath ? { ...f, modified: (f.modified ?? 0) + 5_000, size: editedText.length } : f,
    );
    const nextTexts = new Map(texts).set(editedPath, editedText);

    const start = performance.now();
    const updated = readIndex(nextFiles, nextTexts, seed);
    const elapsedMs = performance.now() - start;

    expect(updated.get(editedPath)?.tags).toEqual(['updated']);
    expect(updated.get(editedPath)?.tasksOpen).toBe(0);
    // Unrelated entry keeps exact object identity.
    expect(updated.get('Folder1/Note-1.md')).toBe(initial.get('Folder1/Note-1.md'));
    expect(elapsedMs).toBeLessThan(process.env.CI ? 35 : 15);

    // 10k extraction throughput benchmark
    const sample10kStart = performance.now();
    const sampleText = '---\ntags: [alpha/beta]\nstatus: active\ncreatedAt: 2026-06-15T10:00:00Z\n---\n# Title\nBody text [[Link]] #inline\n- [ ] Open\n';
    for (let i = 0; i < 10_000; i += 1) {
      extractNoteNavMeta(`N/${i}.md`, sampleText, { modified: i, size: sampleText.length });
    }
    const extract10kMs = performance.now() - sample10kStart;
    expect(extract10kMs).toBeLessThan(process.env.CI ? 2_500 : 1_000);
  });

  it('mirrors Rust parser hardening for inline-code comments, escaped flow lists, flow-map comments, UTF-8 wikilinks, dates, and cover extensions', () => {
    const note = [
      '---',
      'title: "Quote Test"',
      'meta: {a: 1, b: "x#y"} # trailing flow map comment',
      'tags: ["alpha", "a\\"b", "beta/sub"]',
      'createdAt: 2026-+5-+1',
      '---',
      'Use `<!--` and `%%` inside code spans without swallowing the note.',
      'See [[Привет]], [[🔥]], [[Café!]], [[日本語a]], [[Привет.MD]], and [[Заметки#Раздел|Алиас]].',
      '![[unsupported.avif]]',
      '![[unsupported.heic]]',
      '![[supported.webp]]',
      '- [ ] Visible task #kept',
    ].join('\n');

    const meta = extractNoteNavMeta('Edge.md', note, { modified: 1, size: note.length });
    expect(meta.title).toBe('Quote Test');
    expect(meta.fmCreatedDay).toBeUndefined();
    expect(meta.fmCreatedMs).toBeUndefined();
    expect(meta.tags).toEqual(['alpha', 'beta/sub', 'kept']);
    expect(meta.rawCover).toBe('supported.webp');
    expect(meta.tasksTotal).toBe(1);
    expect(meta.tasksOpen).toBe(1);
    expect(meta.excerpt).toContain('without swallowing the note.');
    expect(meta.excerpt).toContain('See Привет, 🔥, Café!, 日本語a, Привет, and Алиас.');

    const badTz = '---\ncreatedAt: 2026-08-01T10:00+🔥\n---\nBody\n';
    expect(extractNoteNavMeta('BadTz.md', badTz, { modified: 1, size: 1 }).fmCreatedMs).toBeUndefined();
  });
});
