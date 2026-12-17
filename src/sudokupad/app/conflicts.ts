import type { PuzzleProgress } from "../../core/model";
import type { PuzzleLogic, PuzzleLogicCell } from "../types/logic";

function cellKey(cell: PuzzleLogicCell): string { return `${cell.r}:${cell.c}`; }
function symbol(value: string | undefined): string | undefined {
  const normalized = value?.trim().toUpperCase();
  return normalized || undefined;
}

function inBounds(cell: PuzzleLogicCell, rows: number, cols: number): boolean {
  return cell.r >= 0 && cell.c >= 0 && cell.r < rows && cell.c < cols;
}

/**
 * Imported puzzles can pad a Sudoku grid with extra writable notes cells.
 * Only infer a smaller checker domain when the authored regions form a complete,
 * disjoint, square Sudoku grid. Partial/special regions are not sufficient proof.
 * Explicit row/column domains (when present) take precedence.
 */
export function checkerDomain(logic: PuzzleLogic | undefined, rows: number, cols: number): Set<string> | undefined {
  if (logic?.rowColCells?.length) return new Set(logic.rowColCells.filter((cell) => inBounds(cell, rows, cols)).map(cellKey));
  const square = (cells: Set<string>): Set<string> | undefined => {
    const side = Math.sqrt(cells.size);
    if (!Number.isInteger(side) || side < 2 || cells.size >= rows * cols) return undefined;
    const coords = [...cells].map((key) => key.split(":").map(Number));
    const row0 = Math.min(...coords.map(([r]) => r)), col0 = Math.min(...coords.map(([, c]) => c));
    for (let r = row0; r < row0 + side; r += 1) for (let c = col0; c < col0 + side; c += 1) {
      if (!cells.has(`${r}:${c}`)) return undefined;
    }
    return cells;
  };
  const regions = (logic?.regions ?? []).filter((region) => region.length > 0);
  const size = regions.length;
  if (size >= 2 && regions.every((region) => region.length === size)) {
    const cells = new Set<string>();
    let disjoint = true;
    for (const region of regions) for (const cell of region) {
      const key = cellKey(cell);
      if (!inBounds(cell, rows, cols) || cells.has(key)) disjoint = false;
      cells.add(key);
    }
    if (disjoint) {
      const domain = square(cells);
      if (domain) return domain;
    }
  }
  // Some otherwise regionless imports include a complete solution whose '.'
  // padding unambiguously separates the inner Sudoku from exterior note rows.
  const solution = logic?.solution;
  if (typeof solution === "string" && solution.length === rows * cols && solution.includes(".")) {
    const cells = new Set<string>();
    for (let index = 0; index < solution.length; index += 1) {
      if (solution[index] !== ".") cells.add(`${Math.floor(index / cols)}:${index % cols}`);
    }
    return square(cells);
  }
  return undefined;
}

/** Use the same effective solution as the answer button and respect authored
 * no-row/column metadata on already-imported puzzles, without mutating them. */
export function resolvePuzzleCheckerLogic(logic: PuzzleLogic | undefined, solutionOverride: string | undefined, noRowCol: unknown): PuzzleLogic | undefined {
  const disabled = noRowCol === true || (typeof noRowCol === "number" && noRowCol !== 0)
    || (typeof noRowCol === "string" && ["1", "true", "yes", "on"].includes(noRowCol.trim().toLowerCase()));
  const sudokuRules = logic?.sudokuRules ?? (disabled ? false : undefined);
  const solution = solutionOverride ?? logic?.solution;
  if (sudokuRules === logic?.sudokuRules && solution === logic?.solution) return logic;
  return { ...logic, sudokuRules, solution };
}

type ConflictPlan = { groups: string[][]; byCell: Map<string, string[][]>; regionGroups: Set<string[]>; domain?: Set<string> };
const emptyLogic: PuzzleLogic = {};
// Definitions are immutable; reuse the group plan between edits and between
// digit and pencilmark checks. Weak keys allow unloaded puzzles to be collected.
const planCache = new WeakMap<PuzzleLogic, Map<string, ConflictPlan>>();

function conflictPlan(logic: PuzzleLogic | undefined, rows: number, cols: number): ConflictPlan {
  const key = logic ?? emptyLogic;
  const dimensions = `${rows}:${cols}`;
  let plans = planCache.get(key);
  const cached = plans?.get(dimensions);
  if (cached) return cached;
  if (!plans) { plans = new Map(); planCache.set(key, plans); }

  const domain = checkerDomain(logic, rows, cols);
  const allowed = (cell: PuzzleLogicCell) => inBounds(cell, rows, cols) && (!domain || domain.has(cellKey(cell)));
  const bounded = (cells: PuzzleLogicCell[]) => [...new Map(cells.filter(allowed).map((cell) => [cellKey(cell), cell])).values()];
  const categories: Record<"rows" | "columns" | "regions" | "custom", PuzzleLogicCell[][]> = { rows: [], columns: [], regions: [], custom: [] };
  if (logic?.sudokuRules !== false) {
    const areas = (logic?.rowColAreas ?? []).map(bounded).filter((area) => area.length > 0);
    if (areas.length) {
      for (const area of areas) {
        if (area.every((cell) => cell.r === area[0].r)) categories.rows.push(area);
        else if (area.every((cell) => cell.c === area[0].c)) categories.columns.push(area);
        else categories.custom.push(area);
      }
    } else {
      for (let r = 0; r < rows; r += 1) categories.rows.push(bounded(Array.from({ length: cols }, (_, c) => ({ r, c }))));
      for (let c = 0; c < cols; c += 1) categories.columns.push(bounded(Array.from({ length: rows }, (_, r) => ({ r, c }))));
    }
  }
  for (const region of logic?.regions ?? []) {
    const cells = bounded(region);
    // A single outline covering the entire playable board is not a Sudoku box.
    // Preserve smaller, irregular and overlapping regions as supplied.
    if (cells.length === (domain?.size ?? rows * cols) && cells.length > Math.max(rows, cols)) continue;
    if (cells.length > 1) categories.regions.push(cells);
  }

  const solution = logic?.solution;
  const hasDuplicate = (cells: PuzzleLogicCell[]) => {
    if (typeof solution !== "string" || solution.length !== rows * cols) return false;
    const seen = new Set<string>();
    for (const { r, c } of cells) {
      const value = symbol(solution[r * cols + c]);
      if (!value || value === "." || value === "?") continue;
      if (seen.has(value)) return true;
      seen.add(value);
    }
    return false;
  };
  // Never expose which individual group permits duplicates: disable the entire
  // category if the supplied solution contradicts any of its groups.
  const activeGroups = (category: PuzzleLogicCell[][]) => category.some(hasDuplicate) ? [] : category.map((cells) => cells.map(cellKey));
  const regionGroups = [...activeGroups(categories.regions), ...activeGroups(categories.custom)];
  const groups = [...activeGroups(categories.rows), ...activeGroups(categories.columns), ...regionGroups];
  // Explicit anti-king/knight rules remain independent of inferred uniqueness.
  const addPair = (a: PuzzleLogicCell, b: PuzzleLogicCell) => {
    if (allowed(a) && allowed(b)) groups.push([cellKey(a), cellKey(b)]);
  };
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    if (logic?.antiKing) for (const dc of [-1, 1]) addPair({ r, c }, { r: r + 1, c: c + dc });
    if (logic?.antiKnight) for (const [dr, dc] of [[1, 2], [2, 1]]) for (const sign of [-1, 1]) addPair({ r, c }, { r: r + dr, c: c + sign * dc });
  }
  const byCell = new Map<string, string[][]>();
  for (const group of groups) for (const cell of group) {
    const memberships = byCell.get(cell) ?? [];
    memberships.push(group);
    byCell.set(cell, memberships);
  }
  const plan = { groups, byCell, regionGroups: new Set(regionGroups), domain };
  plans.set(dimensions, plan);
  return plan;
}

function valuesFromProgress(progress: PuzzleProgress): Map<string, string> {
  const values = new Map<string, string>();
  for (let r = 0; r < progress.cells.length; r += 1) {
    const row = progress.cells[r] ?? [];
    for (let c = 0; c < row.length; c += 1) {
      const value = symbol(row[c]?.value ?? row[c]?.given);
      if (value) values.set(`${r}:${c}`, value);
    }
  }
  return values;
}

function addDuplicateGroup(errors: Set<string>, values: Map<string, string>, group: string[]): void {
  const byValue = new Map<string, string[]>();
  for (const key of group) {
    const value = values.get(key);
    if (!value) continue;
    const list = byValue.get(value) ?? [];
    list.push(key);
    byValue.set(value, list);
  }
  for (const keys of byValue.values()) if (keys.length > 1) keys.forEach((key) => errors.add(key));
}

function markConflictsAt(values: Map<string, string>, plan: ConflictPlan, key: string, rawValue: string): boolean {
  const value = symbol(rawValue);
  return !!value && (plan.byCell.get(key) ?? []).some((group) => group.some((other) => other !== key && values.get(other) === value));
}

/** Return cells that violate active Sudoku conflict rules. */
export function computePuzzleConflictCells(
  progress: PuzzleProgress,
  logic: PuzzleLogic | undefined,
  rows: number,
  cols: number,
  enabled = true,
): Set<string> {
  const errors = new Set<string>();
  if (!enabled || logic?.conflictChecker === false) return errors;
  const values = valuesFromProgress(progress);
  for (const group of conflictPlan(logic, rows, cols).groups) addDuplicateGroup(errors, values, group);
  return errors;
}

/** Return conflicting player pencilmarks using exactly the same active groups. */
export function computePuzzleConflictMarks(
  progress: PuzzleProgress,
  logic: PuzzleLogic | undefined,
  rows: number,
  cols: number,
  enabled = true,
): Map<string, Set<string>> {
  const errors = new Map<string, Set<string>>();
  if (!enabled || logic?.conflictChecker === false) return errors;
  const values = valuesFromProgress(progress);
  const plan = conflictPlan(logic, rows, cols);
  for (let r = 0; r < progress.cells.length; r += 1) {
    for (let c = 0; c < (progress.cells[r] ?? []).length; c += 1) {
      const notes = progress.cells[r]?.[c]?.notes;
      const marks = new Set<string>([...(notes?.center ?? []), ...(notes?.corner ?? [])]);
      const key = `${r}:${c}`;
      for (const mark of marks) {
        if (!markConflictsAt(values, plan, key, mark)) continue;
        const cellErrors = errors.get(key) ?? new Set<string>();
        cellErrors.add(mark);
        errors.set(key, cellErrors);
      }
    }
  }
  return errors;
}

/** One-pass candidate enumeration using the same active uniqueness groups as
 * digit and pencilmark conflicts. A visibility mask excludes hidden givens and
 * partially hidden irregular groups, not just hidden target cells. */
export function computePuzzleCandidates(
  progress: PuzzleProgress, logic: PuzzleLogic | undefined, rows: number, cols: number,
  symbols: readonly string[], visible?: ReadonlySet<string>,
): Map<string, Set<string>> {
  const plan = conflictPlan(logic, rows, cols);
  const values = new Map<string, string>();
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    const key = `${r}:${c}`, cell = progress.cells[r]?.[c];
    // On a revealed cell the authored given is what is displayed; never use
    // a hidden given or a stale value over a visible given to exclude notes.
    const value = symbol(cell?.given) ?? symbol(cell?.value);
    if (value && (!visible || visible.has(key))) values.set(key, value);
  }
  const explicitAreas = logic?.rowColAreas?.length ? new Set([
    ...logic.rowColAreas.flat().filter((cell) => inBounds(cell, rows, cols)).map(cellKey),
    ...(logic.regions ?? []).flat().filter((cell) => inBounds(cell, rows, cols)).map(cellKey),
  ]) : undefined;
  const domain = plan.domain ?? explicitAreas;
  const result = new Map<string, Set<string>>();
  // Build the forbidden symbol sets once, rather than scan all groups for
  // every digit in every empty cell. No candidate participates as a value.
  const forbidden = new Map<string, Set<string>>();
  for (const group of plan.groups) {
    if (visible && plan.regionGroups.has(group) && !group.every((key) => visible.has(key))) continue;
    const used = group.flatMap((key) => { const value = values.get(key); return value ? [value] : []; });
    for (const key of group) {
      if (values.has(key)) continue;
      const blocked = forbidden.get(key) ?? new Set<string>();
      for (const value of used) blocked.add(value);
      forbidden.set(key, blocked);
    }
  }
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    const cell = progress.cells[r]?.[c], key = `${r}:${c}`;
    if (!cell || symbol(cell.value) || symbol(cell.given) || (domain && !domain.has(key)) || (visible && !visible.has(key))) continue;
    result.set(key, new Set(symbols.filter((value) => !forbidden.get(key)?.has(value))));
  }
  return result;
}
