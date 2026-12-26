import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { NoteNavMeta, VaultFile, VaultStatus } from '../../lib/api';
import { appendCaptureToNote } from '../../lib/capture';
import type { LinkTarget } from '../../lib/completion';
import { formatDate } from '../../lib/dates';
import { registerNoteDraft } from '../../lib/saving';
import { useToday } from '../../lib/useToday';
import { resolveHeadingWikilink } from '../../lib/headingLinks';
import { linkResolver } from '../../lib/links';
import { ErrorBoundary } from '../ErrorBoundary';
import { VaultSyncSheet } from '../sync/VaultSyncSheet';
import { MobileMoreDrawer, type MobileModuleId } from './MobileMoreDrawer';
import { MobileNotesBrowser } from './MobileNotesBrowser';
import { MobilePeriodicView, type MobileHabitItem, type MobilePeriod } from './MobilePeriodicView';
import { MobileQuickCapture, type QuickCaptureKind } from './MobileQuickCapture';
import { MobileTabBar, type MobileTabId } from './MobileTabBar';
import './mobile.css';

export interface MobileShellProps {
  vaultName: string;
  vaultRoot?: string;
  isNativeMobile: boolean;
  files: VaultFile[];
  folders?: readonly string[];
  texts: ReadonlyMap<string, string>;
  navMeta?: ReadonlyMap<string, NoteNavMeta>;
  timeZone?: string;
  preferFrontmatterTitle?: boolean;
  frontmatterTagsOnly?: boolean;
  habits: MobileHabitItem[];
  linkTargets: LinkTarget[];
  resolvePeriodicPath: (period: MobilePeriod, date: Date) => string;
  onSavePeriodicNote: (path: string, nextText: string, expected: string, exists: boolean) => Promise<void> | void;
  onSaveNote: (path: string, nextText: string, expected: string) => Promise<void> | void;
  onCreateNote: (title: string) => Promise<string | undefined> | void;
  onToggleHabit?: (habitId: string) => void;
  onOpenModuleView: (module: Exclude<MobileModuleId, 'sync'>) => void;
  onVaultChanged?: (status: VaultStatus) => Promise<void> | void;
  onSynced?: () => Promise<void> | void;
  activeModuleTitle?: string;
  featureContent?: ReactNode;
}

function formatMobileQuickCapture(todayText: string, kind: QuickCaptureKind, text: string): string {
  const capturedAt = Date.now();
  if (kind === 'link') {
    return appendCaptureToNote(todayText, { capturedAt, url: text }).text;
  }
  if (kind === 'note') {
    return appendCaptureToNote(todayText, { capturedAt, text }).text;
  }
  const appended = appendCaptureToNote(todayText, { capturedAt, text });
  const singleLine = text.replace(/[\r\n]+/g, ' ').trim();
  return appended.text.replace(appended.entry, `- [ ] ${singleLine} ^${appended.blockId}`);
}

export function MobileShell({
  vaultName,
  vaultRoot,
  isNativeMobile,
  files,
  folders,
  texts,
  navMeta,
  timeZone,
  preferFrontmatterTitle,
  frontmatterTagsOnly,
  habits,
  linkTargets,
  resolvePeriodicPath,
  onSavePeriodicNote,
  onSaveNote,
  onCreateNote,
  onToggleHabit,
  onOpenModuleView,
  onVaultChanged,
  onSynced,
  activeModuleTitle,
  featureContent,
}: MobileShellProps) {
  const [tab, setTab] = useState<MobileTabId>('today');
  const [period, setPeriod] = useState<MobilePeriod>('day');
  const todayDate = useToday();
  const [selectedDate, setSelectedDate] = useState<Date>(() => todayDate);
  const [activeNotePath, setActiveNotePath] = useState<string | undefined>(undefined);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [showingFeature, setShowingFeature] = useState(false);

  const filePathSet = useMemo(() => new Set(files.map((f) => f.path)), [files]);
  const effectivePeriod: MobilePeriod = tab === 'today' ? 'day' : period;
  const effectiveDate = tab === 'today' ? todayDate : selectedDate;
  const periodicNotePath = resolvePeriodicPath(effectivePeriod, effectiveDate);
  const periodicExists = filePathSet.has(periodicNotePath);
  const periodicText = texts.get(periodicNotePath) ?? `# ${formatDate(effectiveDate, 'YYYY-MM-DD')}\n\n## Focus\n\n`;

  // Register active mobile periodic/note draft so background operations never collide with mobile edits.
  const activeDraftPath = tab === 'today' || tab === 'periodic' ? periodicNotePath : tab === 'notes' ? activeNotePath : undefined;
  useEffect(() => {
    if (!activeDraftPath) return;
    const handle = registerNoteDraft(activeDraftPath, 'editing');
    return () => handle.release();
  }, [activeDraftPath]);
  const todayPath = resolvePeriodicPath('day', todayDate);
  const todayExists = filePathSet.has(todayPath);
  const todayText = texts.get(todayPath) ?? `# ${formatDate(todayDate, 'YYYY-MM-DD')}\n\n## Focus\n\n`;
  const noteCount = useMemo(() => files.filter((f) => f.kind === 'note').length, [files]);

  const handleSelectTab = (next: MobileTabId) => {
    if (next === 'more') {
      setMoreOpen(true);
      return;
    }
    setShowingFeature(false);
    setTab(next);
    if (next === 'today') {
      setPeriod('day');
      setSelectedDate(todayDate);
    }
  };

  const handleSelectModule = (module: MobileModuleId) => {
    if (module === 'sync') {
      setSyncOpen(true);
      return;
    }
    setShowingFeature(true);
    setTab('more');
    onOpenModuleView(module);
  };

  const handleQuickCapture = async ({ kind, text }: { kind: QuickCaptureKind; text: string }) => {
    const next = formatMobileQuickCapture(todayText, kind, text);
    await onSavePeriodicNote(todayPath, next, todayText, todayExists);
  };

  const resolveFile = useMemo(() => linkResolver(files), [files]);
  const handleOpenWikiLink = (target: string) => {
    const resolved = resolveHeadingWikilink(target, resolveFile, activeNotePath ?? '');
    if (resolved.file && resolved.file.kind === 'note') {
      setShowingFeature(false);
      setTab('notes');
      setActiveNotePath(resolved.file.path);
    }
  };

  return (
    <div className="mobile-shell" data-testid="mobile-shell">
      <header className="mobile-header">
        <div className="mobile-header-left">
          {showingFeature && (
            <button
              type="button"
              className="mobile-icon-btn"
              aria-label="Back to Today"
              onClick={() => {
                setShowingFeature(false);
                setTab('today');
              }}
              data-testid="mobile-feature-back"
            >
              ‹ Today
            </button>
          )}
          <div className="mobile-header-brand">
            <h1 className="mobile-header-title">{showingFeature && activeModuleTitle ? activeModuleTitle : vaultName}</h1>
            <p className="mobile-header-subtitle">
              {tab === 'today'
                ? formatDate(todayDate, 'dddd, D MMM')
                : tab === 'periodic'
                  ? `${effectivePeriod[0]?.toUpperCase()}${effectivePeriod.slice(1)} Periodic`
                  : tab === 'notes'
                    ? `${noteCount} Notes`
                    : activeModuleTitle ?? 'Workspace'}
            </p>
          </div>
        </div>
        <div className="mobile-header-actions">
          <button
            type="button"
            className="mobile-icon-btn is-accent"
            aria-label="Vault Sync"
            onClick={() => setSyncOpen(true)}
            data-testid="mobile-sync-trigger"
          >
            ⇄ Sync
          </button>
        </div>
      </header>

      <main className={`mobile-content ${showingFeature ? 'is-feature-host' : ''}`} data-testid="mobile-content">
        {showingFeature && featureContent ? (
          featureContent
        ) : tab === 'today' || tab === 'periodic' ? (
          <MobilePeriodicView
            period={effectivePeriod}
            date={effectiveDate}
            notePath={periodicNotePath}
            noteText={periodicText}
            noteExists={periodicExists}
            habits={habits}
            linkTargets={linkTargets}
            showPeriodSwitcher={tab === 'periodic'}
            onChangePeriod={(nextPeriod) => setPeriod(nextPeriod)}
            onChangeDate={(nextDate) => {
              setSelectedDate(nextDate);
              if (tab === 'today') setTab('periodic');
            }}
            onSaveText={onSavePeriodicNote}
            onToggleHabit={onToggleHabit}
            onOpenWikiLink={handleOpenWikiLink}
          />
        ) : (
          <MobileNotesBrowser
            vaultRoot={vaultRoot}
            files={files}
            folders={folders}
            texts={texts}
            navMeta={navMeta}
            todayIso={formatDate(todayDate, 'YYYY-MM-DD')}
            timeZone={timeZone}
            preferFrontmatterTitle={preferFrontmatterTitle}
            frontmatterTagsOnly={frontmatterTagsOnly}
            activeNotePath={activeNotePath}
            linkTargets={linkTargets}
            onSelectNote={setActiveNotePath}
            onSaveNote={onSaveNote}
            onCreateNote={onCreateNote}
            onOpenWikiLink={handleOpenWikiLink}
          />
        )}
      </main>

      <MobileTabBar active={tab} onSelect={handleSelectTab} onQuickCapture={() => setCaptureOpen(true)} />

      <MobileQuickCapture
        open={captureOpen}
        todayLabel={formatDate(todayDate, 'D MMM')}
        onClose={() => setCaptureOpen(false)}
        onCapture={handleQuickCapture}
      />

      <MobileMoreDrawer open={moreOpen} onClose={() => setMoreOpen(false)} onSelect={handleSelectModule} />

      <ErrorBoundary label="Vault Sync">
        <VaultSyncSheet
          open={syncOpen}
          vaultName={vaultName}
          vaultRoot={vaultRoot}
          isMobile={isNativeMobile}
          onClose={() => setSyncOpen(false)}
          onVaultChanged={onVaultChanged}
          onSynced={onSynced}
          onOpenNote={(path) => {
            setShowingFeature(false);
            setTab('notes');
            setActiveNotePath(path);
          }}
        />
      </ErrorBoundary>
    </div>
  );
}
