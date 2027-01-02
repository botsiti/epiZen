import { lazy, memo, Suspense, type ReactNode } from 'react';
import type { VaultFile } from '../../lib/api';
import type { Graph } from '../../lib/graph';
import type { Backlink } from '../../lib/linkIndex';
import { noteTitle } from '../../lib/links';
import type { RelationshipGroup } from '../../lib/relationships';
import type { PanelId } from '../../lib/tabs';
import { Backlinks } from '../Backlinks';
import type { GraphActions, GraphSettingsProps } from '../GraphView';
import { RelationshipsSection } from '../RelationshipsSection';
import './workspace.css';

const GraphView = lazy(() => import('../GraphView').then((m) => ({ default: m.GraphView })));
const EMPTY_GROUPS: readonly RelationshipGroup[] = [];
const EMPTY_FILES: readonly VaultFile[] = [];

interface Props {
  outline?: ReactNode;
  onToggleOutline?: () => void;
  shortcuts?: ReactNode;
  graphEnabled?: boolean;
  graphControls: GraphSettingsProps & GraphActions;
  /** The note the tab in front shows, if it shows one. */
  note?: string;
  backlinks: Backlink[];
  outgoingRelationships?: readonly RelationshipGroup[];
  inverseRelationships?: readonly RelationshipGroup[];
  availableNotes?: readonly VaultFile[];
  /** The note and its neighbours. */
  graph?: Graph;
  closed: readonly PanelId[];
  onTogglePanel: (panel: PanelId) => void;
  /** `newTab` for a ⌘-click or a middle click. */
  onOpen: (path: string, newTab: boolean) => void;
  /** Opens a wikilink target (including `#Heading` links) from a source note. */
  onOpenLink?: (target: string, fromPath: string, newTab: boolean) => void;
  onAddRelationship?: (field: string, targetLink: string) => Promise<void> | void;
  onRemoveRelationship?: (field: string, rawTarget: string) => Promise<void> | void;
  /** When active, renders Neighborhood Mode inside the right sidebar. */
  neighborhoodPanel?: ReactNode;
  neighborhoodOpen?: boolean;
  onToggleNeighborhood?: () => void;
}

/** Beside the main pane, for the note in front: relationships, what links to it, and its local graph. */
export const RightSidebar = memo(function RightSidebar({
  outline,
  onToggleOutline,
  note,
  backlinks,
  outgoingRelationships = EMPTY_GROUPS,
  inverseRelationships = EMPTY_GROUPS,
  availableNotes = EMPTY_FILES,
  graph,
  graphControls,
  graphEnabled = true,
  closed,
  onTogglePanel,
  onOpen,
  onOpenLink,
  onAddRelationship,
  onRemoveRelationship,
  neighborhoodPanel,
  neighborhoodOpen = false,
  onToggleNeighborhood,
  shortcuts,
}: Props) {
  const neighbours = graph ? Math.max(0, graph.nodes.length - 1) : 0;
  const relationshipCount =
    outgoingRelationships.reduce((sum, group) => sum + group.items.length, 0) +
    inverseRelationships.reduce((sum, group) => sum + group.items.length, 0);
  const openTarget = onOpenLink ?? ((target: string, _from: string, newTab: boolean) => onOpen(target, newTab));

  return (
    <aside className="right-sidebar" aria-label="About the note in front" data-testid="right-sidebar" data-note={note ?? ''}>
      <div className="right-sidebar-head">
        <p className="eyebrow" title={note}>
          {note ? noteTitle(note) : 'No note in front'}
        </p>
        {onToggleOutline && <button type="button" className={'right-sidebar-mode-btn' + (outline ? ' is-active' : '')}
          aria-label="Outline" aria-pressed={!!outline} onClick={onToggleOutline}
          title={outline ? 'Close outline' : 'Outline'} data-testid="right-sidebar-outline-toggle">
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" aria-hidden="true">
            <path d="M7 5h10M7 10h10M7 15h10"/><path strokeWidth="2.3" d="M3 5h.01M3 10h.01M3 15h.01"/>
          </svg>
        </button>}
        {onToggleNeighborhood && (note || neighborhoodOpen) && (
          <button
            type="button"
            className={neighborhoodOpen ? 'right-sidebar-mode-btn is-active' : 'right-sidebar-mode-btn'}
            aria-label="Neighborhood"
            aria-keyshortcuts="Meta+Shift+N"
            aria-pressed={neighborhoodOpen}
            onClick={onToggleNeighborhood}
            title="Neighborhood Mode (⇧⌘N)"
            data-testid="right-sidebar-neighborhood-toggle"
          >
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="10" cy="10" r="2" fill="currentColor" />
              <circle cx="10" cy="3" r="1.8" /><circle cx="4" cy="15" r="1.8" /><circle cx="16" cy="15" r="1.8" />
              <path d="M10 5v3m-1 3-3.5 3m5.5-3 3.5 3" />
            </svg>
          </button>
        )}
      </div>
      {shortcuts}
      {neighborhoodPanel ?? outline ?? (
        <>
      <Panel
        id="relationships"
        title="Relationships"
        count={note ? relationshipCount : undefined}
        open={!closed.includes('relationships')}
        onToggle={onTogglePanel}
      >
        {note ? (
          <RelationshipsSection
            notePath={note}
            outgoingGroups={outgoingRelationships}
            inverseGroups={inverseRelationships}
            availableNotes={availableNotes}
            onOpen={openTarget}
            onAddRelationship={onAddRelationship}
            onRemoveRelationship={onRemoveRelationship}
          />
        ) : (
          <p className="panel-quiet">Open a note to see its relationships.</p>
        )}
      </Panel>
      <Panel id="backlinks" title="Backlinks" count={note ? backlinks.length : undefined} open={!closed.includes('backlinks')} onToggle={onTogglePanel}>
        {note ? <Backlinks links={backlinks} onOpen={onOpen} /> : <p className="panel-quiet">Open a note to see what links to it.</p>}
      </Panel>
      {graphEnabled && <Panel id="graph" title="Local graph" count={note && graph ? neighbours : undefined} open={!closed.includes('graph')} onToggle={onTogglePanel}>
        {note && graph ? (
          <>
            <Suspense fallback={null}>
              <GraphView key={note} graph={graph} center={note} compact {...graphControls} />
            </Suspense>
            <p className="panel-hint">{neighbours ? 'Drag a node to explore · ⌘-click to open a tab' : 'No visible connections.'}</p>
          </>
        ) : (
          <p className="panel-quiet">Open a note to see its neighbours.</p>
        )}
      </Panel>}
        </>
      )}
    </aside>
  );
});

interface PanelProps {
  id: PanelId;
  title: string;
  count?: number;
  open: boolean;
  onToggle: (panel: PanelId) => void;
  children: ReactNode;
}

function Panel({ id, title, count, open, onToggle, children }: PanelProps) {
  return (
    <section className={open ? 'panel is-open' : 'panel'} data-testid="panel" data-panel={id}>
      <button type="button" className="panel-head" onClick={() => onToggle(id)} aria-expanded={open} data-testid="panel-toggle" data-panel={id}>
        <span className={open ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
        <span className="panel-title">{title}</span>
        {count !== undefined && <span className="panel-count">{count}</span>}
      </button>
      {open && <div className="panel-body">{children}</div>}
    </section>
  );
}
