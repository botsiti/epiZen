import type { ToolbarPreferences } from '../../lib/toolbar';
import { Menu, type MenuItemOptions } from '@tauri-apps/api/menu';
import { LogicalPosition } from '@tauri-apps/api/dpi';
import type { Command, EditorView } from '@codemirror/view';
import { colorCommand, formatCommands, primaryHighlight, palettes, type Palette } from './formatCommands';

/** The native menu preserves macOS clipboard actions. Every formatting item uses the same
 * CodeMirror transaction as the toolbar. Retain one menu per mounted note editor. */
export function selectionMenu(preferences: ToolbarPreferences) {
  let menu: Promise<Menu> | undefined;
  let target: { view: EditorView; state: EditorView['state'] } | undefined;
  let disposed = false;
  const item = (text: string, run: Command, group = 'command'): MenuItemOptions => ({ id: `note-format-${group}-${text}`, text, action: () => {
    if (!target || target.view.dom.closest('[inert]') || target.view.state.doc !== target.state.doc || !target.view.state.selection.eq(target.state.selection)) return;
    run(target.view);
    target.view.focus();
  } });
  const colors = (palette: Palette) => Object.entries(palette === 'Highlight' ? preferences.colors : palettes[palette]).map(([name, color]) => item(name, colorCommand(palette, color), palette));
  return {
    async show(view: EditorView, x: number, y: number) {
      target = { view, state: view.state };
      menu ??= Menu.new({ items: [
        { text: 'Format', items: formatCommands.filter((c) => !c.label.startsWith('Insert')).map((c) => item(c.label, c.id === 'highlight' ? primaryHighlight(preferences) : c.run)) },
        { text: 'Highlight color', items: colors('Highlight') },
        { text: 'Text color', items: colors('Text color') },
        ...formatCommands.filter((c) => c.label.startsWith('Insert')).map((c) => item(c.label, c.run)),
        { item: 'Separator' }, { item: 'Cut' }, { item: 'Copy' }, { item: 'Paste' }, { item: 'SelectAll' },
      ] }).catch((error: unknown) => { menu = undefined; throw error; });
      const native = await menu;
      if (!disposed) await native.popup(new LogicalPosition(x, y));
    },
    close() { target = undefined; disposed = true; void menu?.then((native) => native.close()).catch(() => undefined); },
  };
}
