import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { TableAlignment } from '../../lib/gfmTables';
import { Layer } from '../Layer';
import type { TableAction } from './liveTables';
import './editorContextMenu.css';

export type EditorInsertKind = 'table' | 'callout' | 'hr' | 'codeBlock';
export type EditorClipboardAction = 'cut' | 'copy' | 'paste' | 'selectAll';

export interface EditorTableMenuInfo {
  alignment: TableAlignment;
  colCount: number;
  rowCount: number;
}

export interface EditorContextMenuProps {
  x: number;
  y: number;
  hasSelection: boolean;
  readOnly?: boolean;
  tableContext?: EditorTableMenuInfo | null;
  onInsert: (kind: EditorInsertKind) => void;
  onTableAction?: (action: TableAction) => void;
  onClipboard: (action: EditorClipboardAction) => void;
  onClose: (restoreFocus: boolean) => void;
}

const INSERT_ITEMS: readonly { kind: EditorInsertKind; label: string }[] = [
  { kind: 'table', label: 'Table' },
  { kind: 'callout', label: 'Callout' },
  { kind: 'hr', label: 'Horizontal rule' },
  { kind: 'codeBlock', label: 'Code block' },
];

function enabledItems(container: HTMLElement | null): HTMLButtonElement[] {
  if (!container) return [];
  return [...container.querySelectorAll<HTMLButtonElement>(':scope > button[role="menuitem"]:not(:disabled)')];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, Math.max(min, max)));
}

export function EditorContextMenu({
  x,
  y,
  hasSelection,
  readOnly = false,
  tableContext,
  onInsert,
  onTableAction,
  onClipboard,
  onClose,
}: EditorContextMenuProps) {
  const mainRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const insertTriggerRef = useRef<HTMLButtonElement>(null);
  const [insertOpen, setInsertOpen] = useState(false);
  const focusSubmenuOnOpen = useRef(false);

  // Clamp main menu within viewport and focus its first enabled item.
  useLayoutEffect(() => {
    const node = mainRef.current;
    if (!node) return;
    const width = node.offsetWidth || 200;
    const height = node.offsetHeight || 220;
    node.style.left = `${clamp(x, 8, window.innerWidth - width - 8)}px`;
    node.style.top = `${clamp(y, 8, window.innerHeight - height - 8)}px`;
    enabledItems(node)[0]?.focus({ preventScroll: true });
  }, [x, y]);

  // Clamp submenu to viewport (flip left if near right edge) and optionally focus first item.
  useLayoutEffect(() => {
    if (!insertOpen) return;
    const sub = subRef.current;
    const trigger = insertTriggerRef.current;
    if (!sub || !trigger) return;

    const triggerRect = trigger.getBoundingClientRect();
    const subWidth = sub.offsetWidth || 176;
    const subHeight = sub.offsetHeight || 140;

    const fitsRight = triggerRect.right + 4 + subWidth <= window.innerWidth - 8;
    const left = fitsRight
      ? triggerRect.right + 4
      : clamp(triggerRect.left - subWidth - 4, 8, window.innerWidth - subWidth - 8);
    const top = clamp(triggerRect.top - 5, 8, window.innerHeight - subHeight - 8);

    sub.style.left = `${left}px`;
    sub.style.top = `${top}px`;

    if (focusSubmenuOnOpen.current) {
      focusSubmenuOnOpen.current = false;
      enabledItems(sub)[0]?.focus({ preventScroll: true });
    }
  }, [insertOpen]);

  // Global Escape listener in case focus briefly leaves the menu container.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const openInsertSubmenu = (moveFocus: boolean) => {
    if (readOnly) return;
    focusSubmenuOnOpen.current = moveFocus;
    if (insertOpen && moveFocus) {
      enabledItems(subRef.current)[0]?.focus({ preventScroll: true });
      focusSubmenuOnOpen.current = false;
    } else {
      setInsertOpen(true);
    }
  };

  const navigateList = (event: KeyboardEvent<HTMLDivElement>, container: HTMLDivElement | null) => {
    const items = enabledItems(container);
    if (items.length === 0) return false;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | undefined;
    if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    if (next === undefined) return false;
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus({ preventScroll: true });
    return true;
  };

  const handleMainKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    if (event.key === 'ArrowRight' && document.activeElement === insertTriggerRef.current) {
      event.preventDefault();
      event.stopPropagation();
      openInsertSubmenu(true);
      return;
    }
    navigateList(event, mainRef.current);
  };

  const handleSubKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      setInsertOpen(false);
      insertTriggerRef.current?.focus({ preventScroll: true });
      return;
    }
    navigateList(event, subRef.current);
  };

  const runTable = (action: TableAction) => {
    onClose(false);
    onTableAction?.(action);
  };

  const runInsert = (kind: EditorInsertKind) => {
    onClose(false);
    onInsert(kind);
  };

  const runClipboard = (action: EditorClipboardAction) => {
    onClose(false);
    onClipboard(action);
  };

  const closeSubmenuOnHover = () => {
    if (insertOpen) setInsertOpen(false);
  };

  return (
    <Layer>
      <div
        className="editor-context-backdrop"
        data-testid="editor-context-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose(true);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose(true);
        }}
      >
        <div
          ref={mainRef}
          className="editor-context-menu"
          role="menu"
          aria-label="Editor actions"
          data-testid="editor-context-menu"
          onMouseDown={(event) => event.stopPropagation()}
          onKeyDown={handleMainKeyDown}
        >
          {tableContext && onTableAction && (
            <>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('insertRowAbove')}
              >
                <span>Insert row above</span>
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('insertRowBelow')}
              >
                <span>Insert row below</span>
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('insertColLeft')}
              >
                <span>Insert column left</span>
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('insertColRight')}
              >
                <span>Insert column right</span>
              </button>

              <div className="editor-context-divider" role="separator" />

              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('alignLeft')}
              >
                <span>Align left</span>
                {tableContext.alignment === 'left' && <span className="editor-context-check" aria-hidden="true">✓</span>}
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('alignCenter')}
              >
                <span>Align center</span>
                {tableContext.alignment === 'center' && <span className="editor-context-check" aria-hidden="true">✓</span>}
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('alignRight')}
              >
                <span>Align right</span>
                {tableContext.alignment === 'right' && <span className="editor-context-check" aria-hidden="true">✓</span>}
              </button>

              <div className="editor-context-divider" role="separator" />

              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('deleteRow')}
              >
                <span>Delete row</span>
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                disabled={readOnly || tableContext.colCount <= 1}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('deleteCol')}
              >
                <span>Delete column</span>
              </button>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item is-danger"
                disabled={readOnly}
                onMouseEnter={closeSubmenuOnHover}
                onClick={() => runTable('deleteTable')}
              >
                <span>Delete table</span>
              </button>

              <div className="editor-context-divider" role="separator" />
            </>
          )}

          <button
            ref={insertTriggerRef}
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-haspopup="menu"
            aria-expanded={insertOpen}
            className={insertOpen ? 'editor-context-item is-open' : 'editor-context-item'}
            disabled={readOnly}
            data-testid="editor-context-insert"
            onMouseEnter={() => openInsertSubmenu(false)}
            onClick={() => openInsertSubmenu(true)}
          >
            <span>Insert</span>
            <span className="editor-context-chevron" aria-hidden="true">▸</span>
          </button>

          <div className="editor-context-divider" role="separator" />

          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="editor-context-item"
            disabled={!hasSelection || readOnly}
            onMouseEnter={closeSubmenuOnHover}
            onClick={() => runClipboard('cut')}
          >
            <span>Cut</span>
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="editor-context-item"
            disabled={!hasSelection}
            onMouseEnter={closeSubmenuOnHover}
            onClick={() => runClipboard('copy')}
          >
            <span>Copy</span>
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="editor-context-item"
            disabled={readOnly}
            onMouseEnter={closeSubmenuOnHover}
            onClick={() => runClipboard('paste')}
          >
            <span>Paste</span>
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="editor-context-item"
            onMouseEnter={closeSubmenuOnHover}
            onClick={() => runClipboard('selectAll')}
          >
            <span>Select all</span>
          </button>
        </div>

        {insertOpen && !readOnly && (
          <div
            ref={subRef}
            className="editor-context-submenu"
            role="menu"
            aria-label="Insert"
            data-testid="editor-context-insert-submenu"
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={handleSubKeyDown}
          >
            {INSERT_ITEMS.map((item) => (
              <button
                key={item.kind}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="editor-context-item"
                onClick={() => runInsert(item.kind)}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Layer>
  );
}
