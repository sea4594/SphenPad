import type { CellRC, LineStroke, PuzzleProgress } from "./model";

type Kind = "center" | "edge";
type Segment = LineStroke["segments"][number];
type Action = "draw" | "erase";
type LineState = Pick<PuzzleProgress, "lines" | "linePaletteColor" | "lineDoubleMode">;
// All supported snapped grids share this exact lattice, including the half-cell
// origin difference between center and edge lines. Never quantize freehand.
const LATTICE = 48;
type Span = { key: string; lo: number; hi: number; start: number; origin: CellRC; dr: number; dc: number; kind: Kind; segment: Segment };
type StoredSpan = Span & { stroke: number; position: number; color: string };
type TargetSpan = Span & { order: number };
type Atom = { lo: number; hi: number; target: TargetSpan; existing: StoredSpan[] };
export type LineColorIndex = Map<string, StoredSpan[]>;

function gcd(a: number, b: number): number {
  while (b) { const next = a % b; a = b; b = next; }
  return Math.abs(a);
}
function span(segment: Segment, kind: Kind): Span | null {
  const offset = kind === "center" ? LATTICE / 2 : 0;
  const point = ({ r, c }: CellRC) => ({ r: r * LATTICE + offset, c: c * LATTICE + offset });
  const a = point(segment.a), b = point(segment.b);
  // Preserve any legacy non-lattice geometry rather than rounding it into an
  // unrelated line. The tolerance only absorbs binary floating-point error.
  if (![a.r, a.c, b.r, b.c].every(v => Number.isFinite(v) && Math.abs(v - Math.round(v)) < 1e-6)) return null;
  for (const p of [a, b]) { p.r = Math.round(p.r); p.c = Math.round(p.c); }
  let dr = b.r - a.r, dc = b.c - a.c;
  const divisor = gcd(Math.abs(dr), Math.abs(dc));
  if (!divisor) return null;
  dr /= divisor; dc /= divisor;
  if (dr < 0 || (dr === 0 && dc < 0)) { dr = -dr; dc = -dc; }
  const start = dr ? a.r : a.c, end = dr ? b.r : b.c;
  return { key: `${dr},${dc},${dr * a.c - dc * a.r}`, lo: Math.min(start, end), hi: Math.max(start, end), start, origin: a, dr, dc, kind, segment };
}

export function indexSolverLineColors(lines: LineStroke[]): LineColorIndex {
  const index: LineColorIndex = new Map();
  for (const [stroke, line] of lines.entries()) {
    if (line.freehand) continue;
    for (const [position, segment] of line.segments.entries()) {
      const range = span(segment, line.kind === "edge" ? "edge" : "center");
      if (!range) continue;
      const list = index.get(range.key) ?? [];
      list.push({ ...range, stroke, position, color: line.color });
      index.set(range.key, list);
    }
  }
  return index;
}

function overlaps(a: Pick<Span, "lo" | "hi">, b: Pick<Span, "lo" | "hi">): boolean {
  return a.lo < b.hi && b.lo < a.hi;
}

// Partition only the requested supporting line at actual endpoints, not into
// tiny micro-segments. Crossings and endpoint-only contacts are not overlaps.
function atoms(targets: TargetSpan[], stored: StoredSpan[]): Atom[] {
  const existing = stored.filter(s => targets.some(t => overlaps(s, t)));
  const bounds = [...new Set([...targets, ...existing].flatMap(s => [s.lo, s.hi]))].sort((a, b) => a - b);
  const result: Atom[] = [];
  for (let i = 1; i < bounds.length; i++) {
    const lo = bounds[i - 1], hi = bounds[i];
    const target = targets.find(t => t.lo <= lo && t.hi >= hi);
    if (target) result.push({ lo, hi, target, existing: existing.filter(s => s.lo <= lo && s.hi >= hi) });
  }
  return result;
}
function segmentAtoms(segment: Segment, kind: Kind, index: LineColorIndex): Atom[] {
  const target = span(segment, kind);
  return target ? atoms([{ ...target, order: 0 }], index.get(target.key) ?? []) : [];
}
function actionFor(atom: Atom, state: LineState): Action {
  const colors = new Set(atom.existing.map(s => s.color));
  return colors.has(state.linePaletteColor) || colors.size >= (state.lineDoubleMode ? 2 : 1) ? "erase" : "draw";
}

/** The first physical portion of a gesture chooses draw or erase. */
export function solverSegmentAction(segment: Segment, kind: Kind, state: LineState, index: LineColorIndex): Action {
  const pieces = segmentAtoms(segment, kind, index);
  const first = pieces[0];
  const initial = first && first.target.start === first.target.hi ? pieces.at(-1) : first;
  return initial ? actionFor(initial, state) : "draw";
}
export function solverSegmentAllowsAction(segment: Segment, kind: Kind, state: LineState, index: LineColorIndex, action: Action): boolean {
  return segmentAtoms(segment, kind, index).some(atom => actionFor(atom, state) === action);
}
export function solverSegmentCanDrawAll(segment: Segment, kind: Kind, state: LineState, index: LineColorIndex): boolean {
  const pieces = segmentAtoms(segment, kind, index);
  return pieces.length > 0 && pieces.every(atom => actionFor(atom, state) === "draw");
}
export function solverSegmentHasInk(segment: Segment, kind: Kind, index: LineColorIndex): boolean {
  return segmentAtoms(segment, kind, index).some(atom => atom.existing.length > 0);
}

function slice(s: Span, lo: number, hi: number, kind = s.kind): Segment {
  if (lo === s.lo && hi === s.hi && kind === s.kind) return s.segment;
  const offset = kind === "center" ? LATTICE / 2 : 0;
  const pointAt = (t: number) => {
    const step = (t - s.start) / (s.dr || s.dc);
    return { r: (Math.round(s.origin.r + step * s.dr) - offset) / LATTICE, c: (Math.round(s.origin.c + step * s.dc) - offset) / LATTICE };
  };
  const [a, b] = s.start === s.lo ? [pointAt(lo), pointAt(hi)] : [pointAt(hi), pointAt(lo)];
  return { ...s.segment, a, b };
}

/** Shared by the immediate SVG preview and the single committed undo action. */
export function editSolverLines(state: LineState, segments: Segment[], kind: Kind, action: Action, index = indexSolverLineColors(state.lines)): LineStroke[] {
  const targets = new Map<string, TargetSpan[]>();
  for (const [order, segment] of segments.entries()) {
    const s = span(segment, kind);
    if (!s || Math.abs(segment.a.r - segment.b.r) > 1 + 1e-9 || Math.abs(segment.a.c - segment.b.c) > 1 + 1e-9) continue;
    const list = targets.get(s.key) ?? [];
    list.push({ ...s, order }); targets.set(s.key, list);
  }
  type Edit = { lo: number; hi: number; keep: boolean };
  const edits = new Map<number, Map<number, { source: StoredSpan; edits: Edit[] }>>();
  const additions: { kind: Kind; segment: Segment; order: number; distance: number }[] = [];
  const mark = (source: StoredSpan, atom: Atom, keep: boolean) => {
    const byPosition = edits.get(source.stroke) ?? new Map<number, { source: StoredSpan; edits: Edit[] }>();
    const entry = byPosition.get(source.position) ?? { source, edits: [] };
    entry.edits.push({ lo: atom.lo, hi: atom.hi, keep });
    byPosition.set(source.position, entry); edits.set(source.stroke, byPosition);
  };
  for (const [key, requested] of targets) {
    for (const atom of atoms(requested, index.get(key) ?? [])) {
      if (actionFor(atom, state) !== action) continue;
      if (action === "erase") {
        const activeExists = atom.existing.some(s => s.color === state.linePaletteColor);
        for (const source of atom.existing) if (!activeExists || source.color === state.linePaletteColor) mark(source, atom, false);
      } else {
        // A second color uses the original line's namespace and exact split
        // endpoints, so the existing double-lane renderer sees one shared edge.
        const original = atom.existing[0];
        if (original) for (const source of atom.existing) mark(source, atom, source === original);
        const targetKind = original?.kind ?? kind;
        additions.push({ kind: targetKind, segment: slice(original ?? atom.target, atom.lo, atom.hi, targetKind), order: atom.target.order, distance: Math.abs(atom.target.start - (atom.target.start === atom.target.lo ? atom.lo : atom.hi)) });
      }
    }
  }
  if (!edits.size && !additions.length) return state.lines;
  const next = state.lines.flatMap((stroke, i) => {
    const changed = edits.get(i);
    if (!changed) return [stroke];
    const segments = stroke.segments.flatMap((segment, j) => {
      const entry = changed.get(j);
      if (!entry) return [segment];
      const { source } = entry;
      const parts: Segment[] = [];
      let cursor = source.lo;
      for (const edit of entry.edits.sort((a, b) => a.lo - b.lo)) {
        if (cursor < edit.lo) parts.push(slice(source, cursor, edit.lo));
        if (edit.keep) parts.push(slice(source, edit.lo, edit.hi));
        cursor = edit.hi;
      }
      if (cursor < source.hi) parts.push(slice(source, cursor, source.hi));
      return source.start === source.lo ? parts : parts.reverse();
    });
    return segments.length ? [segments.length === stroke.segments.length && segments.every((s, j) => s === stroke.segments[j]) ? stroke : { ...stroke, segments }] : [];
  });
  additions.sort((a, b) => a.order - b.order || a.distance - b.distance);
  const byKind = new Map<Kind, Segment[]>();
  for (const add of additions) {
    const list = byKind.get(add.kind) ?? [];
    list.push(add.segment); byKind.set(add.kind, list);
  }
  for (const [kind, segments] of byKind) next.push({ kind, color: state.linePaletteColor, segments });
  return next;
}
