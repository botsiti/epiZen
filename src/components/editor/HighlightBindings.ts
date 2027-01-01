import { createContext } from 'react';
import { DEFAULT_HIGHLIGHT_KEYS, type HighlightKeys } from '../workspace/fileShortcuts';

export const HighlightBindings = createContext<HighlightKeys>(DEFAULT_HIGHLIGHT_KEYS);
