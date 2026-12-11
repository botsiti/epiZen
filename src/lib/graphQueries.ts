import { compileVaultQuery, type SearchFile } from './vaultQuery';
export type { SearchData as GraphSearchData } from './vaultQuery';

export function compileGraphQuery(query: string): (file: SearchFile) => boolean {
  if (!query.trim()) return () => true;
  try { return compileVaultQuery(query).matches; }
  catch { return () => false; }
}
