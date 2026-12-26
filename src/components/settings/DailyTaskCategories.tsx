import { changeTaskCategory, newTaskRule, type QuestPreferences } from '../../lib/questPreferences';
import { SettingsNameList } from './SettingsNameList';

export function DailyTaskCategories({
  draft,
  onChange,
  onOpenCalendarSettings,
}: {
  draft: QuestPreferences;
  onChange: (value: QuestPreferences, options?: { deferSave?: boolean }) => void;
  onOpenCalendarSettings?: () => void;
}) {
  return <SettingsNameList title="Edit task categories" noun="category"
    description="Select a name or color to edit it for daily tasks and the focus timer. Spaces become hyphens in #daily/ tags."
    actionLink={onOpenCalendarSettings ? { label: 'Assign default calendars in Calendar settings →', onClick: onOpenCalendarSettings } : undefined}
    items={draft.categories.map((item) => ({ ...item, name: item.tag, discardable: !item.tag.trim() && !item.aliases.length && !draft.base.categories.some((category) => category.id === item.id) }))}
    onColor={(id, color) => onChange(changeTaskCategory(draft, id, { color }))}
    onAdd={(id) => onChange({ ...draft, categories: [...draft.categories, newTaskRule(id, draft.effectiveFrom, draft.categories.length)] }, { deferSave: true })}
    onDiscard={(id) => onChange({ ...draft, categories: draft.categories.filter((item) => item.id !== id) }, { deferSave: true })}
    onRename={(id, tag) => onChange(changeTaskCategory(draft, id, { tag }))}
    onArchive={(id, archived) => onChange(changeTaskCategory(draft, id, { archived }))} />;
}
