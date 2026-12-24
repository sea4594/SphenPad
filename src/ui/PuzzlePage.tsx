/* eslint-disable react-hooks/exhaustive-deps */

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { addPuzzleToFolder, createFolder, getPuzzle, listFolders, listPuzzles, type PuzzleFolder, upsertPuzzle } from "../core/storage";
import type { CellRC, PersistedPuzzle, PuzzleProgress, LineStroke, PuzzleDefinition } from "../core/model";
import { editSolverLines } from "../core/solverLineGeometry";
import { fmtHMS } from "../core/time";
import { makeInitialProgress } from "../core/scl";
import { loadFromSudokuPad, SUDOKUPAD_IMPORT_REVISION } from "../core/sudokupad";
import { effectiveSudokuPadImportContext, rehydrateImportedSudokuPadDefinition, sudokuPadImportContextKey } from "../sudokupad/app/coreAdapter";
import type { Patch } from "../core/undo";
import { applyPatchShared, invertPatch, patchAt } from "../core/undo";
import { PauseOverlay } from "./PauseOverlay";
import { CompletionOverlay } from "./CompletionOverlay";
import { CheckAnswersOverlay } from "./CheckAnswersOverlay";
import { checkEnteredAnswers, type AnswerCheckResult } from "../sudokupad/app/answerCheck";
import { pencilmarkAutofillPatches, inferAutofillSymbols, parseAutofillSymbols } from "../sudokupad/app/centerAutofill";
import { Keyboard } from "./Keyboard";
import { SolverTapButton } from "./SolverTapButton";
import { selectionStroke } from "./selectionOutline";
import { LINE_GRID_SIZES, normalizeLineGridSize, isFractionalLineSegment, linePointCells } from "./solverLineGrid";
import { removeProgressLine, type ProgressLineTarget } from "../sudokupad/app/progressScene";
import { GridCanvas } from "./GridCanvas";
import { CenterLineMarkSizeControl } from "./CenterLineMarkSizeControl";
import { normalizeCenterLineMarkSize } from "../core/centerLineMarkSize";
import { AfterFirstPaint } from "./AfterFirstPaint";
import { YouTubePlayer } from "./YouTubePlayer";
import { videoResumeStart } from "./videoResume";
import {
  IconCheck,
  IconFolder,
  IconPause,
  IconPlay,
  IconVideoPlay,
  IconRedo,
  IconSelectMode,
  IconSettings,
  IconToolBig,
  IconToolCenter,
  IconToolCorner,
  IconToolHighlight,
  IconToolLine,
  IconUndo,
  IconMenu,
} from "./icons";
import { SettingsOverlay } from "./SettingsOverlay";
import { PuzzleMetadataOverlay } from "./PuzzleMetadataOverlay";
import { useTheme } from "../app/theme";
import { getViewportLayoutKind, type ViewportLayoutKind } from "../app/viewportLayout";
import { readPuzzleOriginState, withPuzzleReturnState } from "./puzzleNavState";
import { highlightPalettePages, linePalette, sortHighlightColors } from "./toolPalettes";
import { onStorageRefreshNeeded } from "../core/syncSignal";

import { puzzleConstraintLabels, puzzleSolution } from "../sudokupad/app/definitionSelectors";
import { getSudokuPadLitCells } from "../sudokupad/fog/fogState";
import { freshCreatorPlaytestData } from "../sudokupad/creator/playtest";

const AUTO_IN_PROGRESS_MILLIS = 30_000;
const TRANSPARENT_HIGHLIGHT_COLOR = "rgba(0,0,0,0)";
const VIEWPORT_REFRESH_DELAYS = [120, 320, 620] as const;
type StoredPuzzle = Awaited<ReturnType<typeof listPuzzles>>[number];
type PuzzlePlayStatus = "not_started" | "in_progress" | "complete";
const NOOP = () => {};

function puzzleStatus(row: StoredPuzzle): PuzzlePlayStatus {
  const status = row.progress?.status ?? "not_started";
  if (status === "complete") return "complete";
  if (status === "in_progress") return "in_progress";
  return "not_started";
}

function statusLabel(status: PuzzlePlayStatus): string {
  if (status === "not_started") return "Not Started";
  if (status === "in_progress") return "In Progress";
  return "Complete";
}


function extractConstraintBullets(def: StoredPuzzle["def"]): string[] {
  return puzzleConstraintLabels(def);
}

function rcKey(rc: CellRC) {
  return `${rc.r},${rc.c}`;
}

function sameSelection(a: CellRC[] | undefined, b: CellRC[] | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.length !== b.length) return false;
  const aKeys = new Set(a.map(rcKey));
  for (const rc of b) {
    if (!aKeys.has(rcKey(rc))) return false;
  }
  return true;
}

function segKey(a: CellRC, b: CellRC) {
  const ak = rcKey(a);
  const bk = rcKey(b);
  return ak < bk ? `${ak}|${bk}` : `${bk}|${ak}`;
}

function maybePromoteToInProgress(progress: PuzzleProgress, opts?: { onEdit?: boolean }): PuzzleProgress {
  if (progress.status !== "not_started") return progress;
  if (!opts?.onEdit && progress.totalMillis < AUTO_IN_PROGRESS_MILLIS) return progress;
  return {
    ...progress,
    status: "in_progress",
  };
}

function isPatchLike(p: unknown): p is Patch {
  if (!p || typeof p !== "object") return false;
  return Array.isArray((p as Patch).path);
}

function toPatchEntry(entry: unknown): Patch[] {
  if (
    entry &&
    typeof entry === "object" &&
    Array.isArray((entry as { patches?: unknown }).patches) &&
    ((entry as { patches?: unknown }).patches as unknown[]).every(isPatchLike)
  ) {
    return (entry as { patches: Patch[] }).patches;
  }
  if (Array.isArray(entry) && entry.every(isPatchLike)) return entry as Patch[];
  if (isPatchLike(entry)) return [entry as Patch];
  return [];
}

function normalizeSelection(value: unknown): CellRC[] | null {
  if (!Array.isArray(value)) return null;
  const normalized = value
    .filter((rc) => rc && typeof rc === "object" && Number.isFinite((rc as CellRC).r) && Number.isFinite((rc as CellRC).c))
    .map((rc) => ({ r: Number((rc as CellRC).r), c: Number((rc as CellRC).c) }));
  return normalized;
}

function toHistoryEntry(entry: unknown): { patches: Patch[]; selection?: CellRC[] } {
  return {
    patches: toPatchEntry(entry),
    selection: toHistorySelection(entry) ?? undefined,
  };
}

function toHistorySelection(entry: unknown): CellRC[] | null {
  if (!entry || typeof entry !== "object") return null;
  return normalizeSelection((entry as { selection?: unknown }).selection);
}

function selectionOnlyTransition(entry: unknown): { prev: CellRC[]; next: CellRC[] } | null {
  const historyEntry = toHistoryEntry(entry);
  if (!historyEntry.patches.length || !historyEntry.patches.every((patch) => patch.path.length === 1 && patch.path[0] === "selection")) return null;
  const prev = normalizeSelection(historyEntry.patches[0]?.prev);
  const next = normalizeSelection(historyEntry.patches[historyEntry.patches.length - 1]?.next);
  return prev && next ? { prev, next } : null;
}

function isSelectionOnlyHistoryEntry(entry: unknown): boolean {
  return selectionOnlyTransition(entry) !== null;
}

function makeSelectionHistoryEntry(prev: CellRC[], next: CellRC[]) {
  return { patches: [{ path: ["selection"], prev, next }] };
}

function normalizeUndoSelectionHistory(history: unknown[]): unknown[] {
  const substantive: unknown[] = [];
  let trailingSelection: { prev: CellRC[]; next: CellRC[] } | null = null;
  for (const raw of history) {
    const transition = selectionOnlyTransition(raw);
    if (transition) trailingSelection = transition;
    else substantive.push(raw);
  }
  if (trailingSelection && !sameSelection(trailingSelection.prev, trailingSelection.next)) {
    substantive.push(makeSelectionHistoryEntry(trailingSelection.prev, trailingSelection.next));
  }
  return substantive;
}

function normalizeRedoSelectionHistory(history: unknown[]): unknown[] {
  const substantive: unknown[] = [];
  let terminalSelection: { prev: CellRC[]; next: CellRC[] } | null = null;
  for (const raw of history) {
    const transition = selectionOnlyTransition(raw);
    // Older SphenPad redo stacks stored the terminal selection restoration
    // before substantive entries because redo popped from the end. Preserve
    // the first such snapshot, then normalize it to a single trailing entry.
    if (transition) {
      if (!terminalSelection) terminalSelection = transition;
    } else substantive.push(raw);
  }
  if (terminalSelection && !sameSelection(terminalSelection.prev, terminalSelection.next)) {
    substantive.push(makeSelectionHistoryEntry(terminalSelection.prev, terminalSelection.next));
  }
  return substantive;
}

function splitTrailingSelectionHistory(history: unknown[]): { substantive: unknown[]; selection: unknown | null } {
  if (!history.length || !isSelectionOnlyHistoryEntry(history[history.length - 1])) return { substantive: history, selection: null };
  return { substantive: history.slice(0, -1), selection: history[history.length - 1] };
}

function withTrailingSelectionHistoryEntry(history: unknown[], currentSelection: CellRC[], selection: CellRC[]): unknown[] {
  const normalized = history;
  const { substantive, selection: trailing } = splitTrailingSelectionHistory(normalized);
  const transition = trailing ? selectionOnlyTransition(trailing) : null;
  const prevSelection = transition?.prev ?? currentSelection;
  if (sameSelection(prevSelection, selection)) return substantive;
  return [...substantive, makeSelectionHistoryEntry(prevSelection, selection)];
}

function normalizeSelectionHistories(data: PersistedPuzzle): PersistedPuzzle {
  const normalizedUndo = normalizeUndoSelectionHistory(data.undo);
  const normalizedRedo = normalizeRedoSelectionHistory(data.redo);
  const undoParts = splitTrailingSelectionHistory(normalizedUndo);
  const redoParts = splitTrailingSelectionHistory(normalizedRedo);

  // There is only one selection-only history snapshot in the entire history.
  // While substantive redo actions exist it belongs at the terminal end of the
  // redo sequence; otherwise it may trail the undo sequence as current state.
  if (redoParts.substantive.length) {
    const terminalSelection = redoParts.selection ?? undoParts.selection;
    return {
      ...data,
      undo: undoParts.substantive,
      redo: [...redoParts.substantive, ...(terminalSelection ? [terminalSelection] : [])],
    };
  }
  if (redoParts.selection) {
    return { ...data, undo: undoParts.substantive, redo: [redoParts.selection] };
  }
  return { ...data, undo: normalizedUndo, redo: [] };
}

function normalizeComparisonSymbol(symbol: string | undefined): string {
  const trimmed = symbol?.trim() ?? "";
  return trimmed.length ? trimmed.toUpperCase() : "";
}

function symbolSortRank(symbol: string): number {
  const normalized = symbol.trim().toUpperCase();
  if (!normalized) return 999;
  if (/^[1-9]$/.test(normalized)) return Number(normalized);
  if (normalized === "0") return 10;
  if (/^[A-Z]$/.test(normalized)) return 20 + normalized.charCodeAt(0) - 65;
  if (normalized === "*") return 200;
  return 300;
}

function compareSymbols(a: string, b: string): number {
  const ar = symbolSortRank(a);
  const br = symbolSortRank(b);
  if (ar !== br) return ar - br;
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}

function normalizeHighlightColor(color: string): string {
  const normalized = color.trim().toLowerCase();
  if (
    normalized === "#fff"
    || normalized === "#ffffff"
    || normalized === "white"
    || normalized === "clear"
    || normalized === "transparent"
  ) {
    return TRANSPARENT_HIGHLIGHT_COLOR;
  }
  return color;
}

function isSolved(progress: PuzzleProgress, solution?: string): boolean {
  const rows = progress.cells.length;
  const cols = progress.cells[0]?.length ?? 0;
  if (solution && solution.length >= rows * cols) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const expected = normalizeComparisonSymbol(solution[idx]);
        if (!expected || expected === ".") continue;
        const actual = normalizeComparisonSymbol(progress.cells[r][c].value);
        if (actual !== expected) return false;
      }
    }
    return true;
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!progress.cells[r][c].value) return false;
    }
  }
  return true;
}

function sharesSelectedCell(a: CellRC, b: CellRC, selected: Set<string>) {
  return selected.has(rcKey(a)) || selected.has(rcKey(b));
}

function cellsTouchedByNodeSegment(a: CellRC, b: CellRC, rows: number, cols: number): CellRC[] {
  const dr = b.r - a.r;
  const dc = b.c - a.c;
  const absDr = Math.abs(dr);
  const absDc = Math.abs(dc);
  if (absDr > 1 || absDc > 1 || (absDr === 0 && absDc === 0)) return [];

  if (absDr === 1 && absDc === 1) {
    const diagonalCell = { r: Math.min(a.r, b.r), c: Math.min(a.c, b.c) };
    if (diagonalCell.r >= 0 && diagonalCell.r < rows && diagonalCell.c >= 0 && diagonalCell.c < cols) {
      return [diagonalCell];
    }
    return [];
  }

  const out: CellRC[] = [];
  if (absDc === 0) {
    const r = Math.min(a.r, b.r);
    const c = a.c;
    const left = { r, c: c - 1 };
    const right = { r, c };
    if (left.r >= 0 && left.r < rows && left.c >= 0 && left.c < cols) out.push(left);
    if (right.r >= 0 && right.r < rows && right.c >= 0 && right.c < cols) out.push(right);
    return out;
  }

  const r = a.r;
  const c = Math.min(a.c, b.c);
  const top = { r: r - 1, c };
  const bottom = { r, c };
  if (top.r >= 0 && top.r < rows && top.c >= 0 && top.c < cols) out.push(top);
  if (bottom.r >= 0 && bottom.r < rows && bottom.c >= 0 && bottom.c < cols) out.push(bottom);
  return out;
}

function edgeLikeTouchesSelection(
  a: CellRC,
  b: CellRC,
  selected: Set<string>,
  rows: number,
  cols: number
): boolean {
  const aIsCell = a.r >= 0 && a.r < rows && a.c >= 0 && a.c < cols;
  const bIsCell = b.r >= 0 && b.r < rows && b.c >= 0 && b.c < cols;
  if (aIsCell && bIsCell) return sharesSelectedCell(a, b, selected);

  const touchedCells = cellsTouchedByNodeSegment(a, b, rows, cols);
  return touchedCells.some((rc) => selected.has(rcKey(rc)));
}

function hasIncompleteMeta(p: PersistedPuzzle): boolean {
  const title = (p.def.meta?.title ?? "").trim();
  const author = (p.def.meta?.author ?? "").trim();
  const rules = (p.def.meta?.rules ?? "").trim();
  return !title || !author || !rules || /auto-generated because this puzzle has no rules text/i.test(rules);
}

function inBoundsFor(def: PuzzleDefinition, rc: CellRC): boolean {
  return rc.r >= 0 && rc.c >= 0 && rc.r < def.rows && rc.c < def.cols;
}

function migrateProgressToDefinition(oldData: PersistedPuzzle, nextDef: PuzzleDefinition): PuzzleProgress {
  const base = makeInitialProgress(nextDef);
  const old = oldData.progress;
  const rowCap = Math.min(old.cells.length, base.cells.length);
  const colCap = Math.min(old.cells[0]?.length ?? 0, base.cells[0]?.length ?? 0);

  for (let r = 0; r < rowCap; r++) {
    for (let c = 0; c < colCap; c++) {
      const src = old.cells[r][c];
      const dst = base.cells[r][c];
      if (!src || !dst) continue;
      if (!dst.given) dst.value = src.value;
      dst.notes.center = new Set(src.notes.center);
      dst.notes.corner = new Set(src.notes.corner);
      dst.notes.candidates = new Set(src.notes.candidates);
      dst.highlights = [...(src.highlights ?? [])];
    }
  }

  const lineInBounds = (line: LineStroke, seg: { a: CellRC; b: CellRC }) => {
    if (line.kind !== "edge" && !isFractionalLineSegment(line, seg)) return inBoundsFor(nextDef, seg.a) && inBoundsFor(nextDef, seg.b);
    const offset = line.kind === "edge" || line.freehand ? 0 : .5;
    return [seg.a, seg.b].every(({ r, c }) => r + offset >= 0 && r + offset <= base.cells.length && c + offset >= 0 && c + offset <= (base.cells[0]?.length ?? 0));
  };

  const lines = old.lines
    .map((line) => ({ ...line, segments: line.segments.filter((seg) => lineInBounds(line, seg)) }))
    .filter((line) => line.segments.length > 0);

  return {
    ...base,
    totalMillis: old.totalMillis,
    startedAt: old.startedAt,
    status: old.status,
    paused: old.paused,
    selection: old.selection.filter((rc) => inBoundsFor(nextDef, rc)),
    multiSelect: old.multiSelect,
    entryMode: old.entryMode,
    alphabetMode: old.alphabetMode,
    alphabetPage: old.alphabetPage ?? 0,
    highlightPalettePage: old.highlightPalettePage === 1 ? 1 : 0,
    activeHighlightColor: old.activeHighlightColor,
    linePaletteColor: old.linePaletteColor,
    linePaletteKind: old.linePaletteKind ?? "both",
    lineDoubleMode: old.lineDoubleMode ?? false,
    lineGridSize: normalizeLineGridSize(old.lineGridSize),
    lineCenterMarkSize: normalizeCenterLineMarkSize(old.lineCenterMarkSize),
    activeTool: old.activeTool,
    storedSelectionWhenLineTool: old.storedSelectionWhenLineTool?.filter((rc) => inBoundsFor(nextDef, rc)),
    lines,
    lineCenterMarks: old.lineCenterMarks.filter((m) => inBoundsFor(nextDef, m.rc)),
    lineEdgeMarks: old.lineEdgeMarks.filter((m) => inBoundsFor(nextDef, m.a) && inBoundsFor(nextDef, m.b) && (!m.point || (m.point.r >= 0 && m.point.c >= 0 && m.point.r <= nextDef.rows && m.point.c <= nextDef.cols))),
  };
}

function normalizePersistedDefinition(p: PersistedPuzzle): PersistedPuzzle {
  const rowsFromProgress = p.progress.cells.length;
  const colsFromProgress = p.progress.cells[0]?.length ?? p.def.size;
  if (p.def.rows === rowsFromProgress && p.def.cols === colsFromProgress) return p;
  return {
    ...p,
    def: {
      ...p.def,
      rows: rowsFromProgress,
      cols: colsFromProgress,
    },
  };
}

function buildFolderPath(folder: PuzzleFolder, folderById: Map<string, PuzzleFolder>): string {
  const names: string[] = [folder.name];
  const seen = new Set<string>([folder.id]);
  let cursor = folder.parentId ? folderById.get(folder.parentId) ?? null : null;

  while (cursor && !seen.has(cursor.id)) {
    names.unshift(cursor.name);
    seen.add(cursor.id);
    cursor = cursor.parentId ? folderById.get(cursor.parentId) ?? null : null;
  }

  return names.join(" / ");
}

type VideoViewportMode = "mobile-portrait" | "mobile-landscape" | "desktop";

function parseYouTubeVideoId(url: string | undefined): string | null {
  if (!url) return null;
  const raw = url.trim();
  if (!raw) return null;

  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host === "youtu.be") {
      const id = parsed.pathname.replace(/^\/+/, "").split("/")[0] ?? "";
      return id || null;
    }
    if (host.includes("youtube.com")) {
      if (parsed.pathname.startsWith("/shorts/")) {
        const id = parsed.pathname.split("/")[2] ?? "";
        return id || null;
      }
      if (parsed.pathname.startsWith("/embed/")) {
        const id = parsed.pathname.split("/")[2] ?? "";
        return id || null;
      }
      const id = parsed.searchParams.get("v") ?? "";
      return id || null;
    }
  } catch {
    // Continue to a compact regex fallback.
  }

  const fallback = raw.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([A-Za-z0-9_-]{6,})/i);
  return fallback?.[1] ?? null;
}

function getVideoViewportMode(layoutKind: ViewportLayoutKind): VideoViewportMode {
  if (layoutKind === "phone-landscape") return "mobile-landscape";
  if (layoutKind === "phone-portrait" || layoutKind === "tablet-portrait") return "mobile-portrait";
  return "desktop";
}

function portraitResizeReservedHeight(gridLayout: HTMLElement) {
  const rowGap = parseFloat(window.getComputedStyle(gridLayout).rowGap) || 0;
  return 20 + 4 * rowGap + (gridLayout.closest(".layoutTabletPortrait") ? 8 : 0);
}

function getPortraitVideoLayout(gridLayout: HTMLElement, desiredVideoHeight: number) {
  const controlsHeight = gridLayout.querySelector<HTMLElement>(".kbdPanel")?.getBoundingClientRect().height ?? 0;
  const reservedHeight = portraitResizeReservedHeight(gridLayout);
  const videoWidth = gridLayout.querySelector<HTMLElement>(".puzzleGridVideoPlayer")?.getBoundingClientRect().width ?? 0;
  const boardSurface = gridLayout.querySelector<HTMLElement>(".boardSurface");
  const boardSvg = boardSurface?.querySelector<SVGSVGElement>(".sphenpad-sudokupad-renderer");
  const viewBox = boardSvg?.viewBox?.baseVal;
  const boardWidth = boardSurface?.clientWidth ?? 0;
  const gridHeight = gridLayout.getBoundingClientRect().height;
  const puzzleHeightAtMaximumSize = boardWidth > 0 && viewBox && viewBox.width > 0 && viewBox.height > 0
    ? boardWidth * (viewBox.height / viewBox.width)
    : 0;
  const minimumVideoHeight = Math.max(
    56,
    videoWidth * (9 / 16) * 0.25,
    gridHeight - controlsHeight - reservedHeight - puzzleHeightAtMaximumSize
  );
  const availableVideoHeight = gridHeight - controlsHeight - reservedHeight - 128;
  const maximumVideoHeight = Math.max(minimumVideoHeight, Math.min(videoWidth * (9 / 16), availableVideoHeight));
  const videoHeight = Math.min(maximumVideoHeight, Math.max(minimumVideoHeight, desiredVideoHeight));
  return {
    videoHeight,
    boardHeight: Math.max(128, gridHeight - controlsHeight - reservedHeight - videoHeight),
  };
}

function getPortraitControlsLayout(gridLayout: HTMLElement, desiredControlsHeight: number) {
  const gridHeight = gridLayout.getBoundingClientRect().height;
  const videoHeight = gridLayout.querySelector<HTMLElement>(".puzzleGridVideoPlayer")?.getBoundingClientRect().height ?? 0;
  const reservedHeight = portraitResizeReservedHeight(gridLayout);
  const available = Math.max(0, gridHeight - videoHeight - reservedHeight - 128);
  const minimum = Math.min(gridLayout.closest(".layoutTabletPortrait") ? 210 : 170, available);
  const controlsHeight = Math.min(available, Math.max(minimum, desiredControlsHeight));
  return { controlsHeight, boardHeight: Math.max(128, gridHeight - videoHeight - reservedHeight - controlsHeight) };
}

export function PuzzlePage(props: { editor?: boolean }) {
  const editor = props.editor ?? false;
  const { puzzleId } = useParams();
  const key = decodeURIComponent(puzzleId ?? "");
  const nav = useNavigate();
  const location = useLocation();
  const { hideTimer, wrongDigitChecker, selectionColor } = useTheme();
  const puzzleOriginState = readPuzzleOriginState(location.state);
  const requestedCreatorPlaytest = new URLSearchParams(location.search).get("creatorPlaytest") === "1";

  const [data, setData] = useState<PersistedPuzzle | null>(null);
  // The route can change without unmounting PuzzlePage. Never render a stale
  // puzzle while the next route's persisted record is being fetched.
  const [loadedPuzzleKey, setLoadedPuzzleKey] = useState<string | null>(null);
  const [pauseMenuOpen, setPauseMenuOpen] = useState(false);
  const [completionOpen, setCompletionOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [checkResult, setCheckResult] = useState<AnswerCheckResult | null>(null);
  const [restartPromptOpen, setRestartPromptOpen] = useState(false);
  const [reloadingPuzzle, setReloadingPuzzle] = useState(false);
  const [folders, setFolders] = useState<PuzzleFolder[]>([]);
  const [folderPuzzleRows, setFolderPuzzleRows] = useState<StoredPuzzle[]>([]);
  const [addToFolderOpen, setAddToFolderOpen] = useState(false);
  const [addFolderNavId, setAddFolderNavId] = useState<string | null>(null);
  const [addToFolderBusy, setAddToFolderBusy] = useState("");
  const [folderCreateBusy, setFolderCreateBusy] = useState("");
  const [boardReloadNonce, setBoardReloadNonce] = useState(0);
  const [videoPlayerOpen, setVideoPlayerOpen] = useState(false);
  const [videoPlayerEverOpened, setVideoPlayerEverOpened] = useState(false);
  const [viewportLayoutKind, setViewportLayoutKind] = useState<ViewportLayoutKind>(() => getViewportLayoutKind());
  const [videoViewportMode, setVideoViewportMode] = useState<VideoViewportMode>(() => getVideoViewportMode(getViewportLayoutKind()));
  const [portraitVideoHeight, setPortraitVideoHeight] = useState<number | null>(null);
  const [portraitBoardHeight, setPortraitBoardHeight] = useState<number | null>(null);
  const [portraitControlsHeight, setPortraitControlsHeight] = useState<number | null>(null);
  const [selectiveEraseMode, setSelectiveEraseModeState] = useState(false);
  const [lineSettingsOpen, setLineSettingsOpen] = useState(false);
  // Pencilmark and multiselect drags share the temporary symbol keypad.
  const [pencilmarkDrags, setPencilmarkDrags] = useState(0);
  const selectiveEraseModeRef = useRef(false);
  const [sideVideoWidth, setSideVideoWidth] = useState<number | null>(null);
  const tickRef = useRef<number | null>(null);
  const latestDataRef = useRef<PersistedPuzzle | null>(null);
  const backgroundProgressDirtyRef = useRef(false);
  const holdDelayRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);
  const holdSaveTimerRef = useRef<number | null>(null);
  const holdSyncPendingRef = useRef(false);
  const activeHoldRef = useRef<"undo" | "redo" | null>(null);
  const activeHoldKeyRef = useRef<"n" | "m" | null>(null);
  const undoRef = useRef<() => void>(() => {});
  const redoRef = useRef<() => void>(() => {});
  const metadataRefreshInFlightRef = useRef(new Set<string>());
  const definitionRefreshInFlightRef = useRef(new Set<string>());
  const gridLayoutRef = useRef<HTMLDivElement | null>(null);
  const videoResizeRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const controlsResizeRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const sideVideoResizeRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  function setSelectiveEraseMode(value: boolean) {
    selectiveEraseModeRef.current = value;
    setSelectiveEraseModeState(value);
  }

  function blurButtonAfterPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest("button");
    // Solver controls do not acquire focus on pointer-down. Do not blur them
    // during release, before their own input handler runs.
    if (button instanceof HTMLButtonElement && !button.hasAttribute("data-solver-tap")) button.blur();
  }

  function onShellPointerDownCapture(event: React.PointerEvent<HTMLDivElement>) {
    const data = latestDataRef.current;
    const target = event.target;
    if (!(target instanceof Element)) return;
    // Only consecutive board taps qualify as a double tap. A control press
    // also finishes any still-open selection gesture before the control acts.
    if (target.closest(".kbdPanel")) {
      event.currentTarget.querySelector(".sphenpad-board-interaction")?.dispatchEvent(new Event("sphenpad:solver-control-input"));
    }
    if (selectiveEraseModeRef.current && !target.closest(data?.progress.activeTool === "line"
      ? ".sphenpad-board-interaction, .keyButtonBackspace"
      : ".panelTool1, .panelTool2, .panelTool3, .panelTool4, .panelTool5, .keyButtonBackspace")) {
      setSelectiveEraseMode(false);
    }
    if (!data || data.progress.activeTool === "line" || data.progress.selection.length === 0) return;

    // Keep selection while interacting with the rendered puzzle. The player is
    // SVG-based now; treating only <canvas> as the board clears SudokuPad's
    // multi-selection state before the board interaction handler can update it.
    // Only the actual rendered/interactive SVG counts as the puzzle. The board
    // surface/card can contain white fitting space, and tapping that space should
    // clear the selection just like any other area outside the grid.
    if (target.closest(".sphenpad-sudokupad-renderer, .sphenpad-board-interaction")) return;
    // Controls must not clear selection before their own action runs. In
    // particular, Back/navigation must preserve the current selection so it is
    // still selected when the puzzle is reopened. Plain whitespace, rules text,
    // board fitting space, and other non-interactive background areas still
    // deselect the grid.
    if (target.closest(".controlStack, .videoResizeHandle, .controlsResizeHandle, .videoSideResizeHandle, .overlayBackdrop, button, a, input, select, textarea, [role=button], [role=link]")) return;

    setSelection([]);
  }

  function startVideoResize(event: React.PointerEvent<HTMLDivElement>) {
    const gridLayout = gridLayoutRef.current;
    const video = gridLayout?.querySelector<HTMLElement>(".puzzleGridVideoPlayer");
    if (!gridLayout || !video) return;

    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    videoResizeRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: video.getBoundingClientRect().height,
    };
  }

  function resizeVideo(event: React.PointerEvent<HTMLDivElement>) {
    const drag = videoResizeRef.current;
    const gridLayout = gridLayoutRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !gridLayout) return;
    const next = getPortraitVideoLayout(gridLayout, drag.startHeight + event.clientY - drag.startY);
    setPortraitVideoHeight(next.videoHeight);
    setPortraitBoardHeight(next.boardHeight);
    event.preventDefault();
    event.stopPropagation();
  }

  function stopVideoResize(event: React.PointerEvent<HTMLDivElement>) {
    if (videoResizeRef.current?.pointerId !== event.pointerId) return;
    videoResizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }

  function startControlsResize(event: React.PointerEvent<HTMLDivElement>) {
    const controls = gridLayoutRef.current?.querySelector<HTMLElement>(".kbdPanel");
    if (!controls) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    controlsResizeRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: controls.getBoundingClientRect().height,
    };
  }

  function resizeControls(event: React.PointerEvent<HTMLDivElement>) {
    const drag = controlsResizeRef.current;
    const gridLayout = gridLayoutRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !gridLayout) return;
    const next = getPortraitControlsLayout(gridLayout, drag.startHeight - (event.clientY - drag.startY));
    setPortraitControlsHeight(next.controlsHeight);
    setPortraitBoardHeight(next.boardHeight);
    event.preventDefault();
    event.stopPropagation();
  }

  function stopControlsResize(event: React.PointerEvent<HTMLDivElement>) {
    if (controlsResizeRef.current?.pointerId !== event.pointerId) return;
    controlsResizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }

  function startSideVideoResize(event: React.PointerEvent<HTMLDivElement>) {
    const gridLayout = gridLayoutRef.current;
    const sidePanel = gridLayout?.querySelector<HTMLElement>(".puzzleGridVideoPlayer");
    if (!gridLayout || !sidePanel) return;

    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    sideVideoResizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: sidePanel.getBoundingClientRect().width,
    };
  }

  function resizeSideVideo(event: React.PointerEvent<HTMLDivElement>) {
    const drag = sideVideoResizeRef.current;
    const gridLayout = gridLayoutRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !gridLayout) return;

    const gridWidth = gridLayout.getBoundingClientRect().width;
    const sidePanel = gridLayout.querySelector<HTMLElement>(".puzzleGridVideoPlayer");
    const kbdPanel = gridLayout.querySelector<HTMLElement>(".kbdPanel");
    const controlsMinWidth = Math.max(280, Math.ceil(kbdPanel?.scrollWidth ?? 0));
    const resizeHandleWidth = 10;
    const minBoardWidth = 360;
    const minSideWidth = controlsMinWidth;
    const maxSideByBoard = Math.max(minSideWidth, gridWidth - minBoardWidth - resizeHandleWidth);
    const sidePanelHeight = Math.max(1, sidePanel?.getBoundingClientRect().height ?? 0);
    const maxSideByVideo = Math.max(minSideWidth, Math.floor(sidePanelHeight * (16 / 9)));
    const maxSideWidth = Math.min(maxSideByBoard, maxSideByVideo);
    const nextWidth = Math.min(
      maxSideWidth,
      Math.max(minSideWidth, drag.startWidth - (event.clientX - drag.startX))
    );
    setSideVideoWidth(nextWidth);
    event.preventDefault();
    event.stopPropagation();
  }

  function stopSideVideoResize(event: React.PointerEvent<HTMLDivElement>) {
    if (sideVideoResizeRef.current?.pointerId !== event.pointerId) return;
    sideVideoResizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }

  function normalizeProgress(progress: PuzzleProgress): PuzzleProgress {
    const cells = progress.cells.map((row) =>
      row.map((cell) => {
        const existing = Array.isArray((cell as { highlights?: string[] }).highlights)
          ? (cell as { highlights?: string[] }).highlights ?? []
          : [];
        const legacy = typeof cell.color === "string" && cell.color ? [cell.color] : [];
        const merged = sortHighlightColors(Array.from(new Set([...existing, ...legacy].map((color) => normalizeHighlightColor(color)))).slice(0, 18));
        return {
          ...cell,
          highlights: merged,
          color: undefined,
        };
      })
    );

    return {
      ...progress,
      cells,
      videoResumeSeconds:
        typeof progress.videoResumeSeconds === "number" && Number.isFinite(progress.videoResumeSeconds)
          ? Math.max(0, Math.floor(progress.videoResumeSeconds))
          : undefined,
      multiSelect: progress.multiSelect ?? false,
      alphabetPage:
        progress.alphabetPage === 1 || progress.alphabetPage === 2
          ? progress.alphabetPage
          : 0,
      highlightPalettePage: progress.highlightPalettePage === 1 ? 1 : 0,
      lineCenterMarks: progress.lineCenterMarks ?? [],
      lineEdgeMarks: progress.lineEdgeMarks ?? [],
      linePaletteKind: progress.linePaletteKind === "center" || progress.linePaletteKind === "edge" ? progress.linePaletteKind : "both",
      lineDoubleMode: progress.lineDoubleMode ?? false,
      lineGridSize: normalizeLineGridSize(progress.lineGridSize),
      lineCenterMarkSize: normalizeCenterLineMarkSize(progress.lineCenterMarkSize),
      activeTool:
        progress.activeTool ??
        (progress.entryMode === "center" ? "center" : progress.entryMode === "corner" ? "corner" : "value"),
    };
  }

  useEffect(() => {
    let cancelled = false;
    setCompletionOpen(false);
    setCheckResult(null);
    setPauseMenuOpen(false);

    (async () => {
      const local = await getPuzzle(key);
      if (cancelled) return;
      if (!local) {
        alert("Puzzle not found.");
        if (puzzleOriginState) {
          nav(puzzleOriginState.path, {
            replace: true,
            state: withPuzzleReturnState(undefined, puzzleOriginState),
          });
          return;
        }
        nav("/");
        return;
      }
      const normalizedBase = normalizeSelectionHistories(normalizePersistedDefinition({ ...local, progress: normalizeProgress(local.progress) }));
      const creatorPlaytest = requestedCreatorPlaytest && Boolean(normalizedBase.def.meta.creatorPuzzle);
      const normalized = creatorPlaytest
        ? freshCreatorPlaytestData(normalizedBase)
        : editor
          ? { ...normalizedBase, progress: { ...normalizedBase.progress, paused: false } }
          : normalizedBase;
      if (cancelled) return;
      latestDataRef.current = normalized;
      setData(normalized);
      setLoadedPuzzleKey(key);
      setPauseMenuOpen(editor || creatorPlaytest ? false : Boolean(normalized.progress.paused && normalized.progress.status !== "complete"));
    })();
    return () => { cancelled = true; };
  }, [key, nav, editor, requestedCreatorPlaytest]);

  useEffect(() => {
    const cancelledRef = { current: false };

    const reloadFromStorage = async () => {
      if (requestedCreatorPlaytest) return;
      const local = await getPuzzle(key);
      if (cancelledRef.current || !local) return;
      const active = latestDataRef.current;
      // A background refresh must not rewind the active solve or device-local
      // selection/tool state while its newest edit is still being persisted.
      if (active?.def.id === local.def.id && active.updatedAt >= local.updatedAt) return;
      const normalizedBase = normalizeSelectionHistories(normalizePersistedDefinition({ ...local, progress: normalizeProgress(local.progress) }));
      const currentSelection = active?.progress.selection;
      const withLocalSelection = currentSelection
        ? { ...normalizedBase, progress: { ...normalizedBase.progress, selection: currentSelection } }
        : normalizedBase;
      const normalized = editor
        ? { ...withLocalSelection, progress: { ...withLocalSelection.progress, paused: false } }
        : withLocalSelection;

      latestDataRef.current = normalized;
      setData(normalized);
      setPauseMenuOpen(editor ? false : Boolean(normalized.progress.paused && normalized.progress.status !== "complete"));
    };

    const unsubscribe = onStorageRefreshNeeded(() => {
      void reloadFromStorage();
    });

    return () => {
      cancelledRef.current = true;
      unsubscribe();
    };
  }, [key, editor, requestedCreatorPlaytest]);

  useEffect(() => {
    if (editor || requestedCreatorPlaytest) return;
    if (!data || data.def.meta.creatorPuzzle) return;
    if (!hasIncompleteMeta(data)) return;
    const source = (data.def.sourceId ?? key ?? "").trim();
    if (!source) return;

    const context = effectiveSudokuPadImportContext(data.def);
    const contextKey = sudokuPadImportContextKey(data.def);
    const refreshKey = `${key}::${source}::${contextKey}`;
    if (metadataRefreshInFlightRef.current.has(refreshKey)) return;
    metadataRefreshInFlightRef.current.add(refreshKey);

    (async () => {
      try {
        const loaded = await loadFromSudokuPad(source, { urlSettings: context.urlSettings });
        // The fetch may finish after the solver has entered pencil marks.
        // Metadata must never restore the progress snapshot captured before it began.
        const current = latestDataRef.current;
        if (!current || (current.def.sourceId ?? key).trim() !== source || sudokuPadImportContextKey(current.def) !== contextKey) return;
        const freshMeta = loaded.def.meta;
        const nextTitle = (freshMeta.title ?? current.def.meta.title ?? "").trim();
        const nextAuthor = (freshMeta.author ?? current.def.meta.author ?? "").trim();
        const nextRules = (freshMeta.rules ?? current.def.meta.rules ?? "").trim();
        const changed =
          nextTitle !== (current.def.meta.title ?? "").trim() ||
          nextAuthor !== (current.def.meta.author ?? "").trim() ||
          nextRules !== (current.def.meta.rules ?? "").trim() ||
          (freshMeta.solveCount ?? null) !== (current.def.meta.solveCount ?? null);
        if (!changed) return;

        const next: PersistedPuzzle = {
          ...current,
          def: { ...current.def, meta: { ...current.def.meta, ...freshMeta } },
        };
        // A derived metadata update is not a puzzle edit: do not upload an
        // outdated complete progress snapshot or advance its edit timestamp.
        await persist(next, false);
      } catch {
        // Keep existing metadata if refresh fails.
      } finally {
        metadataRefreshInFlightRef.current.delete(refreshKey);
      }
    })();
  }, [data, key, pauseMenuOpen, editor, requestedCreatorPlaytest]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const orientation = window.screen.orientation;
    let rafId: number | null = null;
    const timeoutIds: number[] = [];

    const refreshViewportMode = () => {
      const nextLayoutKind = getViewportLayoutKind();
      setViewportLayoutKind((current) => (current === nextLayoutKind ? current : nextLayoutKind));
      setVideoViewportMode((current) => {
        const next = getVideoViewportMode(nextLayoutKind);
        return current === next ? current : next;
      });
    };

    const clearScheduledRefresh = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      for (const timeoutId of timeoutIds.splice(0)) {
        window.clearTimeout(timeoutId);
      }
    };

    const scheduleViewportModeRefresh = () => {
      clearScheduledRefresh();
      refreshViewportMode();
      rafId = window.requestAnimationFrame(refreshViewportMode);
      for (const delay of VIEWPORT_REFRESH_DELAYS) {
        timeoutIds.push(window.setTimeout(refreshViewportMode, delay));
      }
    };

    scheduleViewportModeRefresh();
    window.addEventListener("resize", scheduleViewportModeRefresh);
    window.addEventListener("orientationchange", scheduleViewportModeRefresh);
    orientation?.addEventListener("change", scheduleViewportModeRefresh);
    viewport?.addEventListener("resize", scheduleViewportModeRefresh);
    viewport?.addEventListener("scroll", scheduleViewportModeRefresh);

    return () => {
      clearScheduledRefresh();
      window.removeEventListener("resize", scheduleViewportModeRefresh);
      window.removeEventListener("orientationchange", scheduleViewportModeRefresh);
      orientation?.removeEventListener("change", scheduleViewportModeRefresh);
      viewport?.removeEventListener("resize", scheduleViewportModeRefresh);
      viewport?.removeEventListener("scroll", scheduleViewportModeRefresh);
    };
  }, []);

  useEffect(() => {
    // Ensure the board recomputes dimensions immediately after layout mode changes.
    const fireResize = () => window.dispatchEvent(new Event("resize"));
    fireResize();
    const rafA = window.requestAnimationFrame(fireResize);
    const rafB = window.requestAnimationFrame(() => window.requestAnimationFrame(fireResize));
    return () => {
      window.cancelAnimationFrame(rafA);
      window.cancelAnimationFrame(rafB);
    };
  }, [videoPlayerOpen, videoViewportMode]);

  useEffect(() => {
    let rafId: number | null = null;
    const timeoutIds: number[] = [];
    const clearScheduled = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = null;
      for (const id of timeoutIds.splice(0)) window.clearTimeout(id);
    };

    if (videoViewportMode !== "mobile-portrait" || !videoPlayerOpen) {
      rafId = window.requestAnimationFrame(() => {
        setPortraitVideoHeight(null);
        setPortraitBoardHeight(null);
        setPortraitControlsHeight(null);
      });
      return clearScheduled;
    }

    const syncInitialPortraitVideoLayout = () => {
      const gridLayout = gridLayoutRef.current;
      const video = gridLayout?.querySelector<HTMLElement>(".puzzleGridVideoPlayer");
      if (!gridLayout || !video) return;
      const next = getPortraitVideoLayout(gridLayout, video.getBoundingClientRect().height);
      setPortraitVideoHeight(next.videoHeight);
      setPortraitBoardHeight(next.boardHeight);
    };
    rafId = window.requestAnimationFrame(syncInitialPortraitVideoLayout);
    for (const delay of [60, 160, 320]) timeoutIds.push(window.setTimeout(syncInitialPortraitVideoLayout, delay));
    return clearScheduled;
  }, [videoPlayerOpen, videoViewportMode]);

  useEffect(() => {
    if (editor || requestedCreatorPlaytest) return;
    if (!data || data.def.meta.creatorPuzzle) return;
    const currentRevision = data.def.importRevision ?? 0;
    if (currentRevision >= SUDOKUPAD_IMPORT_REVISION) return;

    const source = (data.def.sourceId ?? key ?? "").trim();
    if (!source) return;

    const context = effectiveSudokuPadImportContext(data.def);
    const contextKey = sudokuPadImportContextKey(data.def);
    const refreshKey = `${key}::${source}::defv${currentRevision}::${contextKey}`;
    if (definitionRefreshInFlightRef.current.has(refreshKey)) return;
    definitionRefreshInFlightRef.current.add(refreshKey);

    (async () => {
      try {
        const loaded = await loadFromSudokuPad(source, { urlSettings: context.urlSettings });
        const current = latestDataRef.current;
        if (!current || (current.def.sourceId ?? key).trim() !== source || sudokuPadImportContextKey(current.def) !== contextKey) return;
        if ((current.def.importRevision ?? 0) >= SUDOKUPAD_IMPORT_REVISION) return;
        // Preserve archive-specific meta that loadFromSudokuPad does not populate.
        const oldMeta = current.def.meta ?? {};
        const preservedArchiveMeta: Record<string, unknown> = {};
        for (const field of [
          "archiveConstraints",
          "archiveVideoTitle",
          "archiveVideoDate",
          "archiveVideoLengthSeconds",
          "archiveVideoHost",
          "archiveYouTubeUrl",
          "archiveSudokuPadUrl",
          "archiveLMGUrl",
          "archiveLMGRating",
          "archiveLMGDifficulty",
          "archiveLMGSolves",
        ] as const) {
          if (oldMeta[field] !== undefined) preservedArchiveMeta[field] = oldMeta[field];
        }
        const nextDef = {
          ...loaded.def,
          meta: { ...loaded.def.meta, ...preservedArchiveMeta },
        };
        const migratedProgress = migrateProgressToDefinition(current, nextDef);
        const next: PersistedPuzzle = {
          ...current,
          def: nextDef,
          progress: migratedProgress,
          // Undo/redo patches are tied to prior definition layout and become unsafe after migration.
          undo: [],
          redo: [],
        };
        // The import migration is local derived data, not a new solve action.
        await persist(next, false);
      } catch {
        // Keep existing cached definition if refresh fails.
      } finally {
        definitionRefreshInFlightRef.current.delete(refreshKey);
      }
    })();
  }, [data, key, editor, requestedCreatorPlaytest]);

  async function refreshFolders() {
    const [nextFolders, nextPuzzleRows] = await Promise.all([listFolders(), listPuzzles()]);
    setFolders(nextFolders);
    setFolderPuzzleRows(nextPuzzleRows);
  }

  // Recovery: if a puzzle is missing archive meta (e.g. wiped by a prior definition refresh),
  // look it up in the archive manifest and silently restore the fields.
  const archiveMetaRecoveryInFlightRef = useRef(new Set<string>());
  useEffect(() => {
    if (editor || requestedCreatorPlaytest) return;
    if (!data || data.def.meta.creatorPuzzle) return;
    const meta = data.def.meta ?? {};
    // Skip if archive meta already present.
    if (meta.archiveConstraints !== undefined || meta.archiveYouTubeUrl !== undefined) return;

    const puzzleKey = key;
    if (archiveMetaRecoveryInFlightRef.current.has(puzzleKey)) return;
    archiveMetaRecoveryInFlightRef.current.add(puzzleKey);

    (async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}archive/archive-manifest.json`);
        if (!res.ok) return;
        const manifest = await res.json() as { entries: Array<Record<string, unknown>> };
        const entry = manifest.entries.find((e) => {
          const stableKey = typeof e.stableKey === "string" ? e.stableKey : "";
          const sourceId = typeof e.sourceId === "string" ? e.sourceId.trim() : "";
          return stableKey === puzzleKey || sourceId === puzzleKey;
        });
        if (!entry) return;

        const rawConstraints = typeof entry.subTypeConstraints === "string" ? entry.subTypeConstraints : "";
        const constraints = rawConstraints.split(";").map((s) => s.trim()).filter(Boolean);
        const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
        // Archive lookup is asynchronous; retain any edits made while fetching.
        const current = latestDataRef.current;
        if (!current || current.def.id !== data.def.id) return;
        if (current.def.meta.archiveConstraints !== undefined || current.def.meta.archiveYouTubeUrl !== undefined) return;
        const nextMeta = {
          ...current.def.meta,
          ...(clean(entry.collection) ? { collection: clean(entry.collection) } : {}),
          archiveConstraints: constraints,
          archiveVideoTitle: clean(entry.videoTitle),
          archiveVideoDate: clean(entry.videoDate),
          archiveVideoLengthSeconds: typeof entry.videoLengthSeconds === "number" ? entry.videoLengthSeconds : null,
          archiveVideoHost: clean(entry.videoHost),
          archiveYouTubeUrl: clean(entry.youtubeUrl),
          archiveSudokuPadUrl: clean(entry.sudokuPadUrl),
        };
        const recoveredDef = await rehydrateImportedSudokuPadDefinition({ ...current.def, meta: nextMeta });
        const latest = latestDataRef.current;
        if (!latest || latest.def !== current.def) return;
        await persist({ ...latest, def: recoveredDef }, false);
      } catch {
        // Ignore; archive manifest may not exist in non-archive builds.
      } finally {
        archiveMetaRecoveryInFlightRef.current.delete(puzzleKey);
      }
    })();
  }, [data, key, editor, requestedCreatorPlaytest]);

  async function persist(next: PersistedPuzzle, sync = true) {
    // A regular edit also saves any pending held-history change in its latest snapshot.
    if (holdSaveTimerRef.current !== null) {
      window.clearTimeout(holdSaveTimerRef.current);
      holdSaveTimerRef.current = null;
      sync = sync || holdSyncPendingRef.current;
      holdSyncPendingRef.current = false;
    }
    latestDataRef.current = next;
    setData(next);
    if (!requestedCreatorPlaytest) await upsertPuzzle(key, next, { sync });
  }

  useEffect(() => () => {
    // Selection is device-local, but the exact current session state must survive
    // leaving and reopening the puzzle. Queue one final local-only write on exit.
    const current = latestDataRef.current;
    if (current && !requestedCreatorPlaytest) void upsertPuzzle(key, current, { sync: false });
  }, [key, requestedCreatorPlaytest]);

  const hasLoadedPuzzle = data !== null && loadedPuzzleKey === key;

  useEffect(() => {
    if (editor || !hasLoadedPuzzle) return;
    if (tickRef.current) window.clearInterval(tickRef.current);

    let lastTickAt = Date.now();
    tickRef.current = window.setInterval(() => {
      const now = Date.now();
      const prev = latestDataRef.current;
      if (!prev || prev.progress.paused) { lastTickAt = now; return; }
      const elapsed = Math.max(0, Math.min(5_000, now - lastTickAt));
      lastTickAt = now;
      const timedProgress = { ...prev.progress, totalMillis: prev.progress.totalMillis + elapsed };
      const nextProgress = maybePromoteToInProgress(timedProgress);
      const promoted = nextProgress !== timedProgress;
      const next = { ...prev, progress: nextProgress, ...(promoted ? { updatedAt: now } : {}) };
      latestDataRef.current = next;
      backgroundProgressDirtyRef.current = true;
      setData(next);
      if (promoted && !requestedCreatorPlaytest) void upsertPuzzle(key, next);
    }, 1_000);

    return () => {
      if (tickRef.current) window.clearInterval(tickRef.current);
      tickRef.current = null;
    };
  }, [editor, hasLoadedPuzzle, key, requestedCreatorPlaytest]);

  useEffect(() => {
    if (editor || requestedCreatorPlaytest) return;
    const saveBackgroundProgress = (sync: boolean) => {
      if (!backgroundProgressDirtyRef.current) return;
      const current = latestDataRef.current;
      if (!current) return;
      if (sync) backgroundProgressDirtyRef.current = false;
      void upsertPuzzle(key, current, { sync });
    };
    const localTimer = window.setInterval(() => saveBackgroundProgress(false), 5_000);
    const cloudTimer = window.setInterval(() => saveBackgroundProgress(true), 30_000);
    const visibility = () => { if (document.visibilityState === "hidden") saveBackgroundProgress(true); };
    const pageHide = () => saveBackgroundProgress(true);
    window.addEventListener("pagehide", pageHide);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      saveBackgroundProgress(true);
      window.clearInterval(localTimer); window.clearInterval(cloudTimer);
      window.removeEventListener("pagehide", pageHide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [editor, key, requestedCreatorPlaytest]);

  const meta = data?.def.meta;
  const youtubeVideoId = useMemo(() => parseYouTubeVideoId(meta?.archiveYouTubeUrl), [meta?.archiveYouTubeUrl]);
  const hasLinkedVideo = Boolean(youtubeVideoId);

  useEffect(() => {
    if (!hasLinkedVideo) setVideoPlayerOpen(false);
  }, [hasLinkedVideo]);

  const videoLayoutOn = videoPlayerOpen;
  // Keep the same YouTube iframe mounted after the first open to avoid a fresh
  // playback/ad session whenever the video panel is temporarily closed.
  const showGridVideoPlayer = hasLinkedVideo && videoPlayerEverOpened;
  const sideBySideVideoMode = videoLayoutOn && videoViewportMode === "desktop";
  const videoModeClass = videoViewportMode === "mobile-portrait"
    ? "videoModeMobilePortrait"
    : videoViewportMode === "mobile-landscape"
      ? "videoModeMobileLandscape"
      : "videoModeDesktop";
  const tabletLayoutClass = viewportLayoutKind === "tablet-portrait"
    ? "layoutTabletPortrait"
    : viewportLayoutKind === "tablet-landscape"
      ? "layoutTabletLandscape"
      : "";
  const gridLayoutStyle = {
    ...(portraitVideoHeight === null ? {} : { "--portrait-video-h": `${portraitVideoHeight}px` }),
    ...(portraitControlsHeight === null ? {} : { "--portrait-controls-h": `${portraitControlsHeight}px` }),
    ...(sideVideoWidth === null ? {} : { "--video-side-w": `${Math.round(sideVideoWidth)}px` }),
  } as React.CSSProperties;
  const timeStr = useMemo(() => fmtHMS(data?.progress.totalMillis ?? 0), [data?.progress.totalMillis]);
  const folderById = useMemo(() => new Map(folders.map((folder) => [folder.id, folder])), [folders]);
  const puzzleByKey = useMemo(() => new Map(folderPuzzleRows.map((row) => [row.key, row])), [folderPuzzleRows]);
  const addFolderNav = addFolderNavId ? folderById.get(addFolderNavId) ?? null : null;
  const addFolderTrail = useMemo(() => {
    const out: PuzzleFolder[] = [];
    if (!addFolderNavId) return out;

    const seen = new Set<string>();
    let cursor: PuzzleFolder | null = folderById.get(addFolderNavId) ?? null;
    while (cursor && !seen.has(cursor.id)) {
      out.unshift(cursor);
      seen.add(cursor.id);
      cursor = cursor.parentId ? folderById.get(cursor.parentId) ?? null : null;
    }
    return out;
  }, [addFolderNavId, folderById]);
  const addDialogChildFolders = useMemo(() => {
    return [...folders]
      .filter((folder) => (folder.parentId ?? null) === addFolderNavId)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }, [folders, addFolderNavId]);
  const addDialogFolderPuzzles = useMemo(() => {
    if (!addFolderNav) return [];
    return addFolderNav.puzzleKeys
      .map((puzzleKey) => puzzleByKey.get(puzzleKey))
      .filter((row): row is StoredPuzzle => Boolean(row))
      .sort((a, b) => (a.def?.meta?.title ?? "").localeCompare(b.def?.meta?.title ?? "", undefined, { sensitivity: "base" }));
  }, [addFolderNav, puzzleByKey]);
  const selectedPuzzleFolderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const folder of folders) {
      if (folder.puzzleKeys.includes(key)) ids.add(folder.id);
    }
    return ids;
  }, [folders, key]);
  const canAddToCurrentFolder = Boolean(addFolderNav);
  const isCurrentFolderAlreadyAdded = addFolderNav ? selectedPuzzleFolderIds.has(addFolderNav.id) : false;

  function applyPatches(patches: Patch[], opts?: { recordHistory?: boolean; sync?: boolean; touchUpdatedAt?: boolean }) {
    // React can batch multiple inputs before rerendering. Never apply a new edit
    // to the older snapshot captured by an event-handler closure.
    const current = latestDataRef.current;
    if (!current || !patches.length) return;
    const recordHistory = opts?.recordHistory ?? true;
    const sync = opts?.sync ?? true;
    const touchUpdatedAt = opts?.touchUpdatedAt ?? true;
    let nextProgress: PuzzleProgress = current.progress;
    for (const p of patches) nextProgress = applyPatchShared(nextProgress, p);

    // Editing after completion reopens the completion flow on re-solve, keeping timer paused until restart.
    const solvedNow = isSolved(nextProgress, puzzleSolution(current.def));
    if (recordHistory && current.progress.status === "complete" && !solvedNow) {
      nextProgress = {
        ...nextProgress,
        status: "in_progress",
        paused: true,
      };
      setCompletionOpen(false);
    }

    nextProgress = maybePromoteToInProgress(nextProgress, { onEdit: recordHistory });

    let nextUndo = current.undo;
    let nextRedo = current.redo;

    if (recordHistory) {
      // Selection is not an undoable action. Drop the single trailing selection
      // snapshot before appending a substantive action so a selection-only entry
      // can never sit between two non-selection history entries.
      nextUndo = [...splitTrailingSelectionHistory(nextUndo).substantive, { patches: [...patches], selection: current.progress.selection }];
      nextRedo = [];
    }

    const nextDefinition = editor
      ? {
        ...current.def,
        givens: nextProgress.cells.flatMap((row, rowIndex) => row.flatMap((cell, colIndex) =>
          cell.value ? [{ rc: { r: rowIndex, c: colIndex }, v: cell.value }] : [],
        )),
      }
      : current.def;
    void persist({
      ...current,
      def: nextDefinition,
      progress: nextProgress,
      undo: nextUndo,
      redo: nextRedo,
      updatedAt: touchUpdatedAt ? Math.max(Date.now(), current.updatedAt + 1) : current.updatedAt,
    }, sync);
  }

  function pushPatch(p: Patch, opts?: { recordHistory?: boolean; sync?: boolean; touchUpdatedAt?: boolean }) {
    applyPatches([p], opts);
  }

  function applySessionPatches(patches: Patch[]) {
    applyPatches(patches, { recordHistory: false, sync: false, touchUpdatedAt: false });
  }

  function pushSessionPatch(p: Patch) {
    applySessionPatches([p]);
  }

  function updateSessionField<K extends keyof PuzzleProgress>(field: K, update: (value: PuzzleProgress[K]) => PuzzleProgress[K]) {
    const current = latestDataRef.current;
    if (current) pushSessionPatch(patchAt(current.progress, [field], update(current.progress[field])));
  }

  // Apply each history step immediately, but checkpoint a continuous hold at
  // most once per 160ms instead of queueing a full IndexedDB clone every 40ms.
  // Release, blur, page hide, route exit, or another edit flushes the last state.
  function persistHistory(next: PersistedPuzzle, sync: boolean) {
    if (!activeHoldRef.current) { void persist(next, sync); return; }
    latestDataRef.current = next;
    setData(next);
    holdSyncPendingRef.current ||= sync;
    if (holdSaveTimerRef.current === null) {
      holdSaveTimerRef.current = window.setTimeout(flushHeldHistory, 160);
    }
  }

  function flushHeldHistory() {
    if (holdSaveTimerRef.current === null) return;
    const current = latestDataRef.current;
    if (current) void persist(current, holdSyncPendingRef.current);
  }

  function undo() {
    const current = latestDataRef.current;
    if (!current) return;
    const normalizedUndo = current.undo;
    const normalizedRedo = current.redo;
    const undoParts = splitTrailingSelectionHistory(normalizedUndo);
    if (!undoParts.substantive.length) return;

    // Undo always targets the latest NON-selection event. The current selection
    // is kept only as one terminal restoration step for the end of the redo
    // sequence; it is never itself consumed by Undo.
    const historyEntry = toHistoryEntry(undoParts.substantive[undoParts.substantive.length - 1]);
    if (!historyEntry.patches.length) return;
    let nextProgress = current.progress;
    for (let i = historyEntry.patches.length - 1; i >= 0; i--) nextProgress = applyPatchShared(nextProgress, invertPatch(historyEntry.patches[i]));
    if (historyEntry.selection) nextProgress = { ...nextProgress, selection: historyEntry.selection };

    const redoParts = splitTrailingSelectionHistory(normalizedRedo);
    let terminalSelection = redoParts.selection ?? undoParts.selection;
    if (!terminalSelection && !redoParts.substantive.length) {
      const selectionBeforeAction = historyEntry.selection ?? [];
      if (!sameSelection(selectionBeforeAction, current.progress.selection)) {
        terminalSelection = makeSelectionHistoryEntry(selectionBeforeAction, current.progress.selection);
      }
    }
    const nextRedo = [
      ...redoParts.substantive,
      historyEntry,
      ...(terminalSelection ? [terminalSelection] : []),
    ];

    persistHistory({
      ...current,
      progress: nextProgress,
      undo: undoParts.substantive.slice(0, -1),
      redo: nextRedo,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    }, true);
  }

  function redo() {
    const current = latestDataRef.current;
    if (!current) return;
    const normalizedUndo = current.undo;
    const normalizedRedo = current.redo;
    const redoParts = splitTrailingSelectionHistory(normalizedRedo);

    // Redo substantive actions first. The optional selection-only snapshot is a
    // single terminal step and is reached only after every substantive redo.
    if (redoParts.substantive.length) {
      const historyEntry = toHistoryEntry(redoParts.substantive[redoParts.substantive.length - 1]);
      if (!historyEntry.patches.length) return;
      let nextProgress = current.progress;
      for (const patch of historyEntry.patches) nextProgress = applyPatchShared(nextProgress, patch);
      if (historyEntry.selection) nextProgress = { ...nextProgress, selection: historyEntry.selection };
      const undoSubstantive = splitTrailingSelectionHistory(normalizedUndo).substantive;
      persistHistory({
        ...current,
        progress: nextProgress,
        undo: [...undoSubstantive, historyEntry],
        redo: [
          ...redoParts.substantive.slice(0, -1),
          ...(redoParts.selection ? [redoParts.selection] : []),
        ],
        updatedAt: Math.max(Date.now(), current.updatedAt + 1),
      }, true);
      return;
    }

    if (!redoParts.selection) return;
    const selectionTransition = selectionOnlyTransition(redoParts.selection);
    if (!selectionTransition) return;
    const nextSelection = selectionTransition.next;
    const undoSubstantive = splitTrailingSelectionHistory(normalizedUndo).substantive;
    const nextUndo = sameSelection(current.progress.selection, nextSelection)
      ? undoSubstantive
      : [...undoSubstantive, makeSelectionHistoryEntry(current.progress.selection, nextSelection)];
    persistHistory({
      ...current,
      progress: { ...current.progress, selection: nextSelection },
      undo: nextUndo,
      redo: [],
      updatedAt: current.updatedAt,
    }, false);
  }

  useEffect(() => {
    undoRef.current = undo;
    redoRef.current = redo;
  }, [undo, redo]);

  function stopHoldRepeat() {
    if (holdDelayRef.current != null) {
      window.clearTimeout(holdDelayRef.current);
      holdDelayRef.current = null;
    }
    if (holdIntervalRef.current != null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    activeHoldRef.current = null;
    activeHoldKeyRef.current = null;
    flushHeldHistory();
  }

  function runHoldAction(kind: "undo" | "redo") {
    if (kind === "undo") undoRef.current();
    else redoRef.current();
  }

  function startHoldRepeat(kind: "undo" | "redo", key?: "n" | "m") {
    if (activeHoldRef.current === kind && activeHoldKeyRef.current === (key ?? null)) return;
    stopHoldRepeat();
    activeHoldRef.current = kind;
    activeHoldKeyRef.current = key ?? null;

    runHoldAction(kind);
    holdDelayRef.current = window.setTimeout(() => {
      runHoldAction(kind);
      holdIntervalRef.current = window.setInterval(() => runHoldAction(kind), 40);
    }, 180);
  }

  function setSelection(sel: CellRC[]) {
    const current = latestDataRef.current;
    if (!current || current.progress.activeTool === "line" || sameSelection(current.progress.selection, sel)) return;
    const normalizedRedo = current.redo;
    const redoParts = splitTrailingSelectionHistory(normalizedRedo);
    const nextUndo = redoParts.substantive.length
      ? splitTrailingSelectionHistory(current.undo).substantive
      : withTrailingSelectionHistoryEntry(current.undo, current.progress.selection, sel);
    // While substantive redo actions remain, the one terminal selection snapshot
    // is frozen: it represents the selection that existed before Undo began.
    // Selections made while inspecting an undone state are temporary UI state and
    // must not rewrite history. Once there are no substantive redos left, normal
    // selection tracking resumes at the end of the undo history.
    const nextRedo = redoParts.substantive.length ? normalizedRedo : [];
    void persist({
      ...current,
      progress: { ...current.progress, selection: sel },
      undo: nextUndo,
      redo: nextRedo,
      // Selection is device-local. Exactly one selection-only snapshot may
      // exist: trailing undo state normally, or the terminal redo restoration
      // while substantive redo actions remain.
      updatedAt: current.updatedAt,
    }, false);
  }

  function setSelectionMode(multiSelect: boolean) {
    const data = latestDataRef.current;
    if (!data || data.progress.multiSelect === multiSelect) return;
    pushSessionPatch(patchAt(data.progress, ["multiSelect"], multiSelect));
  }

  function toggleSelectionMode() {
    const data = latestDataRef.current;
    if (!data) return;
    setSelectionMode(!data.progress.multiSelect);
  }

  function selectAllCells() {
    const data = latestDataRef.current;
    if (!data || data.progress.activeTool === "line") return;
    const rows = data.progress.cells.length;
    const cols = data.progress.cells[0]?.length ?? 0;
    if (!rows || !cols) return;
    setSelection(Array.from({ length: rows * cols }, (_, index) => ({ r: Math.floor(index / cols), c: index % cols })));
  }

  async function restartPuzzleFromCache(resetTimer: boolean) {
    if (!data || reloadingPuzzle) return;

    setReloadingPuzzle(true);
    try {
      const cached = await getPuzzle(key);
      const cachedData = cached ?? data;
      const fresh = normalizeProgress(makeInitialProgress(cachedData.def));
      const keptMillis = resetTimer ? 0 : data.progress.totalMillis;
      const nextProgress: PuzzleProgress = {
        ...fresh,
        totalMillis: keptMillis,
        startedAt: Date.now(),
        status: "not_started",
        paused: false,
        multiSelect: data.progress.multiSelect,
        alphabetMode: data.progress.alphabetMode,
        alphabetPage: data.progress.alphabetPage,
        activeTool: data.progress.activeTool,
        entryMode: data.progress.entryMode,
        highlightPalettePage: data.progress.highlightPalettePage,
        linePaletteColor: data.progress.linePaletteColor,
        linePaletteKind: data.progress.linePaletteKind,
        lineDoubleMode: data.progress.lineDoubleMode,
        lineGridSize: data.progress.lineGridSize,
        lineCenterMarkSize: data.progress.lineCenterMarkSize,
      };
      const normalizedProgress = maybePromoteToInProgress(nextProgress);
      const nextData: PersistedPuzzle = {
        ...cachedData,
        progress: normalizedProgress,
        undo: [],
        redo: [],
        updatedAt: Date.now(),
      };

      if (!requestedCreatorPlaytest) await upsertPuzzle(key, nextData);
      latestDataRef.current = nextData;
      setData(nextData);
      setBoardReloadNonce((current) => current + 1);
      setCompletionOpen(false);
      setPauseMenuOpen(false);
      setCheckResult(null);
      setRestartPromptOpen(false);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      alert(`Failed to restart puzzle: ${msg}`);
    } finally {
      setReloadingPuzzle(false);
    }
  }

  function closeRestartPrompt() {
    setRestartPromptOpen(false);
  }

  useEffect(() => {
    if (!restartPromptOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setRestartPromptOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [restartPromptOpen]);

  function onDoubleSelectCell(rc: CellRC, selectionCycleIndex?: number) {
    const current = latestDataRef.current;
    if (!current || current.progress.activeTool === "line") return;
    const cell = current.progress.cells[rc.r][rc.c];
    if (!cell) return;

    const tool = current.progress.activeTool;
    const targetValue = cell.value ?? null;
    const targetCenter = new Set(cell.notes.center);
    const targetCorner = new Set(cell.notes.corner);
    const targetHighlights = new Set(cell.highlights ?? []);
    const targetIsBlank =
      !targetValue
      && targetCenter.size === 0
      && targetCorner.size === 0
      && cell.notes.candidates.size === 0
      && targetHighlights.size === 0;

    type DoubleSelectKind = "value" | "highlight" | "center" | "corner" | "blank";
    const priorityOrderByTool: Record<PuzzleProgress["activeTool"], DoubleSelectKind[]> = {
      value: ["value", "highlight", "center", "corner", "blank"],
      highlight: ["highlight", "value", "center", "corner", "blank"],
      center: ["value", "center", "corner", "highlight", "blank"],
      corner: ["value", "corner", "center", "highlight", "blank"],
      line: [],
    };

    const hasAll = (superset: Iterable<string>, subset: Set<string>) => {
      const source = superset instanceof Set ? superset : new Set(superset);
      for (const v of subset) if (!source.has(v)) return false;
      return true;
    };

    const isBlankCell = (cellState: PuzzleProgress["cells"][number][number]) => {
      return !cellState.value
        && cellState.notes.center.size === 0
        && cellState.notes.corner.size === 0
        && cellState.notes.candidates.size === 0
        && (cellState.highlights?.length ?? 0) === 0;
    };

    const matchesForKind = (kind: DoubleSelectKind): CellRC[] => {
      const matches: CellRC[] = [];
      for (let r = 0; r < current.progress.cells.length; r++) {
        for (let c = 0; c < current.progress.cells[r].length; c++) {
          const cur = current.progress.cells[r][c];
          let match = false;
          if (kind === "value") match = Boolean(targetValue) && cur.value === targetValue;
          if (kind === "highlight") match = targetHighlights.size > 0 && hasAll(cur.highlights ?? [], targetHighlights);
          if (kind === "center") match = !targetValue && !cur.value && targetCenter.size > 0 && hasAll(cur.notes.center, targetCenter);
          if (kind === "corner") match = !targetValue && !cur.value && targetCorner.size > 0 && hasAll(cur.notes.corner, targetCorner);
          if (kind === "blank") match = targetIsBlank && isBlankCell(cur);
          if (match) matches.push({ r, c });
        }
      }
      return matches;
    };

    const priority = priorityOrderByTool[tool] ?? [];
    const matchGroups = priority.map(matchesForKind).filter((matches) => matches.length > 0);
    if (!matchGroups.length) return;
    const matches = selectionCycleIndex === undefined
      ? matchGroups[0]
      : matchGroups[selectionCycleIndex % matchGroups.length];

    if (!current.progress.multiSelect || selectionCycleIndex !== undefined) {
      setSelection(matches);
      return;
    }

    const merged = new Set(current.progress.selection.map(rcKey));
    for (const m of matches) merged.add(rcKey(m));
    setSelection(Array.from(merged).map((k) => {
      const [r, c] = k.split(",").map(Number);
      return { r, c };
    }));
  }

  function startOrResume() {
    const data = latestDataRef.current;
    if (!data) return;
    if (!data.progress.startedAt) {
      applyPatches([
        patchAt(data.progress, ["startedAt"], Date.now()),
        patchAt(data.progress, ["paused"], false),
      ], { recordHistory: false });
    } else {
      pushSessionPatch(patchAt(data.progress, ["paused"], false));
    }
    setPauseMenuOpen(false);
  }

  function onOpenAddToFolderDialog() {
    setAddToFolderOpen(true);
    setAddFolderNavId(null);
    setAddToFolderBusy("");
    setPauseMenuOpen(false);
    void refreshFolders();
  }

  async function onAddPuzzleToExistingFolder(folderId: string) {
    setAddToFolderBusy("Adding puzzle to folder...");
    try {
      await addPuzzleToFolder(folderId, key);
      await refreshFolders();
      setAddToFolderOpen(false);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      alert(msg);
    } finally {
      setAddToFolderBusy("");
    }
  }

  function onCreateFolderInAddDialog() {
    if (folderCreateBusy) return;
    const parentLabel = addFolderNav
      ? buildFolderPath(addFolderNav, folderById)
      : "Top-level folders";
    const input = window.prompt(`Create folder\nParent: ${parentLabel}\n\nFolder name:`);
    if (input == null) return;

    const folderName = input.trim();
    if (!folderName) {
      alert("Folder name cannot be empty.");
      return;
    }

    setFolderCreateBusy("Creating folder...");
    void (async () => {
      try {
        const created = await createFolder(folderName, addFolderNavId ?? null);
        await refreshFolders();
        setAddFolderNavId(created.id);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        alert(msg);
      } finally {
        setFolderCreateBusy("");
      }
    })();
  }

  function onPausePlayClick() {
    const data = latestDataRef.current;
    if (!data) return;
    if (data.progress.status === "complete") {
      setPauseMenuOpen(true);
      return;
    }
    if (data.progress.paused) {
      startOrResume();
      return;
    }
    pushSessionPatch(patchAt(data.progress, ["paused"], true));
    setPauseMenuOpen(true);
  }

  function onCheckAnswers() {
    const data = latestDataRef.current;
    if (!data) return;
    setCheckResult(checkEnteredAnswers(data.progress, puzzleSolution(data.def), data.def.meta.solutionOverride === undefined ? data.def.logic?.creatorSolutionEntries : undefined));
  }

  function autofillNotes(kind: "center" | "corner") {
    const current = latestDataRef.current;
    if (!current || editor || current.progress.paused || current.progress.status === "complete" || selectiveEraseModeRef.current) return;
    let symbols = inferAutofillSymbols(current.def, current.progress);
    if (!symbols) {
      const entered = window.prompt("Enter the allowed symbols for this puzzle (e.g. 1-9, 0-8, A-I, or a comma-separated list). No solution data is used to infer symbols.");
      if (entered === null) return;
      symbols = parseAutofillSymbols(entered);
      if (!symbols) { window.alert("Enter a valid range or list of symbols."); return; }
    }
    applyPatches(pencilmarkAutofillPatches(current.def, current.progress, symbols, kind));
  }

  function autofillOneNote(kind: "center" | "corner", symbol: string) {
    const current = latestDataRef.current;
    if (!current || editor || current.progress.paused || current.progress.status === "complete" || selectiveEraseModeRef.current) return;
    // A specific key supplies its own symbol on boards with ambiguous alphabets.
    const symbols = inferAutofillSymbols(current.def, current.progress) ?? [symbol];
    // Line mode hides selection. Use the saved selection without switching tools.
    const progress = current.progress.activeTool === "line"
      ? { ...current.progress, selection: current.progress.storedSelectionWhenLineTool ?? current.progress.selection }
      : current.progress;
    applyPatches(pencilmarkAutofillPatches(current.def, progress, symbols, kind, symbol));
  }

  function onReloadPuzzleClick() {
    if (!data || reloadingPuzzle) return;
    setRestartPromptOpen(true);
  }

  async function onImportSudokuPadLinkInApp(href: string) {
    try {
      const { key: importedKey, def } = await loadFromSudokuPad(href);
      const existing = await getPuzzle(importedKey);
      const now = Date.now();
      const nextProgress = existing?.progress ?? makeInitialProgress(def);

      await upsertPuzzle(importedKey, {
        def,
        progress: nextProgress,
        undo: existing?.undo ?? [],
        redo: existing?.redo ?? [],
        updatedAt: now,
        createdAt: existing?.createdAt ?? now,
      });

      nav(`/p/${encodeURIComponent(importedKey)}`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      alert(`Failed to import linked SudokuPad puzzle: ${msg}`);
    }
  }

  function setActiveTool(tool: PuzzleProgress["activeTool"]) {
    const data = latestDataRef.current;
    if (!data || data.progress.activeTool === tool) return;
    if (data.progress.activeTool === "line" && selectiveEraseModeRef.current) setSelectiveEraseMode(false);
    const patches: Patch[] = [patchAt(data.progress, ["activeTool"], tool)];
    if (tool === "value") patches.push(patchAt(data.progress, ["entryMode"], "value"));
    if (tool === "center") patches.push(patchAt(data.progress, ["entryMode"], "center"));
    if (tool === "corner") patches.push(patchAt(data.progress, ["entryMode"], "corner"));

    if (tool === "line") {
      patches.push(patchAt(data.progress, ["storedSelectionWhenLineTool"], data.progress.selection));
      patches.push(patchAt(data.progress, ["selection"], []));
    } else if (data.progress.activeTool === "line") {
      const restore = data.progress.storedSelectionWhenLineTool ?? [];
      patches.push(patchAt(data.progress, ["selection"], restore));
      patches.push(patchAt(data.progress, ["storedSelectionWhenLineTool"], undefined));
    }

    applySessionPatches(patches);
  }

  function applyDigit(sym: string, forcedMode?: PuzzleProgress["entryMode"]) {
    const current = latestDataRef.current;
    if (!current) return;
    const sel = current.progress.selection;
    if (!sel.length) return;
    const mode = forcedMode ?? current.progress.entryMode;
    const keyName = mode === "center" ? "center" : mode === "corner" ? "corner" : "candidates";

    const editable = sel.filter((rc) => {
      const cell = current.progress.cells[rc.r][rc.c];
      if (cell.given) return false;
      if ((mode === "center" || mode === "corner") && cell.value != null) return false;
      return true;
    });
    if (!editable.length) return;

    const patches: Patch[] = [];
    if (mode === "value") {
      const allHave = editable.every((rc) => current.progress.cells[rc.r][rc.c].value === sym);
      const nextValue = allHave ? undefined : sym;
      for (const rc of editable) {
        const cur = current.progress.cells[rc.r][rc.c].value;
        if (cur === nextValue) continue;
        patches.push(patchAt(current.progress, ["cells", rc.r, rc.c, "value"], nextValue));
      }
    } else {
      const allHave = editable.every((rc) => current.progress.cells[rc.r][rc.c].notes[keyName].has(sym));
      for (const rc of editable) {
        const curSet = current.progress.cells[rc.r][rc.c].notes[keyName];
        const nextSet = new Set(curSet);
        if (allHave) nextSet.delete(sym);
        else nextSet.add(sym);
        const ordered = keyName === "corner"
          ? new Set(Array.from(nextSet).sort(compareSymbols))
          : nextSet;
        patches.push(patchAt(current.progress, ["cells", rc.r, rc.c, "notes", keyName], ordered));
      }
    }
    applyPatches(patches);
  }

  function applyHighlight(color: string) {
    const current = latestDataRef.current;
    if (!current) return;
    const selected = current.progress.selection;
    if (!selected.length) return;
    const nextColor = normalizeHighlightColor(color);
    const allHave = selected.every((rc) => (current.progress.cells[rc.r][rc.c].highlights ?? []).includes(nextColor));
    const patches = selected
      .map((rc) => {
        const cur = current.progress.cells[rc.r][rc.c].highlights ?? [];
        const nextSet = new Set(cur);
        if (allHave) nextSet.delete(nextColor);
        else if (nextSet.size < 18 || nextSet.has(nextColor)) nextSet.add(nextColor);
        const next = sortHighlightColors(Array.from(nextSet).slice(0, 18));
        const unchanged = next.length === cur.length && next.every((v, i) => v === cur[i]);
        if (unchanged) return null;
        return patchAt(current.progress, ["cells", rc.r, rc.c, "highlights"], next);
      })
      .filter(Boolean) as Patch[];
    applyPatches(patches);
  }

  function selectMatchingCells(target: string) {
    const current = latestDataRef.current;
    if (!current) return;
    const { activeTool, cells, lines, lineCenterMarks, multiSelect, selection } = current.progress;
    const highlightTarget = activeTool === "highlight" ? normalizeHighlightColor(target).toLowerCase() : "";
    const matches: CellRC[] = [];
    const matched = new Set<string>();
    const add = (rc: CellRC) => {
      const key = rcKey(rc);
      if (!matched.has(key)) {
        matched.add(key);
        matches.push(rc);
      }
    };

    for (let r = 0; r < cells.length; r++) {
      for (let c = 0; c < cells[r].length; c++) {
        const cell = cells[r][c];
        if (activeTool === "value" && cell.value === target) add({ r, c });
        if (activeTool === "center" && !cell.value && !cell.given && cell.notes.center.has(target)) add({ r, c });
        if (activeTool === "corner" && !cell.value && !cell.given && cell.notes.corner.has(target)) add({ r, c });
        if (activeTool === "highlight" && cell.highlights?.some((color) => normalizeHighlightColor(color).toLowerCase() === highlightTarget)) add({ r, c });
      }
    }

    if (activeTool === "line") {
      const normalizedTarget = target.toLowerCase();
      for (const stroke of lines) {
        if (stroke.kind === "edge" || stroke.color.toLowerCase() !== normalizedTarget) continue;
        for (const segment of stroke.segments) {
          if (isFractionalLineSegment(stroke, segment)) {
            for (const point of [segment.a, segment.b]) for (const cell of linePointCells(stroke, point, cells.length, cells[0]?.length ?? 0)) add(cell);
          } else { add(segment.a); add(segment.b); }
        }
      }
      for (const mark of lineCenterMarks) {
        if (mark.color.toLowerCase() === normalizedTarget) add(mark.rc);
      }
    }

    if (!matches.length && multiSelect) return;
    let nextSelection: CellRC[];
    if (!multiSelect) {
      // Every single-select hold replaces the previous selection, even if the
      // same color/number was already selected or no matching cells exist.
      nextSelection = matches;
    } else {
      const selectedKeys = new Set(selection.map(rcKey));
      const allSelected = matches.every((rc) => selectedKeys.has(rcKey(rc)));
      nextSelection = allSelected
        ? selection.filter((rc) => !matched.has(rcKey(rc)))
        : [...selection, ...matches.filter((rc) => !selectedKeys.has(rcKey(rc)))];
    }

    if (activeTool === "line") {
      if (sameSelection(selection, nextSelection) && sameSelection(current.progress.storedSelectionWhenLineTool ?? [], nextSelection)) return;
      applySessionPatches([
        patchAt(current.progress, ["selection"], nextSelection),
        patchAt(current.progress, ["storedSelectionWhenLineTool"], nextSelection),
      ]);
      return;
    }

    setSelection(nextSelection);
  }

  function selectAllNumberForms(target: string) {
    const current = latestDataRef.current;
    if (!current || current.progress.paused || current.progress.status === "complete" || selectiveEraseModeRef.current) return;
    const { progress, def } = current;
    const scene = def.scene;
    // Match the board's current fog state, not its solution or hidden clues.
    const lit = scene?.fog ? new Set(getSudokuPadLitCells({
      ...scene,
      cells: scene.cells.map((row, r) => row.map((cell, c) => ({
        ...cell, value: progress.cells[r]?.[c]?.value ?? cell.value,
      }))),
    }).map(([r, c]) => rcKey({ r, c }))) : undefined;
    const matches: CellRC[] = [];
    for (let r = 0; r < progress.cells.length; r++) {
      for (let c = 0; c < progress.cells[r].length; c++) {
        const cell = progress.cells[r][c];
        const authored = scene?.cells[r]?.[c];
        const revealed = !lit || lit.has(rcKey({ r, c }));
        const given = cell.given ?? authored?.given;
        const value = cell.value ?? authored?.value;
        // Match displayed digits first; notes underneath a digit are not visible.
        // A mirrored hidden given must never be exposed by a selection gesture.
        const digit = revealed && given ? given : !revealed && given === value ? undefined : value;
        if (digit) {
          if (digit === target) matches.push({ r, c });
          continue;
        }
        if (given) continue;
        const center = cell.notes.center.size ? cell.notes.center : revealed ? (authored?.candidates ?? authored?.givenCentremarks ?? []) : [];
        const corner = cell.notes.corner.size ? cell.notes.corner : revealed ? (authored?.pencilmarks ?? authored?.givenCornermarks ?? []) : [];
        if ([...center, ...corner].includes(target)) matches.push({ r, c });
      }
    }
    // A drop always selects the matching group, independent of the toggle's
    // current state. Use the same visible/stored selection path as line holds.
    if (progress.activeTool === "line") {
      if (sameSelection(progress.selection, matches) && sameSelection(progress.storedSelectionWhenLineTool ?? [], matches)) return;
      applySessionPatches([
        patchAt(progress, ["selection"], matches),
        patchAt(progress, ["storedSelectionWhenLineTool"], matches),
      ]);
    } else {
      setSelection(matches);
    }
  }

  function clearLineToolSelection() {
    const data = latestDataRef.current;
    if (!data || data.progress.activeTool !== "line" || !data.progress.selection.length) return;
    pushSessionPatch(patchAt(data.progress, ["selection"], []));
  }

  function clearLinesForSelection(progress: PuzzleProgress, selected: CellRC[]): { lines: LineStroke[]; changed: boolean } {
    const selectedSet = new Set(selected.map(rcKey));
    const rows = progress.cells.length;
    const cols = progress.cells[0]?.length ?? 0;
    let changed = false;
    const nextLines: LineStroke[] = [];
    for (const stroke of progress.lines) {
      const nextSegments = stroke.segments.filter((seg) => {
        if (isFractionalLineSegment(stroke, seg)) return ![seg.a, seg.b].some((point) => linePointCells(stroke, point, rows, cols).some((cell) => selectedSet.has(rcKey(cell))));
        if (stroke.kind !== "edge") return !sharesSelectedCell(seg.a, seg.b, selectedSet);
        const touchedCells = cellsTouchedByNodeSegment(seg.a, seg.b, rows, cols);
        return !touchedCells.some((rc) => selectedSet.has(rcKey(rc)));
      });
      if (nextSegments.length !== stroke.segments.length) changed = true;
      if (nextSegments.length) nextLines.push({ ...stroke, segments: nextSegments });
    }
    return { lines: nextLines, changed };
  }

  function clearFeatureType(tool: PuzzleProgress["activeTool"], progress: PuzzleProgress, exactTool = false): Patch[] {
    const sel = progress.selection;
    if (!sel.length) return [];
    const selectedSet = new Set(sel.map(rcKey));
    const rows = progress.cells.length;
    const cols = progress.cells[0]?.length ?? 0;
    const editable = sel.filter((rc) => !progress.cells[rc.r][rc.c].given);
    const patches: Patch[] = [];

    if (tool === "value") {
      for (const rc of editable) {
        if (progress.cells[rc.r][rc.c].value != null) patches.push(patchAt(progress, ["cells", rc.r, rc.c, "value"], undefined));
      }
      return patches;
    }

    if (tool === "center" || tool === "corner") {
      const noteKey = tool === "center" ? "center" : "corner";
      for (const rc of editable) {
        const cell = progress.cells[rc.r][rc.c];
        // Normal delete targets one visible feature type across the entire
        // selection. Only explicit selective erase may remove hidden notes.
        if (cell.value != null && !exactTool) continue;
        if (cell.notes[noteKey].size) patches.push(patchAt(progress, ["cells", rc.r, rc.c, "notes", noteKey], new Set<string>()));
      }
      return patches;
    }

    if (tool === "highlight") {
      for (const rc of sel) {
        const cur = progress.cells[rc.r][rc.c].highlights ?? [];
        if (cur.length) patches.push(patchAt(progress, ["cells", rc.r, rc.c, "highlights"], []));
      }
      return patches;
    }

    const lineClear = clearLinesForSelection(progress, sel);
    if (lineClear.changed) patches.push(patchAt(progress, ["lines"], lineClear.lines));

    const centerMarks = progress.lineCenterMarks.filter((m) => !selectedSet.has(rcKey(m.rc)));
    if (centerMarks.length !== progress.lineCenterMarks.length) patches.push(patchAt(progress, ["lineCenterMarks"], centerMarks));

    const edgeMarks = progress.lineEdgeMarks.filter((m) => {
      const point = m.point;
      return point ? !sel.some(rc => point.r >= rc.r && point.r <= rc.r + 1 && point.c >= rc.c && point.c <= rc.c + 1)
        : !edgeLikeTouchesSelection(m.a, m.b, selectedSet, rows, cols);
    });
    if (edgeMarks.length !== progress.lineEdgeMarks.length) patches.push(patchAt(progress, ["lineEdgeMarks"], edgeMarks));

    return patches;
  }

  function clearSelectedTool(tool: PuzzleProgress["activeTool"]) {
    const data = latestDataRef.current;
    if (data) {
      // The line tool hides selection; use the selection stored when it was activated.
      const selection = data.progress.selection.length
        ? data.progress.selection
        : data.progress.activeTool === "line" ? data.progress.storedSelectionWhenLineTool ?? [] : [];
      const patches = clearFeatureType(tool, { ...data.progress, selection }, true);
      if (patches.length) applyPatches(patches);
    }
    setSelectiveEraseMode(false);
  }

  function handleBackspace() {
    const data = latestDataRef.current;
    if (selectiveEraseModeRef.current) {
      setSelectiveEraseMode(false);
      return;
    }
    if (!data || !data.progress.selection.length) return;
    const order: PuzzleProgress["activeTool"][] = ["value", "center", "corner", "highlight", "line"];
    const primary = clearFeatureType(data.progress.activeTool, data.progress);
    if (primary.length) {
      applyPatches(primary);
      return;
    }

    for (const tool of order) {
      const next = clearFeatureType(tool, data.progress);
      if (next.length) {
        applyPatches(next);
        return;
      }
    }
  }

  function onLineTapCell(rc: CellRC) {
    const data = latestDataRef.current;
    if (!data) return;
    const idx = data.progress.lineCenterMarks.findIndex((m) => m.rc.r === rc.r && m.rc.c === rc.c);
    if (idx < 0) {
      const next = [...data.progress.lineCenterMarks, { rc, kind: "circle" as const, color: data.progress.linePaletteColor }];
      pushPatch(patchAt(data.progress, ["lineCenterMarks"], next));
      return;
    }
    const mark = data.progress.lineCenterMarks[idx];
    if (mark.kind === "circle") {
      const next = [...data.progress.lineCenterMarks];
      next[idx] = { ...mark, kind: "x" };
      pushPatch(patchAt(data.progress, ["lineCenterMarks"], next));
      return;
    }
    const next = data.progress.lineCenterMarks.filter((_, i) => i !== idx);
    pushPatch(patchAt(data.progress, ["lineCenterMarks"], next));
  }

  function onLineTapEdge(a: CellRC, b: CellRC, point?: CellRC) {
    const data = latestDataRef.current;
    if (!data) return;
    const key = segKey(a, b);
    const idx = data.progress.lineEdgeMarks.findIndex((m) => point
      ? m.point?.r === point.r && m.point?.c === point.c
      : !m.point && segKey(m.a, m.b) === key);
    const next = [...data.progress.lineEdgeMarks];
    if (idx < 0) next.push({ a, b, ...(point ? { point } : {}), color: data.progress.linePaletteColor });
    else if (!point && next[idx].kind !== "circle") next[idx] = { ...next[idx], kind: "circle" };
    else next.splice(idx, 1);
    pushPatch(patchAt(data.progress, ["lineEdgeMarks"], next));
  }

  function onFreeLine(segments: LineStroke["segments"], color: string) {
    const current = latestDataRef.current;
    if (!current || !segments.length) return;
    const stroke: LineStroke = { kind: "center", freehand: true, color, segments };
    pushPatch(patchAt(current.progress, ["lines"], [...current.progress.lines, stroke]));
  }

  function onDeleteLine(target: ProgressLineTarget | null) {
    const current = latestDataRef.current;
    if (!current || !selectiveEraseModeRef.current || current.progress.activeTool !== "line") return;
    clearLineToolSelection();
    if (!target) { setSelectiveEraseMode(false); return; }
    const lines = removeProgressLine(current.progress.lines, target);
    if (lines !== current.progress.lines) pushPatch(patchAt(current.progress, ["lines"], lines));
  }

  function onLineStroke(
    segmentsInput: Array<{ a: CellRC; b: CellRC; edgeTrack?: "top" | "bottom" | "left" | "right" }>,
    resolvedKind: "center" | "edge",
    action: "draw" | "erase"
  ) {
    const data = latestDataRef.current;
    if (!data || !segmentsInput.length) return;
    const lines = editSolverLines(data.progress, segmentsInput, resolvedKind, action);
    if (lines !== data.progress.lines) pushPatch(patchAt(data.progress, ["lines"], lines));
  }

  useEffect(() => {
    if (!data) return;
    const solved = isSolved(data.progress, puzzleSolution(data.def));
    if (!solved || data.progress.status === "complete") return;
    queueMicrotask(() => {
      const data = latestDataRef.current;
      if (!data || data.progress.status === "complete" || !isSolved(data.progress, puzzleSolution(data.def))) return;
      applyPatches([
        patchAt(data.progress, ["status"], "complete"),
        patchAt(data.progress, ["paused"], true),
      ], { recordHistory: false });
      setCompletionOpen(true);
    });
  }, [data]);

  useEffect(() => {
    const toolCycle: PuzzleProgress["activeTool"][] = ["value", "corner", "center", "highlight", "line"];
    const keyToTool: Record<string, PuzzleProgress["activeTool"]> = {
      z: "value",
      x: "corner",
      c: "center",
      v: "highlight",
      b: "line",
    };
    const letterHotkeys: Record<string, string> = {
      q: "A",
      w: "B",
      e: "C",
      r: "D",
      t: "E",
      y: "F",
      u: "G",
      i: "H",
      o: "I",
      0: "0",
    };
      const alphabetPages: ReadonlyArray<ReadonlyArray<string>> = [
        ["A", "B", "C", "D", "E", "F", "G", "H", "I"],
        ["J", "K", "L", "M", "N", "O", "P", "Q", "R"],
        ["S", "T", "U", "V", "W", "X", "Y", "Z", "*"],
      ];

    const normalizeDigit = (k: string): string | null => {
      if (/^[1-9]$/.test(k)) return k;
      if (k === "0") return "0";
      if (k.startsWith("numpad") && /^numpad[0-9]$/.test(k)) return k.slice(-1);
      return null;
    };

    const selectionSet = () => new Set((latestDataRef.current?.progress.selection ?? []).map(rcKey));
    const inTextInput = (el: EventTarget | null) => {
      const node = el as HTMLElement | null;
      if (!node) return false;
      const tag = node.tagName?.toLowerCase();
      return tag === "input" || tag === "textarea" || tag === "select" || node.isContentEditable;
    };

    const moveSelection = (dr: number, dc: number, extend: boolean) => {
      const data = latestDataRef.current;
      if (!data) return;
      const rows = data.progress.cells.length;
      const cols = data.progress.cells[0]?.length ?? 0;
      const anchor = data.progress.selection[data.progress.selection.length - 1] ?? { r: 0, c: 0 };
      const next = {
        r: Math.max(0, Math.min(rows - 1, anchor.r + dr)),
        c: Math.max(0, Math.min(cols - 1, anchor.c + dc)),
      };
      if (extend) {
        const set = selectionSet();
        set.add(rcKey(next));
        setSelection(Array.from(set).map((k) => {
          const [r, c] = k.split(",").map(Number);
          return { r, c };
        }));
        return;
      }
      setSelection([next]);
    };

    const cycleTool = (direction: 1 | -1) => {
      const data = latestDataRef.current;
      if (!data) return;
      const idx = toolCycle.indexOf(data.progress.activeTool);
      const next = toolCycle[(idx + direction + toolCycle.length) % toolCycle.length];
      setActiveTool(next);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const data = latestDataRef.current;
      if (loadedPuzzleKey !== key || !data || inTextInput(e.target)) return;
      if (lineSettingsOpen) {
        if (e.key === "Escape") setLineSettingsOpen(false);
        return;
      }
      const k = e.key.toLowerCase();

      if (!e.altKey && !e.ctrlKey && !e.metaKey && (k === "n" || k === "m")) {
        e.preventDefault();
        if (!e.repeat) startHoldRepeat(k === "n" ? "undo" : "redo", k as "n" | "m");
        return;
      }

      if (e.ctrlKey && !e.altKey && !e.metaKey && (k === "z" || k === "y")) {
        e.preventDefault();
        if (k === "z") undoRef.current();
        else redoRef.current();
        return;
      }

      if (e.ctrlKey && !e.altKey && !e.metaKey && k === "a") {
        if (!data) return;
        e.preventDefault();
        if (e.shiftKey) {
          setSelection([]);
          return;
        }
        const rows = data.progress.cells.length;
        const cols = data.progress.cells[0]?.length ?? 0;
        const all = Array.from({ length: rows * cols }, (_, i) => ({ r: Math.floor(i / cols), c: i % cols }));
        setSelection(all);
        return;
      }

      if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && k === "i") {
        if (!data) return;
        e.preventDefault();
        const rows = data.progress.cells.length;
        const cols = data.progress.cells[0]?.length ?? 0;
        const sel = selectionSet();
        const next: CellRC[] = [];
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (!sel.has(`${r},${c}`)) next.push({ r, c });
          }
        }
        setSelection(next);
        return;
      }

      if (!e.altKey && !e.ctrlKey && !e.metaKey && keyToTool[k]) {
        e.preventDefault();
        setActiveTool(keyToTool[k]);
        return;
      }

      if (!e.altKey && !e.ctrlKey && !e.metaKey && k === "escape") {
        e.preventDefault();
        if (!data) return;
        if (!data.progress.paused) pushSessionPatch(patchAt(data.progress, ["paused"], true));
        setPauseMenuOpen(true);
        return;
      }

      if (!e.altKey && !e.metaKey && !e.ctrlKey && (k === " " || k === "pagedown")) {
        e.preventDefault();
        cycleTool(1);
        return;
      }

      if (!e.altKey && !e.metaKey && ((e.ctrlKey && k === " ") || k === "pageup")) {
        e.preventDefault();
        cycleTool(-1);
        return;
      }

      if (!e.altKey && !e.metaKey && ["arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        e.preventDefault();
        const extend = e.ctrlKey || e.shiftKey;
        if (k === "arrowup") moveSelection(-1, 0, extend);
        if (k === "arrowdown") moveSelection(1, 0, extend);
        if (k === "arrowleft") moveSelection(0, -1, extend);
        if (k === "arrowright") moveSelection(0, 1, extend);
        return;
      }

      if (!e.altKey && !e.ctrlKey && !e.metaKey && (k === "backspace" || k === "delete")) {
        e.preventDefault();
        handleBackspace();
        return;
      }

      const digit = normalizeDigit(k);
      if (digit && !e.altKey && !e.metaKey) {
        e.preventDefault();
        if (!data) return;

        const paletteIndex = digit === "0" ? -1 : Number(digit) - 1;
        if (!e.ctrlKey && !e.shiftKey && data.progress.activeTool === "highlight") {
          if (digit === "0") {
            applyHighlight(TRANSPARENT_HIGHLIGHT_COLOR);
            return;
          }
          const palette = highlightPalettePages[data.progress.highlightPalettePage] ?? highlightPalettePages[0];
          const color = palette[paletteIndex];
          if (color) applyHighlight(color);
          return;
        }

        if (!e.ctrlKey && !e.shiftKey && data.progress.activeTool === "line") {
          if (digit === "0") {
            pushSessionPatch(patchAt(data.progress, ["linePaletteColor"], "#ffffff"));
            return;
          }
          const color = linePalette[paletteIndex];
          if (color) pushSessionPatch(patchAt(data.progress, ["linePaletteColor"], color));
          return;
        }

        if (e.ctrlKey && e.shiftKey) {
          setActiveTool("highlight");
          return;
        }
        if (
          digit === "0" &&
          !e.ctrlKey &&
          !e.shiftKey &&
          data.progress.alphabetMode &&
          (data.progress.activeTool === "value" || data.progress.activeTool === "center" || data.progress.activeTool === "corner")
        ) {
          const next = ((data.progress.alphabetPage + 1) % 3) as 0 | 1 | 2;
          pushSessionPatch(patchAt(data.progress, ["alphabetPage"], next));
          return;
        }

        if (
          data.progress.alphabetMode &&
          !e.ctrlKey &&
          !e.shiftKey &&
          (data.progress.activeTool === "value" || data.progress.activeTool === "center" || data.progress.activeTool === "corner")
        ) {
          const idx = digit === "0" ? -1 : Number(digit) - 1;
          const page = alphabetPages[data.progress.alphabetPage] ?? alphabetPages[0];
          const sym = page[idx];
          if (sym) {
            applyDigit(sym);
            return;
          }
        }

        if (e.ctrlKey) {
          applyDigit(digit, "center");
          return;
        }
        if (e.shiftKey) {
          applyDigit(digit, "corner");
          return;
        }
        applyDigit(digit);
        return;
      }

      if (!e.altKey && !e.ctrlKey && !e.metaKey && letterHotkeys[k]) {
        e.preventDefault();
        if (!data) return;
        const sym = letterHotkeys[k] as string;
        const tool = data.progress.activeTool;
        if (tool === "center") {
          applyDigit(sym, "center");
          return;
        }
        if (tool === "corner") {
          applyDigit(sym, "corner");
          return;
        }
        // Value tool or non-entry tools default to big letters.
        applyDigit(sym, "value");
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((k === "n" || k === "m") && activeHoldKeyRef.current === k) {
        stopHoldRepeat();
      }
    };

    const onBlur = () => stopHoldRepeat();

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [applyDigit, data, handleBackspace, setActiveTool, setSelection, startHoldRepeat, loadedPuzzleKey, key, lineSettingsOpen]);

  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === "hidden") stopHoldRepeat(); };
    window.addEventListener("pagehide", stopHoldRepeat);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", stopHoldRepeat);
      document.removeEventListener("visibilitychange", onVisibility);
      stopHoldRepeat();
    };
  }, [key, requestedCreatorPlaytest]);

  if (!data || loadedPuzzleKey !== key) return (
    <div className="shell puzzleShell" data-layout-mode={viewportLayoutKind}>
      <div className="topbar puzzleTopbar">
        <div className="puzzleTopbarButtons">
          <button
            className="btn"
            type="button"
            aria-label="Back"
            onClick={() => {
              if (requestedCreatorPlaytest) {
                nav(`/creator/${encodeURIComponent(key)}`, { replace: true, state: location.state });
              } else if (editor) {
                nav("/creator");
              } else if (puzzleOriginState) {
                nav(puzzleOriginState.path, {
                  replace: true,
                  state: withPuzzleReturnState(undefined, puzzleOriginState),
                });
              } else {
                nav("/");
              }
            }}
          >←</button>
        </div>
      </div>
      <div className="page puzzlePage" />
    </div>
  );

  const videoPuzzleId = data.def.id;
  const handleVideoProgress = (seconds: number) => {
    const data = latestDataRef.current;
    if (!data || data.def.id !== videoPuzzleId || !Number.isFinite(seconds)) return;
    const rounded = videoResumeStart(seconds);
    const current = videoResumeStart(data.progress.videoResumeSeconds);
    if (Math.abs(rounded - current) < 1) return;
    const next: PersistedPuzzle = {
      ...data,
      progress: {
        ...data.progress,
        videoResumeSeconds: rounded,
      },
    };
    backgroundProgressDirtyRef.current = true;
    void persist(next, false);
  };

  const renderVideoPlayer = (locationClassName: string) => (
    <div className={`puzzleVideoCard ${locationClassName}`} aria-hidden={!videoPlayerOpen}>
      <div className="puzzleVideoFrame">
        {youtubeVideoId ? (
          <YouTubePlayer
            key={`${key}:${youtubeVideoId}`}
            videoId={youtubeVideoId}
            active={videoPlayerOpen}
            startSeconds={videoResumeStart(data.progress.videoResumeSeconds)}
            onProgress={handleVideoProgress}
          />
        ) : null}
      </div>
    </div>
  );

  return (
    <div
      className={`shell puzzleShell ${videoLayoutOn ? "videoLayoutOn" : ""} ${videoModeClass} ${tabletLayoutClass}`.trim()}
      data-layout-mode={viewportLayoutKind}
      onPointerDownCapture={onShellPointerDownCapture}
      onPointerUpCapture={blurButtonAfterPointerUp}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="topbar puzzleTopbar">
        <div className="puzzleTopbarButtons">
          <button
            className="btn"
            onClick={() => {
              if (requestedCreatorPlaytest && data.def.meta.creatorPuzzle) {
                nav(`/creator/${encodeURIComponent(key)}`, { replace: true, state: location.state });
                return;
              }
              if (editor) {
                nav("/creator");
                return;
              }
              if (!puzzleOriginState) {
                nav("/");
                return;
              }
              nav(puzzleOriginState.path, {
                replace: true,
                state: withPuzzleReturnState(undefined, puzzleOriginState),
              });
            }}
            aria-label={!editor && !(requestedCreatorPlaytest && data.def.meta.creatorPuzzle) ? "Back" : undefined}
          >
            {requestedCreatorPlaytest && data.def.meta.creatorPuzzle ? "← Creator" : editor ? "← Creator" : "←"}
          </button>
          <div className="puzzleTopbarRight">
            {!editor && data.def.meta.creatorPuzzle && !requestedCreatorPlaytest ? <button className="btn" onClick={() => nav(`/creator/${encodeURIComponent(key)}`)} title="Edit this creator puzzle" type="button">Edit</button> : null}
            {requestedCreatorPlaytest && data.def.meta.creatorPuzzle ? <div className="creatorPlaytestBadge">Playtest</div> : null}
            {!editor && !hideTimer ? <div className="puzzleTimer">{timeStr}</div> : null}
            {!editor ? <button className="btn" onClick={onCheckAnswers} title="Check answers" aria-label="Check answers" disabled={data.progress.status === "complete" || data.progress.paused} type="button">
              <IconCheck />
            </button> : null}
            {hasLinkedVideo ? (
              <button
                className={"btn" + (videoPlayerOpen ? " primary" : "")}
                onClick={() => {
                  if (!videoPlayerOpen) setVideoPlayerEverOpened(true);
                  setVideoPlayerOpen((open) => !open);
                }}
                title={videoPlayerOpen ? "Close puzzle video player" : "Open puzzle video player"}
                aria-label={videoPlayerOpen ? "Close puzzle video player" : "Open puzzle video player"}
                type="button"
              >
                <IconVideoPlay />
              </button>
            ) : null}
            {!editor ? <button className="btn" onClick={onPausePlayClick} title={data.progress.status === "complete" ? "Open pause menu" : "Pause or resume"} aria-label={data.progress.status === "complete" ? "Open pause menu" : data.progress.paused ? "Resume puzzle" : "Pause puzzle"} type="button">
              {data.progress.status === "complete" ? <IconPause /> : data.progress.paused ? <IconPlay /> : <IconPause />}
            </button> : null}
            {editor ? <button className="btn" onClick={() => setMetadataOpen(true)} title="Puzzle metadata" aria-label="Puzzle metadata"><IconMenu /></button> : null}
            {editor ? <button className="btn" onClick={() => setSettingsOpen(true)} title="Settings" aria-label="Settings" type="button">
              <IconSettings />
            </button> : null}
          </div>
        </div>
      </div>

      <div className="page puzzlePage">
        <div
          className="gridLayout"
          ref={gridLayoutRef}
          style={Object.keys(gridLayoutStyle).length === 0 ? undefined : gridLayoutStyle}
        >
          {showGridVideoPlayer ? renderVideoPlayer("puzzleGridVideoPlayer") : null}
          {videoLayoutOn && videoViewportMode === "mobile-portrait" ? (
            <div
              className="videoResizeHandle"
              role="separator"
              aria-label="Resize puzzle video"
              aria-orientation="horizontal"
              onPointerDown={startVideoResize}
              onPointerMove={resizeVideo}
              onPointerUp={stopVideoResize}
              onPointerCancel={stopVideoResize}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <span />
            </div>
          ) : null}
          {videoLayoutOn && videoViewportMode === "mobile-portrait" ? (
            <div
              className="controlsResizeHandle"
              role="separator"
              aria-label="Resize puzzle and bottom controls"
              aria-orientation="horizontal"
              onPointerDown={startControlsResize}
              onPointerMove={resizeControls}
              onPointerUp={stopControlsResize}
              onPointerCancel={stopControlsResize}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <span />
            </div>
          ) : null}
          {sideBySideVideoMode ? (
            <div
              className="videoSideResizeHandle"
              role="separator"
              aria-label="Resize puzzle and video panels"
              aria-orientation="vertical"
              onPointerDown={startSideVideoResize}
              onPointerMove={resizeSideVideo}
              onPointerUp={stopSideVideoResize}
              onPointerCancel={stopSideVideoResize}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <span />
            </div>
          ) : null}
          <div className="boardColumn">
            <div className="card boardCard">
              <AfterFirstPaint key={key}>
              <GridCanvas
                key={`puzzle-grid-${boardReloadNonce}-${videoLayoutOn ? 1 : 0}-${videoViewportMode}`}
                def={data.def}
                progress={data.progress}
                wrongDigitCheckerEnabled={!editor && wrongDigitChecker}
                getCurrentProgress={() => latestDataRef.current?.progress ?? data.progress}
                onSelection={setSelection}
                onNonCellPointerDown={() => {
                  const data = latestDataRef.current;
                  if (!data || data.progress.selection.length === 0) return;
                  if (data.progress.activeTool === "line") clearLineToolSelection();
                  else setSelection([]);
                }}
                onLineStroke={onLineStroke}
                onFreeLine={onFreeLine}
                lineDeleteMode={selectiveEraseMode && data.progress.activeTool === "line"}
                onDeleteLine={onDeleteLine}
                onLineTapCell={onLineTapCell}
                onLineTapEdge={onLineTapEdge}
                onLineGridTouch={clearLineToolSelection}
                onDoubleCell={onDoubleSelectCell}
                requestedHeight={portraitBoardHeight ?? undefined}
                scalePuzzleStrokes={videoLayoutOn}
              />
              </AfterFirstPaint>
            </div>
          </div>

          <div className="kbdPanel">
            <div className="card puzzleMetaCard">
              <div className="puzzleTitle">{meta?.title || "(untitled)"}</div>
              <div className="puzzleAuthor">{meta?.author || "Unknown author"}</div>
              <div className="puzzleRules">{meta?.rules || "No puzzle description provided."}</div>
            </div>

            <div className="card controlStack mobileControlPanel" data-solver-drag-stroke={selectionStroke(selectionColor)}>
              <button
                className="btn panelBtn panelUndo"
                onPointerDown={(event) => { if (event.button === 0) startHoldRepeat("undo"); }}
                onClick={(event) => { if (event.detail === 0) undoRef.current(); }}
                onContextMenu={(event) => event.preventDefault()}
                onPointerUp={stopHoldRepeat}
                onPointerLeave={stopHoldRepeat}
                onPointerCancel={stopHoldRepeat}
                title="Undo (N)"
              >
                <IconUndo />
              </button>
              <button
                className="btn panelBtn panelRedo"
                onPointerDown={(event) => { if (event.button === 0) startHoldRepeat("redo"); }}
                onClick={(event) => { if (event.detail === 0) redoRef.current(); }}
                onContextMenu={(event) => event.preventDefault()}
                onPointerUp={stopHoldRepeat}
                onPointerLeave={stopHoldRepeat}
                onPointerCancel={stopHoldRepeat}
                title="Redo (M)"
              >
                <IconRedo />
              </button>
              <SolverTapButton
                className={"btn panelBtn panelSelectToggle" + (data.progress.multiSelect ? " primary" : "")}
                onTap={toggleSelectionMode}
                onHold={selectAllCells}
                onDragStart={() => setPencilmarkDrags((count) => count + 1)}
                onDragEnd={() => setPencilmarkDrags((count) => Math.max(0, count - 1))}
                onDropSymbol={!editor && !selectiveEraseMode && !data.progress.paused && data.progress.status !== "complete" ? selectAllNumberForms : undefined}
                holdMs={500}
                title={`${data.progress.multiSelect ? "Multi-touch selection enabled" : "Single-touch selection enabled"}; hold to select all cells; drag to a number to select every matching cell`}
              >
                <IconSelectMode multi={data.progress.multiSelect} />
              </SolverTapButton>

              <SolverTapButton title={selectiveEraseMode && data.progress.activeTool !== "line" ? "Clear big numbers from selected cells" : "Big numbers (Z)"} className={"btn panelBtn panelTool1" + (selectiveEraseMode && data.progress.activeTool !== "line" ? " selectiveEraseTarget" : data.progress.activeTool === "value" ? " primary" : "")} onTap={() => selectiveEraseModeRef.current && latestDataRef.current?.progress.activeTool !== "line" ? clearSelectedTool("value") : setActiveTool("value")}><IconToolBig /></SolverTapButton>
              <SolverTapButton title={selectiveEraseMode && data.progress.activeTool !== "line" ? "Clear edge notes from selected cells" : editor ? "Edge notes (X)" : "Edge notes (X); hold to autofill; drag to a number to add it"} className={"btn panelBtn panelTool2" + (selectiveEraseMode && data.progress.activeTool !== "line" ? " selectiveEraseTarget" : data.progress.activeTool === "corner" ? " primary" : "")} onTap={() => selectiveEraseModeRef.current && latestDataRef.current?.progress.activeTool !== "line" ? clearSelectedTool("corner") : setActiveTool("corner")} onHold={!editor && !selectiveEraseMode && !data.progress.paused && data.progress.status !== "complete" ? () => autofillNotes("corner") : undefined} onDragStart={() => setPencilmarkDrags((count) => count + 1)} onDragEnd={() => setPencilmarkDrags((count) => Math.max(0, count - 1))} onDropSymbol={!editor && !selectiveEraseMode && !data.progress.paused && data.progress.status !== "complete" ? (symbol) => autofillOneNote("corner", symbol) : undefined} holdMs={500}><IconToolCorner /></SolverTapButton>
              <SolverTapButton title={selectiveEraseMode && data.progress.activeTool !== "line" ? "Clear center notes from selected cells" : editor ? "Center notes (C)" : "Center notes (C); hold to autofill; drag to a number to add it"} className={"btn panelBtn panelTool3" + (selectiveEraseMode && data.progress.activeTool !== "line" ? " selectiveEraseTarget" : data.progress.activeTool === "center" ? " primary" : "")} onTap={() => selectiveEraseModeRef.current && latestDataRef.current?.progress.activeTool !== "line" ? clearSelectedTool("center") : setActiveTool("center")} onHold={!editor && !selectiveEraseMode && !data.progress.paused && data.progress.status !== "complete" ? () => autofillNotes("center") : undefined} onDragStart={() => setPencilmarkDrags((count) => count + 1)} onDragEnd={() => setPencilmarkDrags((count) => Math.max(0, count - 1))} onDropSymbol={!editor && !selectiveEraseMode && !data.progress.paused && data.progress.status !== "complete" ? (symbol) => autofillOneNote("center", symbol) : undefined} holdMs={500}><IconToolCenter /></SolverTapButton>
              <SolverTapButton title={selectiveEraseMode && data.progress.activeTool !== "line" ? "Clear highlight from selected cells" : "Highlight (V)"} className={"btn panelBtn panelTool4" + (selectiveEraseMode && data.progress.activeTool !== "line" ? " selectiveEraseTarget" : data.progress.activeTool === "highlight" ? " primary" : "")} onTap={() => selectiveEraseModeRef.current && latestDataRef.current?.progress.activeTool !== "line" ? clearSelectedTool("highlight") : setActiveTool("highlight")}><IconToolHighlight /></SolverTapButton>
              <SolverTapButton title={selectiveEraseMode && data.progress.activeTool !== "line" ? "Clear line from selected cells" : "Line (B)"} className={"btn panelBtn panelTool5" + (selectiveEraseMode && data.progress.activeTool !== "line" ? " selectiveEraseTarget" : data.progress.activeTool === "line" ? " primary" : "")} onTap={() => selectiveEraseModeRef.current && latestDataRef.current?.progress.activeTool !== "line" ? clearSelectedTool("line") : setActiveTool("line")}><IconToolLine /></SolverTapButton>

              <div className="panelMainGrid">
                {(pencilmarkDrags > 0 || data.progress.activeTool === "value" || data.progress.activeTool === "center" || data.progress.activeTool === "corner") ? (
                  <Keyboard
                    compact
                    solverPointerInput
                    kind="numbers"
                    progress={data.progress}
                    onDigit={data.progress.activeTool === "line" || data.progress.activeTool === "highlight" ? undefined : applyDigit}
                    onDigitLongPress={data.progress.activeTool === "line" || data.progress.activeTool === "highlight" ? undefined : selectMatchingCells}
                    onBackspace={data.progress.activeTool === "line" || data.progress.activeTool === "highlight" ? undefined : handleBackspace}
                    onBackspaceLongPress={data.progress.activeTool === "line" || data.progress.activeTool === "highlight" ? undefined : () => setSelectiveEraseMode(true)}
                    onToggleAlphabet={data.progress.activeTool === "line" || data.progress.activeTool === "highlight" ? undefined : () => updateSessionField("alphabetMode", (value) => !value)}
                    onCycleAlphabetPage={data.progress.activeTool === "line" || data.progress.activeTool === "highlight" ? undefined : () => updateSessionField("alphabetPage", (value) => ((value + 1) % 3) as 0 | 1 | 2)}
                  />
                ) : null}

                {pencilmarkDrags === 0 && data.progress.activeTool === "highlight" ? (
                  <Keyboard
                    compact
                    solverPointerInput
                    kind="highlight"
                    progress={data.progress}
                    onColor={applyHighlight}
                    onColorLongPress={selectMatchingCells}
                    onWhite={() => applyHighlight(TRANSPARENT_HIGHLIGHT_COLOR)}
                    onBackspace={handleBackspace}
                    onBackspaceLongPress={() => setSelectiveEraseMode(true)}
                    onFlipPalette={() => updateSessionField("highlightPalettePage", (value) => value === 0 ? 1 : 0)}
                  />
                ) : null}

                {pencilmarkDrags === 0 && data.progress.activeTool === "line" ? (
                  <Keyboard
                    compact
                    solverPointerInput
                    kind="line"
                    progress={data.progress}
                    onBackspace={handleBackspace}
                    onBackspaceLongPress={() => setSelectiveEraseMode(true)}
                    onColor={(c) => updateSessionField("linePaletteColor", () => c)}
                    onColorLongPress={selectMatchingCells}
                    onLineSettings={() => setLineSettingsOpen(true)}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>

      {lineSettingsOpen && data.progress.activeTool === "line" && (
        <div className="overlayBackdrop" onClick={() => setLineSettingsOpen(false)}>
          <div className="card restartPromptCard" role="dialog" aria-modal="true" aria-label="Line settings" onClick={(event) => event.stopPropagation()}>
            <h2 style={{ margin: 0 }}>Line settings</h2>
            <label className="row" style={{ justifyContent: "space-between" }}>
              Double line (2x)
              <input type="checkbox" checked={data.progress.lineDoubleMode} disabled={data.progress.lineGridSize === "free"} onChange={(event) => updateSessionField("lineDoubleMode", () => event.target.checked)} />
            </label>
            <label>Line type
              <select aria-label="Line type" style={{ width: "100%" }} value={data.progress.linePaletteKind} disabled={data.progress.lineGridSize === "free"} onChange={(event) => updateSessionField("linePaletteKind", () => event.target.value as PuzzleProgress["linePaletteKind"])}>
                <option value="center">Centers</option><option value="edge">Edges</option><option value="both">Both</option>
              </select>
            </label>
            <label>Grid size
              <select aria-label="Grid size" style={{ width: "100%" }} value={data.progress.lineGridSize ?? 1} onChange={(event) => updateSessionField("lineGridSize", () => LINE_GRID_SIZES.find((size) => String(size) === event.target.value) ?? 1)}>
                {LINE_GRID_SIZES.map((size) => <option key={size} value={size}>{size === "free" ? "Free" : size === 1 ? "1" : `1/${size}`}</option>)}
              </select>
            </label>
            <CenterLineMarkSizeControl
              boardLayoutRef={gridLayoutRef}
              size={data.progress.lineCenterMarkSize}
              color={data.progress.linePaletteColor}
              onChange={(size) => updateSessionField("lineCenterMarkSize", () => size)}
            />
            {data.progress.lineGridSize === "free" && <div className="muted">Freehand drawing does not snap, double, or draw-to-erase. Hold delete to select a stroke.</div>}
            <button className="btn primary" onClick={() => setLineSettingsOpen(false)}>Done</button>
          </div>
        </div>
      )}

      {pauseMenuOpen && (
        <PauseOverlay
          def={data.def}
          meta={meta}
          sourceId={data.def.sourceId}
          started={Boolean(data.progress.startedAt)}
          onStart={startOrResume}
          onResume={startOrResume}
          onClose={data.progress.status === "complete" ? () => setPauseMenuOpen(false) : undefined}
          onAddToFolder={onOpenAddToFolderDialog}
          onRestart={() => { setPauseMenuOpen(false); onReloadPuzzleClick(); }}
          onSettings={() => { setPauseMenuOpen(false); setSettingsOpen(true); }}
          restartDisabled={reloadingPuzzle}
          onSudokuPadLink={onImportSudokuPadLinkInApp}
        />
      )}

      {addToFolderOpen ? (
        <div className="overlayBackdrop" onClick={() => setAddToFolderOpen(false)}>
          <div
            className="card folderPickerCard"
            role="dialog"
            aria-modal="true"
            aria-label="Add puzzle to folder"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
              <div className="menuSectionTitle">Add to folder</div>
              <button className="btn" onClick={() => setAddToFolderOpen(false)} type="button">Close</button>
            </div>
            <div className="muted" style={{ marginTop: 4, overflowWrap: "anywhere" }}>
              {data.def?.meta?.title || "(untitled)"}
            </div>

            <div className="row folderBreadcrumbRow folderBreadcrumbTrail" style={{ marginTop: 10 }}>
              {[{ id: null, name: "Top Level" }, ...addFolderTrail].map((folder, index) => (
                <Fragment key={`pause-add-trail-${folder.id ?? "top-level"}`}>
                  {index > 0 ? <span className="folderBreadcrumbSeparator" aria-hidden="true">-&gt;</span> : null}
                  <button
                    className={`folderBreadcrumbLink ${addFolderNavId === folder.id ? "is-active" : ""}`}
                    onClick={() => setAddFolderNavId(folder.id)}
                    type="button"
                  >
                    {folder.name}
                  </button>
                </Fragment>
              ))}
            </div>

            <div className="addFolderDialogBody">
              <div className="row" style={{ justifyContent: "flex-end", alignItems: "center" }}>
                <div className="row" style={{ justifyContent: "flex-end" }}>
                  <button
                    className="btn"
                    onClick={onCreateFolderInAddDialog}
                    disabled={!!folderCreateBusy}
                    type="button"
                  >
                    New Folder
                  </button>
                </div>
              </div>

              <div className="addFolderNavigatorList" style={{ marginTop: 10 }}>
                <div className="menuPuzzleList">
                  {addDialogChildFolders.map((folder) => {
                    return (
                      <button
                        key={`pause-add-folder-nav-${folder.id}`}
                        className="card folderBrowserItem"
                        onClick={() => setAddFolderNavId(folder.id)}
                        type="button"
                      >
                        <div className="row" style={{ gap: 6, alignItems: "flex-start" }}>
                          <IconFolder />
                          <div style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{folder.name}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {addFolderNav ? (
                  <div className="menuPuzzleList" style={{ marginTop: 10 }}>
                    {addDialogFolderPuzzles.map((row) => {
                      const previewProgress = {
                        ...row.progress,
                        selection: [],
                        multiSelect: false,
                      };
                      const constraintBullets = extractConstraintBullets(row.def);
                      return (
                        <div key={`pause-add-existing-puzzle-${row.key}`} className="card menuPuzzleRow">
                          <div className="menuPuzzleSummary">
                            <div className="menuPuzzleTitleWrap">
                              <div className="menuPuzzleTitle">{row.def?.meta?.title || "(untitled)"}</div>
                              {row.def?.meta?.author ? (
                                <div className="muted menuPuzzleAuthor">
                                  {row.def.meta.author}
                                </div>
                              ) : null}
                              <ul className="menuPuzzleConstraintList">
                                {constraintBullets.map((constraint) => (
                                  <li key={`pause-add-${row.key}-${constraint}`}>{constraint}</li>
                                ))}
                              </ul>
                            </div>

                            <div className="row menuPuzzleMeta">
                              <div>{fmtHMS(row.progress?.totalMillis ?? 0)}</div>
                              <div className="muted" style={{ fontSize: 13 }}>
                                {statusLabel(puzzleStatus(row))}
                              </div>
                            </div>
                          </div>

                          <div className="menuPuzzleDeleteStack">
                            <div className="menuPuzzlePreview" aria-hidden="true">
                              <GridCanvas
                                def={row.def}
                                progress={previewProgress}
                                onSelection={NOOP}
                                onLineStroke={NOOP}
                                onLineTapCell={NOOP}
                                onLineTapEdge={NOOP}
                                onDoubleCell={NOOP}
                                interactive={false}
                                previewMode
                                strictScale
                              />
                            </div>
                            {row.key === key ? (
                              <div className="muted" style={{ marginTop: 2, fontSize: 12, textAlign: "right" }}>
                                This puzzle
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="muted" style={{ marginTop: 10 }}>
                    Select a folder to preview its puzzles.
                  </div>
                )}
              </div>

              <div className="muted addFolderBusyLine">{addToFolderBusy || "\u00A0"}</div>

              <div className="row addFolderDialogFooter">
                <button
                  className={`btn ${canAddToCurrentFolder && !isCurrentFolderAlreadyAdded ? "primary" : ""}`}
                  onClick={() => {
                    if (!addFolderNav) return;
                    void onAddPuzzleToExistingFolder(addFolderNav.id);
                  }}
                  disabled={!canAddToCurrentFolder || isCurrentFolderAlreadyAdded || !!addToFolderBusy}
                  type="button"
                >
                  {isCurrentFolderAlreadyAdded
                    ? "Already Added"
                    : addToFolderBusy
                      ? "Adding..."
                      : "Add Here"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {completionOpen && (
        <CompletionOverlay
          meta={meta}
          elapsed={timeStr}
          onClose={() => setCompletionOpen(false)}
          onSudokuPadLink={onImportSudokuPadLinkInApp}
        />
      )}

      {settingsOpen ? (
        <SettingsOverlay
          fromPauseMenu={!editor}
          onClose={() => {
            setSettingsOpen(false);
            if (!editor) setPauseMenuOpen(true);
          }}
        />
      ) : null}
      {metadataOpen ? <PuzzleMetadataOverlay data={data} onClose={() => setMetadataOpen(false)} onSave={(next) => void persist(next)} /> : null}

      {checkResult !== null && (
        <CheckAnswersOverlay result={checkResult} onClose={() => setCheckResult(null)} />
      )}

      {restartPromptOpen ? (
        <div className="overlayBackdrop" onClick={closeRestartPrompt}>
          <div className="card restartPromptCard" onClick={(e) => e.stopPropagation()}>
            <div className="settingsHeader">
              <div style={{ fontWeight: 700, fontSize: 21 }}>Restart Puzzle</div>
              <button className="btn" onClick={closeRestartPrompt} type="button">x</button>
            </div>
            <div className="settingsSection restartPromptBody">
              <div className="muted">Reload the puzzle from the local cache and choose how to handle the timer:</div>
              <button className="btn primary restartPromptAction" onClick={() => void restartPuzzleFromCache(true)} disabled={reloadingPuzzle} type="button">
                {reloadingPuzzle ? "Restarting..." : "Restart and reset timer"}
              </button>
              <button className="btn restartPromptAction" onClick={() => void restartPuzzleFromCache(false)} disabled={reloadingPuzzle} type="button">
                Restart and keep time
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
