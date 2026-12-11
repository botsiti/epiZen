// Run with node scripts/benchmark-workspace.mjs. Uses generated data and opens no windows.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { strict as assert } from 'node:assert';

const vite = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
try {
  const { buildTree, countFolders } = await vite.ssrLoadModule('/src/lib/tree.ts');
  const { NoteMarkdown } = await vite.ssrLoadModule('/src/components/NoteMarkdown.tsx');
  const { BasesProvider } = await vite.ssrLoadModule('/src/components/bases/context.tsx');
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
    console.log(label + '  ' + samples[3].toFixed(2) + ' ms');
  }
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
} finally {
  await vite.close();
}
