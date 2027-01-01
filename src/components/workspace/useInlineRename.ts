import { createContext, useMemo, useState } from 'react';
import { noteTitle } from '../../lib/links';
import { noteNameProblem } from '../../lib/text';

export interface InlineRename {
  failure?: { name: string; message: string };
  submit: (name: string) => Promise<void>;
  cancel: () => void;
}

export const SidebarRename = createContext<{ path: string; edit: InlineRename } | undefined>(undefined);

/** A collision refreshes the note editor. Keep the rejected name outside that subtree. */
export function useInlineRename(
  vault: string | undefined, path: string | undefined,
  run: (action: 'rename', path: string, name: string) => Promise<void>,
  finish?: () => void,
): InlineRename | undefined {
  const [failed, setFailed] = useState<{ vault: string; path: string; name: string; message: string }>();
  return useMemo<InlineRename | undefined>(() => {
    if (!vault || !path) return undefined;
    const cancel = () => { setFailed(undefined); finish?.(); };
    return {
      failure: failed?.vault === vault && failed.path === path ? failed : undefined,
      cancel,
      async submit(name) {
        const trimmed = name.trim();
        if (trimmed === noteTitle(path)) { cancel(); return; }
        const problem = noteNameProblem(trimmed);
        if (problem) { setFailed({ vault, path, name, message: problem }); return; }
        try {
          await run('rename', path, trimmed);
          cancel();
        } catch (error) {
          setFailed({ vault, path, name, message: error instanceof Error ? error.message : String(error) });
        }
      },
    };
  }, [failed, finish, path, run, vault]);
}
