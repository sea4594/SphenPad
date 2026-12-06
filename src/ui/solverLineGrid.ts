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
  const clamp = (p: Point) => ({ gx: Math.max(0, Math.min(cols, p.gx)), gy: Math.max(0, Math.min(rows, p.gy)) });
  start = clamp(start); end = clamp(end);
  const dx = end.gx - start.gx, dy = end.gy - start.gy;
  const samples = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * size * 24));
  const offset = kind === "center" ? .5 : 0;
  const radius = .5 / size;
  const hops: CellRC[] = [];
  let current = last;
  for (let i = 1; i <= samples; i++) {
    const px = start.gx + dx * i / samples, py = start.gy + dy * i / samples;
    let best: CellRC | undefined, distance = Infinity;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const r = Math.round((current.r + dr / size) * 48) / 48;
      const c = Math.round((current.c + dc / size) * 48) / 48;
      const y = r + offset, x = c + offset;
      const inset = offset / size;
      if (x < inset - 1e-9 || y < inset - 1e-9 || x > cols - inset + 1e-9 || y > rows - inset + 1e-9) continue;
      const d = Math.hypot(px - x, py - y);
      if (d <= radius + 1e-9 && d < distance) { best = { r, c }; distance = d; }
    }
    if (best) { current = best; hops.push(best); }
  }
  return hops;
}

/** Full-cell tap locations are independent of the line drawing lattice. */
export function solverTapTarget(point: Point, rows: number, cols: number): { cell: CellRC } | { a: CellRC; b: CellRC; point?: CellRC } | null {
  const { gx, gy } = point;
  if (gx < -.2 || gy < -.2 || gx > cols + .2 || gy > rows + .2) return null;
  const r = Math.max(0, Math.min(rows - 1, Math.floor(gy)));
  const c = Math.max(0, Math.min(cols - 1, Math.floor(gx)));
  const cell = { r, c };
  const corner = { r: Math.round(gy), c: Math.round(gx) };
  const vertical = { r: r + .5, c: Math.round(gx) };
  const horizontal = { r: Math.round(gy), c: c + .5 };
  const distance = (p: CellRC) => Math.hypot(p.r - gy, p.c - gx);
  const candidates = [{ r: r + .5, c: c + .5 }, vertical, horizontal, corner];
  const nearest = candidates.reduce((a, b) => distance(b) < distance(a) ? b : a);
  if (nearest === candidates[0]) return { cell };
  if (nearest === vertical && vertical.c > 0 && vertical.c < cols) return { a: { r, c: vertical.c - 1 }, b: { r, c: vertical.c } };
  if (nearest === horizontal && horizontal.r > 0 && horizontal.r < rows) return { a: { r: horizontal.r - 1, c }, b: { r: horizontal.r, c } };
  // Explicit absolute coordinate for perimeter and corner Xs; the cell pair
  // remains in bounds for old saves, selection deletion and creator playtests.
  return { a: cell, b: cell, point: nearest };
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
