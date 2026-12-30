import type { LinkTarget } from './completion';
import type { FilePreferences } from './filePreferences';
import { encodeLinkPath, noteFolder, noteTitle, relativeLinkPath } from './links';

type FutureNote = { path: string; detail: string };

interface LinkChoices {
  folder: string;
  linkFormat: FilePreferences['linkFormat'];
  wikilinks: boolean;
  future: readonly FutureNote[];
  targets: LinkTarget[];
}

// Only relative links depend on the source folder. Reuse a single completed
// list per immutable vault inventory while navigating between notes.
const choices = new WeakMap<readonly string[], LinkChoices>();

export function noteLinkTargets(
  paths: readonly string[],
  from: string,
  settings: Pick<FilePreferences, 'linkFormat' | 'wikilinks'>,
  future: readonly FutureNote[],
): LinkTarget[] {
  const { linkFormat, wikilinks } = settings;
  const relative = wikilinks ? linkFormat === 'relative' : linkFormat !== 'vault';
  const folder = relative ? noteFolder(from) : '';
  const previous = choices.get(paths);
  if (previous && previous.folder === folder && previous.linkFormat === linkFormat && previous.wikilinks === wikilinks
    && previous.future.length === future.length
    && future.every(({ path, detail }, i) => previous.future[i]!.path === path && previous.future[i]!.detail === detail)) {
    return previous.targets;
  }

  const identity = (path: string) => path.normalize('NFC').toLowerCase();
  const titles = new Map<string, number>();
  for (const path of paths) {
    const key = identity(noteTitle(path));
    titles.set(key, (titles.get(key) ?? 0) + 1);
  }
  const candidates = [
    ...paths.map((path) => ({ path, detail: noteFolder(path) || undefined })),
    ...future.filter(({ path }) => !titles.has(identity(noteTitle(path)))),
  ];
  const targets = candidates.map(({ path, detail }) => {
    const label = noteTitle(path);
    const relativePath = relative ? relativeLinkPath(from, `${path}.md`) : '';
    const relativeWiki = relativePath.slice(0, -3);
    const insert = linkFormat === 'relative'
      ? relativeWiki.startsWith('../') ? relativeWiki : `./${relativeWiki}`
      : linkFormat === 'vault' || (titles.get(identity(label)) ?? 0) > 1
        ? path.includes('/') ? path : `/${path}`
        : label;
    if (wikilinks) return { label, detail, insert };
    const destination = linkFormat === 'vault' ? `/${path}.md` : relativePath;
    return { label, detail, markdown: `[${label.replace(/[\\[\]]/g, '\\$&')}](${encodeLinkPath(destination)})` };
  });
  choices.set(paths, { folder, linkFormat, wikilinks, future, targets });
  return targets;
}
