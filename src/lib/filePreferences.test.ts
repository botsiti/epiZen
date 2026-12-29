import { expect, it } from 'vitest';
import { attachmentLocation, creationFolder, DEFAULT_FILE_PREFERENCES, filePreferences, folderProblem } from './filePreferences';
import { noteLinkTargets } from './fileLinks';
import { DEFAULT_PERIODIC, DEFAULT_RECOGNITION } from './periodic';
import { vaultPreferences, vaultPreferencesPatch } from './vaultSetup';

it('uses the current note, root or chosen folder and falls back without a note', () => {
  expect(creationFolder(DEFAULT_FILE_PREFERENCES, 'note', 'Ideas/One.md')).toBe('Ideas');
  expect(creationFolder(DEFAULT_FILE_PREFERENCES, 'note')).toBe('');
  expect(creationFolder(DEFAULT_FILE_PREFERENCES, 'folder', 'Ideas/One.md')).toBe('');
  expect(creationFolder({ ...DEFAULT_FILE_PREFERENCES, notes: 'folder', noteFolder: 'Inbox' }, 'note', 'Ideas/One.md')).toBe('Inbox');
});

it('uses a vault-specific path for manual attachments and supports both generated link syntaxes', () => {
  const prefs = filePreferences({ attachments: 'folder', attachmentFolder: 'Media', updateLinks: false, linkFormat: 'relative', wikilinks: false });
  expect(attachmentLocation(prefs, 'Journal/Day.md')).toBe('Media');
  expect(prefs.updateLinks).toBe(false);
  expect(attachmentLocation(DEFAULT_FILE_PREFERENCES, 'Journal/Day.md')).toBeUndefined();
  expect(noteLinkTargets(['Planning/Some plan'], 'Journal/Day.md', prefs, [])).toEqual([
    { label: 'Some plan', detail: 'Planning', markdown: '[Some plan](../Planning/Some%20plan.md)' },
  ]);
  expect(noteLinkTargets(['Root', 'Location/Root'], 'Journal/Day.md', DEFAULT_FILE_PREFERENCES, []).map((target) => target.insert)).toEqual(['/Root', 'Location/Root']);
});
it('validates persisted locations and keeps creation settings scoped to their vault', () => {
  expect(filePreferences({ notes: 'elsewhere', noteFolder: '../secret', folders: 'folder', folderParent: 'Projects' })).toEqual({ ...DEFAULT_FILE_PREFERENCES, folders: 'folder', folderParent: 'Projects' });
  for (const path of ['/tmp', '.hidden', 'Notes/../x', 'Notes//x']) expect(folderProblem(path)).toBeTruthy();
  const prefs = { ...DEFAULT_FILE_PREFERENCES, notes: 'folder' as const, noteFolder: 'Inbox' };
  const patch = vaultPreferencesPatch({}, '/one', DEFAULT_PERIODIC, DEFAULT_RECOGNITION, prefs);
  expect(vaultPreferences(patch, '/one').fileDefaults).toEqual(prefs);
  expect(vaultPreferences(patch, '/two').fileDefaults).toEqual(DEFAULT_FILE_PREFERENCES);
  const next = vaultPreferencesPatch(patch, '/one', DEFAULT_PERIODIC, DEFAULT_RECOGNITION);
  expect(vaultPreferences(next, '/one').fileDefaults).toEqual(prefs);
});

it('reuses available note links until their relative folder, format, inventory or future dates change', () => {
  const paths = ['Projects/Plan', 'Archive/Plan', 'Notes/Hello world'];
  const future = [{ path: 'Diary/Today', detail: 'today' }];
  const first = noteLinkTargets(paths, 'Projects/Index.md', DEFAULT_FILE_PREFERENCES, future);
  expect(first.map((target) => target.insert)).toEqual(['Projects/Plan', 'Archive/Plan', 'Hello world', 'Today']);
  expect(noteLinkTargets(paths, 'Elsewhere/Index.md', DEFAULT_FILE_PREFERENCES, [...future])).toBe(first);
  const tomorrow = noteLinkTargets(paths, 'Elsewhere/Index.md', DEFAULT_FILE_PREFERENCES, [{ path: 'Diary/Today', detail: 'yesterday' }]);
  expect(tomorrow.at(-1)?.detail).toBe('yesterday');
  expect(noteLinkTargets([...paths, 'Diary/Today'], 'Index.md', DEFAULT_FILE_PREFERENCES, future)).toHaveLength(4);

  const relative = { linkFormat: 'relative', wikilinks: true } as const;
  const fromHere = noteLinkTargets(paths, 'Projects/Index.md', relative, []);
  expect(fromHere[0]?.insert).toBe('./Plan');
  expect(noteLinkTargets(paths, 'Projects/Other.md', relative, [])).toBe(fromHere);
  expect(noteLinkTargets(paths, 'Notes/Index.md', relative, [])[0]?.insert).toBe('../Projects/Plan');
  const markdown = { linkFormat: 'shortest', wikilinks: false } as const;
  expect(noteLinkTargets(paths, 'Notes/Index.md', markdown, [])[2]?.markdown).toBe('[Hello world](Hello%20world.md)');
  expect(noteLinkTargets(paths, 'Index.md', markdown, [])[2]?.markdown).toBe('[Hello world](Notes/Hello%20world.md)');
  expect(noteLinkTargets(paths, 'Notes/Index.md', { ...markdown, linkFormat: 'vault' }, [])[2]?.markdown)
    .toBe('[Hello world](/Notes/Hello%20world.md)');
});
