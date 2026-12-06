import type { CellRC, PuzzleProgress } from "../core/model";
import { progressLines } from "../sudokupad/app/progressScene";
import { SUDOKUPAD_CELL_SIZE } from "../sudokupad/types/scene";
import type { SudokuPadSourceLine } from "../sudokupad/types/source";

type Kind = "center" | "edge";
type Segment = { a: CellRC; b: CellRC };
export type LineColorIndex = Record<Kind, Map<string, string[]>>;
const SVG_NS = "http://www.w3.org/2000/svg";

export function solverSegmentKey({ a, b }: Segment): string {
  const ak = `${a.r},${a.c}`, bk = `${b.r},${b.c}`;
  return ak < bk ? `${ak}|${bk}` : `${bk}|${ak}`;
}

export function indexSolverLineColors(lines: PuzzleProgress["lines"]): LineColorIndex {
  const index: LineColorIndex = { center: new Map(), edge: new Map() };
  for (const stroke of lines) {
    if (stroke.freehand) continue;
    const bySegment = index[stroke.kind === "edge" ? "edge" : "center"];
    for (const segment of stroke.segments) {
      const key = solverSegmentKey(segment);
      const colors = bySegment.get(key) ?? [];
      if (!colors.includes(stroke.color)) colors.push(stroke.color);
      bySegment.set(key, colors);
    }
  }
  return index;
}

export function solverLinePreviewLines(progress: PuzzleProgress, segments: Segment[], kind: Kind, action: "draw" | "erase", index: LineColorIndex): SudokuPadSourceLine[] {
  const colors = index[kind];
  const matching = (strokeKind: string) => (strokeKind === "edge" ? "edge" : "center") === kind;
  const keys = new Set(segments.map(solverSegmentKey));
  const lines = action === "erase"
    ? progress.lines.map((stroke) => !stroke.freehand && matching(stroke.kind) ? { ...stroke, segments: stroke.segments.filter((segment) => {
      const key = solverSegmentKey(segment);
      if (!keys.has(key)) return true;
      return (colors.get(key) ?? []).includes(progress.linePaletteColor) && stroke.color !== progress.linePaletteColor;
    }) } : stroke).filter((stroke) => stroke.segments.length > 0)
    : [...progress.lines, { kind, color: progress.linePaletteColor, segments: segments.filter((segment) => {
      const list = colors.get(solverSegmentKey(segment)) ?? [];
      return !list.includes(progress.linePaletteColor) && list.length < (progress.lineDoubleMode ? 2 : 1);
    }) }];
  return progressLines({ ...progress, lines });
}

/** Reconcile only this transient SVG group, synchronously in the pointer event.
 * Keep unchanged paths attached, so a long stroke does not repaint every line. */
export function paintSolverLinePreview(group: SVGGElement, lines: SudokuPadSourceLine[]): void {
  const previous = new Map<string, SVGLineElement>();
  for (const child of Array.from(group.children) as SVGLineElement[]) {
    const key = child.dataset.previewKey;
    if (key !== undefined) previous.set(key, child);
  }
  const occurrences = new Map<string, number>();
  const geometry = lines.flatMap((line) => {
    const [a, b] = line.wayPoints ?? [];
    if (!a || !b) return [];
    const signature = JSON.stringify([a, b, line.color, line.thickness]);
    const occurrence = occurrences.get(signature) ?? 0;
    occurrences.set(signature, occurrence + 1);
    return [{ key: `${signature}:${occurrence}`, a, b, line }];
  });
  const nextKeys = new Set(geometry.map(({ key }) => key));
  for (const [key, node] of previous) {
    if (!nextKeys.has(key)) { node.remove(); previous.delete(key); }
  }
  let cursor = group.firstElementChild;
  for (const { key, a, b, line } of geometry) {
    let node = previous.get(key);
    if (!node) {
      node = group.ownerDocument.createElementNS(SVG_NS, "line");
      node.dataset.previewKey = key;
      node.setAttribute("x1", String(a[1] * SUDOKUPAD_CELL_SIZE));
      node.setAttribute("y1", String(a[0] * SUDOKUPAD_CELL_SIZE));
      node.setAttribute("x2", String(b[1] * SUDOKUPAD_CELL_SIZE));
      node.setAttribute("y2", String(b[0] * SUDOKUPAD_CELL_SIZE));
      node.setAttribute("stroke", line.color ?? "none");
      node.setAttribute("stroke-width", String(line.thickness));
      node.setAttribute("stroke-linecap", "round");
    }
    if (node !== cursor) group.insertBefore(node, cursor);
    cursor = node.nextElementSibling;
  }
}
