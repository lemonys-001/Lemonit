/**
 * Media bins — folder-style organisation for the library, like every NLE's
 * project panel. A bin is just a label on an asset (`asset.bin`); this module
 * holds the pure helpers (validation, listing, filtering) so the UI stays thin
 * and the rules are testable.
 */
import type { Asset } from '../types';

export const BIN_NAME_MAX = 30;

export function normalizeBinName(name: string): string | null {
  const n = name.trim().replace(/\s+/g, ' ').slice(0, BIN_NAME_MAX);
  return n.length ? n : null;
}

/** Unique bin names across the library, alphabetically. */
export function listBins(assets: Record<string, Asset>): string[] {
  const set = new Set<string>();
  for (const a of Object.values(assets)) {
    if (a.bin && !a.proxyOf) set.add(a.bin);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

export type BinFilter = 'all' | 'unsorted' | string;

export function assetsInBin(assets: Record<string, Asset>, filter: BinFilter): Asset[] {
  const list = Object.values(assets).filter((a) => !a.proxyOf);
  if (filter === 'all') return list;
  if (filter === 'unsorted') return list.filter((a) => !a.bin);
  return list.filter((a) => a.bin === filter);
}

/**
 * Rename a bin across the library. Returns the id→newBin patches to apply via
 * updateAsset. Renaming to an existing name merges the bins.
 */
export function renameBinPatches(assets: Record<string, Asset>, from: string, to: string): { id: string; bin: string | null }[] {
  const name = normalizeBinName(to);
  const out: { id: string; bin: string | null }[] = [];
  for (const a of Object.values(assets)) {
    if (a.bin === from) out.push({ id: a.id, bin: name });
  }
  return out;
}
