import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { readNote, writeNoteScoped, type VaultFile } from '../../lib/api';
import { createBaseRowsIndex, type BaseRow, type BaseRowIndex } from '../../lib/bases/bases';
import { setBaseProperty } from '../../lib/bases/propertyEdits';
import { linkResolver } from '../../lib/links';
import { serializeByPath, trackSave } from '../../lib/saving';

const EMPTY_INDEX: BaseRowIndex = { rows: [], rowByPath: new Map(), resolve: linkResolver([]) };

interface BaseData {
  getRows: () => BaseRow[];
  getRowIndex: () => BaseRowIndex;
  resolveLink: (target: string, fromPath: string) => VaultFile | undefined;
  files: VaultFile[];
  texts: ReadonlyMap<string, string>;
  root?: string;
  enabled: boolean;
  onRefresh: () => Promise<void>;
  onEditProperty?: (path: string, key: string, before: unknown, after: unknown) => Promise<void>;
  onRecover?: (path: string, draft: string, message: string) => void;
  onNewNote?: (folder: string) => void;
  onOpenSettings?: () => void;
}
const Context = createContext<BaseData | undefined>(undefined);
export function BasesProvider({ files, texts, root, enabled = true, onRefresh, onNoteSaved, onRecover, onNewNote, onOpenSettings, children }: { files: VaultFile[]; texts: ReadonlyMap<string, string>; root?: string; enabled?: boolean; onRefresh: () => Promise<void>; onNoteSaved?: (path: string, text: string) => void; onRecover?: BaseData['onRecover']; onNewNote?: (folder: string) => void; onOpenSettings?: () => void; children: ReactNode }) {
  // Incremental per-file cache: a normal note never pays the index cost unless a Base actually reads it,
  // and subsequent vault edits re-parse only the changed path.
  const readRows = useMemo(() => createBaseRowsIndex(), []);
  const getRowIndex = useMemo(() => {
    let snapshot: BaseRowIndex | undefined;
    return () => snapshot ??= enabled ? readRows(files, texts) : EMPTY_INDEX;
  }, [readRows, files, texts, enabled]);
  const getRows = useCallback(() => getRowIndex().rows, [getRowIndex]);
  const resolveLink = useCallback((target: string, fromPath: string) => getRowIndex().resolve(target, fromPath), [getRowIndex]);
  const editProperty = useCallback((path: string, key: string, before: unknown, after: unknown) => {
    const job = serializeByPath(root, path, async () => {
      if (!root || !enabled) throw new Error('Enable epiBase in this vault first.');
      const current = await readNote(path, root);
      const next = setBaseProperty(current, key, before, after);
      if (next !== current) {
        await writeNoteScoped(root, path, next, current);
        onNoteSaved?.(path, next);
      }
    });
    void trackSave(job.then(() => undefined, () => path));
    return job;
  }, [root, enabled, onNoteSaved]);
  const value = useMemo(() => ({ getRows, getRowIndex, resolveLink, files, texts, root, enabled, onRefresh, onRecover, onNewNote, onOpenSettings, onEditProperty: root && enabled ? editProperty : undefined }), [getRows, getRowIndex, resolveLink, files, texts, root, enabled, onRefresh, editProperty, onRecover, onNewNote, onOpenSettings]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
// Used only by table UI, keeping vault indexing and I/O out of the query engine.
// eslint-disable-next-line react-refresh/only-export-components
export const useBases = () => useContext(Context);
