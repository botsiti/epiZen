import { redo, undo } from '@codemirror/commands';
import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import {
  buildTableInsertion,
  createEmptyTable,
  deleteTableColumn,
  deleteTableRow,
  findGfmTables,
  findTableAtPos,
  insertTableColumn,
  insertTableRow,
  serializeGfmTable,
  setTableColumnAlignment,
  updateTableCell,
  type GfmTable,
  type GfmTableData,
  type TableAlignment,
} from '../../lib/gfmTables';
import { highlightInk, studyTag } from '../../lib/highlights';
import { splitWikilinkAlias } from '../../lib/wikilinkSyntax';
import {
  createSelfDocHandle,
  findOwnedBlockAt,
  findOverlappingTableRange,
  livePreviewRefreshEffect,
  mergeSpans,
  previewConfigFacet,
  previewIndexField,
  type LivePreviewDocInput,
  type LivePreviewLinkResolver,
  type Span,
} from './previewIndex';
import './liveTables.css';

export interface TableCellFocus {
  /** Start offset of the table in the document. */
  from: number;
  /** 0 = header row, >= 1 = body row. */
  row: number;
  /** 0-based column index. */
  col: number;
  caret?: 'start' | 'end';
}

export interface TableContextTarget {
  tableFrom: number;
  row: number;
  col: number;
}

export type TableAction =
  | 'insertRowAbove'
  | 'insertRowBelow'
  | 'insertColLeft'
  | 'insertColRight'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'deleteRow'
  | 'deleteCol'
  | 'deleteTable';

/** Dispatched to focus a specific cell inside a rendered live-preview table widget. */
export const focusTableCell = StateEffect.define<TableCellFocus>();

interface SequencedFocus extends TableCellFocus {
  seq: number;
}

interface TableFieldState {
  decorations: DecorationSet;
  focus: SequencedFocus | null;
  seq: number;
  revision: number;
}

const SAFE_LINK_SCHEME = /^(?:https?:|mailto:)/i;

interface CellInlineContext {
  resolveLink?: LivePreviewLinkResolver;
  currentDoc: LivePreviewDocInput;
}

/** Render inline Markdown formatting inside an unfocused table cell without innerHTML. */
function renderInlineMarkdown(container: HTMLElement, text: string, ctx?: CellInlineContext): void {
  container.replaceChildren();
  if (!text) {
    const empty = document.createElement('span');
    empty.className = 'live-table-empty';
    empty.setAttribute('aria-hidden', 'true');
    empty.textContent = '\u00A0';
    container.appendChild(empty);
    return;
  }

  // Split first on explicit <br> tags so multi-line cells render line breaks cleanly.
  const segments = text.split(/<br\s*\/?>/i);
  segments.forEach((segment, segIdx) => {
    if (segIdx > 0) container.appendChild(document.createElement('br'));
    appendInlineTokens(container, segment, ctx);
  });
}

const CELL_INLINE_PATTERN =
  '(`[^`\\n]+`|\\[\\[[^\\]\\n]+\\]\\]|\\[[^\\]\\n]+\\]\\([^)\\s\\n]+\\)|\\*\\*\\*[^*\\n]+\\*\\*\\*|\\*\\*[^*\\n]+\\*\\*|__[^_\\n]+__|~~[^~\\n]+~~|==[^=\\n]+==|\\*[^*\\n]+\\*|_[^_\\n]+_|<[^>]+>)';

function appendInlineTokens(parent: Node, text: string, ctx?: CellInlineContext): void {
  const stack: { el: HTMLElement; closeTag: string }[] = [];
  const currentParent = () => stack.at(-1)?.el ?? parent;
  const re = new RegExp(CELL_INLINE_PATTERN, 'g');
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > cursor) {
      currentParent().appendChild(document.createTextNode(text.slice(cursor, match.index)));
    }
    const token = match[0];
    if (token.startsWith('<') && token.endsWith('>')) {
      const parsed = studyTag(token);
      if (parsed?.open && parsed.element) {
        const el = document.createElement(parsed.element);
        el.className = parsed.element === 'mark' ? 'cm-note-highlight' : 'cm-note-study';
        if (parsed.color) {
          if (parsed.element === 'mark') {
            el.style.backgroundColor = parsed.color;
            el.style.color = highlightInk(parsed.color);
          } else {
            el.style.color = parsed.color;
          }
        }
        currentParent().appendChild(el);
        stack.push({ el, closeTag: parsed.open });
      } else if (parsed?.close && stack.at(-1)?.closeTag === parsed.close) {
        stack.pop();
      } else {
        currentParent().appendChild(document.createTextNode(token));
      }
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      currentParent().appendChild(code);
    } else if (token.startsWith('[[') && token.endsWith(']]')) {
      const rawInner = token.slice(2, -2);
      const split = splitWikilinkAlias(rawInner);
      const destination = split.rawDestination;
      const info = ctx?.resolveLink?.(destination, ctx.currentDoc);
      const span = document.createElement('span');
      const classes = ['live-table-wikilink', 'cm-note-link'];
      if (info && !info.noteExists) classes.push('cm-note-link-missing');
      else if (info?.missingHeading || info?.missingBlock || info?.duplicateBlock) {
        classes.push('cm-note-link-missing-heading');
      }
      span.className = classes.join(' ');
      span.dataset.wikilink = destination;
      if (info?.blockExcerpt) span.title = `${info.blockExcerpt} · ⌘-click to open`;
      else span.title = `⌘-click to open ${destination}`;

      let label: string;
      if (split.hasAliasSeparator && split.alias) {
        label = split.alias;
      } else if (info?.fragmentKind === 'block' && info.blockId) {
        label = info.isSameNote ? `^${info.blockId}` : `${info.target ?? destination} › ^${info.blockId}`;
      } else if (info?.heading) {
        label = info.isSameNote ? info.heading : `${info.target ?? destination} › ${info.heading}`;
      } else if (destination.includes('#')) {
        const idx = destination.lastIndexOf('#');
        const left = destination.slice(0, idx).trim();
        const right = destination.slice(idx + 1).trim();
        label = left ? `${left} › ${right}` : right;
      } else {
        label = destination;
      }
      span.textContent = label;
      currentParent().appendChild(span);
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]\n]+)\]\(([^)\s\n]+)\)$/.exec(token);
      if (linkMatch && SAFE_LINK_SCHEME.test(linkMatch[2]!)) {
        const a = document.createElement('a');
        a.href = linkMatch[2]!;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = linkMatch[1]!;
        currentParent().appendChild(a);
      } else {
        currentParent().appendChild(document.createTextNode(token));
      }
    } else if (token.startsWith('***') && token.endsWith('***')) {
      const strong = document.createElement('strong');
      const em = document.createElement('em');
      em.textContent = token.slice(3, -3);
      strong.appendChild(em);
      currentParent().appendChild(strong);
    } else if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      const strong = document.createElement('strong');
      strong.textContent = token.slice(2, -2);
      currentParent().appendChild(strong);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      const del = document.createElement('del');
      del.textContent = token.slice(2, -2);
      currentParent().appendChild(del);
    } else if (token.startsWith('==') && token.endsWith('==')) {
      const mark = document.createElement('mark');
      mark.className = 'cm-note-highlight';
      mark.textContent = token.slice(2, -2);
      currentParent().appendChild(mark);
    } else if ((token.startsWith('*') && token.endsWith('*')) || (token.startsWith('_') && token.endsWith('_'))) {
      const em = document.createElement('em');
      em.textContent = token.slice(1, -1);
      currentParent().appendChild(em);
    } else {
      currentParent().appendChild(document.createTextNode(token));
    }
    cursor = match.index + token.length;
  }
  if (cursor < text.length) {
    currentParent().appendChild(document.createTextNode(text.slice(cursor)));
  }
}

function isEditorReadOnly(state: EditorState): boolean {
  return state.readOnly || !state.facet(EditorView.editable);
}

function getCellValue(table: GfmTableData, row: number, col: number): string {
  if (row === 0) return table.headers[col] ?? '';
  return table.rows[row - 1]?.[col] ?? '';
}

function isRowEmpty(table: GfmTableData, row: number): boolean {
  const cells = row === 0 ? table.headers : (table.rows[row - 1] ?? []);
  return cells.every((cell) => cell.trim().length === 0);
}

function tablesEqual(a: GfmTable, b: GfmTable): boolean {
  if (a.from !== b.from || a.to !== b.to) return false;
  if (a.headers.length !== b.headers.length || a.rows.length !== b.rows.length) return false;
  for (let c = 0; c < a.headers.length; c += 1) {
    if (a.headers[c] !== b.headers[c] || a.alignments[c] !== b.alignments[c]) return false;
  }
  for (let r = 0; r < a.rows.length; r += 1) {
    const ar = a.rows[r]!;
    const br = b.rows[r]!;
    for (let c = 0; c < ar.length; c += 1) {
      if (ar[c] !== br[c]) return false;
    }
  }
  return true;
}

class TableController {
  readonly root: HTMLDivElement;
  private readonly tableEl: HTMLTableElement;
  private readonly thead: HTMLTableSectionElement;
  private readonly tbody: HTMLTableSectionElement;
  private addColBtn: HTMLButtonElement | null = null;
  private addRowBtn: HTMLButtonElement | null = null;

  private view: EditorView;
  private table: GfmTable;
  private readOnly: boolean;

  private activeCell: { row: number; col: number; td: HTMLTableCellElement; textarea: HTMLTextAreaElement; sizer: HTMLSpanElement } | null = null;
  private isComposing = false;
  private committing = false;
  private lastFocusSeq = -1;

  constructor(view: EditorView, table: GfmTable, readOnly: boolean, focus: SequencedFocus | null) {
    this.view = view;
    this.table = table;
    this.readOnly = readOnly;

    this.root = document.createElement('div');
    this.root.className = 'live-table-wrap';
    this.root.dataset.testid = 'live-table';

    const scroll = document.createElement('div');
    scroll.className = 'live-table-scroll';

    this.tableEl = document.createElement('table');
    this.tableEl.className = readOnly ? 'live-table is-readonly' : 'live-table';
    this.thead = document.createElement('thead');
    this.tbody = document.createElement('tbody');
    this.tableEl.appendChild(this.thead);
    this.tableEl.appendChild(this.tbody);
    scroll.appendChild(this.tableEl);
    this.root.appendChild(scroll);

    this.syncHandles();
    this.reconcileGrid();
    this.applyPendingFocus(focus, true);
  }

  update(view: EditorView, nextTable: GfmTable, readOnly: boolean, focus: SequencedFocus | null): void {
    this.view = view;
    this.table = nextTable;
    this.readOnly = readOnly;
    this.tableEl.className = readOnly ? 'live-table is-readonly' : 'live-table';
    this.syncHandles();

    if (readOnly && this.activeCell) {
      this.deactivateActiveCell();
    }

    this.reconcileGrid();
    this.applyPendingFocus(focus, false);
  }

  private syncHandles(): void {
    if (this.readOnly) {
      this.addColBtn?.remove();
      this.addColBtn = null;
      this.addRowBtn?.remove();
      this.addRowBtn = null;
      return;
    }
    if (!this.addColBtn) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'live-table-handle live-table-add-col';
      btn.setAttribute('aria-label', 'Add column');
      btn.dataset.testid = 'table-add-col';
      btn.textContent = '+';
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const { from } = this.liveRange();
        const { table: next, focusCol } = insertTableColumn(this.table, this.table.headers.length - 1, 'right');
        this.commitTable(next, { from, row: 0, col: focusCol });
      });
      this.addColBtn = btn;
      this.root.appendChild(btn);
    }
    if (!this.addRowBtn) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'live-table-handle live-table-add-row';
      btn.setAttribute('aria-label', 'Add row');
      btn.dataset.testid = 'table-add-row';
      btn.textContent = '+';
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const { from } = this.liveRange();
        const lastRow = this.table.rows.length;
        const { table: next, focusRow } = insertTableRow(this.table, lastRow, 'below');
        this.commitTable(next, { from, row: focusRow, col: 0 });
      });
      this.addRowBtn = btn;
      this.root.appendChild(btn);
    }
  }

  private reconcileGrid(): void {
    const colCount = this.table.headers.length;
    const totalRows = 1 + this.table.rows.length;

    // If activeCell now points out of bounds (e.g. row/col deleted externally), clear it.
    if (this.activeCell && (this.activeCell.row >= totalRows || this.activeCell.col >= colCount)) {
      this.activeCell = null;
    }

    // Header row
    let headerTr = this.thead.rows[0];
    if (!headerTr) {
      headerTr = document.createElement('tr');
      this.thead.appendChild(headerTr);
    }
    this.reconcileRow(headerTr, 0, this.table.headers, 'th');

    // Body rows
    while (this.tbody.rows.length > this.table.rows.length) {
      this.tbody.deleteRow(this.tbody.rows.length - 1);
    }
    for (let bodyIdx = 0; bodyIdx < this.table.rows.length; bodyIdx += 1) {
      let tr = this.tbody.rows[bodyIdx];
      if (!tr) {
        tr = document.createElement('tr');
        this.tbody.appendChild(tr);
      }
      this.reconcileRow(tr, bodyIdx + 1, this.table.rows[bodyIdx]!, 'td');
    }
  }

  private reconcileRow(tr: HTMLTableRowElement, rowIndex: number, cells: readonly string[], tag: 'th' | 'td'): void {
    while (tr.cells.length > cells.length) {
      tr.deleteCell(tr.cells.length - 1);
    }
    for (let colIndex = 0; colIndex < cells.length; colIndex += 1) {
      let cell: HTMLTableCellElement | undefined = tr.cells[colIndex];
      if (!cell || cell.tagName.toLowerCase() !== tag) {
        const created = document.createElement(tag);
        if (cell) tr.replaceChild(created, cell);
        else tr.appendChild(created);
        cell = created;
      }

      cell.dataset.tableCell = 'true';
      cell.dataset.tableFrom = String(this.table.from);
      cell.dataset.tableRow = String(rowIndex);
      cell.dataset.tableCol = String(colIndex);

      const alignment = this.table.alignments[colIndex] ?? null;
      if (alignment) cell.dataset.align = alignment;
      else delete cell.dataset.align;

      const value = cells[colIndex] ?? '';
      const isActive = this.activeCell?.row === rowIndex && this.activeCell?.col === colIndex;

      if (isActive && this.activeCell) {
        // Reattach if cell DOM element was replaced; otherwise preserve live textarea without clobbering caret.
        if (this.activeCell.td !== cell) {
          this.activeCell = null;
          this.renderDisplayCell(cell, rowIndex, colIndex, value);
        } else if (!this.committing && !this.isComposing && this.activeCell.textarea.value !== value) {
          this.activeCell.textarea.value = value;
          this.activeCell.sizer.textContent = `${value}\u200b`;
        }
      } else {
        this.renderDisplayCell(cell, rowIndex, colIndex, value);
      }
    }
  }

  private renderDisplayCell(cell: HTMLTableCellElement, rowIndex: number, colIndex: number, value: string): void {
    cell.classList.remove('is-editing');
    let display = cell.firstElementChild as HTMLDivElement | null;
    if (!display || !display.classList.contains('live-table-display')) {
      display = document.createElement('div');
      display.className = 'live-table-display';
      cell.replaceChildren(display);
      display.addEventListener('click', (event) => {
        if (this.readOnly) return;
        const target = event.target instanceof Element ? event.target : null;
        if (event.metaKey && target?.closest('[data-wikilink], a')) return;
        event.preventDefault();
        event.stopPropagation();
        const r = Number(cell.dataset.tableRow);
        const c = Number(cell.dataset.tableCol);
        this.activateCell(r, c, 'end');
      });
    }
    display.dataset.row = String(rowIndex);
    display.dataset.col = String(colIndex);
    const resolveLink = this.view.state.facet(previewConfigFacet).resolveLink;
    renderInlineMarkdown(display, value, resolveLink ? {
      resolveLink,
      currentDoc: createSelfDocHandle(this.view.state),
    } : undefined);
  }

  private findCellElement(row: number, col: number): HTMLTableCellElement | null {
    const tr = row === 0 ? this.thead.rows[0] : this.tbody.rows[row - 1];
    return tr?.cells[col] ?? null;
  }

  activateCell(row: number, col: number, caret: 'start' | 'end' = 'end'): void {
    if (this.readOnly) return;
    const maxRow = this.table.rows.length;
    const maxCol = this.table.headers.length - 1;
    const r = Math.max(0, Math.min(maxRow, row));
    const c = Math.max(0, Math.min(maxCol, col));

    if (this.activeCell && this.activeCell.row === r && this.activeCell.col === c) {
      this.activeCell.textarea.focus({ preventScroll: true });
      return;
    }

    this.deactivateActiveCell();

    const cell = this.findCellElement(r, c);
    if (!cell) return;

    const value = getCellValue(this.table, r, c);
    const wrap = document.createElement('div');
    wrap.className = 'live-table-editor-wrap';

    const sizer = document.createElement('span');
    sizer.className = 'live-table-sizer';
    sizer.setAttribute('aria-hidden', 'true');
    sizer.textContent = `${value}\u200b`;

    const textarea = document.createElement('textarea');
    textarea.className = 'live-table-input';
    textarea.rows = 1;
    textarea.value = value;
    textarea.setAttribute('aria-label', r === 0 ? `Header column ${c + 1}` : `Row ${r} column ${c + 1}`);
    textarea.dataset.tableInput = 'true';

    wrap.appendChild(sizer);
    wrap.appendChild(textarea);
    cell.classList.add('is-editing');
    cell.replaceChildren(wrap);

    this.activeCell = { row: r, col: c, td: cell, textarea, sizer };
    this.isComposing = false;

    const commitCurrentValue = () => {
      if (!this.activeCell || this.activeCell.textarea !== textarea) return;
      const nextVal = textarea.value;
      sizer.textContent = `${nextVal}\u200b`;
      if (this.isComposing) return;
      if (nextVal === getCellValue(this.table, this.activeCell.row, this.activeCell.col)) return;
      const updated = updateTableCell(this.table, this.activeCell.row, this.activeCell.col, nextVal);
      this.commitTable(updated);
    };

    textarea.addEventListener('compositionstart', () => {
      this.isComposing = true;
    });
    textarea.addEventListener('compositionend', () => {
      this.isComposing = false;
      commitCurrentValue();
    });
    textarea.addEventListener('input', () => {
      commitCurrentValue();
    });
    textarea.addEventListener('keydown', (event) => {
      this.handleCellKeyDown(event, textarea, sizer);
    });
    textarea.addEventListener('blur', () => {
      if (!this.activeCell || this.activeCell.textarea !== textarea) return;
      if (this.isComposing) {
        this.isComposing = false;
        commitCurrentValue();
      }
      this.deactivateActiveCell();
    });

    textarea.focus({ preventScroll: true });
    const pos = caret === 'start' ? 0 : textarea.value.length;
    textarea.setSelectionRange(pos, pos);
  }

  private deactivateActiveCell(): void {
    const active = this.activeCell;
    if (!active) return;
    this.activeCell = null;
    this.isComposing = false;
    const value = getCellValue(this.table, active.row, active.col);
    this.renderDisplayCell(active.td, active.row, active.col, value);
  }

  private handleCellKeyDown(event: KeyboardEvent, textarea: HTMLTextAreaElement, sizer: HTMLSpanElement): void {
    if (this.isComposing || event.isComposing || event.keyCode === 229) return;
    const active = this.activeCell;
    if (!active) return;

    const mod = event.metaKey || event.ctrlKey;
    if (mod && !event.altKey) {
      const lower = event.key.toLowerCase();
      if (lower === 'z') {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) redo(this.view);
        else undo(this.view);
        return;
      }
      if (lower === 'y' && event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        redo(this.view);
        return;
      }
    }

    const totalRows = 1 + this.table.rows.length;
    const totalCols = this.table.headers.length;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.exitTable('after');
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        if (active.col > 0) {
          this.activateCell(active.row, active.col - 1, 'end');
        } else if (active.row > 0) {
          this.activateCell(active.row - 1, totalCols - 1, 'end');
        } else {
          this.exitTable('before');
        }
      } else {
        if (active.col + 1 < totalCols) {
          this.activateCell(active.row, active.col + 1, 'end');
        } else if (active.row + 1 < totalRows) {
          this.activateCell(active.row + 1, 0, 'end');
        } else {
          // Tab on the final cell appends a new empty body row and focuses its first cell.
          const { from } = this.liveRange();
          const { table: next, focusRow } = insertTableRow(this.table, active.row, 'below');
          this.commitTable(next, { from, row: focusRow, col: 0 });
        }
      }
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        const start = textarea.selectionStart ?? textarea.value.length;
        const end = textarea.selectionEnd ?? textarea.value.length;
        const nextVal = `${textarea.value.slice(0, start)}<br>${textarea.value.slice(end)}`;
        textarea.value = nextVal;
        sizer.textContent = `${nextVal}\u200b`;
        textarea.setSelectionRange(start + 4, start + 4);
        const updated = updateTableCell(this.table, active.row, active.col, nextVal);
        this.commitTable(updated);
        return;
      }

      if (active.row + 1 < totalRows) {
        this.activateCell(active.row + 1, active.col, 'end');
      } else if (active.row >= 1 && isRowEmpty(this.table, active.row) && textarea.value.trim().length === 0) {
        // Double-Enter on an empty trailing body row exits the table cleanly.
        this.exitTable('after');
      } else {
        const { from } = this.liveRange();
        const { table: next, focusRow } = insertTableRow(this.table, active.row, 'below');
        this.commitTable(next, { from, row: focusRow, col: active.col });
      }
      return;
    }

    if (event.key === 'ArrowUp' && !event.shiftKey && !event.altKey && !mod) {
      const caret = textarea.selectionStart ?? 0;
      const beforeCaret = textarea.value.slice(0, caret);
      if (!beforeCaret.includes('\n')) {
        event.preventDefault();
        event.stopPropagation();
        if (active.row > 0) this.activateCell(active.row - 1, active.col, 'end');
        else this.exitTable('before');
      }
      return;
    }

    if (event.key === 'ArrowDown' && !event.shiftKey && !event.altKey && !mod) {
      const caret = textarea.selectionEnd ?? textarea.value.length;
      const afterCaret = textarea.value.slice(caret);
      if (!afterCaret.includes('\n')) {
        event.preventDefault();
        event.stopPropagation();
        if (active.row + 1 < totalRows) this.activateCell(active.row + 1, active.col, 'end');
        else this.exitTable('after');
      }
      return;
    }

    if (event.key === 'ArrowLeft' && !event.shiftKey && !event.altKey && !mod) {
      if (textarea.selectionStart === 0 && textarea.selectionEnd === 0) {
        event.preventDefault();
        event.stopPropagation();
        if (active.col > 0) this.activateCell(active.row, active.col - 1, 'end');
        else if (active.row > 0) this.activateCell(active.row - 1, totalCols - 1, 'end');
        else this.exitTable('before');
      }
      return;
    }

    if (event.key === 'ArrowRight' && !event.shiftKey && !event.altKey && !mod) {
      const len = textarea.value.length;
      if (textarea.selectionStart === len && textarea.selectionEnd === len) {
        event.preventDefault();
        event.stopPropagation();
        if (active.col + 1 < totalCols) this.activateCell(active.row, active.col + 1, 'start');
        else if (active.row + 1 < totalRows) this.activateCell(active.row + 1, 0, 'start');
        else this.exitTable('after');
      }
    }
  }

  private liveRange(): { from: number; to: number } {
    if (this.root.isConnected) {
      try {
        const pos = this.view.posAtDOM(this.root);
        const index = this.view.state.field(previewIndexField, false);
        const block = index ? findOwnedBlockAt(index.blocks, pos) : undefined;
        if (block && block.kind === 'table') {
          return { from: block.from, to: block.to };
        }
      } catch {
        // Fall back to cached range if detached.
      }
    }
    return { from: this.table.from, to: this.table.to };
  }

  private commitTable(nextData: GfmTableData, nextFocus?: TableCellFocus): void {
    if (this.readOnly) return;
    const markdown = serializeGfmTable(nextData, '\n');
    const { from, to } = this.liveRange();
    this.committing = true;
    try {
      this.view.dispatch({
        changes: { from, to, insert: markdown },
        ...(nextFocus ? { effects: focusTableCell.of(nextFocus) } : {}),
        userEvent: 'input.table',
      });
    } finally {
      this.committing = false;
    }
  }

  private exitTable(direction: 'before' | 'after'): void {
    const { from, to } = this.liveRange();
    this.deactivateActiveCell();
    if (direction === 'before') {
      const anchor = Math.max(0, from - 1);
      this.view.dispatch({ selection: { anchor } });
      this.view.focus();
      return;
    }
    const docLen = this.view.state.doc.length;
    if (to >= docLen) {
      this.view.dispatch({
        changes: { from: docLen, to: docLen, insert: '\n' },
        selection: { anchor: docLen + 1 },
        userEvent: 'input.table',
      });
    } else {
      this.view.dispatch({ selection: { anchor: Math.min(docLen, to + 1) } });
    }
    this.view.focus();
  }

  private applyPendingFocus(focus: SequencedFocus | null, defer: boolean): void {
    if (!focus || focus.from !== this.table.from || focus.seq === this.lastFocusSeq) return;
    this.lastFocusSeq = focus.seq;
    const run = () => {
      if (!this.root.isConnected) return;
      this.activateCell(focus.row, focus.col, focus.caret ?? 'end');
    };
    if (defer && !this.root.isConnected) {
      queueMicrotask(run);
    } else {
      run();
    }
  }
}

const controllers = new WeakMap<HTMLElement, TableController>();

class TableWidget extends WidgetType {
  readonly table: GfmTable;
  readonly readOnly: boolean;
  readonly focus: SequencedFocus | null;
  readonly revision: number;

  constructor(table: GfmTable, readOnly: boolean, focus: SequencedFocus | null, revision: number) {
    super();
    this.table = table;
    this.readOnly = readOnly;
    this.focus = focus;
    this.revision = revision;
  }

  eq(other: TableWidget): boolean {
    if (this.readOnly !== other.readOnly || this.revision !== other.revision) return false;
    const sameFocus = (this.focus?.seq ?? -1) === (other.focus?.seq ?? -1);
    return sameFocus && tablesEqual(this.table, other.table);
  }

  toDOM(view: EditorView): HTMLElement {
    const controller = new TableController(view, this.table, this.readOnly, this.focus);
    controllers.set(controller.root, controller);
    return controller.root;
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const controller = controllers.get(dom);
    if (!controller) return false;
    controller.update(view, this.table, this.readOnly, this.focus);
    return true;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function buildTableDecorations(state: EditorState, focus: SequencedFocus | null, revision: number): DecorationSet {
  const index = state.field(previewIndexField, false);
  const tables = index ? index.tables : findGfmTables(state.doc.toString());
  if (tables.length === 0) return Decoration.none;

  const readOnly = isEditorReadOnly(state);
  const marks: Range<Decoration>[] = tables.map((table) => {
    const matchedFocus = focus && focus.from === table.from ? focus : null;
    return Decoration.replace({
      widget: new TableWidget(table, readOnly, matchedFocus, revision),
      block: true,
    }).range(table.from, table.to);
  });
  return Decoration.set(marks, true);
}

function patchTableDecorations(
  prevDecos: DecorationSet,
  state: EditorState,
  touchedSpans: readonly Span[],
  focus: SequencedFocus | null,
  revision: number,
): DecorationSet {
  const index = state.field(previewIndexField, false);
  if (!index) return buildTableDecorations(state, focus, revision);
  if (touchedSpans.length === 0) return prevDecos;
  const readOnly = isEditorReadOnly(state);
  const merged = mergeSpans(touchedSpans);
  const docLen = state.doc.length;
  let decos = prevDecos;

  for (const span of merged) {
    const sFrom = Math.max(0, Math.min(docLen, span.from));
    const sTo = Math.max(sFrom, Math.min(docLen, span.to));
    let hasOld = false;
    decos.between(sFrom, sTo, () => {
      hasOld = true;
      return false;
    });
    const range = findOverlappingTableRange(index.tables, sFrom, sTo);
    const add: Range<Decoration>[] = [];
    for (let i = range.start; i < range.end; i += 1) {
      const table = index.tables[i]!;
      const matchedFocus = focus && focus.from === table.from ? focus : null;
      add.push(
        Decoration.replace({
          widget: new TableWidget(table, readOnly, matchedFocus, revision),
          block: true,
        }).range(table.from, table.to),
      );
    }
    if (!hasOld && add.length === 0) continue;
    decos = decos.update({
      filter: (from, to) => to < sFrom || from > sTo,
      filterFrom: sFrom,
      filterTo: sTo,
      add,
      sort: true,
    });
  }
  return decos;
}

/**
 * Independent CodeMirror 6 StateField that replaces GFM pipe tables with an
 * Obsidian-style interactive dark grid editor in Live Preview mode.
 * Uses O(log N) incremental RangeSet patching when edits occur outside table ranges.
 */
export const tablePreviewField = StateField.define<TableFieldState>({
  create(state) {
    return {
      decorations: buildTableDecorations(state, null, 0),
      focus: null,
      seq: 0,
      revision: 0,
    };
  },
  update(value, tr) {
    const prevFocus = value.focus;
    let focus = value.focus;
    let seq = value.seq;
    let revision = value.revision;
    let focusChanged = false;
    let refreshed = false;

    if (focus && tr.docChanged) {
      focus = { ...focus, from: tr.changes.mapPos(focus.from, 1) };
    }

    for (const effect of tr.effects) {
      if (effect.is(focusTableCell)) {
        seq += 1;
        focus = { ...effect.value, seq };
        focusChanged = true;
      } else if (effect.is(livePreviewRefreshEffect)) {
        revision += 1;
        refreshed = true;
      }
    }

    const readOnlyChanged = isEditorReadOnly(tr.startState) !== isEditorReadOnly(tr.state);
    const index = tr.state.field(previewIndexField, false);
    const indexChanged = tr.startState.field(previewIndexField, false) !== index;
    if (!tr.docChanged && !focusChanged && !readOnlyChanged && !indexChanged && !refreshed) {
      return value;
    }

    if (readOnlyChanged || refreshed || !index || (indexChanged && index.lastDirtyWindow === null)) {
      return {
        decorations: buildTableDecorations(tr.state, focus, revision),
        focus,
        seq,
        revision,
      };
    }

    const mapped = tr.docChanged ? value.decorations.map(tr.changes) : value.decorations;
    const touched: Span[] = [];
    if (indexChanged && index.lastDirtyWindow) {
      touched.push(index.lastDirtyWindow);
    }
    if (focusChanged) {
      if (prevFocus) {
        const pf = tr.docChanged ? tr.changes.mapPos(prevFocus.from, 1) : prevFocus.from;
        touched.push({ from: pf, to: pf });
      }
      if (focus) touched.push({ from: focus.from, to: focus.from });
    }
    return {
      decorations: patchTableDecorations(mapped, tr.state, touched, focus, revision),
      focus,
      seq,
      revision,
    };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

/** Extract the live table cell target from any DOM event target inside a rendered table widget. */
export function getTableTargetFromElement(target: EventTarget | null): TableContextTarget | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest<HTMLElement>('[data-table-cell="true"]');
  if (!cell) return null;
  let tableFrom = Number(cell.dataset.tableFrom);
  const row = Number(cell.dataset.tableRow);
  const col = Number(cell.dataset.tableCol);
  const cmEditor = cell.closest<HTMLElement>('.cm-editor');
  const wrap = cell.closest<HTMLElement>('[data-testid="live-table-wrap"], .live-table-wrap');
  const view = cmEditor ? EditorView.findFromDOM(cmEditor) : null;
  if (view && wrap) {
    try {
      const pos = view.posAtDOM(wrap);
      const index = view.state.field(previewIndexField, false);
      const block = index ? findOwnedBlockAt(index.blocks, pos) : undefined;
      if (block && block.kind === 'table') tableFrom = block.from;
    } catch {
      // Retain dataset fallback.
    }
  }
  if (!Number.isFinite(tableFrom) || !Number.isFinite(row) || !Number.isFinite(col)) return null;
  return { tableFrom, row, col };
}

/** Insert a clean 3×2 GFM Markdown table at `pos` (or cursor) and focus its first header cell. */
export function insertTableAt(view: EditorView, pos?: number): void {
  if (isEditorReadOnly(view.state)) return;
  const doc = view.state.doc.toString();
  const at = pos ?? view.state.selection.main.head;
  const edit = buildTableInsertion(doc, at, createEmptyTable(3, 1), '\n');
  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: { anchor: edit.tableFrom },
    effects: focusTableCell.of({ from: edit.tableFrom, row: 0, col: 0 }),
    userEvent: 'input.table',
  });
}

/** Return the current alignment and column/row counts for a table target (for menu state). */
export function inspectTableAt(
  state: EditorState,
  target: TableContextTarget,
): { alignment: TableAlignment; colCount: number; rowCount: number } | null {
  const table = findTableAtPos(state.doc.toString(), target.tableFrom);
  if (!table) return null;
  return {
    alignment: table.alignments[target.col] ?? null,
    colCount: table.headers.length,
    rowCount: 1 + table.rows.length,
  };
}

/** Apply a contextual table action cleanly as a single CodeMirror undoable transaction. */
export function applyTableAction(view: EditorView, target: TableContextTarget, action: TableAction): boolean {
  if (isEditorReadOnly(view.state)) return false;
  const doc = view.state.doc.toString();
  const table = findTableAtPos(doc, target.tableFrom);
  if (!table) return false;

  if (action === 'deleteTable') {
    const deleteFrom = table.from;
    let deleteTo = table.to;
    if (deleteTo < doc.length && doc[deleteTo] === '\n') deleteTo += 1;
    view.dispatch({
      changes: { from: deleteFrom, to: deleteTo, insert: '' },
      selection: { anchor: Math.min(deleteFrom, doc.length - (deleteTo - deleteFrom)) },
      userEvent: 'input.table',
    });
    view.focus();
    return true;
  }

  let nextData: GfmTableData | null = null;
  let focusRow = target.row;
  let focusCol = target.col;

  switch (action) {
    case 'insertRowAbove': {
      const res = insertTableRow(table, target.row, 'above');
      nextData = res.table;
      focusRow = res.focusRow;
      break;
    }
    case 'insertRowBelow': {
      const res = insertTableRow(table, target.row, 'below');
      nextData = res.table;
      focusRow = res.focusRow;
      break;
    }
    case 'insertColLeft': {
      const res = insertTableColumn(table, target.col, 'left');
      nextData = res.table;
      focusCol = res.focusCol;
      break;
    }
    case 'insertColRight': {
      const res = insertTableColumn(table, target.col, 'right');
      nextData = res.table;
      focusCol = res.focusCol;
      break;
    }
    case 'alignLeft':
      nextData = setTableColumnAlignment(table, target.col, 'left');
      break;
    case 'alignCenter':
      nextData = setTableColumnAlignment(table, target.col, 'center');
      break;
    case 'alignRight':
      nextData = setTableColumnAlignment(table, target.col, 'right');
      break;
    case 'deleteRow': {
      const res = deleteTableRow(table, target.row);
      if (!res) return applyTableAction(view, target, 'deleteTable');
      nextData = res.table;
      focusRow = res.focusRow;
      break;
    }
    case 'deleteCol': {
      const res = deleteTableColumn(table, target.col);
      if (!res) return false;
      nextData = res.table;
      focusCol = res.focusCol;
      break;
    }
  }

  if (!nextData) return false;
  const markdown = serializeGfmTable(nextData, '\n');
  view.dispatch({
    changes: { from: table.from, to: table.to, insert: markdown },
    effects: focusTableCell.of({ from: table.from, row: focusRow, col: focusCol }),
    userEvent: 'input.table',
  });
  return true;
}
