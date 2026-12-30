// Run with node scripts/benchmark-workspace.mjs. Uses generated data and opens no windows.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { strict as assert } from 'node:assert';

const vite = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
try {
  const { compileExpression } = await vite.ssrLoadModule('/src/lib/bases/expression.ts');
  const { buildTree, countFolders } = await vite.ssrLoadModule('/src/lib/tree.ts');
  const { NoteMarkdown } = await vite.ssrLoadModule('/src/components/NoteMarkdown.tsx');
  const { BasesProvider } = await vite.ssrLoadModule('/src/components/bases/context.tsx');
  const { noteLinkTargets } = await vite.ssrLoadModule('/src/lib/fileLinks.ts');
  const { DEFAULT_FILE_PREFERENCES } = await vite.ssrLoadModule('/src/lib/filePreferences.ts');
  const { createBlockPickerSource, createNoteLinkAdapters } = await vite.ssrLoadModule('/src/lib/noteLinkAdapters.ts');
  const { createHeadingIndex } = await vite.ssrLoadModule('/src/lib/headingLinks.ts');
  const { createRelationshipIndex } = await vite.ssrLoadModule('/src/lib/relationships.ts');
  const { createDayCreationsIndex } = await vite.ssrLoadModule('/src/lib/dayCreations.ts');
  const { linkResolver } = await vite.ssrLoadModule('/src/lib/links.ts');
  const folders = Array.from({ length: 1_000 }, (_, i) => 'Project ' + i);
  const files = Array.from({ length: 10_000 }, (_, i) => ({ kind: 'note', path: folders[i % folders.length] + '/Note ' + i + '.md' }));
  const texts = new Map(files.map(({ path }, i) => [path, '---\nrating: ' + i % 10 + '\n---\nProject notes.']));
  const links = Array.from({ length: 100 }, (_, i) => '[[Note ' + i * 99 + ']]').join('\n\n');
  const note = (body) => createElement(NoteMarkdown, { path: files[0].path, body, files, onOpenLink() {} });

  function median(label, run) {
    run();
    const samples = Array.from({ length: 7 }, () => {
      const start = performance.now();
      run();
      return performance.now() - start;
    }).sort((a, b) => a - b);
    console.log(label + '  ' + samples[3].toFixed(3) + ' ms');
  }
  const creationDates = Array.from({ length: 2_000 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
  const formattedDate = compileExpression('date(start).format("ddd D MMM YYYY")');
  median('Format a date formula for 2,000 Base rows', () => {
    const labels = creationDates.map(iso => formattedDate(() => iso));
    assert.equal(labels[0], 'Thu 1 Jan 2026');
    assert.equal(labels.at(-1), 'Mon 23 Jun 2031');
  });
  median('Build explorer for 10,000 notes in 1,000 folders', () => {
    const tree = buildTree(files, folders);
    assert.equal(countFolders(tree), 1_000);
    assert.equal(tree.reduce((n, folder) => n + folder.children.length, 0), files.length);
  });
  median('Render a note with 100 links in that vault', () => {
    const markup = renderToStaticMarkup(note(links));
    assert.equal(markup.split('class="wikilink"').length - 1, 100);
  });
  median('Render ordinary Markdown with epiBase enabled', () => {
    const markup = renderToStaticMarkup(createElement(BasesProvider, { files, texts, onRefresh: async () => {} }, note('A project update.')));
    assert.ok(markup.includes('A project update.'));
  });
  const paths = files.map(({ path }) => path.slice(0, -3));
  let index = 0;
  median('Switch active note and prepare editor links in the same 10,000-note listing', () => {
    const path = files[index++].path;
    const future = [{ path: 'Calendar/2026-01-08', detail: 'today' }];
    const targets = noteLinkTargets(paths, path, DEFAULT_FILE_PREFERENCES, future);
    const adapter = createNoteLinkAdapters({ path, files, texts });
    const picker = createBlockPickerSource({ path, files, texts, lineSeparator: '\n' });
    assert.equal(targets.length, files.length + 1);
    assert.equal(targets.at(-1).detail, 'today');
    assert.equal(adapter.resolvePreviewAsset('Note 123').path, files[123].path);
    assert.equal(typeof picker, 'function');
  });

  // One project hub has many source notes. The rest contain body-only links.
  const mixed = new Map(files.map(({ path }, i) => [path, [
    '---', i > 0 && i <= 2_000 ? 'project: "[[Note 0]]"' : 'tags: [design]', '---',
    '# Log ' + i,
    'Read [[Note 42]].',
    ...Array.from({ length: 10 }, (_, j) =>
      'Paragraph ' + j + ' reviews the test results and records several new ideas for next week.'),
    '## Next step', '- [ ] Check the evidence #review', '',
  ].join('\n')]));
  const resolve = linkResolver(files);
  median('Build the heading index for 10,000 multi-paragraph notes', () => {
    const headings = createHeadingIndex()(mixed);
    assert.equal(headings.size, files.length);
    assert.equal(headings.get(files[0].path)[1].line, 16);
  });
  median('Index typed relationships with 2,000 links to one project among 10,000 notes', () => {
    const index = createRelationshipIndex()(mixed, files, resolve);
    assert.equal(index.incoming.get(files[0].path).length, 2_000);
  });

  const base = Date.UTC(2026, 0, 7, 9);
  const batch = files.slice(0, 2_000).map((file, i) => ({ ...file, created: base + i, modified: base + i }));
  const imported = new Map(batch.map(({ path }) => [path, mixed.get(path)]));
  median('Index and preview a date with 2,000 collapsed synced notes', () => {
    const day = createDayCreationsIndex()({ files: batch, texts: imported, timeZone: 'UTC', resolveLink: resolve });
    const preview = day.hydrateDayCreations('2026-01-07');
    assert.equal(preview.summary.bulkImportedNotes, batch.length);
    assert.equal(preview.notes.length, 0);
  });
} finally {
  await vite.close();
}
