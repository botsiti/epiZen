import { type ReactNode, useMemo, useState } from 'react';
import type { VaultFile, VaultStatus } from '../../lib/api';
import type { LinkTarget } from '../../lib/completion';
import { formatDate, today } from '../../lib/dates';
import { VaultSyncSheet } from '../sync/VaultSyncSheet';
import { MobileMoreDrawer, type MobileModuleId } from './MobileMoreDrawer';
import { MobileNotesBrowser } from './MobileNotesBrowser';
import { MobilePeriodicView, type MobileHabitItem, type MobilePeriod } from './MobilePeriodicView';
import { MobileQuickCapture, type QuickCaptureKind } from './MobileQuickCapture';
import { MobileTabBar, type MobileTabId } from './MobileTabBar';
import './mobile.css';

export interface MobileShellProps {
  vaultName: string;
  isNativeMobile: boolean;
  files: VaultFile[];
  texts: ReadonlyMap<string, string>;
  habits: MobileHabitItem[];
  linkTargets: LinkTarget[];
  resolvePeriodicPath: (period: MobilePeriod, date: Date) => string;
  onSavePeriodicNote: (path: string, nextText: string, expected: string, exists: boolean) => Promise<void> | void;
  onSaveNote: (path: string, nextText: string, expected: string) => Promise<void> | void;
  onCreateNote: (title: string) => Promise<string | undefined> | void;
  onToggleHabit?: (habitId: string) => void;
  onOpenModuleView: (module: Exclude<MobileModuleId, 'sync'>) => void;
  onVaultChanged?: (status: VaultStatus) => void;
  onSynced?: () => void;
  activeModuleTitle?: string;
  featureContent?: ReactNode;
}

export function MobileShell({
  vaultName,
  isNativeMobile,
  files,
  texts,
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
  const [selectedDate, setSelectedDate] = useState<Date>(() => today());
  const [activeNotePath, setActiveNotePath] = useState<string | undefined>(undefined);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [showingFeature, setShowingFeature] = useState(false);

  const effectivePeriod: MobilePeriod = tab === 'today' ? 'day' : period;
  const effectiveDate = tab === 'today' ? today() : selectedDate;
  const periodicNotePath = useMemo(
    () => resolvePeriodicPath(effectivePeriod, effectiveDate),
    [effectiveDate, effectivePeriod, resolvePeriodicPath],
  );
  const periodicExists = useMemo(
    () => files.some((f) => f.path === periodicNotePath),
    [files, periodicNotePath],
  );
  const periodicText = texts.get(periodicNotePath) ?? `# ${formatDate(effectiveDate, 'YYYY-MM-DD')}\n\n## Focus\n\n`;

  const todayDate = today();
  const todayPath = resolvePeriodicPath('day', todayDate);
  const todayExists = files.some((f) => f.path === todayPath);
  const todayText = texts.get(todayPath) ?? `# ${formatDate(todayDate, 'YYYY-MM-DD')}\n\n## Focus\n\n`;

  const handleSelectTab = (next: MobileTabId) => {
    if (next === 'more') {
      setMoreOpen(true);
      return;
    }
    setShowingFeature(false);
    setTab(next);
    if (next === 'today') {
      setPeriod('day');
      setSelectedDate(today());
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
    const line = kind === 'task' ? `- [ ] ${text}` : kind === 'link' ? `- [Link](${text})` : `- ${text}`;
    const trimmed = todayText.endsWith('\n') ? todayText : `${todayText}\n`;
    const next = `${trimmed}${line}\n`;
    await onSavePeriodicNote(todayPath, next, todayText, todayExists);
  };

  const handleOpenWikiLink = (target: string) => {
    const clean = target.trim().toLowerCase();
    const match = files.find((file) => {
      const base = file.path.split('/').pop()?.replace(/\.md$/i, '').toLowerCase();
      return file.path.toLowerCase() === clean || base === clean;
    });
    if (match) {
      setShowingFeature(false);
      setTab('notes');
      setActiveNotePath(match.path);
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
                    ? `${files.filter((f) => f.kind === 'note').length} Notes`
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
            files={files}
            texts={texts}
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

      <VaultSyncSheet
        open={syncOpen}
        vaultName={vaultName}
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
    </div>
  );
}
