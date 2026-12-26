import { useEffect, useLayoutEffect, useRef } from 'react';
import { onMenu, type MenuItemId } from '../../lib/api';
import { DEFAULT_FILE_KEYS, FILE_COMMANDS, fileChord, keyOf, type FileKeys, type FileCommand } from './fileShortcuts';
import { SHORTCUTS, type ShortcutAction } from './shortcuts';

export interface ShortcutActions extends Record<Exclude<ShortcutAction, 'commands' | 'neighborhood' | 'editNote' | 'peekLink' | 'inlineSynthesis' | 'toggleNavigatorMode' | 'focusNavigatorFilter'> | FileCommand, () => void> {
  commands?: () => void;
  neighborhood?: () => void;
  editNote?: () => void;
  peekLink?: () => void;
  inlineSynthesis?: () => void;
  toggleNavigatorMode?: () => void;
  focusNavigatorFilter?: () => void;
  graph?: () => void;
  localGraph?: () => void;
  back: () => void;
  forward: () => void;
  /** The next tab (1) or the one before (-1). */
  cycle: (step: 1 | -1) => void;
  /** The tab at this place, from 0; past the end, the last one. */
  showTab: (place: number) => void;
}

/** Typing in a field: ⌘[ and ⌘] belong to it there (the editor indents with them). */
const inField = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [contenteditable="true"]') !== null);

/**
 * Workspace commands and tab navigation. Text fields keep their editing shortcuts. Modal
 * dialogs pause workspace actions; recognized keys are still consumed to avoid native fallback.
 */
export function useShortcuts(actions: ShortcutActions, enabled = true, fileKeys: FileKeys = DEFAULT_FILE_KEYS) {
  const latest = useRef({ actions, enabled, fileKeys });
  useLayoutEffect(() => {
    latest.current = { actions, enabled, fileKeys };
  }, [actions, enabled, fileKeys]);

  useEffect(() => {
    const dialogOpen = () => document.querySelector('[aria-modal="true"], [data-recording-shortcut="true"], [data-synthesis-bar="true"]') !== null;
    const press = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const { actions: act, enabled, fileKeys } = latest.current;
      const key = keyOf(event);
      const run = (action: () => void) => {
        event.preventDefault();
        if (enabled && !dialogOpen() && !event.repeat) action();
      };
      const chord = fileChord(event);
      const fileCommand = chord && FILE_COMMANDS.find(({ id }) => fileKeys[id].includes(chord));
      if (fileCommand) {
        run(act[fileCommand.id]);
        return;
      }
      const shortcut = SHORTCUTS.find((binding) => {
        const control = 'control' in binding && binding.control;
        return key === binding.key && event.ctrlKey === Boolean(control) && event.metaKey === !control
          && event.altKey === Boolean('alt' in binding && binding.alt) && event.shiftKey === Boolean('shift' in binding && binding.shift);
      });
      if (shortcut) {
        const action = act[shortcut.action];
        if (action) run(action);
        return;
      }
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === 'Tab') {
        run(() => act.cycle(event.shiftKey ? -1 : 1));
        return;
      }
      if (!event.metaKey || event.ctrlKey) return;
      if (event.altKey) {
        if (!event.shiftKey && /^[1-9]$/.test(key)) run(() => act.showTab(key === '9' ? Infinity : Number(key) - 1));
        return;
      }
      if (event.shiftKey) {
        if (key === '[' || key === '{') run(() => act.cycle(-1));
        else if (key === ']' || key === '}') run(() => act.cycle(1));
        return;
      }
      if ((key === '[' || key === ']') && !inField(event.target)) run(key === '[' ? act.back : act.forward);
      else if (/^[1-6]$/.test(key)) run(() => act.showTab(Number(key) - 1));
    };
    window.addEventListener('keydown', press);
    let stopMenu: (() => void) | undefined;
    let gone = false;
    onMenu((item) => {
      const { actions: act, enabled } = latest.current;
      if (gone || !enabled || dialogOpen()) return;
      const commands: Partial<Record<MenuItemId, () => void>> = {
        'new-folder': act.newFolder,
        'reveal-current': act.revealCurrent,
        'show-explorer': act.showExplorer,
        'recent-files': act.recentFiles,
        'search-files': act.searchFiles,
        'new-tab': act.newTab,
        'close-tab': act.closeTab,
        'open-graph': act.graph, 'open-local-graph': act.localGraph,
        'close-other-tabs': act.closeOthers,
        'left-sidebar': act.toggleLeftSidebar,
        'right-sidebar': act.toggleRightSidebar,
        'collapse-folders': act.collapseFolders,
        'new-note': act.newNote,
        settings: act.settings,
        home: act.home,
        library: act.library,
        today: act.today,
      };
      commands[item]?.();
    })
      .then((stop) => (gone ? stop() : (stopMenu = stop)))
      .catch(() => undefined);
    return () => {
      gone = true;
      window.removeEventListener('keydown', press);
      stopMenu?.();
    };
  }, []);
}
