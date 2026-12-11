const normalized = (value: string) => value.normalize('NFC').toLowerCase();

/** Exclusions are rooted vault paths, folders (all descendants), or shell-style globs. */
function excludedPath(pattern: string): (path: string) => boolean {
  const raw = normalized(pattern.trim().replace(/^\/+|\/+$/g, ''));
  if (!raw) return () => false;
  if (!/[?*]/.test(raw)) return (path) => path === raw || path.startsWith(raw + '/');
  let source = '^';
  for (let i = 0; i < raw.length; i++) {
    if (raw.startsWith('**/', i)) { source += '(?:.*/)?'; i += 2; }
    else if (raw.startsWith('**', i)) { source += '.*'; i++; }
    else if (raw[i] === '*') source += '[^/]*';
    else if (raw[i] === '?') source += '[^/]';
    else source += raw[i]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  const compiled = new RegExp(source + '(?:/.*)?$');
  return (path) => compiled.test(path);
}

export function excludedFromVault(inheritedExclusions: readonly string[], paths: readonly string[] = []) {
  const excluded = paths.map(excludedPath);
  for (const path of inheritedExclusions) {
    if (path.length > 2 && path.startsWith('/') && path.endsWith('/')) {
      try { const expression = new RegExp(path.slice(1, -1), 'i'); excluded.push((name) => expression.test(name)); }
      catch { /* Obsidian can leave an unfinished expression in its saved settings. */ }
    } else excluded.push(excludedPath(path));
  }
  return (path: string) => excluded.some((test) => test(normalized(path)));
}
