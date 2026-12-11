import { createContext } from 'react';
import type { SearchVault } from './useFileSearch';

export const SearchVaultContext = createContext<SearchVault | undefined>(undefined);
