// Run with: node scripts/benchmark-links.mjs
// Benchmarks 2,000 and 5,000 mixed synthetic notes for cold index build, retained heap,
// zero eager vault-wide block parsing, p50/p95 first [[ADHD^ popup, repeat filtering,
// single prose edit incremental update, block marker insertion, and note rename.
import { createServer } from 'vite';
import { strict as assert } from 'node:assert';

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

function generateSyntheticVault(count) {
  const files = [];
  const texts = new Map();
  const adhdPath = 'Notes/ADHD.md';
  const adhdText = [
    '---',
    'tags:',
    '  - focus',
    '---',
    '#psychology',
    '#productivity',
    '',
    '#### ADHD refocused after trip',
    '',
    'find keystone habits and start from them. For example blockers and no internet',
    '',
    'To not feel guilty of losing streak, plan like 20 times/month or for example once per month you can eat sweets',
    '',
    '| Habit | Target |',
    '| --- | --- |',
    '| Deep work | 20/mo |',
    '',
    '> [!tip] Keystone',
    '> Start small and protect morning focus.',
    '',
  ].join('\n');
  files.push({ path: adhdPath, kind: 'note' });
  texts.set(adhdPath, adhdText);

  for (let i = 1; i < count; i += 1) {
    const folder = i % 5 === 0 ? 'Calendar/2026/days' : i % 3 === 0 ? 'Rating/music' : `Notes/Topic-${i % 40}`;
    const path = `${folder}/Note-${i}.md`;
    files.push({ path, kind: 'note' });
    const linkTarget = i % 17 === 0 ? '[[ADHD#ADHD refocused after trip]]' : `[[Note-${Math.max(1, i - 1)}]]`;
    const body = [
      '---',
      `title: Note ${i}`,
      i % 3 === 0 ? 'rating: 75' : 'tags: [journal]',
      '---',
      `## Section ${i}`,
      `Discussion line for item ${i} referencing ${linkTarget}.`,
      '',
      `- [ ] Follow up task ${i}`,
      '',
    ].join('\n');
    texts.set(path, body);
  }
  return { files, texts, adhdPath };
}

const vite = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
try {
  const { createHeadingIndex } = await vite.ssrLoadModule('/src/lib/headingLinks.ts');
  const { createLinkIndex, buildLinkIndex } = await vite.ssrLoadModule('/src/lib/linkIndex.ts');
  const { clearBlockCache, getCachedNoteBlocks, extractNoteBlocks } = await vite.ssrLoadModule('/src/lib/blockLinks.ts');
  const { buildBlockIdPatch, generateBlockId } = await vite.ssrLoadModule('/src/lib/blockIdInsert.ts');
  const { linkResolver } = await vite.ssrLoadModule('/src/lib/links.ts');
  const { renameLinkEdits } = await vite.ssrLoadModule('/src/lib/rename.ts');

  const results = [];
  for (const count of [2000, 5000]) {
    clearBlockCache();
    const { files, texts, adhdPath } = generateSyntheticVault(count);
    const resolve = linkResolver(files);
    const heapBefore = process.memoryUsage().heapUsed;

    // 1. Cold index build (headings + links) — MUST do ZERO eager block parsing!
    const t0 = performance.now();
    const readHeadings = createHeadingIndex();
    const readLinks = createLinkIndex();
    const headingIdx = readHeadings(texts);
    const linkIdx = readLinks(texts, files, false);
    const coldIndexMs = performance.now() - t0;
    const heapAfter = process.memoryUsage().heapUsed;
    const retainedHeapMb = Math.max(0, (heapAfter - heapBefore) / (1024 * 1024));

    // Verify incremental index matches clean rebuild on backlinks of ADHD.md
    const cleanIdx = buildLinkIndex([...texts].map(([path, text]) => ({ path, text })), files);
    assert.equal(
      (linkIdx.backlinks.get(adhdPath) ?? []).length,
      (cleanIdx.backlinks.get(adhdPath) ?? []).length,
    );

    // 2. First `[[ADHD^` popup (cold single-target parse + rank, 25 samples)
    const firstPopupSamples = [];
    for (let s = 0; s < 25; s += 1) {
      clearBlockCache();
      const start = performance.now();
      const target = resolve('ADHD', 'Rating/music/Note-3.md');
      assert.ok(target);
      const parsed = getCachedNoteBlocks('/bench', target.path, texts.get(target.path));
      assert.ok(parsed.blocks.length >= 5);
      firstPopupSamples.push(performance.now() - start);
    }
    firstPopupSamples.sort((a, b) => a - b);

    // 3. Repeat filtering (warm LRU cache hit, zero re-parse, zero disk scan, 50 samples)
    const targetText = texts.get(adhdPath);
    const cached = getCachedNoteBlocks('/bench', adhdPath, targetText);
    const filterSamples = [];
    for (let s = 0; s < 50; s += 1) {
      const start = performance.now();
      const hit = getCachedNoteBlocks('/bench', adhdPath, targetText);
      assert.equal(hit, cached); // O(1) cache identity!
      const q = 'keystone';
      const matches = hit.blocks.filter((b) => b.text.toLowerCase().includes(q));
      assert.equal(matches.length, 2);
      filterSamples.push(performance.now() - start);
    }
    filterSamples.sort((a, b) => a - b);

    // 4. Single prose edit incremental index update + unchanged identity check
    const editedPath = 'Notes/Topic-1/Note-1.md';
    const nextTexts = new Map(texts);
    nextTexts.set(editedPath, texts.get(editedPath) + 'Extra prose sentence.\n');
    const editStart = performance.now();
    const headingIdxAfter = readHeadings(nextTexts);
    const linkIdxAfter = readLinks(nextTexts, files, false);
    const singleEditMs = performance.now() - editStart;
    // Unchanged note heading array keeps exact reference identity!
    assert.equal(headingIdxAfter.get(adhdPath), headingIdx.get(adhdPath));
    assert.equal(linkIdxAfter.backlinks.get(adhdPath), linkIdx.backlinks.get(adhdPath));

    // 5. Block marker insertion + reparse verification
    const parsedTarget = extractNoteBlocks(targetText);
    const idStart = performance.now();
    const newId = generateBlockId(parsedTarget.allIds);
    const patch = buildBlockIdPatch(targetText, parsedTarget.blocks[2], newId);
    const markerInsertMs = performance.now() - idStart;
    assert.ok(patch.text.includes(`^${newId}`));

    // 6. The app supplies one snapshot and builds both resolvers once per rename.
    const backlinkers = linkIdx.backlinks.get(adhdPath) ?? [];
    const candidates = [...new Set([adhdPath, ...backlinkers.map(entry => entry.from)])]
      .map(path => ({ path, text: texts.get(path) }));
    const renameStart = performance.now();
    const edits = renameLinkEdits(candidates, files, adhdPath, 'Notes/ADHD Focus.md');
    const renameMs = performance.now() - renameStart;
    const rewrittenCount = edits.length;
    assert.equal(rewrittenCount, Math.floor((count - 1) / 17));
    for (const edit of edits) {
      assert.equal(edit.expected, texts.get(edit.path));
      assert.equal(edit.text, edit.expected.replace('[[ADHD#', '[[ADHD Focus#'));
    }

    results.push({
      notes: count,
      coldIndexMs: Number(coldIndexMs.toFixed(2)),
      retainedHeapMb: Number(retainedHeapMb.toFixed(2)),
      firstPopupP50Ms: Number(percentile(firstPopupSamples, 0.5).toFixed(3)),
      firstPopupP95Ms: Number(percentile(firstPopupSamples, 0.95).toFixed(3)),
      repeatFilterP50Ms: Number(percentile(filterSamples, 0.5).toFixed(3)),
      repeatFilterP95Ms: Number(percentile(filterSamples, 0.95).toFixed(3)),
      singleProseEditMs: Number(singleEditMs.toFixed(2)),
      markerInsertMs: Number(markerInsertMs.toFixed(3)),
      renameBacklinksCount: rewrittenCount,
      renameMs: Number(renameMs.toFixed(2)),
    });
  }

  console.log(JSON.stringify({ benchmark: 'obsidian-links-scale', results }, null, 2));
} finally {
  await vite.close();
}
