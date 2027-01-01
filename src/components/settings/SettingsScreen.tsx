import { AgentAccess } from '../connector/AgentAccess';
import { capturePreferences, type CapturePreferences } from '../../lib/capturePreferences';
import { editorPreferences, type EditorPreferences } from '../../lib/editorPreferences';
import { useAutosave } from '../useAutosave';
import { ErrorBoundary } from '../ErrorBoundary';
import { Select } from '../Select';
import { CORE_PLUGINS, manifests, type PluginId } from '../../lib/pluginCatalog';
import { PluginSurface } from '../workspace/PluginDisplay';
import type { WallpaperLibrary } from './useWallpapers';
import { CalendarImportPreferences, DailyTaskVisibility } from './CalendarImportPreferences';
import { CategoryCalendarPreferences } from './CategoryCalendarPreferences';
import type { CategoryCalendars } from '../../lib/categoryCalendars';
import { NO_CALENDAR_IMPORT, type DailyCalendarImport } from '../../lib/dailyCalendarImport';
import { CalendarZonePicker } from '../calendar/CalendarZonePicker';
import { HomepagePreferences } from './HomepagePreferences';
import { LibraryPreferences } from './LibraryPreferences';
import { FileLocationPreferences } from './FileLocationPreferences';
import { SettingsToolbar } from './SettingsToolbar';
import { SECTIONS, type Section } from './settingsSections';
import { DailyTaskCategories } from './DailyTaskCategories';
import { QuestRuleFields } from './QuestRuleFields';
import { CategoryNameError, editQuestPreferences, saveQuestPreferences, type QuestPreferences } from '../../lib/questPreferences';
import type { QuestRulesDocument } from './useQuestRules';
import type { RewardSettings } from '../../lib/rewardRules';
import { AppearancePreferences } from './AppearancePreferences';
import type { Appearance } from '../../lib/appearance';
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { today } from '../../lib/dates';
import { DEFAULT_LIFETIME_YEARS, parseBirthDate, validLifetimeYears } from '../../lib/home';
import { DEFAULT_RECOGNITION, periodicNamingError, type Period, type PeriodicRecognition, type PeriodicSettings, type PeriodicFeatures } from '../../lib/periodic';
import type { VaultFile } from '../../lib/api';
import { PeriodicFolders, PeriodicRecognitionFields } from '../periodic/PeriodicPreferences';
import { type PodcastSettings } from '../../lib/podcasts';
import type { UserKeys } from '../workspace/fileShortcuts';
import { ShortcutReference } from '../workspace/ShortcutReference';
import { DEFAULT_SOURCES, DEFAULT_STOREFRONT, type AlbumStorefront, type LibrarySources } from '../../lib/librarySources';
import { DEFAULT_FILE_PREFERENCES, folderProblem, type FilePreferences } from '../../lib/filePreferences';
import { DEFAULT_NAVIGATOR_PREFERENCES } from '../../lib/navigator/preferences';
import type { NavigatorPreferences } from '../../lib/navigator/types';
import { SettingRow } from './SettingRow';
import { DailyImport } from './DailyImport';
import { ALL_PLUGINS, DEFAULT_HOME_SECTIONS, DEFAULT_LANGUAGE_SETTINGS, DEFAULT_SYNTHESIS_SETTINGS, checkInSettings, effectivePlugins, normalizeLanguageSettings, normalizeSynthesisSettings, setPlugin, type PluginConfiguration, type PluginSettings, type HomeSections, type LanguageSettings, type SynthesisSettings as SynthesisPreferences } from '../../lib/plugins';
import type { AssistantSettings } from '../../lib/assistant/types';
import { SynthesisSettings } from './SynthesisSettings';
import { languageFolderProblem } from '../../lib/language/types';
import { PluginOptions, PluginPreferences } from './PluginPreferences';
import { pluginDisplays, type PluginDisplays } from '../../lib/pluginDisplay';
import './settings.css';
import './questRules.css';

export interface SettingsDraft {
  capture?: CapturePreferences;
  editor?: EditorPreferences;
  calendarImport?: DailyCalendarImport;
  categoryCalendars?: CategoryCalendars;
  calendarTimeZone?: string | null;
  rewards?: { revision: number; value: RewardSettings };
  pluginDisplay?: PluginDisplays;
  plugins?: PluginSettings;
  homeSections?: HomeSections;
  language?: LanguageSettings;
  synthesis?: SynthesisPreferences;
  recognition?: PeriodicRecognition;
  periodic: PeriodicSettings;
  autoCreateDaily?: boolean;
  birthDate: string;
  lifetimeYears: number;
  podcasts: PodcastSettings;
  features: PeriodicFeatures;
  sources: LibrarySources;
  albumStorefront?: AlbumStorefront;
  fileDefaults: FilePreferences;
  navigator?: NavigatorPreferences;
}
interface Props {
  capture?: CapturePreferences;
  editor?: EditorPreferences;
  fileKeys?: UserKeys;
  onSaveFileKeys?: (keys: UserKeys) => Promise<void>;
  wallpaperLibrary?: WallpaperLibrary;
  calendarTimeZone?: string;
  calendarImport?: DailyCalendarImport;
  categoryCalendars?: CategoryCalendars;
  planCalendars?: Record<string, string>;
  taskCategories?: string[];
  rewardDocument?: QuestRulesDocument;
  rewardError?: string;
  retryRewards?: () => void;
  rewardDate?: string;
  observedTags?: string[];
  appearance?: Appearance; onSaveAppearance?: (value: Appearance) => Promise<void>; appearanceError?: string;
  habitSettings?: ReactNode;
  languageReview?: ReactNode;
  synthesisAssistant?: { value: AssistantSettings; onSave: (value: AssistantSettings) => Promise<void> };
  timerSettings?: () => ReactNode;
  menuBarNotice?: ReactNode;
  pluginDisplay?: PluginDisplays;
  initialSection?: Section;
  plugins?: PluginSettings;
  homeSections?: HomeSections;
  language?: LanguageSettings;
  synthesis?: SynthesisPreferences;
  periodic: PeriodicSettings;
  autoCreateDaily?: boolean;
  birthDate: string;
  lifetimeYears?: number;
  podcasts: PodcastSettings;
  folders: string[];
  features: PeriodicFeatures;
  sources?: LibrarySources;
  albumStorefront?: AlbumStorefront;
  fileDefaults?: FilePreferences;
  navigatorPrefs?: NavigatorPreferences;
  recognition?: PeriodicRecognition;
  files?: VaultFile[];
  texts?: ReadonlyMap<string, string>;
  onSave: (settings: SettingsDraft) => Promise<void>;
}

function ExistingNotes({ children }: { children: ReactNode }) {
  // The matcher indexes every note and offers each filename in a datalist. Mount
  // on first use, then keep the fields intact when the disclosure is closed.
  const [visited, setVisited] = useState(false);
  return <details className="preferences-disclosure" onToggle={(event) => {
    if (event.currentTarget.open) setVisited(true);
  }}>
    <summary><span><strong>Review existing notes</strong><small>Resolve duplicate dates or link a note with an unusual name.</small></span></summary>
    {visited && <div className="preferences-disclosure-body">{children}</div>}
  </details>;
}

export function SettingsScreen({ capture, editor, fileKeys, onSaveFileKeys, menuBarNotice, habitSettings, timerSettings, wallpaperLibrary, calendarTimeZone, calendarImport, categoryCalendars, planCalendars, taskCategories, rewardDocument, rewardError, retryRewards, rewardDate, observedTags = [], appearance, onSaveAppearance, appearanceError, languageReview, synthesisAssistant, periodic, autoCreateDaily = true, birthDate, lifetimeYears = DEFAULT_LIFETIME_YEARS, podcasts, features, folders, recognition, plugins, pluginDisplay, initialSection, homeSections = DEFAULT_HOME_SECTIONS, language, synthesis, sources = DEFAULT_SOURCES, albumStorefront = DEFAULT_STOREFRONT, fileDefaults = DEFAULT_FILE_PREFERENCES, navigatorPrefs, files = [], texts = new Map(), onSave }: Props) {
  const id = useId();
  const heading = useRef<HTMLElement>(null);
  const [section, setSection] = useState<Section>(initialSection ?? (plugins ? 'plugins' : 'periodic'));
  const [seenSection, setSeenSection] = useState(initialSection);
  if (initialSection !== seenSection) { setSeenSection(initialSection); if (initialSection) setSection(initialSection); }
  const [shortcutQuery, setShortcutQuery] = useState('');
  const [pluginDraft, setPluginDraft] = useState<PluginConfiguration>(() => ({ enabled: plugins ?? ALL_PLUGINS, home: homeSections, checks: checkInSettings(features.checkIns), display: pluginDisplay ?? pluginDisplays(), language: language ?? DEFAULT_LANGUAGE_SETTINGS, synthesis: synthesis ?? DEFAULT_SYNTHESIS_SETTINGS }));
  const [selectedPeriod, setSelectedPeriod] = useState<Period>('day');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(periodic);
  const [autoDailyDraft, setAutoDailyDraft] = useState(autoCreateDaily);
  const [recognitionDraft, setRecognitionDraft] = useState(recognition ?? DEFAULT_RECOGNITION);
  const [captureDraft, setCaptureDraft] = useState<CapturePreferences>();
  const captureValue = captureDraft ?? capture ?? capturePreferences();
  const [editorDraft, setEditorDraft] = useState<EditorPreferences>();
  const editorValue = editorDraft ?? editor ?? editorPreferences();
  const [importsDraft, setImportsDraft] = useState<DailyCalendarImport>();
  const [categoryCalendarsDraft, setCategoryCalendarsDraft] = useState<CategoryCalendars>();
  const [zoneDraft, setZoneDraft] = useState<string | null>();
  const [years, setYears] = useState(String(lifetimeYears));
  const [birth, setBirth] = useState(birthDate);
  const [featureDraft, setFeatureDraft] = useState(features);
  const [podcastDraft, setPodcastDraft] = useState(podcasts);
  const [sourceDraft, setSourceDraft] = useState(sources);
  const [storefrontDraft, setStorefrontDraft] = useState<AlbumStorefront>(albumStorefront);
  const [appearanceDraft, setAppearanceDraft] = useState<Appearance>();
  const [fileDraft, setFileDraft] = useState(fileDefaults);
  const [navDraft, setNavDraft] = useState<NavigatorPreferences>();
  const navValue = navDraft ?? navigatorPrefs ?? DEFAULT_NAVIGATOR_PREFERENCES;
  const [saving, setSaving] = useState(false);
  const [state, setState] = useState<{ saved?: boolean; error?: string }>({});
  const initialRules = useMemo(() => rewardDocument && rewardDate ? editQuestPreferences(rewardDocument.value, rewardDocument.revision, rewardDate, observedTags) : undefined, [rewardDocument, rewardDate, observedTags]);
  const [rulesDraft, setRulesDraft] = useState<QuestPreferences>();
  // useQuestRules returns the exact value it wrote. Only that acknowledgement
  // can advance a draft edited while its previous save was in flight.
  const submittedRules = useRef<RewardSettings | undefined>(undefined);
  const rules = rulesDraft ?? initialRules;
  const isBlankNewCategory = (item: QuestPreferences['categories'][number], base: QuestPreferences['base']) =>
    !item.tag.trim() && !item.aliases.length && !base.categories.some((category) => category.id === item.id);
  const { schedule } = useAutosave('preferences');
  const [revision, setRevision] = useState(0);
  const revisionRef = useRef(0);
  const deferredRewardsRef = useRef(false);
  const changed = () => {
    revisionRef.current += 1;
    setState({});
    setRevision(revisionRef.current);
  };
  const save = async (): Promise<string | undefined> => {
    const startedRevision = revisionRef.current;
    const broken = periodicNamingError(draft);
    if (broken) { setSection('periodic'); setState({ error: broken }); return 'Settings'; }
    const born = parseBirthDate(birth);
    if (birth.trim() && (!born || born > today())) { setSection('home'); setState({ error: 'Enter a birth date in the past, such as 1990-04-21.' }); return 'Settings'; }
    if (!validLifetimeYears(Number(years))) { setSection('home'); setState({ error: 'Enter a positive whole number of years within the calendar range.' }); return 'Settings'; }
    const invalidFolder = folderProblem(fileDraft.noteFolder) ?? folderProblem(fileDraft.folderParent) ?? folderProblem(fileDraft.attachmentFolder);
    if (invalidFolder) { setSection('files'); setState({ error: invalidFolder }); return 'Settings'; }
    const invalidLanguageFolder = languageFolderProblem(pluginDraft.language.folders.english);
    if (invalidLanguageFolder) { if (section !== 'plugins' && section !== 'language') setSection('language'); setState({ error: invalidLanguageFolder }); return 'Settings'; }
    const keepBlankCategory = Boolean(rulesDraft?.categories.some((item) => isBlankNewCategory(item, rulesDraft.base)));
    let rewards: SettingsDraft['rewards'];
    if (rulesDraft && !keepBlankCategory) {
      try {
        if (rewardDate && rulesDraft.effectiveFrom < rewardDate) throw new Error(`The next available date for XP changes is ${rewardDate}. Retry to apply the rules from that day.`);
        const confirmed = rewardDocument?.value && rewardDocument.value === submittedRules.current
          && rewardDocument.revision > rulesDraft.revision
          ? { ...rulesDraft, base: rewardDocument.value, revision: rewardDocument.revision }
          : rulesDraft;
        rewards = { revision: confirmed.revision, value: saveQuestPreferences(confirmed, observedTags) };
        submittedRules.current = rewards.value;
      } catch (error) {
        if (rewardDate && rulesDraft.effectiveFrom < rewardDate) setRulesDraft({ ...rulesDraft, effectiveFrom: rewardDate });
        if (error instanceof CategoryNameError) { setSection('periodic'); setSelectedPeriod('day'); }
        else setSection('quests');
        setState({ error: error instanceof Error ? error.message : String(error) }); return 'Settings';
      }
    } else if (keepBlankCategory) {
      deferredRewardsRef.current = true;
    }
    setSaving(true); setState({});
    try {
      const nextFeatures = plugins ? { ...featureDraft, habits: pluginDraft.enabled.habits, thoughtRecords: pluginDraft.enabled.cbt, checkIns: { ...pluginDraft.checks, enabled: pluginDraft.enabled.checkins } } : featureDraft;
      const nextLanguage = normalizeLanguageSettings(pluginDraft.language);
      const nextSynthesis = normalizeSynthesisSettings(pluginDraft.synthesis);
      await onSave({ ...(captureDraft ? { capture: captureDraft } : {}), ...(editorDraft ? { editor: editorDraft } : {}), ...(importsDraft ? { calendarImport: importsDraft } : {}), ...(categoryCalendarsDraft !== undefined ? { categoryCalendars: categoryCalendarsDraft } : {}), ...(zoneDraft !== undefined ? { calendarTimeZone: zoneDraft } : {}), ...(rewards ? { rewards } : {}), ...(plugins ? { plugins: pluginDraft.enabled, homeSections: pluginDraft.home, pluginDisplay: pluginDraft.display, language: nextLanguage, synthesis: nextSynthesis } : { ...(language ? { language: nextLanguage } : {}), ...(synthesis ? { synthesis: nextSynthesis } : {}) }), ...(recognition ? { recognition: recognitionDraft } : {}), periodic: draft, autoCreateDaily: autoDailyDraft, birthDate: birth.trim(), lifetimeYears: Number(years), podcasts: podcastDraft, features: nextFeatures, sources: sourceDraft, fileDefaults: fileDraft, ...(navDraft ? { navigator: navDraft } : {}) });
      if (rewards) deferredRewardsRef.current = false;
      if (revisionRef.current === startedRevision) {
        // Adding a blank category defers persistence but is still a new draft.
        if (!keepBlankCategory) setRulesDraft(current => current === rulesDraft ? undefined : current);
        setCaptureDraft(undefined); setEditorDraft(undefined); setZoneDraft(undefined); setImportsDraft(undefined); setCategoryCalendarsDraft(undefined); setNavDraft(undefined); setState({ saved: true });
      }
    } catch (error) { setState({ error: String(error) }); return 'Settings'; }
    finally { setSaving(false); }
    return undefined;
  };
  const describe = () => JSON.stringify({ periodic: draft, autoCreateDaily: autoDailyDraft, birth, years, plugins: pluginDraft, recognition: recognitionDraft, sources: sourceDraft, albumStorefront: storefrontDraft, podcasts: podcastDraft, files: fileDraft, rewards: rulesDraft, features: featureDraft, zone: zoneDraft, calendarImport: importsDraft, categoryCalendars: categoryCalendarsDraft, capture: captureDraft, editor: editorDraft }, null, 2);
  const recoveryText = useRef(describe);
  const saveLatest = useRef(save);
  useLayoutEffect(() => { saveLatest.current = save; recoveryText.current = describe; });
  useLayoutEffect(() => {
    if (revision) schedule(() => saveLatest.current(), () => recoveryText.current());
  }, [revision, schedule]);
  const active = SECTIONS.find((item) => item.id === section)!;
  const focusAfterNavigation = useRef(false);
  const showHeading = () => {
    heading.current?.closest('.main')?.scrollTo?.(0, 0);
    if (focusAfterNavigation.current) heading.current?.focus({ preventScroll: true });
    focusAfterNavigation.current = false;
  };
  useLayoutEffect(showHeading, [section]);
  const navigate = (next: Section) => { setSection(next); setQuery(''); setShortcutQuery(''); };
  const chooseSection = (next: Section) => {
    // Focus during layout so a later frame cannot interrupt typing in the new section.
    focusAfterNavigation.current = true;
    if (next === section) showHeading();
    navigate(next);
  };
  const owner = Object.hasOwn(manifests, section) ? section as PluginId : undefined;
  const running = effectivePlugins(pluginDraft.enabled);
  const liveSettings = section === 'habits' || section === 'timer';
  const period = section === 'periodic' ? selectedPeriod : undefined;
  const changeRules = (next: QuestPreferences, options?: { deferSave?: boolean }) => {
    setRulesDraft(next);
    const hasBlank = next.categories.some((item) => isBlankNewCategory(item, next.base));
    if (!options?.deferSave || (!hasBlank && deferredRewardsRef.current)) changed();
  };
  const manageCategories = () => { navigate('periodic'); setSelectedPeriod('day'); };
  const rulesStatus = rewardError
    ? <p role="alert">{rewardError} <button type="button" className="quiet-button" onClick={retryRewards}>Retry settings</button></p>
    : <p role="status">Loading categories and rewards…</p>;
  const setReading = (next: PeriodicRecognition) => { setRecognitionDraft(next); changed(); };
  const inlinePlugin = CORE_PLUGINS.find((plugin) => plugin.id === section && !plugin.setup);
  const taskVisibility = {
    value: importsDraft ?? calendarImport ?? NO_CALENDAR_IMPORT,
    categories: taskCategories ?? [],
    onChange: (next: DailyCalendarImport) => { setImportsDraft(next); changed(); },
  };
  const pluginControls = {
    folders,
    value: pluginDraft,
    onChange: (next: PluginConfiguration) => { setPluginDraft(next); changed(); },
    onSetup: navigate,
    onHotkeys: () => { navigate('hotkeys'); setShortcutQuery('highlighter'); },
    calendarMappingControl: running.calendar && taskCategories && (
      <CategoryCalendarPreferences
        value={categoryCalendarsDraft ?? categoryCalendars ?? {}}
        legacyPlanCalendars={planCalendars}
        categories={taskCategories}
        onChange={(next) => { setCategoryCalendarsDraft(next); changed(); }}
      />
    ),
    calendarImportControl: running.calendar && running.periodic && taskCategories && <CalendarImportPreferences {...taskVisibility} />,
    calendarZoneControl: <CalendarZonePicker value={zoneDraft === undefined ? calendarTimeZone : zoneDraft ?? undefined} instant={today().getTime()}
      onSave={(zone) => { setZoneDraft(zone ?? null); changed(); return Promise.resolve(); }} />,
  };
  return <section className="preferences" data-testid="settings" data-section={section} data-save-state={saving ? 'saving' : state.error ? 'failed' : state.saved ? 'saved' : 'idle'}>
    <div className="settings-layout">
    <SettingsToolbar section={section} query={query} onQuery={setQuery} onNavigate={chooseSection} error={state.error} onRetry={changed} />
    <div className="preferences-main">
      <header className="preferences-heading" ref={heading} tabIndex={-1} aria-label={active.title}>
        <h2>{active.title}</h2>
        <div className="preferences-heading-end">
          <span role="status" aria-live="polite" className={`save-state${state.saved && !saving && !state.error ? ' is-saved' : ''}`} data-testid="settings-save-status">
            {saving ? 'Saving…' : state.saved ? 'Saved' : ''}
          </span>
          {section === 'plugins' && <div className="preferences-plugin-count"><strong>{Object.values(pluginDraft.enabled).filter(Boolean).length}</strong>
            <span>of {Object.keys(pluginDraft.enabled).length} enabled</span></div>}
          {owner && plugins && <label className="preferences-plugin-toggle">
            <span>{!pluginDraft.enabled[owner] ? 'Disabled' : running[owner] ? 'Enabled' : 'Paused'}</span>
            <input type="checkbox" role="switch" className="preference-switch" aria-label={`Enable ${active.title}`}
              checked={pluginDraft.enabled[owner]} onChange={(event) => { setPluginDraft({ ...pluginDraft, enabled: setPlugin(pluginDraft.enabled, owner, event.target.checked) }); changed(); }} />
          </label>}
        </div>
      </header>
      <ErrorBoundary key={section} label={active.title + ' settings'}>
      {liveSettings ? <PluginSurface id={section}>{running[section] && (!plugins || effectivePlugins(plugins)[section])
        ? section === 'habits' ? habitSettings : timerSettings?.()
        : <p className="preferences-footnote">Enable {active.title} to use these controls.</p>}</PluginSurface>
        : section === 'agents' ? <AgentAccess />
        : section === 'appearance' && appearance && onSaveAppearance ? <AppearancePreferences library={wallpaperLibrary} value={appearanceDraft ?? appearance} onChange={setAppearanceDraft} onSave={onSaveAppearance} nativeError={appearanceError} /> : section === 'hotkeys' ? <ShortcutReference initialQuery={shortcutQuery} fileKeys={fileKeys} onSave={onSaveFileKeys} /> : <form id={id} className="preferences-form" onSubmit={(event) => event.preventDefault()}>
        <fieldset className="preferences-fields">
          {(section === 'plugins' || section === 'menubar') && menuBarNotice}
          {section === 'editor' && <div className="preferences-card">
            <SettingRow title="Default view for notes" description="How existing Markdown notes open.">
              <Select
                aria-label="Default view for notes"
                value={editorValue.defaultView}
                align="end"
                onChange={(next) => {
                  setEditorDraft({ ...editorValue, defaultView: next === 'reading' ? 'reading' : 'editing' });
                  changed();
                }}
                options={[
                  { value: 'editing', label: 'Editing view' },
                  { value: 'reading', label: 'Reading view' },
                ]}
              />
            </SettingRow>
            <SettingRow title="Default editing mode" description="Live Preview shows formatting as you write. Source shows the Markdown.">
              <Select
                aria-label="Default editing mode"
                value={editorValue.editingMode}
                align="end"
                onChange={(next) => {
                  setEditorDraft({ ...editorValue, editingMode: next === 'source' ? 'source' : 'live' });
                  changed();
                }}
                options={[
                  { value: 'live', label: 'Live Preview' },
                  { value: 'source', label: 'Source mode' },
                ]}
              />
            </SettingRow>
          </div>}
          {section === 'plugins' && <PluginPreferences {...pluginControls} />}
          {section === 'language' && running.language && languageReview}
          {section === 'synthesis' && (running.synthesis
            ? <SynthesisSettings
                value={pluginDraft.synthesis}
                onChange={(next) => { setPluginDraft({ ...pluginDraft, synthesis: next }); changed(); }}
                assistant={synthesisAssistant?.value}
                onSaveAssistant={synthesisAssistant?.onSave}
              />
            : <p className="preferences-footnote">Enable Synthesis to configure AI provider and preferences.</p>)}
          {inlinePlugin && <div className="plugin-list"><PluginOptions {...pluginControls} plugin={inlinePlugin} /></div>}
          {period && <>
            <div className="preferences-periods" role="group" aria-label="Periodic note type">
              {(['day', 'week', 'month'] as const).map((value) => <button type="button" key={value} aria-pressed={period === value} data-testid={`settings-period-${value}`} onClick={() => setSelectedPeriod(value)}>{value === 'day' ? 'Daily' : value === 'week' ? 'Weekly' : 'Monthly'}</button>)}
            </div>
            {period === 'day' && taskCategories && <DailyTaskVisibility {...taskVisibility} />}
            {period === 'day' && (rules ? <DailyTaskCategories draft={rules} onChange={changeRules} onOpenCalendarSettings={() => navigate('calendar')} /> : rewardDate && rulesStatus)}
            <PeriodicFolders value={draft} periods={[period]} folders={folders} onChange={(next) => { setDraft(next); changed(); }} />
            {period === 'day' && (
              <section className="preferences-section" data-testid="settings-auto-daily-section">
                <div className="preferences-card">
                  <SettingRow
                    title="Create today’s note automatically"
                    description="Creates only today’s daily note at launch and local midnight when missing. Never creates missed past or future days."
                  >
                    <input
                      className="preference-switch"
                      type="checkbox"
                      role="switch"
                      aria-label="Create today’s note automatically"
                      data-testid="settings-auto-daily"
                      checked={autoDailyDraft}
                      onChange={(event) => {
                        setAutoDailyDraft(event.target.checked);
                        changed();
                      }}
                    />
                  </SettingRow>
                </div>
              </section>
            )}
            {period === 'day' && recognition && <DailyImport folders={folders} files={files} texts={texts} periodic={draft} value={recognitionDraft} onChange={setReading} />}
            {recognition && <ExistingNotes>
              <PeriodicRecognitionFields periodFilter={period} periodic={draft} value={recognitionDraft} files={files} texts={texts} onChange={setReading} key={period} />
            </ExistingNotes>}
            {period === 'day' && !plugins && <section className="preferences-section" data-testid="settings-features"><h3>On your daily dashboard</h3><div className="preferences-card">{([
              ['habits', 'Habits', 'Your daily routine, with progress across weeks and months.'],
              ['thoughtRecords', 'Thought records', 'A quiet space to work through a thought.'],
            ] as const).map(([key, label, description]) => <SettingRow key={key} title={label} description={description}><input className="preference-switch" type="checkbox" aria-label={label} data-testid={`settings-feature-${key}`} checked={featureDraft[key]} onChange={(event) => { setFeatureDraft({ ...featureDraft, [key]: event.target.checked }); changed(); }} /></SettingRow>)}</div></section>}
          </>}
          {section === 'home' && <HomepagePreferences birth={birth} years={years} sections={plugins && pluginDraft.home}
            onBirth={(next) => { setBirth(next); changed(); }} onYears={(next) => { setYears(next); changed(); }}
            onSections={(home) => { setPluginDraft({ ...pluginDraft, home }); changed(); }} />}
          {section === 'quests' && (rules ? <QuestRuleFields draft={rules} onManageCategories={manageCategories} onChange={changeRules} /> : rulesStatus)}
          {section === 'library' && <LibraryPreferences sources={sourceDraft} storefront={storefrontDraft} podcasts={podcastDraft}
            onSources={(next) => { setSourceDraft(next); changed(); }} onStorefront={(next) => { setStorefrontDraft(next); changed(); }} onPodcasts={(next) => { setPodcastDraft(next); changed(); }} />}
          {section === 'files' && <>
            <FileLocationPreferences value={fileDraft} folders={folders} onChange={(next) => { setFileDraft(next); changed(); }} />
            <section className="pref-group" data-testid="settings-navigator">
              <div className="pref-group-caption"><h3>Notebook Navigator</h3><p>Card display and tag indexing for this vault. Stored outside the vault in app settings.</p></div>
              <div>
                <SettingRow
                  title="Prefer frontmatter title in Navigator cards"
                  description="Shows a note’s frontmatter title property when present instead of its filename."
                >
                  <input
                    type="checkbox"
                    role="switch"
                    className="preference-switch"
                    aria-label="Prefer frontmatter title in Navigator cards"
                    data-testid="settings-nav-fm-title"
                    checked={navValue.preferFrontmatterTitle}
                    onChange={(event) => {
                      setNavDraft({ ...navValue, preferFrontmatterTitle: event.target.checked });
                      changed();
                    }}
                  />
                </SettingRow>
                <SettingRow
                  title="Frontmatter tags only"
                  description="Exclude inline #tags from the Navigator tag tree and card footers."
                >
                  <input
                    type="checkbox"
                    role="switch"
                    className="preference-switch"
                    aria-label="Frontmatter tags only"
                    data-testid="settings-nav-fm-tags"
                    checked={navValue.frontmatterTagsOnly}
                    onChange={(event) => {
                      setNavDraft({ ...navValue, frontmatterTagsOnly: event.target.checked });
                      changed();
                    }}
                  />
                </SettingRow>
              </div>
            </section>
            <section className="pref-group" data-testid="settings-captures">
              <div className="pref-group-caption"><h3>Captures</h3><p>Link metadata fetched only when you save a capture.</p></div>
              <div>
                <SettingRow
                  title="Fetch YouTube titles and thumbnails for captures"
                  description="Looks up the video title and channel on save and caches the thumbnail locally in _attachments/thumbs."
                >
                  <input
                    type="checkbox"
                    role="switch"
                    className="preference-switch"
                    aria-label="Fetch YouTube titles and thumbnails for captures"
                    data-testid="settings-capture-youtube"
                    checked={captureValue.fetchYoutubeMetadata}
                    onChange={(event) => {
                      setCaptureDraft({ ...captureValue, fetchYoutubeMetadata: event.target.checked });
                      changed();
                    }}
                  />
                </SettingRow>
              </div>
            </section>
          </>}
        </fieldset>
      </form>}
      </ErrorBoundary>
    </div>
    </div>
  </section>;
}
