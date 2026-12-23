import type { PuzzleDefinition, PuzzleProgress } from "../../core/model";
import type { Patch } from "../../core/undo";
import { patchAt } from "../../core/undo";
import { getSudokuPadLitCells } from "../fog/fogState";
import { sudokuPadRulesParser } from "../semantics/rulesParser";
import { validateGrid, type CreatorWorkerValue } from "../creator/worker";
import { checkerDomain, computePuzzleCandidates, resolvePuzzleCheckerLogic } from "./conflicts";

const key = (r: number, c: number) => `${r}:${c}`;
const normalize = (value: unknown) => typeof value === "string" ? value.trim().toUpperCase() : "";
function usesZeroForTen(def: PuzzleDefinition): boolean {
  const rules = def.scene?.metadata.rules;
  return Array.isArray(rules) ? rules.includes("zeroisten") : typeof rules === "string" && rules.includes("zeroisten");
}
const range = (min: number, max: number) => Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max >= min && max <= 64
  ? Array.from({ length: max - min + 1 }, (_, i) => String(min + i)) : undefined;

/** Parse an explicitly supplied alphabet. No symbols are inferred from the answer key. */
export function parseAutofillSymbols(value: string): string[] | undefined {
  const text = value.trim().toUpperCase();
  const interval = text.match(/^(\d+)\s*(?:-|–|—|TO|THROUGH)\s*(\d+)$/);
  if (interval) return range(Number(interval[1]), Number(interval[2]));
  const letters = text.match(/^([A-Z])\s*(?:-|–|—|TO|THROUGH)\s*([A-Z])$/);
  if (letters) {
    const first = letters[1].charCodeAt(0), last = letters[2].charCodeAt(0);
    return last >= first ? Array.from({ length: last - first + 1 }, (_, i) => String.fromCharCode(first + i)) : undefined;
  }
  const tokens = /[\s,]/.test(text) ? text.split(/[\s,]+/).filter(Boolean) : [...text];
  if (!tokens.length || tokens.length > 64 || !tokens.every((token) => /^(?:\d{1,2}|[A-Z*])$/.test(token))) return undefined;
  return [...new Set(tokens)];
}

/** Use author-declared symbols first, then ordinary numeric grid dimensions.
 * Ambiguous alphabets, unusual boards, and conflicting declarations require
 * a user-supplied list instead of guessing from a secret solution or a typo. */
export function inferAutofillSymbols(def: PuzzleDefinition, progress: PuzzleProgress): string[] | undefined {
  const creatorRange = def.meta.creatorDigitRange;
  if (creatorRange) return range(creatorRange.min, creatorRange.max);
  const metadata = def.scene?.metadata;
  const zeroIsTen = usesZeroForTen(def);
  const encode = (symbols: string[] | undefined) => symbols && zeroIsTen ? symbols.map((v) => v === "10" ? "0" : v) : symbols;
  for (const declared of [metadata?.digits, metadata?.symbols, def.logic?.digits, def.logic?.symbols]) {
    if (Array.isArray(declared) && declared.length) {
      const tokens = declared.map((v) => String(v).trim().toUpperCase());
      const symbols = tokens.length <= 64 && tokens.every((v) => /^(?:\d{1,2}|[A-Z*])$/.test(v)) ? [...new Set(tokens)] : undefined;
      if (symbols) return encode(symbols);
    }
    if (typeof declared === "string" && declared.trim()) {
      const symbols = parseAutofillSymbols(declared);
      if (symbols) return encode(symbols);
    }
  }
  const rules = def.meta.rules ?? "";
  // Only treat range mentions in entry instructions as declarations. A
  // numerical example (or a clue mentioning a subset) is not the alphabet.
  const declarations = rules.split(/[\n.!?]+/).filter((clause) =>
    /\b(?:place|fill|enter|write|put|use|select|choose)\b/i.test(clause) &&
    !/\b(?:for example|for instance|e\.g\.|such as)\b/i.test(clause));
  const rangePattern = /\b(?:digits?|numbers?|integers?|set)\s+(?:from\s+)?(\d+)\s*(?:-|–|—|to|through)\s*(\d+)\b/gi;
  const matches = declarations.flatMap((clause) => [...clause.matchAll(rangePattern)]);
  const distinct = new Map(matches.map((match) => [`${Number(match[1])}:${Number(match[2])}`, match]));
  const alphabet = rules.match(/\bletters\s+(?:from\s+)?([A-Z])\s*(?:-|–|—|to|through)\s*([A-Z])\b/i);
  // Mixed/encoded symbols, overlapping subpuzzles, signed values and special
  // construction rules can require different alphabets. Ask instead of guessing.
  if (distinct.size > 1 || /\b(?:hexadecimal|overlapping\s+\d|balanced latin|minesweeper|lits|fillomino)\b/i.test(rules)) return undefined;
  const declared = distinct.values().next().value;
  if (declared) {
    const symbols = range(Number(declared[1]), Number(declared[2]));
    if (!symbols || /\b(?:plus the letters|letters in|letter or digit)\b/i.test(rules)) return undefined;
    if (/\b(?:and|plus)\s+0\b/i.test(declared.input ?? "") && !symbols.includes("0")) symbols.push("0");
    return encode(symbols);
  }
  for (const clause of declarations) {
    const list = clause.match(/\b(?:the\s+)?(?:digits|letters)\s+([0-9A-Z](?:\s*,\s*(?:and\s+)?[0-9A-Z])+(?:\s+and\s+[0-9A-Z])?)(?![0-9A-Za-z])/i);
    if (list) return parseAutofillSymbols(list[1].replace(/\band\b/gi, ""));
  }
  if (alphabet) return parseAutofillSymbols(`${alphabet[1]}-${alphabet[2]}`);
  if (progress.alphabetMode || /\b(?:letters|alphabet|wordoku|hexed|region size|size of its region)\b/i.test(rules) || def.givens.some((g) => /[A-Z*]/i.test(g.v))) return undefined;
  if (def.meta.creatorPuzzle) return range(1, Math.max(def.rows, def.cols));
  const logic = resolvePuzzleCheckerLogic(def.logic, def.meta.solutionOverride, metadata?.norowcol ?? def.scene?.unknown?.norowcol);
  const domain = checkerDomain(logic, def.rows, def.cols);
  const areaSizes = new Set((logic?.rowColAreas ?? []).map((area) => area.length).filter((size) => size > 1));
  const side = areaSizes.size === 1 ? [...areaSizes][0] : domain ? Math.sqrt(domain.size) : def.rows === def.cols ? def.rows : NaN;
  if (Number.isInteger(side) && side >= 1 && side <= 9) {
    const symbols = range(1, side);
    return def.givens.every((given) => symbols?.includes(normalize(given.v))) ? symbols : undefined;
  }
  if (side === 10 && zeroIsTen) return encode(range(1, 10));
  return undefined;
}

function visibleCells(def: PuzzleDefinition, progress: PuzzleProgress): Set<string> | undefined {
  const scene = def.scene;
  if (!scene?.fog) return undefined;
  // Match the actual renderer's fog state, using only its revealed locations.
  const current = { ...scene, cells: scene.cells.map((row, r) => row.map((cell, c) => ({ ...cell, value: progress.cells[r]?.[c]?.value ?? cell.value }))) };
  return new Set(getSudokuPadLitCells(current).map(([r, c]) => key(r, c)));
}

/** Respect explicit cage uniqueness and SudokuPad's own semantic rule
 * inference for killer-style cages. Never use concealed cage artwork. */
function filterUniqueCages(def: PuzzleDefinition, progress: PuzzleProgress, candidates: Map<string, Set<string>>, visible?: ReadonlySet<string>) {
  if (def.meta.creatorPuzzle) return; // The creator validator handles enabled semantic constraints instead.
  const killerRule = Boolean(sudokuPadRulesParser.hasKillerCage(def.scene?.metadata.rules ?? def.meta.rules));
  for (const cage of def.scene?.cages ?? []) {
    const unique = cage.unique ?? (killerRule && cage.style === "killer");
    if (!unique || cage.hidden || !Array.isArray(cage.cells) || cage.cells.length < 2) continue;
    const keys = [...new Set(cage.cells.map(([r, c]) => key(r, c)))];
    if (keys.length === def.rows * def.cols || (visible && !keys.every((k) => visible.has(k)))) continue;
    const used = new Set(keys.map((k) => { const [r, c] = k.split(":").map(Number); const cell = progress.cells[r]?.[c]; return normalize(cell?.given ?? cell?.value); }).filter(Boolean));
    for (const k of keys) for (const value of used) candidates.get(k)?.delete(value);
  }
}

/** Use the existing creator constraint validator for explicitly supported
 * numeric variant constraints, without running a solver or consulting answers.
 * Ignore unrelated diagnostics and base-house checks (handled by shared plan).
 * Fog constraints are not applied until the board is fully revealed. */
function filterCreatorVariants(def: PuzzleDefinition, progress: PuzzleProgress, candidates: Map<string, Set<string>>, symbols: readonly string[], visible?: ReadonlySet<string>) {
  if (!def.meta.creatorPuzzle || !def.logic?.constraints?.some((c) => c.id && c.enabled !== false && c.ignoreInSolver !== true) ||
      !symbols.every((s) => /^\d+$/.test(s)) || (visible && visible.size !== def.rows * def.cols)) return;
  const current: CreatorWorkerValue[] = [];
  for (let r = 0; r < def.rows; r += 1) for (let c = 0; c < def.cols; c += 1) {
    const cell = progress.cells[r]?.[c], value = normalize(cell?.given ?? cell?.value);
    if (/^\d+$/.test(value)) current.push({ rc: { r, c }, value });
  }
  // The validator is intentionally not a full solver. Limit expensive variant
  // validation on very large custom grids; base candidates are still filled.
  if (candidates.size * symbols.length > 2000) return;
  const structured = new Set(def.logic.constraints.filter((c) => c.id && c.enabled !== false && c.ignoreInSolver !== true && def.meta.creatorConstraintChecks?.[String(c.sourceElementId ?? c.type)] !== false).map((c) => c.id));
  if (!structured.size) return;
  const baseline = validateGrid(def, current);
  const fingerprint = (d: (typeof baseline.diagnostics)[number]) => `${d.code}|${d.constraintId ?? d.sourceElementId ?? ""}|${d.cells.map((cell) => key(cell.r, cell.c)).sort().join(",")}`;
  const existing = new Set(baseline.diagnostics.map(fingerprint));
  for (const [k, allowed] of candidates) {
    const [r, c] = k.split(":").map(Number);
    for (const value of allowed) {
      const report = validateGrid(def, [...current, { rc: { r, c }, value }]);
      if (report.diagnostics.some((d) => d.constraintId && structured.has(d.constraintId) && !existing.has(fingerprint(d)))) allowed.delete(value);
    }
  }
}

/** Fill one pencilmark type as a single undoable edit. Leave all other state alone. */
export function pencilmarkAutofillPatches(def: PuzzleDefinition, progress: PuzzleProgress, symbols: readonly string[], kind: "center" | "corner", addSymbol?: string): Patch[] {
  const alphabet = [...new Set(symbols.map(normalize).map((value) => usesZeroForTen(def) && value === "10" ? "0" : value).filter(Boolean))];
  if (!alphabet.length) return [];
  const selectedSymbol = addSymbol === undefined ? undefined : normalize(addSymbol);
  if (selectedSymbol !== undefined && !alphabet.includes(selectedSymbol)) return [];
  const logic = resolvePuzzleCheckerLogic(def.logic, def.meta.solutionOverride, def.scene?.metadata.norowcol ?? def.scene?.unknown?.norowcol);
  const visible = visibleCells(def, progress);
  const candidates = computePuzzleCandidates(progress, logic, def.rows, def.cols, alphabet, visible);
  // Selection limits destinations, not the digits used as constraints.
  // A nonempty selection containing only ineligible cells is a no-op.
  if (progress.selection.length) {
    const selected = new Set(progress.selection.map(({ r, c }) => key(r, c)));
    for (const k of candidates.keys()) if (!selected.has(k)) candidates.delete(k);
  }
  filterUniqueCages(def, progress, candidates, visible);
  filterCreatorVariants(def, progress, candidates, alphabet, visible);
  const patches: Patch[] = [];
  for (const [k, values] of candidates) {
    const [r, c] = k.split(":").map(Number);
    // Authored marks of this type are clues, not mutable solver pencilmarks.
    const cell = def.scene?.cells[r]?.[c];
    if ((kind === "center" ? cell?.givenCentremarks : cell?.givenCornermarks)?.length) continue;
    const old = progress.cells[r][c].notes[kind];
    if (selectedSymbol !== undefined) {
      // Drag-to-fill is additive, never a replacement or toggle.
      if (!values.has(selectedSymbol) || old.has(selectedSymbol)) continue;
      patches.push(patchAt(progress, ["cells", r, c, "notes", kind], new Set([...old, selectedSymbol])));
    } else {
      if (old.size === values.size && [...values].every((value) => old.has(value))) continue;
      patches.push(patchAt(progress, ["cells", r, c, "notes", kind], values));
    }
  }
  return patches;
}
