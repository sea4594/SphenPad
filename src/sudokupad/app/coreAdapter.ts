import { normalizePuzzleKey } from "../../core/id";
import type { PuzzleDefinition, PuzzleMeta } from "../../core/model";
import { emptySudokuPadUrlSettings } from "../loader/urlSettings";
import { loadResolvedSudokuPadPayload, loadSudokuPadPuzzle, type LoadSudokuPadPuzzleOptions } from "../loader/importPuzzle";
import { readSudokuPadUrlSettings, resolveSudokuPadInput } from "../loader/resolveInput";
import type { SudokuPadUrlSettings } from "../types/formats";
import type { SudokuPadImportContext, SudokuPadImportResult } from "../types/import";
import type { SudokuPadMetadata } from "../types/source";
import { SPHENPAD_PUZZLE_DEFINITION_SCHEMA_VERSION } from "../version";
import { sphenPadSudokuPadFetchOptions } from "./network";

export const SUDOKUPAD_IMPORT_REVISION = 20;

function text(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const result = String(value).trim();
  return result || undefined;
}

function rulesText(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const values = value.map(text).filter((entry): entry is string => Boolean(entry));
    return values.length ? values.join("\n\n") : undefined;
  }
  return text(value);
}

function numeric(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/,/g, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function metaFromSudokuPad(metadata: SudokuPadMetadata): PuzzleMeta {
  const solveCount = numeric(metadata.solveCount ?? metadata.solves ?? metadata.solveCounter ?? metadata.numSolves ?? metadata.nsolves);
  return {
    ...(text(metadata.title) ? { title: text(metadata.title) } : {}),
    ...(text(metadata.author) ? { author: text(metadata.author) } : {}),
    ...(text(metadata.collection ?? metadata.series ?? metadata.set) ? { collection: text(metadata.collection ?? metadata.series ?? metadata.set) } : {}),
    ...(rulesText(metadata.rules) ? { rules: rulesText(metadata.rules) } : {}),
    ...(text(metadata.msgcorrect ?? metadata.postSolveMessage ?? metadata.postsolve) ? { postSolveMessage: text(metadata.msgcorrect ?? metadata.postSolveMessage ?? metadata.postsolve) } : {}),
    ...(solveCount !== undefined ? { solveCount } : {}),
  };
}

export function definitionFromSudokuPadImport(result: SudokuPadImportResult): { key: string; def: PuzzleDefinition; raw: SudokuPadImportResult["sourcePuzzle"] } {
  const sourceId = result.context.sourceId || result.sourcePuzzle.id || result.input.sourceId;
  const key = normalizePuzzleKey(sourceId || result.scene.puzzleId || "sudokupad-puzzle");
  const givens = result.scene.cells.flatMap((row) => row.flatMap((cell) => cell.given === undefined ? [] : [{ rc: { r: cell.row, c: cell.col }, v: String(cell.given) }]));
  const def: PuzzleDefinition = {
    schemaVersion: SPHENPAD_PUZZLE_DEFINITION_SCHEMA_VERSION,
    id: key,
    sourceId,
    sourcePayload: result.sourcePayload,
    sourceContext: result.context,
    importRevision: SUDOKUPAD_IMPORT_REVISION,
    size: Math.max(result.scene.rows, result.scene.cols),
    rows: result.scene.rows,
    cols: result.scene.cols,
    meta: metaFromSudokuPad(result.scene.metadata),
    givens,
    scene: result.scene,
    logic: result.logic,
  };
  return { key, def, raw: result.sourcePuzzle };
}

/** Catalog links carry presentation settings separately from the stable payload ID.
 * Never change the selected puzzle-pack member as part of a presentation repair.
 * Explicit settings already captured during direct import take precedence.
 */
export function withArchivePresentationSettings(settings: SudokuPadUrlSettings, archiveUrl?: string): SudokuPadUrlSettings {
  const link = readSudokuPadUrlSettings(archiveUrl);
  if (!link) return settings;
  const merged: SudokuPadUrlSettings = {
    ...settings,
    raw: { ...settings.raw, ...Object.fromEntries(Object.entries(link.raw).filter(([key]) => !(key in settings.raw))) },
    render: { ...settings.render, ...Object.fromEntries(Object.entries(link.render).filter(([key]) => !(key in settings.render))) },
    experimental: settings.experimental || link.experimental,
  };
  if (settings.puzzleFont === undefined && settings.digitFont === undefined) {
    if (link.puzzleFont !== undefined) merged.puzzleFont = link.puzzleFont;
    if (link.digitFont !== undefined) merged.digitFont = link.digitFont;
  }
  if (settings.routeTheme === undefined && link.routeTheme !== undefined) merged.routeTheme = link.routeTheme;
  return merged;
}

// Definitions are immutable during solving; compute the cache identity once per
// definition object, not on every background save or pencilmark input.
const importContextCache = new WeakMap<PuzzleDefinition, {
  context: SudokuPadImportContext;
  key: string;
  needsRecovery: boolean;
}>();

function definitionImportContext(def: PuzzleDefinition) {
  const cached = importContextCache.get(def);
  if (cached) return cached;
  const base = def.sourceContext ?? { sourceId: def.sourceId, urlSettings: emptySudokuPadUrlSettings() };
  const urlSettings = def.meta.creatorPuzzle ? base.urlSettings : withArchivePresentationSettings(base.urlSettings, def.meta.archiveSudokuPadUrl);
  const context = { ...base, urlSettings };
  const result = {
    context,
    key: JSON.stringify(context),
    needsRecovery: !def.meta.creatorPuzzle && Boolean(def.sourcePayload) && JSON.stringify(base.urlSettings) !== JSON.stringify(urlSettings),
  };
  importContextCache.set(def, result);
  return result;
}

export function effectiveSudokuPadImportContext(def: PuzzleDefinition): SudokuPadImportContext {
  return definitionImportContext(def).context;
}

// Cache identity includes explicit URL settings, not just the compressed payload.
export function sudokuPadImportContextKey(def: PuzzleDefinition): string {
  return definitionImportContext(def).key;
}

export function needsArchivePresentationRecovery(def: PuzzleDefinition): boolean {
  return definitionImportContext(def).needsRecovery;
}

export interface LoadSudokuPadForAppOptions {
  /** Associated catalog link; its presentation settings do not replace the cache/puzzle ID. */
  archiveUrl?: string;
  /** Effective stored context for refreshes by source ID. */
  urlSettings?: SudokuPadUrlSettings;
  preloadedPayload?: string;
  skipCounterFetch?: boolean;
}

export async function loadSudokuPadForApp(input: string, options: LoadSudokuPadForAppOptions = {}): Promise<{ key: string; def: PuzzleDefinition; raw: SudokuPadImportResult["sourcePuzzle"] }> {
  const fetchOptions: LoadSudokuPadPuzzleOptions = { ...sphenPadSudokuPadFetchOptions(), ...(options.urlSettings ? { urlSettings: options.urlSettings } : {}) };
  let result: SudokuPadImportResult;
  if (options.preloadedPayload !== undefined) {
    const resolved = await resolveSudokuPadInput(input, { ...fetchOptions, resolvedPayload: true });
    const context: SudokuPadImportContext = {
      sourceId: resolved.sourceId || input,
      ...(resolved.format ? { format: resolved.format } : {}),
      urlSettings: withArchivePresentationSettings(options.urlSettings ?? resolved.urlSettings, options.archiveUrl),
    };
    result = await loadResolvedSudokuPadPayload(options.preloadedPayload, { ...fetchOptions, context });
  } else {
    result = await loadSudokuPadPuzzle(input, fetchOptions);
  }
  return definitionFromSudokuPadImport(result);
}

export async function rehydrateImportedSudokuPadDefinition(def: PuzzleDefinition): Promise<PuzzleDefinition> {
  if (!def.sourcePayload || def.meta.creatorPuzzle) return def;
  if (def.scene && def.logic && !needsArchivePresentationRecovery(def)) return def;
  const context = effectiveSudokuPadImportContext(def);
  const result = await loadResolvedSudokuPadPayload(def.sourcePayload, {
    ...sphenPadSudokuPadFetchOptions(),
    context,
  });
  const rebuilt = definitionFromSudokuPadImport(result).def;
  return {
    ...rebuilt,
    // Preserve SphenPad/archive metadata that is not part of the SudokuPad payload.
    meta: { ...rebuilt.meta, ...def.meta },
    id: def.id || rebuilt.id,
    sourceId: def.sourceId || rebuilt.sourceId,
    sourcePayload: def.sourcePayload,
    sourceContext: def.sourceContext ? context : rebuilt.sourceContext,
  };
}
