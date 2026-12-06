import type { CellRC, LineGridSize, LineStroke } from "../core/model";

export const LINE_GRID_SIZES = [1, 2, 3, 4, 6, 8, "free"] as const;
export function normalizeLineGridSize(value: unknown): LineGridSize {
  return LINE_GRID_SIZES.find((size) => size === value) ?? 1;
}
type Kind = "center" | "edge";
type Point = { gx: number; gy: number };

// Every supported center and corner lies on a common 1/48 lattice. Keeping
// one numeric representation makes overlaps and erase keys stable across sizes.
export function fractionalLineNode(point: Point, kind: Kind, size: number, rows: number, cols: number): CellRC {
  const index = (value: number, count: number) => Math.max(0, Math.min(count * size - (kind === "center" ? 1 : 0), Math.round(value * size - (kind === "center" ? .5 : 0))));
  const coordinate = (i: number) => Math.round((kind === "center" ? (i + .5) / size - .5 : i / size) * 48) / 48;
  return { r: coordinate(index(point.gy, rows)), c: coordinate(index(point.gx, cols)) };
}
export function fractionalLineHops(last: CellRC, start: Point, end: Point, kind: Kind, size: number, rows: number, cols: number): CellRC[] {
  // Pointer capture may report coordinates far beyond the board. Limit sweep
  // work to the drawable area without changing the in-board snap lattice.
  const clamp = (p: Point) => ({ gx: Math.max(0, Math.min(cols, p.gx)), gy: Math.max(0, Math.min(rows, p.gy)) });
  start = clamp(start); end = clamp(end);
  const dx = end.gx - start.gx, dy = end.gy - start.gy;
  const samples = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * size * 16));
  const hops: CellRC[] = [];
  let current = last;
  for (let i = 1; i <= samples; i++) {
    const next = fractionalLineNode({ gx: start.gx + dx * i / samples, gy: start.gy + dy * i / samples }, kind, size, rows, cols);
    if (next.r === current.r && next.c === current.c) continue;
    // Walk to the snapped point even if a sample crosses several subdivisions.
    const step = (from: number, to: number) => Math.round((from + Math.sign(to - from) * Math.min(Math.abs(to - from), 1 / size)) * 48) / 48;
    while (next.r !== current.r || next.c !== current.c) {
      current = { r: step(current.r, next.r), c: step(current.c, next.c) };
      hops.push(current);
    }
  }
  return hops;
}

export function linePointCells(stroke: LineStroke, point: CellRC, rows: number, cols: number): CellRC[] {
  const offset = stroke.kind === "edge" || stroke.freehand ? 0 : .5;
  const r = point.r + offset, c = point.c + offset;
  const adjacent = (v: number) => Number.isInteger(v) ? [v - 1, v] : [Math.floor(v)];
  return adjacent(r).flatMap((row) => adjacent(c).map((col) => ({ r: row, c: col }))).filter((cell) => cell.r >= 0 && cell.c >= 0 && cell.r < rows && cell.c < cols);
}

export function isFractionalLineSegment(stroke: LineStroke, segment: LineStroke["segments"][number]): boolean {
  return Boolean(stroke.freehand || ![segment.a.r, segment.a.c, segment.b.r, segment.b.c].every(Number.isInteger));
}
