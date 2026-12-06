import type { CellRC } from "../core/model";

type Shape = { kind: "line" | "circle" | "rectangle"; points: CellRC[] };
const dist = (a: CellRC, b: CellRC) => Math.hypot(a.r - b.r, a.c - b.c);
const lerp = (a: CellRC, b: CellRC, t: number): CellRC => ({ r: a.r + (b.r - a.r) * t, c: a.c + (b.c - a.c) * t });

/** Fit only well-supported shapes, independent of pointer sampling frequency. */
export function recognizeSolverLineShape(raw: CellRC[]): Shape | null {
  if (raw.length < 2) return null;
  const first = raw[0], last = raw[raw.length - 1];
  const lengths = [0];
  for (let i = 1; i < raw.length; i++) lengths.push(lengths[i - 1] + dist(raw[i - 1], raw[i]));
  const length = lengths[lengths.length - 1];
  if (length < .35) return null;
  const points: CellRC[] = [];
  let j = 1;
  for (let i = 0; i <= 96; i++) {
    const at = length * i / 96;
    while (j < raw.length - 1 && lengths[j] < at) j++;
    points.push(lerp(raw[j - 1], raw[j], (at - lengths[j - 1]) / (lengths[j] - lengths[j - 1] || 1)));
  }
  const chord = dist(first, last);
  if (chord >= .35 && length <= chord * 1.16) {
    const errors = points.map(p => Math.abs((last.c - first.c) * (p.r - first.r) - (last.r - first.r) * (p.c - first.c)) / chord);
    if (Math.max(...errors) <= Math.min(.35, chord * .12) && Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length) <= Math.min(.18, chord * .065)) {
      return { kind: "line", points: [first, last] };
    }
  }
  const bounds = (ps: CellRC[]) => ({ top: Math.min(...ps.map(p => p.r)), bottom: Math.max(...ps.map(p => p.r)), left: Math.min(...ps.map(p => p.c)), right: Math.max(...ps.map(p => p.c)) });
  const box = bounds(points), width = box.right - box.left, height = box.bottom - box.top;
  const scale = Math.max(width, height);
  if (Math.min(width, height) < .25 || chord > scale * .22 || length < scale * 2.4) return null;
  const center = { r: (box.top + box.bottom) / 2, c: (box.left + box.right) / 2 };
  const radii = points.map(p => dist(p, center)), radius = radii.reduce((sum, r) => sum + r, 0) / radii.length;
  const radialError = Math.sqrt(radii.reduce((sum, r) => sum + (r - radius) ** 2, 0) / radii.length) / radius;
  if (Math.min(width, height) / scale >= .78 && radialError <= .085 && Math.max(...radii.map(r => Math.abs(r - radius))) <= radius * .20 && length / (2 * Math.PI * radius) >= .82 && length / (2 * Math.PI * radius) <= 1.18) {
    const start = Math.atan2(first.r - center.r, first.c - center.c);
    const circle = Array.from({ length: 65 }, (_, i) => ({ r: center.r + radius * Math.sin(start + i * Math.PI / 32), c: center.c + radius * Math.cos(start + i * Math.PI / 32) }));
    circle[64] = circle[0];
    return { kind: "circle", points: circle };
  }
  // Test rotated rectangles as well as axis-aligned ones. A valid rectangle
  // must follow the perimeter and visit all four corners, not merely fit a box.
  let best: { error: number; points: CellRC[] } | undefined;
  for (let degrees = 0; degrees < 90; degrees += 2) {
    const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
    const rotate = (p: CellRC): CellRC => ({ r: p.r * cos - p.c * sin, c: p.r * sin + p.c * cos });
    const rotated = points.map(rotate), b = bounds(rotated), w = b.right - b.left, h = b.bottom - b.top;
    const short = Math.min(w, h), perimeter = 2 * (w + h);
    if (short < .25 || length / perimeter < .82 || length / perimeter > 1.18) continue;
    const corners = [{ r: b.top, c: b.left }, { r: b.top, c: b.right }, { r: b.bottom, c: b.right }, { r: b.bottom, c: b.left }];
    if (corners.some(c => Math.min(...rotated.map(p => dist(p, c))) > short * .23)) continue;
    const errors = rotated.map(p => Math.min(p.r - b.top, b.bottom - p.r, p.c - b.left, b.right - p.c));
    const error = Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length) / short;
    if (error > .095 || Math.max(...errors) > short * .22 || (best && error >= best.error)) continue;
    const fitted = corners.map(p => ({ r: p.r * cos + p.c * sin, c: -p.r * sin + p.c * cos }));
    best = { error, points: [...fitted, fitted[0]] };
  }
  return best ? { kind: "rectangle", points: best.points } : null;
}
