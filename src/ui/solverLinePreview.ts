import type { CellRC, PuzzleProgress } from "../core/model";
import { progressLines } from "../sudokupad/app/progressScene";
import { SUDOKUPAD_CELL_SIZE } from "../sudokupad/types/scene";
import type { SudokuPadSourceLine } from "../sudokupad/types/source";

import { editSolverLines, type LineColorIndex } from "../core/solverLineGeometry";
export { indexSolverLineColors, solverSegmentAction, solverSegmentAllowsAction, solverSegmentCanDrawAll, solverSegmentHasInk, type LineColorIndex } from "../core/solverLineGeometry";

type Kind = "center" | "edge";
type Segment = { a: CellRC; b: CellRC };
const SVG_NS = "http://www.w3.org/2000/svg";

export function solverLinePreviewLines(progress: PuzzleProgress, segments: Segment[], kind: Kind, action: "draw" | "erase", index: LineColorIndex): SudokuPadSourceLine[] {
  return progressLines({ ...progress, lines: editSolverLines(progress, segments, kind, action, index) });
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
