import { useEffect, useMemo, useState } from "react";
import { readCatalog, refreshCatalog, type CatalogSnapshot } from "../core/archiveCatalogCache";
import type { PuzzleDefinition } from "../core/model";
import { lmgSolveCounts } from "./archiveCardData";

// Older LMG imports omitted the solve count. Use the existing shared
// stale-while-revalidate catalog cache only if such a saved puzzle exists.
export function useLegacyLmgSolveCounts(rows: readonly { def: PuzzleDefinition }[], active: boolean) {
  const needsLookup = rows.some(({ def: { meta } }) =>
    !meta.creatorPuzzle && !!meta.archiveLMGUrl && meta.archiveLMGSolves === undefined);
  const [snapshot, setSnapshot] = useState<CatalogSnapshot | null>(null);
  useEffect(() => {
    if (!active || !needsLookup) return;
    let cancelled = false;
    const url = `${import.meta.env.BASE_URL}lmg/lmg-manifest.json`;
    const display = (next: CatalogSnapshot | null) => {
      if (!cancelled && next) setSnapshot(next);
    };
    void (async () => {
      display(await readCatalog("lmg", url));
      if (!cancelled) display(await refreshCatalog("lmg", url));
    })().catch(() => { /* Keep saved metadata usable offline. */ });
    return () => { cancelled = true; };
  }, [active, needsLookup]);
  return useMemo(() => lmgSolveCounts(snapshot?.entries ?? []), [snapshot]);
}
