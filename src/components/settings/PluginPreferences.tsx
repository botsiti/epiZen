import { ToolbarPreferences } from './ToolbarPreferences';
import { useId, useState, type ReactNode } from 'react';
import { CHECK_INS, HOME_SECTIONS, CORE_PLUGINS, effectivePlugins, setPlugin, type CheckInSettings, type HomeSections, type LanguageSettings, type PluginConfiguration, type PluginId, type PluginSettings } from '../../lib/plugins';
import { PreferenceIcon } from './icons';
import { Select } from '../Select';
import './plugins.css';
import { hasPluginShortcut, type PluginDisplays } from '../../lib/pluginDisplay';
import { manifests, pluginDependencies, type PluginSetupPage } from '../../lib/pluginCatalog';

interface Props { onHotkeys?: () => void; folders?: string[]; calendarImportControl?: ReactNode; calendarMappingControl?: ReactNode; calendarZoneControl?: ReactNode; value: PluginConfiguration; onChange: (next: PluginConfiguration) => void; onSetup?: (section: PluginSetupPage) => void }
function SidebarShortcut({ plugin, value, onChange }: Pick<Props, 'value' | 'onChange'> & { plugin: (typeof CORE_PLUGINS)[number] }) {
  const { display } = value;
  const current = display[plugin.id];
  if (!hasPluginShortcut(plugin.id)) return null;
  return <label className="plugin-placement">Sidebar shortcut
    <Select
      aria-label={plugin.name + ' sidebar shortcut'}
      value={current.placement}
      onChange={(next) => onChange({ ...value, display: { ...display, [plugin.id]: { ...current, placement: next } } })}
      align="end"
      options={[
        { value: 'left', label: 'Left sidebar' },
        { value: 'right', label: 'Right sidebar' },
        { value: 'hidden', label: 'Hidden' },
      ]}
    />
  </label>;
}

export function PluginPreferences({ onHotkeys, folders, calendarZoneControl, calendarMappingControl, calendarImportControl, value: configuration, onChange: update, onSetup }: Props) {
  const value = configuration.enabled;
  const onChange = (enabled: PluginSettings) => update({ ...configuration, enabled });
  const [expanded, setExpanded] = useState<PluginId>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'All' | 'Enabled' | 'Disabled'>('All');
  const active = effectivePlugins(value);
  const shown = CORE_PLUGINS.filter((item) => (filter === 'All' || value[item.id] === (filter === 'Enabled')) &&
    `${item.name} ${item.description}`.toLowerCase().includes(search.trim().toLowerCase()));
  const groupList = (group: string) => {
      const items = shown.filter((item) => item.group === group);
      return items.length > 0 && <section className="plugin-group" key={group}><h3>{group}</h3><div className="plugin-list">{items.map((plugin) => <div className="plugin-item" key={plugin.id} data-plugin={plugin.id}>
        <div className="plugin-row">
          <button type="button" className="plugin-open" aria-expanded={expanded === plugin.id} aria-label={`Configure ${plugin.name}`} onClick={() => setExpanded(expanded === plugin.id ? undefined : plugin.id)}>
            <span className="plugin-icon" data-enabled={active[plugin.id]}><PreferenceIcon name={plugin.id} /></span>
            <span className="plugin-copy"><strong>{plugin.name}</strong><span>{plugin.description}</span>{value[plugin.id] && !active[plugin.id] && <small>Paused · enable {pluginDependencies[plugin.id].filter((id) => !active[id]).map((id) => manifests[id].name).join(', ')} to use this plugin.</small>}</span>
            <PreferenceIcon name="configure" />
          </button>
          <SidebarShortcut plugin={plugin} value={configuration} onChange={update} />
          <input className="preference-switch" type="checkbox" role="switch" aria-label={`Enable ${plugin.name}`} checked={value[plugin.id]} onChange={(event) => onChange(setPlugin(value, plugin.id, event.target.checked))} />
        </div>
        {expanded === plugin.id && <PluginOptions inCatalog onHotkeys={onHotkeys} plugin={plugin} folders={folders} value={configuration} onChange={update} onSetup={onSetup} calendarZoneControl={calendarZoneControl} calendarMappingControl={calendarMappingControl} calendarImportControl={calendarImportControl} />}
      </div>)}</div></section>;
  };
  return <div className="plugin-preferences" data-testid="plugin-settings">
    <div className="plugin-controls">
      <div className="preferences-periods" role="group" aria-label="Filter plugins">{(['All', 'Enabled', 'Disabled'] as const).map((item) =>
        <button type="button" key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}</div>
      <label className="settings-finder"><PreferenceIcon name="search" /><input type="search" aria-label="Find a plugin" placeholder="Find a plugin…" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
    </div>
    <p className="plugin-hint">Hide a shortcut to keep the sidebar clear. Enabled tools still open from Commands <kbd>⇧⌘P</kbd>.</p>
    <div className="plugin-columns">{[['Workspace', 'Planning'], ['Daily life']].map((groups) =>
      groups.some((group) => shown.some((item) => item.group === group)) && <div className="plugin-column" key={groups[0]}>{groups.map(groupList)}</div>)}</div>
    {!shown.length && <p className="muted" role="status">No matching plugins.</p>}
  </div>;
}

export function PluginOptions({ onHotkeys, inCatalog, plugin, folders, calendarZoneControl, calendarMappingControl, calendarImportControl, value: configuration, onChange: update, onSetup }: Props & { inCatalog?: boolean; plugin: (typeof CORE_PLUGINS)[number] }) {
  const { checks, home, display, language } = configuration;
  const onChecks = (checks: CheckInSettings) => update({ ...configuration, checks });
  const onHome = (home: HomeSections) => update({ ...configuration, home });
  const onDisplay = (display: PluginDisplays) => update({ ...configuration, display });
  if (plugin.id === 'editingToolbar') return <ToolbarPreferences value={display.editingToolbar} onHotkeys={onHotkeys}
    onChange={editingToolbar => onDisplay({ ...display, editingToolbar })} />;
  const onLanguage = (language: LanguageSettings) => update({ ...configuration, language });
  return <>
    <div className="plugin-options plugin-display-options" aria-label={`${plugin.name} display settings`}>
      {plugin.requires && <p className="preferences-footnote">Requires {plugin.requires.map((id) => manifests[id].name).join(', ')}.</p>}
      {plugin.integrations?.map((integration) => <p key={integration.plugin} className="preferences-footnote"><strong>With {manifests[integration.plugin].name}</strong> · {integration.description}</p>)}
      {!inCatalog && <SidebarShortcut plugin={plugin} value={configuration} onChange={update} />}
      <label>Layout<Select
        aria-label={`${plugin.name} layout`}
        value={display[plugin.id].density}
        onChange={(next) => onDisplay({ ...display, [plugin.id]: { ...display[plugin.id], density: next } })}
        options={[
          { value: 'comfortable', label: 'Comfortable' },
          { value: 'compact', label: 'Compact' },
        ]}
      /></label>
      {plugin.views && <label>{plugin.viewLabel}<Select
        aria-label={`${plugin.name} default view`}
        value={display[plugin.id].defaultView}
        onChange={(next) => onDisplay({ ...display, [plugin.id]: { ...display[plugin.id], defaultView: next } })}
        options={plugin.views.map((view) => ({ value: view, label: view }))}
      /></label>}
      {plugin.id === 'calendar' && calendarZoneControl && <div className="plugin-zone-setting"><span>Calendar time zone</span>{calendarZoneControl}</div>}
      {plugin.id === 'calendar' && calendarMappingControl}
      {plugin.id === 'calendar' && calendarImportControl}
      <div className="plugin-checks">{plugin.sections?.map(({ key, label }) => <label key={key}><input type="checkbox" checked={display[plugin.id].sections[key]} onChange={(event) => onDisplay({ ...display, [plugin.id]: { ...display[plugin.id], sections: { ...display[plugin.id].sections, [key]: event.target.checked } } })} />{label}</label>)}</div>
      {plugin.setup && onSetup && <button type="button" className="quiet-button" onClick={() => onSetup(plugin.setup!.page)}>{plugin.setup.label}</button>}
    </div>
    {plugin.id === 'checkins' && <div className="plugin-options"><p>Show these fields on your daily note. Past entries remain in statistics.</p><div className="plugin-checks">{CHECK_INS.map(({ key, label }) => <label key={key}><input type="checkbox" aria-label={label} checked={checks.metrics.includes(key)} onChange={(event) => onChecks({ ...checks, metrics: event.target.checked ? [...checks.metrics, key] : checks.metrics.filter((item) => item !== key) })} />{label}<small>{key === 'sleep' ? 'Hours & minutes' : 'Daily rating'}</small></label>)}</div></div>}
    {plugin.id === 'home' && <div className="plugin-options"><p>Homepage sections</p><div className="plugin-checks">{HOME_SECTIONS.map(({ key, label }) => <label key={key}><input type="checkbox" checked={home[key]} onChange={(event) => onHome({ ...home, [key]: event.target.checked })} />{label}</label>)}</div><p className="preferences-footnote">Library, Quests and daily sections appear when their corresponding plugins are enabled.</p></div>}
    {plugin.id === 'language' && <LanguagePluginOptions value={language} folders={folders} onChange={onLanguage} />}
  </>;
}

function LanguagePluginOptions({ value, folders, onChange }: { value: LanguageSettings; folders?: string[]; onChange: (next: LanguageSettings) => void }) {
  const folderListId = useId();
  const [minutesDraft, setMinutesDraft] = useState<string>();
  const [exercisesDraft, setExercisesDraft] = useState<string>();
  return <div className="plugin-options plugin-display-options" aria-label="Language practice settings">
    <div>
      <p>Languages to learn</p>
      <div className="plugin-checks">
        <label>
          <input type="checkbox" checked={value.languages.english} onChange={(event) => onChange({ ...value, languages: { ...value.languages, english: event.target.checked } })} />
          English
        </label>
      </div>
    </div>
    <label>
      English vault folder
      <input type="text" aria-label="English vault folder" list={folders?.length ? folderListId : undefined} value={value.folders.english} placeholder="English"
        onChange={(event) => onChange({ ...value, folders: { ...value.folders, english: event.target.value } })} />
    </label>
    {folders && folders.length > 0 && <datalist id={folderListId}>{folders.map((folder) => <option key={folder} value={folder} />)}</datalist>}
    <label>
      Daily practice goal (minutes)
      <input type="number" min={5} max={240} step={5} aria-label="Daily practice goal (minutes)" value={minutesDraft ?? String(value.dailyGoalMinutes)}
        onChange={(event) => {
          const raw = event.target.value;
          setMinutesDraft(raw);
          const parsed = Number(raw);
          if (raw.trim() !== '' && Number.isFinite(parsed)) onChange({ ...value, dailyGoalMinutes: Math.min(240, Math.max(5, Math.round(parsed))) });
        }}
        onBlur={() => setMinutesDraft(undefined)} />
    </label>
    <label>
      Daily exercises goal
      <input type="number" min={1} max={20} step={1} aria-label="Daily exercises goal" value={exercisesDraft ?? String(value.dailyExercisesGoal)}
        onChange={(event) => {
          const raw = event.target.value;
          setExercisesDraft(raw);
          const parsed = Number(raw);
          if (raw.trim() !== '' && Number.isFinite(parsed)) onChange({ ...value, dailyExercisesGoal: Math.min(20, Math.max(1, Math.round(parsed))) });
        }}
        onBlur={() => setExercisesDraft(undefined)} />
    </label>
    <div className="plugin-checks">
      <label>
        <input type="checkbox" checked={value.autoCheckOnFinish} onChange={(event) => onChange({ ...value, autoCheckOnFinish: event.target.checked })} />
        Auto-check on Finish
      </label>
    </div>
  </div>;
}
