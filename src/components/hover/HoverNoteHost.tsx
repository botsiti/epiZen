import { lazy, memo, Suspense, useCallback, useImperativeHandle, type Ref } from 'react';
import type { VaultFile } from '../../lib/api';
import type { LinkTarget } from '../../lib/completion';
import type { EditorPreferences } from '../../lib/editorPreferences';
import type { HeadingIndex, NoteHeading } from '../../lib/headingLinks';
import type { PendingEditorHandoff } from '../editor/useNoteEditorSession';
const HoverNotePopover = lazy(() => import('./HoverNotePopover').then((m) => ({ default: m.HoverNotePopover })));
import { useHoverNoteController } from './useHoverNoteController';

export interface HoverNoteHostHandle {
  closeAll: (options?: { skipId?: number; restoreFocus?: boolean }) => Promise<boolean>;
  openFromKeyboard: () => void;
}

export interface HoverNoteHostProps {
  ref?: Ref<HoverNoteHostHandle>;
  enabled: boolean;
  vaultRoot?: string;
  files: VaultFile[];
  frontNote?: string;
  resolveVaultLink: (target: string, fromPath: string) => VaultFile | undefined;
  texts: ReadonlyMap<string, string>;
  readNoteLinks: () => { headings?: HeadingIndex; linkTargets: LinkTarget[] };
  editingMode?: EditorPreferences['editingMode'];
  recoveryTabIdForPath: (path: string) => number | undefined;
  onFocusRecoveryTab: (tabId: number) => void;
  onSaved: (path: string, text: string) => void;
  onHeadingSettled?: (path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => Promise<void> | void;
  onUnsaved: (path: string, text: string, message: string) => void;
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  onPromote: (handoff: PendingEditorHandoff, newTab: boolean) => void;
  onOpenImage: (path: string, newTab: boolean) => void;
}

/**
 * Isolated `⌘+Hover` popover host that owns `useHoverNoteController` state outside root `App()`.
 * Opening, moving, pinning, or closing hover popovers re-renders only this host — causing 0
 * re-renders of `Sidebar`, `NotebookNavigator`, `NoteView`, `TabBar`, and `RightSidebar`.
 */
export const HoverNoteHost = memo(function HoverNoteHost({
  ref,
  enabled,
  vaultRoot,
  files,
  frontNote,
  resolveVaultLink,
  readNoteLinks,
  texts,
  editingMode,
  recoveryTabIdForPath,
  onFocusRecoveryTab,
  onSaved,
  onHeadingSettled,
  onUnsaved,
  onOpenLink,
  onPromote,
  onOpenImage,
}: HoverNoteHostProps) {
  const {
    stack,
    closeAll,
    openFromKeyboard,
    pinPopover,
    registerHandle,
    notifyPopoverMouseEnter,
    notifyPopoverMouseLeave,
  } = useHoverNoteController({
    enabled,
    vaultRoot,
    files,
    frontNote,
    resolveVaultLink,
  });

  useImperativeHandle(
    ref,
    () => ({
      closeAll,
      openFromKeyboard: () => {
        openFromKeyboard();
      },
    }),
    [closeAll, openFromKeyboard],
  );

  const handleFocusRecoveryTab = useCallback(
    (tabId: number) => {
      void closeAll({ restoreFocus: false });
      onFocusRecoveryTab(tabId);
    },
    [closeAll, onFocusRecoveryTab],
  );

  const handleOpenLink = useCallback(
    (target: string, fromPath: string, newTab?: boolean) => {
      void closeAll({ restoreFocus: false });
      onOpenLink(target, fromPath, newTab);
    },
    [closeAll, onOpenLink],
  );

  const handlePromote = useCallback(
    (id: number, handoff: PendingEditorHandoff, newTab: boolean) => {
      void closeAll({ skipId: id, restoreFocus: false });
      onPromote(handoff, newTab);
    },
    [closeAll, onPromote],
  );

  const handleOpenImage = useCallback(
    (id: number, path: string, newTab: boolean) => {
      void closeAll({ skipId: id, restoreFocus: false });
      onOpenImage(path, newTab);
    },
    [closeAll, onOpenImage],
  );

  if (stack.length === 0) return null;
  const { headings, linkTargets } = readNoteLinks();

  return (
    <Suspense fallback={null}>
      {stack.map((entry) => (
        <HoverNotePopover
          key={entry.id}
          entry={entry}
          vaultRoot={vaultRoot}
          files={files}
          headings={headings}
          texts={texts}
          linkTargets={linkTargets}
          editingMode={editingMode}
          recoveryTabId={recoveryTabIdForPath(entry.path)}
          onFocusRecoveryTab={handleFocusRecoveryTab}
          onSaved={onSaved}
          onExternalNoteUpdated={onSaved}
          onHeadingSettled={onHeadingSettled}
          onUnsaved={onUnsaved}
          onOpenLink={handleOpenLink}
          onPromote={handlePromote}
          onOpenImage={handleOpenImage}
          onPin={pinPopover}
          onRegisterHandle={registerHandle}
          onMouseEnter={notifyPopoverMouseEnter}
          onMouseLeave={notifyPopoverMouseLeave}
        />
      ))}
    </Suspense>
  );
});
