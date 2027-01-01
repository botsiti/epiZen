/** Stored button order is independent of the labels displayed in Settings. */
export const toolNames = {
  undo: 'Undo', redo: 'Redo', bold: 'Bold', italic: 'Italic', strike: 'Strikethrough',
  underline: 'Underline', highlight: 'Highlight', highlights: 'Highlight colors', ink: 'Text colors',
  code: 'Inline code', link: 'Insert Markdown link', superscript: 'Superscript', math: 'Insert math block',
  h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', bullet: 'Bullet list', task: 'Checklist',
  quote: 'Blockquote', clear: 'Remove highlight',
};
export type ToolId = keyof typeof toolNames;
export const defaultTools: ToolId[] = ['undo', 'redo', 'bold', 'italic', 'underline', 'strike', 'highlight', 'highlights', 'ink', 'link', 'code', 'superscript', 'math'];

export const highlighterColors = {
  Yellow: '#fff88f', Green: '#98e7a4', Blue: '#abcfff', Orange: '#ffc58d', Pink: '#ffbdd4',
  Red: '#ff9c98', Purple: '#dbc1ff', Cyan: '#b1ffff', Mint: '#affad1', Grey: '#bdc4ce',
};
export type HighlightColor = keyof typeof highlighterColors;
export const colorNames = Object.keys(highlighterColors) as HighlightColor[];
export const markStyles = { rounded: 'Rounded', marker: 'Marker', lowlight: 'Lowlight', underline: 'Underline' };
export interface ToolbarPreferences {
  pinned: boolean;
  tools: ToolId[];
  style: keyof typeof markStyles;
  primary: HighlightColor;
  colors: typeof highlighterColors;
}

export function toolbarPreferences(raw: Record<string, unknown> = {}): ToolbarPreferences {
  const tools = Array.isArray(raw.tools)
    ? [...new Set(raw.tools.filter((key): key is ToolId => typeof key === 'string' && Object.hasOwn(toolNames, key)))]
    : [];
  const colors = { ...highlighterColors };
  if (raw.colors && typeof raw.colors === 'object') {
    for (const name of colorNames) {
      const value = (raw.colors as Record<string, unknown>)[name];
      if (typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value)) colors[name] = value;
    }
  }
  return {
    pinned: raw.pinned === true,
    tools: tools.length ? tools : [...defaultTools],
    style: typeof raw.style === 'string' && Object.hasOwn(markStyles, raw.style) ? raw.style as ToolbarPreferences['style'] : 'rounded',
    primary: colorNames.find(name => name === raw.primary) ?? 'Yellow',
    colors,
  };
}

/** Settings can list the shortcuts without loading CodeMirror or its Markdown parser. */
export const markdownShortcuts = [
  { id: 'bold', key: 'Mod-b', keys: '⌘B', label: toolNames.bold },
  { id: 'italic', key: 'Mod-i', keys: '⌘I', label: toolNames.italic },
  { id: 'strike', key: 'Mod-Shift-x', keys: '⇧⌘X', label: toolNames.strike },
  { id: 'code', key: 'Mod-Alt-c', keys: '⌥⌘C', label: toolNames.code },
  { id: 'highlight', key: 'Mod-Alt-Shift-h', keys: '⌥⇧⌘H', label: toolNames.highlight },
  { id: 'link', key: 'Mod-k', keys: '⌘K', label: toolNames.link },
] as const;
