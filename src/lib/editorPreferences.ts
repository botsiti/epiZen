export interface EditorPreferences {
  defaultView: 'editing' | 'reading';
  editingMode: 'live' | 'source';
}

export function editorPreferences(value?: unknown): EditorPreferences {
  const prefs = value && typeof value === 'object' ? value : {};
  return {
    defaultView: 'defaultView' in prefs && prefs.defaultView === 'reading' ? 'reading' : 'editing',
    editingMode: 'editingMode' in prefs && prefs.editingMode === 'source' ? 'source' : 'live',
  };
}
