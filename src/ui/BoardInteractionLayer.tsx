import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { mapForcedPortraitPoint, readForcedPortraitDirection } from "../app/forcedPortrait";
import type { CellRC, PuzzleProgress } from "../core/model";
import { SUDOKUPAD_CELL_SIZE } from "../sudokupad/types/scene";
import { getCellOutline } from "../sudokupad/render/cellOutline";
import { indexSolverLineColors, paintSolverLinePreview, solverLinePreviewLines, solverSegmentAction, solverSegmentAllowsAction, solverSegmentCanDrawAll, solverSegmentHasInk, type LineColorIndex } from "./solverLinePreview";
import { fractionalLineNode, fractionalLineHops, normalizeLineGridSize, solverTapTarget } from "./solverLineGrid";
import { recognizeSolverLineShape } from "./solverLineShape";
import { progressLines, type SelectableProgressLine } from "../sudokupad/app/progressScene";
import type { SelectionColor, SelectionOutlineThickness } from "../app/theme";

export type BoardLineKind = "center" | "edge";
export type BoardLineSegment = { a: CellRC; b: CellRC; edgeTrack?: "top" | "bottom" | "left" | "right" };
export type CreatorDirectMode = "cell" | "edge" | "corner" | "paint" | "point" | "free-line" | "outside";
export type CreatorSnapMode = "centers" | "edges" | "corners";
export type CreatorBoardPoint = { r: number; c: number };

type DragState = {
  pointerId?: number;
  last: CellRC;
  path: CellRC[];
  segments: BoardLineSegment[];
  moved: boolean;
  lineKind?: BoardLineKind;
  lineGridSize?: number;
  freeLineColor?: string;
  lineAction?: "draw" | "erase";
  shapeRaw?: CellRC[];
  shapeTimer?: ReturnType<typeof setTimeout>;
  shapeAnchor?: CellRC;
  shapeLocked?: "line" | "closed";
  shapeGridKind?: BoardLineKind;
  shapeGridLast?: CellRC;
  tapMoved?: boolean;
  selectionSet?: Set<string>;
  selectionMode?: "replace" | "add" | "remove";
  startedSelected?: boolean;
  startedSelectionSize?: number;
  startedCellKey?: string;
  startClientX: number;
  startClientY: number;
  lastClientX: number;
  lastClientY: number;
  longPressTriggered?: boolean;
  longPressCycleIndex?: number;
  visited?: Set<string>;
  selectionDragActive?: boolean;
  creatorPath?: boolean;
  creatorDirectMode?: CreatorDirectMode;
  creatorCells?: CellRC[];
  creatorPoint?: CreatorBoardPoint;
  creatorFreePoints?: CreatorBoardPoint[];
  creatorOutsideStart?: CreatorOutsideStart;
  creatorPathPointIndex?: number;
  creatorEditPath?: CellRC[];
};

type TapState = { cellKey: string; timestamp: number; pointerType: string };
type GridPoint = { row: number; col: number; fr: number; fc: number };
type ViewBox = { x: number; y: number; width: number; height: number };
type CreatorOutsideSide = "top" | "right" | "bottom" | "left";
type CreatorOutsideStart = { side: CreatorOutsideSide; start: CellRC };

const DOUBLE_TAP_WINDOW_MS = 400;
const LONG_PRESS_DELAY_MS = 750;
const LINE_NODE_RADIUS = 0.5;
const SELECTION_STROKE_WIDTHS: Record<SelectionOutlineThickness, number> = {
  "extra-thin": 3.3,
  thin: 5.2875,
  medium: 7.275,
  thick: 9.2625,
  "extra-thick": 11.25,
};
const GRID_STROKE_WIDTH_PX = 1;

function keyOf(rc: CellRC): string { return `${rc.r},${rc.c}`; }
function rcFromKey(key: string): CellRC { const [r, c] = key.split(",").map(Number); return { r, c }; }
function segKey(a: CellRC, b: CellRC): string { const ak = keyOf(a), bk = keyOf(b); return ak < bk ? `${ak}|${bk}` : `${bk}|${ak}`; }

function selectionStroke(color: SelectionColor): string {
  // Match SudokuPad's translucent selection-cage treatment while keeping
  // SphenPad's user-selectable hue.
  if (color === "green") return "rgba(16,163,77,.7)";
  if (color === "yellow") return "rgba(214,166,0,.7)";
  if (color === "orange") return "rgba(230,121,0,.7)";
  if (color === "red") return "rgba(220,45,55,.7)";
  if (color === "purple") return "rgba(123,69,217,.7)";
  if (color === "pink") return "rgba(212,59,130,.7)";
  return "rgba(46,120,255,.7)";
}

function parseViewBox(svg: SVGSVGElement | null): ViewBox {
  const vb = svg?.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) return { x: vb.x, y: vb.y, width: vb.width, height: vb.height };
  return { x: 0, y: 0, width: 64, height: 64 };
}

export interface BoardInteractionLayerProps {
  svg: SVGSVGElement | null;
  rows: number;
  cols: number;
  progress: PuzzleProgress;
  getCurrentProgress?: () => PuzzleProgress;
  selectionColor: SelectionColor;
  selectionOutlineThickness: SelectionOutlineThickness;
  interactive?: boolean;
  onSelection: (selection: CellRC[]) => void;
  onLineStroke: (segments: BoardLineSegment[], kind: BoardLineKind, action: "draw" | "erase") => void;
  onFreeLine?: (segments: BoardLineSegment[], color: string) => void;
  lineDeleteMode?: boolean;
  onDeleteLine?: (target: import("../sudokupad/app/progressScene").ProgressLineTarget | null) => void;
  onLineTapCell: (rc: CellRC) => void;
  onLineTapEdge: (a: CellRC, b: CellRC, point?: CellRC) => void;
  onLineGridTouch?: () => void;
  onNonCellPointerDown?: () => void;
  onDoubleCell: (rc: CellRC, selectionCycleIndex?: number) => void;
  creatorPathDrawing?: boolean;
  onCreatorPath?: (path: CellRC[]) => void;
  onCreatorObjectPointerDown?: (objectId: string, modifiers: { additive: boolean }) => boolean | void;
  creatorObjectOnly?: boolean;
  creatorDirectMode?: CreatorDirectMode;
  creatorSnapMode?: CreatorSnapMode;
  creatorGridResolution?: number;
  creatorShowGrid?: boolean;
  creatorPaintBaseCells?: CellRC[];
  creatorOutsideDiagonal?: boolean;
  creatorEditPath?: CreatorBoardPoint[];
  creatorEditPathSnapped?: boolean;
  onCreatorEditPathPoint?: (index: number, cell: CreatorBoardPoint) => void;
  onCreatorCells?: (cells: CellRC[]) => void;
  onCreatorEdge?: (a: CellRC, b: CellRC) => void;
  onCreatorCorner?: (corner: CreatorBoardPoint) => void;
  onCreatorPoint?: (point: CreatorBoardPoint) => void;
  onCreatorFreePath?: (points: CreatorBoardPoint[]) => void;
  onCreatorOutsideRay?: (cells: CellRC[]) => void;
}

export function BoardInteractionLayer(props: BoardInteractionLayerProps) {
  const { svg, rows, cols, progress, interactive = true } = props;
  const overlayRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const dragTransformRef = useRef<DOMMatrix | null>(null);
  const tapRef = useRef<TapState | null>(null);
  const creatorPickRef = useRef<{ x: number; y: number; time: number; ids: string[]; index: number } | null>(null);
  const selectionPreviewRafRef = useRef<number | null>(null);
  const pendingSelectionPreviewRef = useRef<CellRC[] | null>(null);
  const longPressRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [viewBox, setViewBox] = useState<ViewBox>(() => parseViewBox(svg));
  const [preview, setPreview] = useState<{ segments: BoardLineSegment[]; kind: BoardLineKind; action: "draw" | "erase" } | null>(null);
  const linePreviewRef = useRef<SVGGElement | null>(null);
  const freeLinePreviewRef = useRef<SVGGElement | null>(null);
  const selectableLines = useMemo(() => {
    const entries: SelectableProgressLine[] = [];
    if (props.lineDeleteMode) progressLines({ lines: progress.lines }, (entry) => entries.push(entry));
    return entries;
  }, [props.lineDeleteMode, progress.lines]);

  function clearFreeLinePreview() { freeLinePreviewRef.current?.replaceChildren(); }
  function appendFreeSegment(drag: DragState, a: CellRC, b: CellRC) {
    if (a.r === b.r && a.c === b.c) return;
    drag.segments.push({ a, b });
    drag.last = b;
    drag.moved = true;
    const group = freeLinePreviewRef.current;
    if (!group) return;
    const node = group.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "line");
    node.setAttribute("x1", String(a.c * SUDOKUPAD_CELL_SIZE)); node.setAttribute("y1", String(a.r * SUDOKUPAD_CELL_SIZE));
    node.setAttribute("x2", String(b.c * SUDOKUPAD_CELL_SIZE)); node.setAttribute("y2", String(b.r * SUDOKUPAD_CELL_SIZE));
    node.setAttribute("stroke", drag.freeLineColor ?? "#000"); node.setAttribute("stroke-width", "4.544"); node.setAttribute("stroke-linecap", "round");
    group.appendChild(node);
  }
  function extendFreeLine(drag: DragState, event: React.PointerEvent<SVGSVGElement>) {
    for (const point of [...(event.nativeEvent?.getCoalescedEvents?.() ?? []), event]) {
      const p = pointerGridPoint(point.clientX, point.clientY);
      if (!p) continue;
      const next = { r: Math.max(0, Math.min(rows, p.gy)), c: Math.max(0, Math.min(cols, p.gx)) };
      if (drag.shapeGridKind && drag.shapeGridLast) {
        const start = pointerGridPoint(drag.lastClientX, drag.lastClientY) ?? p;
        const kind = drag.shapeGridKind, offset = kind === "center" ? .5 : 0;
        const hops = fractionalLineHops(drag.shapeGridLast, start, p, kind, drag.lineGridSize ?? 1, rows, cols);
        for (const hop of hops) {
          appendFreeSegment(drag, drag.last, { r: hop.r + offset, c: hop.c + offset });
          drag.shapeGridLast = hop;
        }
      } else appendFreeSegment(drag, drag.last, next);
      drag.lastClientX = point.clientX; drag.lastClientY = point.clientY;
    }
  }

  function clearShapeHold(drag: DragState | null) {
    if (drag?.shapeTimer !== undefined) { clearTimeout(drag.shapeTimer); drag.shapeTimer = undefined; }
  }

  function snapHeldShape(drag: DragState) {
    if (dragRef.current !== drag || !drag.shapeRaw || !drag.moved || drag.shapeLocked || drag.lineAction === "erase") return;
    const shape = recognizeSolverLineShape(drag.shapeRaw);
    if (!shape || (drag.lineKind && drag.path.length !== drag.segments.length + 1)) return;
    const current = props.getCurrentProgress?.() ?? props.progress;
    // Keep straight lattice-aligned lines in the normal segment format, so
    // double-line and draw-to-erase still work exactly as before.
    if (shape.kind === "line" && drag.lineKind) {
      const kind = drag.lineKind, size = drag.lineGridSize ?? 1;
      const a = drag.path[0], end = drag.last;
      const [startPoint, endPoint] = shape.points;
      // Use the fitted direction for lattice strokes too. Project onto the
      // starting node's row/column, rather than preserving an accidental step.
      const b = startPoint.r === endPoint.r ? { r: a.r, c: end.c }
        : startPoint.c === endPoint.c ? { r: end.r, c: a.c } : end;
      const dr = Math.round((b.r - a.r) * size), dc = Math.round((b.c - a.c) * size);
      const steps = Math.max(Math.abs(dr), Math.abs(dc));
      if (steps && (!dr || !dc || Math.abs(dr) === Math.abs(dc))) {
        const path = Array.from({ length: steps + 1 }, (_, i) => ({ r: Math.round((a.r + Math.sign(dr) * i / size) * 48) / 48, c: Math.round((a.c + Math.sign(dc) * i / size) * 48) / 48 }));
        const segments = path.slice(1).map((p, i) => ({ a: path[i], b: p }));
        if (!segments.every(segment => solverSegmentCanDrawAll(segment, kind, current, lineColorIndex(current)))) return;
        drag.path = path; drag.segments = segments; drag.last = path[path.length - 1]; drag.lineAction = "draw"; drag.shapeLocked = "line";
        updateSolverLinePreview(drag);
        return;
      }
      if (!steps) return;
      // Non-45-degree straight lines have no adjacent-node representation.
      // Use exact geometry, retaining the lattice endpoint for continuation.
      const offset = kind === "center" ? .5 : 0;
      shape.points = [a, b].map(p => ({ r: p.r + offset, c: p.c + offset }));
      drag.shapeGridKind = kind; drag.shapeGridLast = b;
    }
    // Curves and rotated rectangles require geometric strokes. Avoid snapping
    // an existing double lane into a single geometric line.
    if (drag.lineKind && current.lineDoubleMode && drag.segments.some(segment => solverSegmentHasInk(segment, drag.lineKind!, lineColorIndex(current)))) return;
    if (shape.points.some(p => p.r < -1e-6 || p.c < -1e-6 || p.r > rows + 1e-6 || p.c > cols + 1e-6)) return;
    drag.shapeLocked = shape.kind === "line" ? "line" : "closed";
    drag.freeLineColor = drag.freeLineColor ?? current.linePaletteColor;
    drag.lineKind = undefined; drag.segments = []; drag.last = shape.points[0];
    clearSolverLinePreview(); clearFreeLinePreview();
    for (let i = 1; i < shape.points.length; i++) appendFreeSegment(drag, shape.points[i - 1], shape.points[i]);
  }

  /** Observe movement without putting timers, React, or saving on the paint path. */
  function trackShapeGesture(drag: DragState, event: React.PointerEvent<SVGSVGElement>): boolean {
    if (!drag.shapeRaw) return true; // Creator and legacy test fixtures.
    if (drag.shapeLocked === "closed") return false;
    if (drag.lineAction === "erase") { clearShapeHold(drag); return true; }
    let restartHold = false;
    for (const sample of [...(event.nativeEvent?.getCoalescedEvents?.() ?? []), event]) {
      const p = pointerGridPoint(sample.clientX, sample.clientY);
      if (!p) continue;
      const next = { r: Math.max(0, Math.min(rows, p.gy)), c: Math.max(0, Math.min(cols, p.gx)) };
      const distance = (a: CellRC, b: CellRC) => Math.hypot(a.r - b.r, a.c - b.c);
      if (drag.shapeLocked) {
        // Ignore stationary release/jitter after snapping; a deliberate move
        // continues from the perfect line's endpoint, not the raw endpoint.
        if (drag.shapeAnchor && distance(next, drag.shapeAnchor) <= .035) continue;
        drag.shapeAnchor = undefined;
        return true;
      }
      const last = drag.shapeRaw[drag.shapeRaw.length - 1];
      if (distance(next, last) > .005) drag.shapeRaw.push(next);
      if (distance(next, drag.shapeRaw[0]) > .035) drag.tapMoved = true;
      if (drag.tapMoved && (!drag.shapeAnchor || distance(next, drag.shapeAnchor) > .035)) {
        drag.shapeAnchor = next;
        restartHold = true;
      }
    }
    if (restartHold) {
      clearShapeHold(drag);
      drag.shapeTimer = setTimeout(() => { drag.shapeTimer = undefined; snapHeldShape(drag); }, 750);
    }
    return drag.shapeLocked ? !drag.shapeAnchor : Boolean(drag.tapMoved);
  }

  function commitLineTap(drag: DragState) {
    const p = pointerGridPoint(drag.startClientX, drag.startClientY);
    const target = p && solverTapTarget(p, rows, cols);
    if (!target) return;
    if ("cell" in target) props.onLineTapCell(target.cell);
    else props.onLineTapEdge(target.a, target.b, target.point);
  }
  const lineColorIndexRef = useRef<{ lines: PuzzleProgress["lines"]; index: LineColorIndex } | null>(null);
  const linePreviewActiveRef = useRef(false);

  function lineColorIndex(current: PuzzleProgress): LineColorIndex {
    const cached = lineColorIndexRef.current;
    if (cached?.lines === current.lines) return cached.index;
    const index = indexSolverLineColors(current.lines);
    lineColorIndexRef.current = { lines: current.lines, index };
    return index;
  }

  function clearSolverLinePreview() {
    if (!linePreviewActiveRef.current) return;
    linePreviewRef.current?.replaceChildren();
    svg?.classList.remove("sphenpad-line-preview-active");
    linePreviewActiveRef.current = false;
  }

  function updateSolverLinePreview(drag: DragState) {
    const group = linePreviewRef.current;
    if (!group || !svg || !drag.lineKind || !drag.lineAction || !drag.segments.length) {
      clearSolverLinePreview();
      return;
    }
    const current = props.getCurrentProgress?.() ?? props.progress;
    paintSolverLinePreview(group, solverLinePreviewLines(current, drag.segments, drag.lineKind, drag.lineAction, lineColorIndex(current)));
    // Paint the replacement and hide the saved paths in the same task; no
    // React render, passive effect, timer or save is on the gesture's hot path.
    if (!svg.classList.contains("sphenpad-line-preview-active")) svg.classList.add("sphenpad-line-preview-active");
    linePreviewActiveRef.current = true;
  }

  // If a real line edit/palette change arrives during a gesture, refresh from
  // the latest committed progress. Timer-only renders never rebuild the preview.
  useLayoutEffect(() => {
    const drag = dragRef.current;
    if (drag?.lineKind) updateSolverLinePreview(drag);
  }, [svg, progress.lines, progress.linePaletteColor, progress.lineDoubleMode]);
  useLayoutEffect(() => () => {
    svg?.classList.remove("sphenpad-line-preview-active");
  }, [svg]);
  const [selectionPreview, setSelectionPreview] = useState<CellRC[] | null>(null);
  const [creatorPointPreview, setCreatorPointPreview] = useState<CreatorBoardPoint[] | null>(null);
  const [creatorEditPathPreview, setCreatorEditPathPreview] = useState<CellRC[] | null>(null);
  const selectionStrokeWidth = SELECTION_STROKE_WIDTHS[props.selectionOutlineThickness];
  const [selectionOutlineOffset, setSelectionOutlineOffset] = useState((GRID_STROKE_WIDTH_PX / 2 + selectionStrokeWidth / 2) / SUDOKUPAD_CELL_SIZE);

  useEffect(() => {
    if (!svg) return;
    const update = () => setViewBox(parseViewBox(svg));
    update();
    const observer = new MutationObserver(update);
    observer.observe(svg, { attributes: true, attributeFilter: ["viewBox"] });
    return () => observer.disconnect();
  }, [svg]);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const update = () => {
      const ctm = overlay.getScreenCTM();
      const scale = ctm ? Math.max(0.0001, Math.hypot(ctm.a, ctm.b)) : 1;
      // Grid strokes are 1 CSS px and centered on the geometric cell edge.
      // Put the selection's OUTER edge on the grid stroke's inner edge, so the
      // selection is entirely inside the cell and never paints over the border.
      const insetSvg = (GRID_STROKE_WIDTH_PX / 2 + selectionStrokeWidth / 2) / scale;
      setSelectionOutlineOffset(insetSvg / SUDOKUPAD_CELL_SIZE);
    };
    const ro = new ResizeObserver(update);
    ro.observe(overlay);
    update();
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, [viewBox.width, viewBox.height, selectionStrokeWidth]);

  useEffect(() => () => {
    if (longPressRef.current) clearInterval(longPressRef.current);
    clearShapeHold(dragRef.current);
    if (selectionPreviewRafRef.current !== null) window.cancelAnimationFrame(selectionPreviewRafRef.current);
  }, []);

  function publishSelection(selection: CellRC[]) {
    props.onSelection(selection);
  }

  function previewSelection(selection: CellRC[], immediate = false) {
    pendingSelectionPreviewRef.current = selection;
    if (immediate) {
      if (selectionPreviewRafRef.current !== null) window.cancelAnimationFrame(selectionPreviewRafRef.current);
      selectionPreviewRafRef.current = null;
      pendingSelectionPreviewRef.current = null;
      setSelectionPreview(selection);
      return;
    }
    if (selectionPreviewRafRef.current !== null) return;
    selectionPreviewRafRef.current = window.requestAnimationFrame(() => {
      selectionPreviewRafRef.current = null;
      const pending = pendingSelectionPreviewRef.current;
      pendingSelectionPreviewRef.current = null;
      if (pending) setSelectionPreview(pending);
    });
  }

  function captureDragTransform() {
    const ctm = overlayRef.current?.getScreenCTM();
    if (!ctm) { dragTransformRef.current = null; return; }
    try { dragTransformRef.current = ctm.inverse(); }
    catch { dragTransformRef.current = null; }
  }

  const inCellBounds = (r: number, c: number) => r >= 0 && c >= 0 && r < rows && c < cols;
  const inCornerBounds = (r: number, c: number) => r >= 0 && c >= 0 && r <= rows && c <= cols;

  function clearLongPress() {
    if (!longPressRef.current) return;
    clearInterval(longPressRef.current);
    longPressRef.current = null;
  }

  function startLongPress(drag: DragState, rc: CellRC) {
    clearLongPress();
    longPressRef.current = setInterval(() => {
      if (dragRef.current !== drag || drag.moved) { clearLongPress(); return; }
      drag.longPressTriggered = true;
      tapRef.current = null;
      // The single-cell preview otherwise masks the new matching selection
      // until pointer-up. Reveal progress.selection on every hold cycle.
      if (selectionPreviewRafRef.current !== null) window.cancelAnimationFrame(selectionPreviewRafRef.current);
      selectionPreviewRafRef.current = null;
      pendingSelectionPreviewRef.current = null;
      setSelectionPreview(null);
      props.onDoubleCell(rc, drag.longPressCycleIndex ?? 0);
      drag.longPressCycleIndex = (drag.longPressCycleIndex ?? 0) + 1;
    }, LONG_PRESS_DELAY_MS);
  }

  function clientToSvg(clientX: number, clientY: number): { x: number; y: number } | null {
    const overlay = overlayRef.current;
    if (!overlay) return null;

    // Let the browser invert the SVG's real screen transform. This correctly
    // accounts for preserveAspectRatio letterboxing, creator zoom/pan, CSS
    // transforms, and any viewBox padding around outside clues.
    const inverse = dragTransformRef.current;
    if (inverse) {
      try {
        const point = new DOMPoint(clientX, clientY).matrixTransform(inverse);
        return { x: point.x, y: point.y };
      } catch { /* fall through to a fresh transform */ }
    }
    const ctm = overlay.getScreenCTM();
    if (ctm) {
      try {
        const point = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
        return { x: point.x, y: point.y };
      } catch { /* fall through to the legacy mapping */ }
    }

    const rect = overlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const local = mapForcedPortraitPoint(
      readForcedPortraitDirection(),
      rect.width,
      rect.height,
      clientX - rect.left,
      clientY - rect.top,
    );
    return {
      x: viewBox.x + (local.x / rect.width) * viewBox.width,
      y: viewBox.y + (local.y / rect.height) * viewBox.height,
    };
  }

  function gridPoint(clientX: number, clientY: number): GridPoint | null {
    const point = clientToSvg(clientX, clientY);
    if (!point) return null;
    const colFloat = point.x / SUDOKUPAD_CELL_SIZE;
    const rowFloat = point.y / SUDOKUPAD_CELL_SIZE;
    const col = Math.floor(colFloat);
    const row = Math.floor(rowFloat);
    return { row, col, fr: rowFloat - row, fc: colFloat - col };
  }

  function cellAt(clientX: number, clientY: number): CellRC | null {
    const p = gridPoint(clientX, clientY);
    return p && inCellBounds(p.row, p.col) ? { r: p.row, c: p.col } : null;
  }

  function nearestCenter(clientX: number, clientY: number): CellRC | null {
    const p = clientToSvg(clientX, clientY);
    if (!p) return null;
    const c = Math.round(p.x / SUDOKUPAD_CELL_SIZE - 0.5);
    const r = Math.round(p.y / SUDOKUPAD_CELL_SIZE - 0.5);
    return inCellBounds(r, c) ? { r, c } : null;
  }



  function pickEdge(clientX: number, clientY: number, threshold = 0.47): { a: CellRC; b: CellRC } | null {
    const p = gridPoint(clientX, clientY);
    if (!p) return null;
    let best: { a: CellRC; b: CellRC } | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    const gx = p.col + p.fc;
    const gy = p.row + p.fr;
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols - 1; c += 1) {
      const distance = Math.hypot(gx - (c + 1), gy - (r + 0.5));
      if (distance < bestDistance) { bestDistance = distance; best = { a: { r, c }, b: { r, c: c + 1 } }; }
    }
    for (let r = 0; r < rows - 1; r += 1) for (let c = 0; c < cols; c += 1) {
      const distance = Math.hypot(gx - (c + 0.5), gy - (r + 1));
      if (distance < bestDistance) { bestDistance = distance; best = { a: { r, c }, b: { r: r + 1, c } }; }
    }
    return bestDistance <= threshold ? best : null;
  }

  function resolveLineKind(p: GridPoint): BoardLineKind {
    const progress = props.getCurrentProgress?.() ?? props.progress;
    if (progress.linePaletteKind === "edge") return "edge";
    if (progress.linePaletteKind === "center") return "center";
    const dCenter = Math.hypot(p.fc - 0.5, p.fr - 0.5);
    const dEdge = Math.min(
      Math.hypot(p.fc - 0.5, p.fr), Math.hypot(p.fc - 0.5, 1 - p.fr),
      Math.hypot(p.fc, p.fr - 0.5), Math.hypot(1 - p.fc, p.fr - 0.5),
    );
    const dCorner = Math.min(
      Math.hypot(p.fc, p.fr), Math.hypot(1 - p.fc, p.fr),
      Math.hypot(p.fc, 1 - p.fr), Math.hypot(1 - p.fc, 1 - p.fr),
    );
    if (dCenter <= 0.27) return "center";
    if (dEdge <= 0.19 || dCorner <= 0.14) return "edge";
    return dCenter <= dEdge ? "center" : "edge";
  }

  function segmentAction(segment: BoardLineSegment, kind: BoardLineKind): "draw" | "erase" {
    const progress = props.getCurrentProgress?.() ?? props.progress;
    return solverSegmentAction(segment, kind, progress, lineColorIndex(progress));
  }

  function pointerGridPoint(clientX: number, clientY: number): { gx: number; gy: number } | null {
    const point = clientToSvg(clientX, clientY);
    if (!point) return null;
    return { gx: point.x / SUDOKUPAD_CELL_SIZE, gy: point.y / SUDOKUPAD_CELL_SIZE };
  }

  function creatorGridResolution(): number { return Math.max(1, Math.min(10, Math.round(props.creatorGridResolution ?? 1))); }

  function creatorSnappedPoint(clientX: number, clientY: number): CreatorBoardPoint | null {
    const point = pointerGridPoint(clientX, clientY);
    if (!point) return null;
    const resolution = creatorGridResolution();
    const mode = props.creatorSnapMode ?? "centers";
    const corner = (value: number) => Math.round(value * resolution) / resolution;
    const center = (value: number) => (Math.round(value * resolution - 0.5) + 0.5) / resolution;
    let c: number, r: number;
    if (mode === "corners") { c = corner(point.gx); r = corner(point.gy); }
    else if (mode === "edges") {
      const vertical = { c: corner(point.gx), r: center(point.gy) };
      const horizontal = { c: center(point.gx), r: corner(point.gy) };
      const dv = Math.hypot(point.gx - vertical.c, point.gy - vertical.r);
      const dh = Math.hypot(point.gx - horizontal.c, point.gy - horizontal.r);
      ({ c, r } = dv <= dh ? vertical : horizontal);
    } else { c = center(point.gx); r = center(point.gy); }
    if (mode === "centers") {
      const half = 0.5 / resolution;
      c = Math.max(half, Math.min(cols - half, c));
      r = Math.max(half, Math.min(rows - half, r));
    } else { c = Math.max(0, Math.min(cols, c)); r = Math.max(0, Math.min(rows, r)); }
    return { r, c };
  }

  // Sweep the pointer path through fractional cell-center nodes just as the
  // solver's line tool sweeps across ordinary cell centers. In particular,
  // a fast touch move cannot skip intermediate nodes at resolution > 1.
  function creatorFreeLineHops(fromX: number, fromY: number, toX: number, toY: number): CreatorBoardPoint[] {
    const a = pointerGridPoint(fromX, fromY), b = pointerGridPoint(toX, toY);
    if (!a || !b) return [];
    const resolution = creatorGridResolution();
    const steps = Math.max(1, Math.min(1600, Math.ceil(Math.hypot(b.gx - a.gx, b.gy - a.gy) * 32 * resolution)));
    const hops: CreatorBoardPoint[] = [];
    const snap = (v: number) => (Math.round(v * resolution - 0.5) + 0.5) / resolution;
    for (let i = 1; i <= steps; i++) {
      const gx = a.gx + (b.gx - a.gx) * i / steps, gy = a.gy + (b.gy - a.gy) * i / steps;
      const c = snap(gx), r = snap(gy);
      if (r <= 0 || c <= 0 || r >= rows || c >= cols) continue;
      // Match the solver's generous node hot zone, scaled to the subgrid.
      if (Math.hypot(gx - c, gy - r) > LINE_NODE_RADIUS / resolution) continue;
      const previous = hops.at(-1);
      if (!previous || previous.r !== r || previous.c !== c) hops.push({ r, c });
    }
    return hops;
  }

  function extendCreatorFreeLine(drag: DragState, clientX: number, clientY: number) {
    const points = drag.creatorFreePoints ?? [];
    let changed = false;
    for (const hop of creatorFreeLineHops(drag.lastClientX, drag.lastClientY, clientX, clientY)) {
      const last = points.at(-1);
      if (!last || (last.r === hop.r && last.c === hop.c)) continue;
      if (Math.abs(last.r - hop.r) > 1.001 / creatorGridResolution() || Math.abs(last.c - hop.c) > 1.001 / creatorGridResolution()) continue;
      const before = points.at(-2);
      if (before && before.r === hop.r && before.c === hop.c) points.pop();
      else points.push(hop);
      changed = true;
      drag.moved = true;
    }
    drag.lastClientX = clientX; drag.lastClientY = clientY;
    drag.creatorFreePoints = points;
    if (changed) setCreatorPointPreview([...points]);
  }

  function creatorOutsideStartAt(clientX: number, clientY: number): CreatorOutsideStart | null {
    const point = pointerGridPoint(clientX, clientY);
    if (!point) return null;
    const candidates: Array<{ side: CreatorOutsideSide; distance: number }> = [
      { side: "top", distance: Math.abs(point.gy) }, { side: "right", distance: Math.abs(point.gx - cols) },
      { side: "bottom", distance: Math.abs(point.gy - rows) }, { side: "left", distance: Math.abs(point.gx) },
    ];
    candidates.sort((a, b) => a.distance - b.distance);
    if (candidates[0].distance > 1.05) return null;
    const side = candidates[0].side;
    if (side === "top" || side === "bottom") {
      const c = Math.max(0, Math.min(cols - 1, Math.floor(point.gx)));
      return { side, start: { r: side === "top" ? 0 : rows - 1, c } };
    }
    const r = Math.max(0, Math.min(rows - 1, Math.floor(point.gy)));
    return { side, start: { r, c: side === "left" ? 0 : cols - 1 } };
  }

  function creatorOutsideRay(start: CreatorOutsideStart, clientX: number, clientY: number): CellRC[] {
    const point = pointerGridPoint(clientX, clientY);
    let dr = start.side === "top" ? 1 : start.side === "bottom" ? -1 : 0;
    let dc = start.side === "left" ? 1 : start.side === "right" ? -1 : 0;
    if (props.creatorOutsideDiagonal) {
      if (start.side === "top" || start.side === "bottom") {
        const delta = point ? point.gx - (start.start.c + 0.5) : 0;
        dc = Math.abs(delta) >= 0.18 ? Math.sign(delta) : start.start.c + 0.5 < cols / 2 ? 1 : -1;
      } else {
        const delta = point ? point.gy - (start.start.r + 0.5) : 0;
        dr = Math.abs(delta) >= 0.18 ? Math.sign(delta) : start.start.r + 0.5 < rows / 2 ? 1 : -1;
      }
    }
    const cells: CellRC[] = [];
    for (let r = start.start.r, c = start.start.c; inCellBounds(r, c); r += dr, c += dc) cells.push({ r, c });
    return cells;
  }

  function creatorPathHandleIndex(clientX: number, clientY: number): number {
    if (!props.creatorEditPath?.length) return -1;
    const point = pointerGridPoint(clientX, clientY);
    if (!point) return -1;
    let best = -1, distance = 0.34;
    props.creatorEditPath.forEach((cell, index) => {
      const offset = props.creatorEditPathSnapped ? 0 : 0.5;
      const next = Math.hypot(point.gx - (cell.c + offset), point.gy - (cell.r + offset));
      if (next <= distance) { distance = next; best = index; }
    });
    return best;
  }

  function creatorCornerAt(clientX: number, clientY: number): CreatorBoardPoint | null {
    const point = pointerGridPoint(clientX, clientY);
    if (!point) return null;
    const c = Math.round(point.gx), r = Math.round(point.gy);
    if (r <= 0 || c <= 0 || r >= rows || c >= cols) return null;
    return Math.hypot(point.gx - c, point.gy - r) <= 0.48 ? { r, c } : null;
  }

  function centerLineHopsFromPointer(
    last: CellRC,
    fromClientX: number,
    fromClientY: number,
    toClientX: number,
    toClientY: number,
    opts?: { hotZoneRadius?: number; samplesPerCell?: number; maxHops?: number },
  ): CellRC[] {
    const start = pointerGridPoint(fromClientX, fromClientY) ?? pointerGridPoint(toClientX, toClientY);
    const end = pointerGridPoint(toClientX, toClientY);
    if (!start || !end) return [];
    const hotZoneRadius = Math.max(0.2, Math.min(LINE_NODE_RADIUS, opts?.hotZoneRadius ?? LINE_NODE_RADIUS));
    const samplesPerCell = Math.max(8, Math.min(40, opts?.samplesPerCell ?? 24));
    const maxHops = Math.max(1, Math.min(20, opts?.maxHops ?? 12));
    const dx = end.gx - start.gx;
    const dy = end.gy - start.gy;
    const samples = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * samplesPerCell));
    const hops: CellRC[] = [];
    let cur = { ...last };
    for (let i = 1; i <= samples && hops.length < maxHops; i += 1) {
      const t = i / samples;
      const px = start.gx + dx * t;
      const py = start.gy + dy * t;
      let best: CellRC | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (!dr && !dc) continue;
          const nr = cur.r + dr;
          const nc = cur.c + dc;
          if (!inCellBounds(nr, nc)) continue;
          const dist = Math.hypot(px - (nc + 0.5), py - (nr + 0.5));
          if (dist <= hotZoneRadius && dist < bestDist) { bestDist = dist; best = { r: nr, c: nc }; }
        }
      }
      if (!best || (best.r === cur.r && best.c === cur.c)) continue;
      hops.push(best);
      cur = best;
    }
    return hops;
  }

  function edgeLineHopsFromPointer(
    last: CellRC,
    fromClientX: number,
    fromClientY: number,
    toClientX: number,
    toClientY: number,
    opts?: { samplesPerCell?: number; maxHops?: number },
  ): CellRC[] {
    const start = pointerGridPoint(fromClientX, fromClientY) ?? pointerGridPoint(toClientX, toClientY);
    const end = pointerGridPoint(toClientX, toClientY);
    if (!start || !end) return [];
    const samplesPerCell = Math.max(8, Math.min(40, opts?.samplesPerCell ?? 24));
    const maxHops = Math.max(1, Math.min(20, opts?.maxHops ?? 12));
    const dx = end.gx - start.gx;
    const dy = end.gy - start.gy;
    const samples = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * samplesPerCell));
    const hops: CellRC[] = [];
    let cur = { ...last };
    for (let i = 1; i <= samples && hops.length < maxHops; i += 1) {
      const t = i / samples;
      const px = start.gx + dx * t;
      const py = start.gy + dy * t;
      let best: CellRC | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      const candidates = [
        { r: cur.r - 1, c: cur.c }, { r: cur.r + 1, c: cur.c },
        { r: cur.r, c: cur.c - 1 }, { r: cur.r, c: cur.c + 1 },
        { r: cur.r - 1, c: cur.c - 1 }, { r: cur.r - 1, c: cur.c + 1 },
        { r: cur.r + 1, c: cur.c - 1 }, { r: cur.r + 1, c: cur.c + 1 },
      ];
      for (const candidate of candidates) {
        if (!inCornerBounds(candidate.r, candidate.c)) continue;
        const dist = Math.hypot(px - candidate.c, py - candidate.r);
        if (dist <= LINE_NODE_RADIUS && dist < bestDist) { bestDist = dist; best = candidate; }
      }
      if (!best || (best.r === cur.r && best.c === cur.c)) continue;
      hops.push(best);
      cur = best;
    }
    return hops;
  }

  function nearestCornerNodeCircle(clientX: number, clientY: number): CellRC | null {
    const point = pointerGridPoint(clientX, clientY);
    if (!point) return null;
    const c = Math.round(point.gx);
    const r = Math.round(point.gy);
    if (!inCornerBounds(r, c) || Math.hypot(point.gx - c, point.gy - r) > LINE_NODE_RADIUS) return null;
    return { r, c };
  }

  function nearestCornerNodeLoose(clientX: number, clientY: number): CellRC | null {
    const point = pointerGridPoint(clientX, clientY);
    if (!point) return null;
    return { r: Math.max(0, Math.min(rows, Math.round(point.gy))), c: Math.max(0, Math.min(cols, Math.round(point.gx))) };
  }

  function renderedCellPx(): number {
    const ctm = overlayRef.current?.getScreenCTM();
    return ctm ? SUDOKUPAD_CELL_SIZE * Math.max(0.0001, Math.hypot(ctm.a, ctm.b)) : 64;
  }

  function taggedCreatorObjectId(element: Element | null): string | null {
    if (!svg || !element) return null;
    let current: Element | null = element;
    while (current && current !== svg) {
      const objectId = current.getAttribute("data-sphenpad-object-id") ?? current.getAttribute("data-sphenpad-constraint");
      if (objectId) return objectId;
      current = current.parentElement;
    }
    return null;
  }

  function screenDistanceToRect(rect: DOMRect, x: number, y: number): number {
    const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    return Math.hypot(dx, dy);
  }

  function screenDistanceToGeometry(element: SVGGraphicsElement, x: number, y: number): number {
    if (typeof SVGGeometryElement !== "undefined" && element instanceof SVGGeometryElement && typeof element.getTotalLength === "function") {
      try {
        const ctm = element.getScreenCTM();
        if (ctm) {
          const local = new DOMPoint(x, y).matrixTransform(ctm.inverse());
          if (element.isPointInFill(local) || element.isPointInStroke(local)) return 0;
        }
        const length = element.getTotalLength();
        if (ctm && Number.isFinite(length) && length > 0) {
          const steps = Math.max(8, Math.min(80, Math.ceil(length / 12)));
          let best = Number.POSITIVE_INFINITY;
          let previous: DOMPoint | null = null;
          for (let index = 0; index <= steps; index += 1) {
            const source = element.getPointAtLength(length * index / steps);
            const point = new DOMPoint(source.x, source.y).matrixTransform(ctm);
            if (previous) {
              const vx = point.x - previous.x, vy = point.y - previous.y;
              const wx = x - previous.x, wy = y - previous.y;
              const denom = vx * vx + vy * vy;
              const t = denom > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / denom)) : 0;
              best = Math.min(best, Math.hypot(x - (previous.x + t * vx), y - (previous.y + t * vy)));
            } else best = Math.min(best, Math.hypot(x - point.x, y - point.y));
            previous = point;
          }
          return best;
        }
      } catch { /* fall through to the rendered bounds */ }
    }
    return screenDistanceToRect(element.getBoundingClientRect(), x, y);
  }

  function creatorObjectCandidates(clientX: number, clientY: number): string[] {
    if (!svg || !props.onCreatorObjectPointerDown) return [];
    const ids: string[] = [];
    const add = (id: string | null) => { if (id && !ids.includes(id)) ids.push(id); };
    for (const element of document.elementsFromPoint(clientX, clientY)) {
      const id = taggedCreatorObjectId(element);
      if (id && svg.contains(element)) add(id);
    }
    const tagged = Array.from(svg.querySelectorAll<SVGGraphicsElement>("[data-sphenpad-object-id], [data-sphenpad-constraint]"));
    const nearby: Array<{ id: string; distance: number }> = [];
    tagged.forEach((owner) => {
      const id = owner.getAttribute("data-sphenpad-object-id") ?? owner.getAttribute("data-sphenpad-constraint");
      if (!id) return;
      const geometries = typeof SVGGeometryElement !== "undefined" && owner instanceof SVGGeometryElement
        ? [owner]
        : Array.from(owner.querySelectorAll<SVGGraphicsElement>("path,rect,circle,ellipse,line,polyline,polygon,text")).filter((element) => !element.closest("defs"));
      let best = Number.POSITIVE_INFINITY;
      for (const geometry of geometries) best = Math.min(best, screenDistanceToGeometry(geometry, clientX, clientY));
      if (best <= 11) nearby.push({ id, distance: best });
    });
    nearby.sort((a, b) => a.distance - b.distance).forEach((item) => add(item.id));
    return ids;
  }

  function creatorObjectAt(clientX: number, clientY: number): string | null {
    const ids = creatorObjectCandidates(clientX, clientY);
    if (!ids.length) { creatorPickRef.current = null; return null; }
    const now = Date.now(), previous = creatorPickRef.current;
    const sameSpot = Boolean(previous && now - previous.time <= 900 && Math.hypot(clientX - previous.x, clientY - previous.y) <= 12);
    const sameCandidates = Boolean(previous && previous.ids.length === ids.length && previous.ids.every((id, index) => id === ids[index]));
    const index = sameSpot && sameCandidates ? ((previous!.index + 1) % ids.length) : 0;
    creatorPickRef.current = { x: clientX, y: clientY, time: now, ids, index };
    return ids[index];
  }

  function cancel(event?: React.PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (event && drag?.pointerId !== undefined && drag.pointerId !== event.pointerId) return;
    if (drag && props.getCurrentProgress) tapRef.current = null;
    clearLongPress();
    clearShapeHold(drag);
    if (drag?.freeLineColor !== undefined) clearFreeLinePreview();
    if (drag?.selectionSet && !drag.longPressTriggered) publishSelection([...drag.selectionSet].map(rcFromKey));
    dragRef.current = null;
    dragTransformRef.current = null;
    if (selectionPreviewRafRef.current !== null) window.cancelAnimationFrame(selectionPreviewRafRef.current);
    selectionPreviewRafRef.current = null;
    pendingSelectionPreviewRef.current = null;
    setSelectionPreview(null);
    setCreatorPointPreview(null);
    setCreatorEditPathPreview(null);
    setPreview(null);
    clearSolverLinePreview();
  }

  function onPointerDown(event: React.PointerEvent<SVGSVGElement>) {
    if (!interactive) return;
    if (props.getCurrentProgress && event.button !== 0) return;
    if (props.getCurrentProgress) event.preventDefault();
    // A new solver touch supersedes the previous board gesture. Its old
    // pointer-up/cancel must not finish or clear the new gesture.
    if (props.getCurrentProgress && dragRef.current) { cancel(); tapRef.current = null; }
    const progress = props.getCurrentProgress?.() ?? props.progress;
    clearLongPress();
    clearShapeHold(dragRef.current);
    captureDragTransform();
    if (event.button === 0 && props.creatorEditPath?.length && props.onCreatorEditPathPoint) {
      const pathPointIndex = creatorPathHandleIndex(event.clientX, event.clientY);
      if (pathPointIndex >= 0) {
        event.currentTarget.setPointerCapture(event.pointerId);
        const path = props.creatorEditPath.map((cell) => ({ ...cell }));
        dragRef.current = { last: path[pathPointIndex], path: [], segments: [], moved: false, creatorPathPointIndex: pathPointIndex, creatorEditPath: path, startClientX: event.clientX, startClientY: event.clientY, lastClientX: event.clientX, lastClientY: event.clientY };
        setCreatorEditPathPreview(path);
        event.preventDefault();
        return;
      }
    }
    if (props.onCreatorObjectPointerDown && event.button === 0) {
      const objectId = creatorObjectAt(event.clientX, event.clientY);
      if (objectId && props.onCreatorObjectPointerDown(objectId, { additive: event.shiftKey || event.ctrlKey || event.metaKey }) !== false) {
        event.preventDefault();
        dragTransformRef.current = null;
        return;
      }
      if (props.creatorObjectOnly) { dragTransformRef.current = null; return; }
    }
    const directMode = props.creatorDirectMode;
    if (directMode) {
      event.currentTarget.setPointerCapture(event.pointerId);
      const cell = cellAt(event.clientX, event.clientY);
      if (directMode === "outside") {
        const outsideStart = creatorOutsideStartAt(event.clientX, event.clientY);
        if (!outsideStart) { dragTransformRef.current = null; return; }
        const cells = creatorOutsideRay(outsideStart, event.clientX, event.clientY);
        dragRef.current = { last: outsideStart.start, path: cells, segments: [], moved: false, creatorDirectMode: directMode, creatorCells: cells, creatorOutsideStart: outsideStart, startClientX: event.clientX, startClientY: event.clientY, lastClientX: event.clientX, lastClientY: event.clientY };
        setSelectionPreview(cells);
        return;
      }
      if (directMode === "edge") {
        const edge = pickEdge(event.clientX, event.clientY, 0.56);
        if (!edge) { dragTransformRef.current = null; return; }
        dragRef.current = { last: edge.a, path: [edge.a, edge.b], segments: [], moved: false, creatorDirectMode: directMode, creatorCells: [edge.a, edge.b], startClientX: event.clientX, startClientY: event.clientY, lastClientX: event.clientX, lastClientY: event.clientY };
        return;
      }
      if (directMode === "corner") {
        const corner = creatorCornerAt(event.clientX, event.clientY);
        if (!corner) { dragTransformRef.current = null; return; }
        dragRef.current = { last: cell ?? { r: Math.max(0, corner.r - 1), c: Math.max(0, corner.c - 1) }, path: [], segments: [], moved: false, creatorDirectMode: directMode, creatorPoint: corner, startClientX: event.clientX, startClientY: event.clientY, lastClientX: event.clientX, lastClientY: event.clientY };
        setCreatorPointPreview([corner]);
        return;
      }
      if (directMode === "point" || directMode === "free-line") {
        const point = creatorSnappedPoint(event.clientX, event.clientY);
        if (!point) { dragTransformRef.current = null; return; }
        dragRef.current = { last: cell ?? { r: Math.max(0, Math.min(rows - 1, Math.floor(point.r))), c: Math.max(0, Math.min(cols - 1, Math.floor(point.c))) }, path: [], segments: [], moved: false, creatorDirectMode: directMode, creatorPoint: point, creatorFreePoints: [point], startClientX: event.clientX, startClientY: event.clientY, lastClientX: event.clientX, lastClientY: event.clientY };
        setCreatorPointPreview([point]);
        return;
      }
      if (!cell) { props.onNonCellPointerDown?.(); dragTransformRef.current = null; return; }
      const key = keyOf(cell);
      const editingPaint = directMode === "paint" && props.creatorPaintBaseCells !== undefined;
      const paintSet = new Set((editingPaint ? props.creatorPaintBaseCells ?? [] : []).map(keyOf));
      const selectionMode: DragState["selectionMode"] = editingPaint && paintSet.has(key) ? "remove" : "add";
      if (selectionMode === "remove") paintSet.delete(key); else paintSet.add(key);
      const cells = directMode === "paint" ? [...paintSet].map(rcFromKey) : [cell];
      dragRef.current = { last: cell, path: [cell], segments: [], moved: false, creatorDirectMode: directMode, creatorCells: cells, selectionSet: directMode === "paint" ? paintSet : undefined, selectionMode, startClientX: event.clientX, startClientY: event.clientY, lastClientX: event.clientX, lastClientY: event.clientY, visited: new Set([key]) };
      setSelectionPreview(cells);
      return;
    }
    if (progress.activeTool === "line" && props.lineDeleteMode) {
      const p = pointerGridPoint(event.clientX, event.clientY);
      let best: SelectableProgressLine | undefined;
      let distance = Math.max(.10, 7 / Math.max(1, renderedCellPx()));
      const candidates = progress.lines === props.progress.lines ? selectableLines : (() => {
        const entries: SelectableProgressLine[] = [];
        progressLines(progress, (entry) => entries.push(entry));
        return entries;
      })();
      if (p) for (const entry of candidates) {
        const [a, b] = entry.line.wayPoints ?? [];
        if (!a || !b) continue;
        const dx = b[1] - a[1], dy = b[0] - a[0];
        const t = Math.max(0, Math.min(1, ((p.gx - a[1]) * dx + (p.gy - a[0]) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(p.gx - a[1] - t * dx, p.gy - a[0] - t * dy);
        if (d <= distance) { distance = d; best = entry; }
      }
      props.onDeleteLine?.(best?.target ?? null);
      dragTransformRef.current = null;
      return;
    }
    const cell = cellAt(event.clientX, event.clientY);
    const linePoint = !cell && progress.activeTool === "line" && props.onFreeLine ? pointerGridPoint(event.clientX, event.clientY) : null;
    const onOuterLine = linePoint && linePoint.gx >= -.2 && linePoint.gx <= cols + .2 && linePoint.gy >= -.2 && linePoint.gy <= rows + .2;
    if (!cell && !onOuterLine) { props.onNonCellPointerDown?.(); return; }
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = gridPoint(event.clientX, event.clientY)!;
    if (props.creatorPathDrawing) {
      const start = nearestCenter(event.clientX, event.clientY);
      if (!start) return;
      dragRef.current = {
        last: start, path: [start], segments: [], moved: false, creatorPath: true,
        startClientX: event.clientX, startClientY: event.clientY, lastClientX: event.clientX, lastClientY: event.clientY, visited: new Set([keyOf(start)]),
      };
      setPreview({ segments: [], kind: "center", action: "draw" });
      return;
    }
    if (progress.activeTool === "line") {
      props.onLineGridTouch?.();
      const size = props.onFreeLine ? normalizeLineGridSize(progress.lineGridSize) : 1;
      const point = pointerGridPoint(event.clientX, event.clientY);
      if (size === "free" && point) {
        const start = { r: Math.max(0, Math.min(rows, point.gy)), c: Math.max(0, Math.min(cols, point.gx)) };
        dragRef.current = { pointerId: props.getCurrentProgress ? event.pointerId : undefined, last: start, path: [start], segments: [], moved: false, freeLineColor: progress.linePaletteColor, shapeRaw: [start], shapeAnchor: start,
          startClientX: event.clientX, startClientY: event.clientY, lastClientX: event.clientX, lastClientY: event.clientY };
        clearFreeLinePreview();
        return;
      }
      const resolution = typeof size === "number" ? size : 1;
      const scaled = point && resolution > 1 ? { ...p, fr: point.gy * resolution - Math.floor(point.gy * resolution), fc: point.gx * resolution - Math.floor(point.gx * resolution) } : p;
      const kind = resolveLineKind(scaled);
      const start = resolution > 1 && point ? fractionalLineNode(point, kind, resolution, rows, cols) : kind === "edge"
        ? nearestCornerNodeCircle(event.clientX, event.clientY) ?? nearestCornerNodeLoose(event.clientX, event.clientY)
        : nearestCenter(event.clientX, event.clientY);
      const initial = start ?? (point && props.onFreeLine ? fractionalLineNode(point, kind, resolution, rows, cols) : null);
      if (!initial) return;
      const raw = point ? { r: Math.max(0, Math.min(rows, point.gy)), c: Math.max(0, Math.min(cols, point.gx)) } : undefined;
      dragRef.current = {
        pointerId: props.getCurrentProgress ? event.pointerId : undefined,
        last: initial, path: [initial], segments: [], moved: false, lineKind: kind, lineGridSize: resolution,
        ...(props.onFreeLine && raw ? { shapeRaw: [raw], shapeAnchor: raw } : {}),
        startClientX: event.clientX, startClientY: event.clientY,
        lastClientX: event.clientX, lastClientY: event.clientY,
        visited: new Set([keyOf(initial)]),
      };
      clearSolverLinePreview();
      return;
    }

    if (!cell) return;
    const current = new Set(progress.selection.map(keyOf));
    const key = keyOf(cell);
    const selected = current.has(key);
    const next = progress.multiSelect ? new Set(current) : new Set<string>();
    const mode: DragState["selectionMode"] = progress.multiSelect ? (selected ? "remove" : "add") : "replace";
    if (mode === "remove") next.delete(key); else next.add(key);
    const drag: DragState = {
      pointerId: props.getCurrentProgress ? event.pointerId : undefined,
      last: cell, path: [cell], segments: [], moved: false,
      selectionSet: next, selectionMode: mode,
      startedSelected: selected, startedSelectionSize: current.size, startedCellKey: key,
      startClientX: event.clientX, startClientY: event.clientY,
      lastClientX: event.clientX, lastClientY: event.clientY,
      visited: new Set([key]), selectionDragActive: false,
    };
    dragRef.current = drag;
    const nextSelection = [...next].map(rcFromKey);
    previewSelection(nextSelection, true);
    publishSelection(nextSelection);
    startLongPress(drag, cell);
  }

  function onPointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!interactive || !drag || (drag.pointerId !== undefined && drag.pointerId !== event.pointerId)) return;
    if (drag.creatorPathPointIndex !== undefined && drag.creatorEditPath) {
      const cell = props.creatorEditPathSnapped ? creatorSnappedPoint(event.clientX, event.clientY) : nearestCenter(event.clientX, event.clientY);
      if (!cell) return;
      const path = drag.creatorEditPath;
      path[drag.creatorPathPointIndex] = cell; drag.last = cell; drag.moved = true;
      setCreatorEditPathPreview(path.map((entry) => ({ ...entry })));
      return;
    }
    if (drag.creatorDirectMode) {
      const mode = drag.creatorDirectMode;
      if (mode === "outside") {
        if (!drag.creatorOutsideStart) return;
        drag.creatorCells = creatorOutsideRay(drag.creatorOutsideStart, event.clientX, event.clientY); drag.moved = true;
        drag.lastClientX = event.clientX; drag.lastClientY = event.clientY; setSelectionPreview([...drag.creatorCells]);
        return;
      }
      if (mode === "paint") {
        const hops = centerLineHopsFromPointer(drag.last, drag.lastClientX, drag.lastClientY, event.clientX, event.clientY, { hotZoneRadius: LINE_NODE_RADIUS, samplesPerCell: 24, maxHops: 20 });
        drag.lastClientX = event.clientX; drag.lastClientY = event.clientY;
        const paintSet = drag.selectionSet ?? new Set((drag.creatorCells ?? []).map(keyOf));
        const visited = drag.visited ?? new Set<string>();
        for (const hop of hops) {
          drag.last = hop; const key = keyOf(hop); if (visited.has(key)) continue; visited.add(key);
          if (drag.selectionMode === "remove") paintSet.delete(key); else paintSet.add(key); drag.moved = true;
        }
        const cells = [...paintSet].map(rcFromKey); drag.creatorCells = cells; drag.selectionSet = paintSet; drag.visited = visited; setSelectionPreview(cells);
        return;
      }
      if (mode === "free-line") {
        extendCreatorFreeLine(drag, event.clientX, event.clientY);
        return;
      }
      if (mode === "point" || mode === "corner") {
        const point = mode === "corner" ? creatorCornerAt(event.clientX, event.clientY) : creatorSnappedPoint(event.clientX, event.clientY);
        if (point) { drag.creatorPoint = point; setCreatorPointPreview([point]); }
        return;
      }
      return;
    }
    if (drag.creatorPath) {
      const hops = centerLineHopsFromPointer(drag.last, drag.lastClientX, drag.lastClientY, event.clientX, event.clientY, { hotZoneRadius: LINE_NODE_RADIUS, samplesPerCell: 24, maxHops: 12 });
      drag.lastClientX = event.clientX; drag.lastClientY = event.clientY;
      if (!hops.length) return;
      for (const hop of hops) {
        const previous = drag.path.at(-2);
        if (previous && keyOf(previous) === keyOf(hop)) {
          drag.path.pop(); drag.segments.pop(); drag.last = hop; drag.moved = true; continue;
        }
        if (keyOf(drag.last) === keyOf(hop)) continue;
        drag.segments.push({ a: drag.last, b: hop });
        drag.path.push(hop); drag.last = hop; drag.moved = true;
      }
      setPreview({ segments: [...drag.segments], kind: "center", action: "draw" });
      return;
    }
    if ((drag.freeLineColor !== undefined || drag.lineKind) && !trackShapeGesture(drag, event)) return;
    if (drag.freeLineColor !== undefined) { extendFreeLine(drag, event); return; }
    if (drag.lineKind) {
      const kind = drag.lineKind;
      const current = props.getCurrentProgress?.() ?? props.progress;
      const index = lineColorIndex(current);
      let changed = false;
      // Browsers may combine several touch/pen samples in one pointer event.
      // Sweep each in order, then paint once before returning to the browser.
      const samples = event.nativeEvent?.getCoalescedEvents?.() ?? [];
      for (const point of [...samples, event]) {
        if (point.clientX === drag.lastClientX && point.clientY === drag.lastClientY) continue;
        const start = drag.lineGridSize && drag.lineGridSize > 1 ? pointerGridPoint(drag.lastClientX, drag.lastClientY) : null;
        const end = start ? pointerGridPoint(point.clientX, point.clientY) : null;
        const hops = start && end && drag.lineGridSize
          ? fractionalLineHops(drag.last, start, end, kind, drag.lineGridSize, rows, cols)
          : kind === "edge"
          ? edgeLineHopsFromPointer(drag.last, drag.lastClientX, drag.lastClientY, point.clientX, point.clientY, { samplesPerCell: 24, maxHops: 12 })
          : centerLineHopsFromPointer(drag.last, drag.lastClientX, drag.lastClientY, point.clientX, point.clientY, { hotZoneRadius: LINE_NODE_RADIUS, samplesPerCell: 24, maxHops: 12 });
        drag.lastClientX = point.clientX;
        drag.lastClientY = point.clientY;
        for (const hop of hops) {
          const dr = hop.r - drag.last.r;
          const dc = hop.c - drag.last.c;
          if (Math.abs(dr) > 1 || Math.abs(dc) > 1) continue;
          const previous = drag.path.at(-2);
          const stepKey = segKey(drag.last, hop);
          if (previous && keyOf(previous) === keyOf(hop)) {
            const lastSegment = drag.segments.at(-1);
            if (lastSegment && segKey(lastSegment.a, lastSegment.b) === stepKey) {
              drag.segments.pop();
              changed = true;
            }
            drag.path.pop();
          } else {
            if (!drag.lineAction) drag.lineAction = segmentAction({ a: drag.last, b: hop }, kind);
            if (solverSegmentAllowsAction({ a: drag.last, b: hop }, kind, current, index, drag.lineAction)) {
              drag.segments.push({ a: drag.last, b: hop });
              changed = true;
            }
            drag.path.push(hop);
          }
          drag.last = hop;
          drag.moved = true;
        }
      }
      if (changed) updateSolverLinePreview(drag);
      return;
    }

    if (!drag.selectionDragActive) {
      const dx = event.clientX - drag.startClientX;
      const dy = event.clientY - drag.startClientY;
      const activationPx = Math.max(6, Math.round(renderedCellPx() * 0.14));
      if (Math.hypot(dx, dy) < activationPx) return;
      drag.selectionDragActive = true;
      clearLongPress();
    }
    if (drag.longPressTriggered) return;
    const hops = centerLineHopsFromPointer(
      drag.last, drag.lastClientX, drag.lastClientY, event.clientX, event.clientY,
      { hotZoneRadius: LINE_NODE_RADIUS, samplesPerCell: 24, maxHops: 12 },
    );
    drag.lastClientX = event.clientX;
    drag.lastClientY = event.clientY;
    if (!hops.length) return;
    const next = new Set(drag.selectionSet ?? []);
    const visited = drag.visited ?? new Set<string>();
    for (const hop of hops) {
      drag.last = hop;
      drag.moved = true;
      const key = keyOf(hop);
      if (visited.has(key)) continue;
      visited.add(key);
      drag.path.push(hop);
      if (drag.selectionMode === "remove") next.delete(key); else next.add(key);
    }
    drag.visited = visited;
    drag.selectionSet = next;
    const nextSelection = [...next].map(rcFromKey);
    previewSelection(nextSelection);
  }

  function onPointerUp(event: React.PointerEvent<SVGSVGElement>) {
    const progress = props.getCurrentProgress?.() ?? props.progress;
    const drag = dragRef.current;
    if (!interactive || !drag || (drag.pointerId !== undefined && drag.pointerId !== event.pointerId)) return;
    clearLongPress();
    if (drag.creatorPathPointIndex !== undefined && drag.creatorEditPath) {
      const cell = (props.creatorEditPathSnapped ? creatorSnappedPoint(event.clientX, event.clientY) : nearestCenter(event.clientX, event.clientY)) ?? drag.creatorEditPath[drag.creatorPathPointIndex];
      if (cell) props.onCreatorEditPathPoint?.(drag.creatorPathPointIndex, cell);
      dragRef.current = null; dragTransformRef.current = null; setCreatorEditPathPreview(null);
      return;
    }
    if (drag.creatorDirectMode) {
      const mode = drag.creatorDirectMode;
      if (mode === "cell") { const cell = cellAt(event.clientX, event.clientY) ?? drag.creatorCells?.[0]; if (cell) props.onCreatorCells?.([cell]); }
      else if (mode === "paint") { const cells = drag.creatorCells ?? []; if (cells.length) props.onCreatorCells?.(cells.map((cell) => ({ ...cell }))); }
      else if (mode === "edge") { const cells = drag.creatorCells ?? []; if (cells.length === 2) props.onCreatorEdge?.(cells[0], cells[1]); }
      else if (mode === "corner") { if (drag.creatorPoint) props.onCreatorCorner?.({ ...drag.creatorPoint }); }
      else if (mode === "point") { if (drag.creatorPoint) props.onCreatorPoint?.({ ...drag.creatorPoint }); }
      else if (mode === "free-line") { extendCreatorFreeLine(drag, event.clientX, event.clientY); const points = drag.creatorFreePoints ?? []; if (points.length >= 2) props.onCreatorFreePath?.(points.map((point) => ({ ...point }))); }
      else if (mode === "outside") { const cells = drag.creatorCells ?? []; if (cells.length >= 2) props.onCreatorOutsideRay?.(cells.map((cell) => ({ ...cell }))); }
      dragRef.current = null; dragTransformRef.current = null; setCreatorPointPreview(null); setSelectionPreview(null);
      return;
    }
    if (drag.creatorPath) {
      if (drag.path.length >= 2) props.onCreatorPath?.(drag.path.map((cell) => ({ ...cell })));
      dragRef.current = null; dragTransformRef.current = null; setPreview(null);
      return;
    }
    if (drag.freeLineColor !== undefined) {
      onPointerMove(event);
      clearShapeHold(drag);
      if (drag.segments.length) props.onFreeLine?.(drag.segments, drag.freeLineColor);
      else if (!drag.tapMoved && drag.shapeRaw) commitLineTap(drag);
      clearFreeLinePreview(); dragRef.current = null; dragTransformRef.current = null;
      return;
    }
    if (drag.lineKind || (props.getCurrentProgress && (event.clientX !== drag.lastClientX || event.clientY !== drag.lastClientY))) onPointerMove(event);
    if (drag.lineKind) {
      clearShapeHold(drag);
      const kind = drag.lineKind;
      if (drag.moved && drag.segments.length && drag.lineAction) props.onLineStroke(drag.segments, kind, drag.lineAction);
      else if (!drag.moved && !drag.tapMoved && drag.shapeRaw) commitLineTap(drag);
      else if (!drag.shapeRaw && !drag.moved && kind === "edge") {
        const edge = pickEdge(event.clientX, event.clientY, 0.54);
        if (edge) props.onLineTapEdge(edge.a, edge.b);
      } else if (!drag.shapeRaw && !drag.moved) {
        const cell = cellAt(event.clientX, event.clientY);
        if (cell) props.onLineTapCell(cell);
      }
      clearSolverLinePreview();
    } else if (!drag.longPressTriggered && !progress.multiSelect && !drag.moved && drag.startedSelected && drag.startedSelectionSize === 1) {
      const cell = cellAt(event.clientX, event.clientY);
      if (cell && drag.startedCellKey === keyOf(cell)) { drag.selectionSet = new Set(); previewSelection([], true); publishSelection([]); }
    }
    const cell = cellAt(event.clientX, event.clientY);
    // The match callback replaces/extends the selection. Never publish the
    // pointer-down single-cell snapshot over it when this gesture finishes.
    let matchedCellsByGesture = Boolean(drag.longPressTriggered);
    if (drag.longPressTriggered) tapRef.current = null;
    else if (!drag.lineKind && progress.activeTool !== "line" && !drag.moved && cell) {
      const now = Date.now();
      const last = tapRef.current;
      if (last && last.pointerType === event.pointerType && last.cellKey === keyOf(cell) && now - last.timestamp <= DOUBLE_TAP_WINDOW_MS) {
        tapRef.current = null;
        matchedCellsByGesture = true;
        props.onDoubleCell(cell);
      } else tapRef.current = { cellKey: keyOf(cell), timestamp: now, pointerType: event.pointerType };
    } else if (drag.moved) tapRef.current = null;
    if (!drag.lineKind && progress.activeTool !== "line" && drag.selectionSet && !matchedCellsByGesture) publishSelection([...drag.selectionSet].map(rcFromKey));
    dragRef.current = null;
    dragTransformRef.current = null;
    if (selectionPreviewRafRef.current !== null) window.cancelAnimationFrame(selectionPreviewRafRef.current);
    selectionPreviewRafRef.current = null;
    pendingSelectionPreviewRef.current = null;
    setSelectionPreview(null);
  }

  function abortForNavigation() {
    // A second touch cancels a pending edit without committing selection,
    // a partial line, or an object relocation.
    if (dragRef.current?.freeLineColor !== undefined) clearFreeLinePreview();
    clearShapeHold(dragRef.current);
    clearLongPress();
    dragRef.current = null;
    dragTransformRef.current = null;
    if (selectionPreviewRafRef.current !== null) window.cancelAnimationFrame(selectionPreviewRafRef.current);
    selectionPreviewRafRef.current = null;
    pendingSelectionPreviewRef.current = null;
    setSelectionPreview(null); setCreatorPointPreview(null); setCreatorEditPathPreview(null); setPreview(null); clearSolverLinePreview();
  }

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const onSolverControlInput = () => {
      tapRef.current = null;
      // A second finger may press a keypad/tool before the board finger is
      // released. Finalize selection now, not after the control has acted.
      if (props.getCurrentProgress && dragRef.current?.selectionSet) cancel();
    };
    overlay.addEventListener("sphenpad:cancel-interaction", abortForNavigation);
    overlay.addEventListener("sphenpad:solver-control-input", onSolverControlInput);
    return () => {
      overlay.removeEventListener("sphenpad:cancel-interaction", abortForNavigation);
      overlay.removeEventListener("sphenpad:solver-control-input", onSolverControlInput);
    };
  });

  const visualSelection = selectionPreview ?? progress.selection;
  const selectionPath = useMemo(() => {
    if (!visualSelection.length) return "";
    return getCellOutline(visualSelection.map(({ r, c }) => ({ row: r, col: c })), selectionOutlineOffset)
      .map(([command, row, col]) => command === "Z" ? "Z" : `${command}${col * SUDOKUPAD_CELL_SIZE} ${row * SUDOKUPAD_CELL_SIZE}`)
      .join(" ");
  }, [visualSelection, selectionOutlineOffset]);
  const stroke = selectionStroke(props.selectionColor);

  return (
    <svg
      ref={overlayRef}
      className="sphenpad-board-interaction"
      viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ gridArea: "1 / 1", display: "block", width: `var(--sphenpad-board-fit-width, ${viewBox.width}px)`, height: `var(--sphenpad-board-fit-height, ${viewBox.height}px)`, maxWidth: "100%", maxHeight: "100%", margin: 0, touchAction: interactive ? "none" : "auto", pointerEvents: interactive ? "auto" : "none", cursor: (props.creatorPathDrawing || props.creatorDirectMode || props.creatorEditPath?.length) ? "crosshair" : props.creatorObjectOnly ? "not-allowed" : undefined, overflow: "visible" }}
      onPointerDown={interactive ? onPointerDown : undefined}
      onPointerMove={interactive ? onPointerMove : undefined}
      onPointerUp={interactive ? onPointerUp : undefined}
      onPointerCancel={interactive ? cancel : undefined}
      onLostPointerCapture={interactive && props.getCurrentProgress ? cancel : undefined}
      onPointerLeave={interactive ? cancel : undefined}
      aria-hidden="true"
    >
      {props.creatorEditPath?.length ? <g className="sphenpad-creator-path-handles" pointerEvents="none">
        {(creatorEditPathPreview ?? props.creatorEditPath).length > 1 ? <polyline points={(creatorEditPathPreview ?? props.creatorEditPath).map((cell) => `${(cell.c + (props.creatorEditPathSnapped ? 0 : 0.5)) * SUDOKUPAD_CELL_SIZE},${(cell.r + (props.creatorEditPathSnapped ? 0 : 0.5)) * SUDOKUPAD_CELL_SIZE}`).join(" ")} fill="none" /> : null}
        {(creatorEditPathPreview ?? props.creatorEditPath).map((cell, index) => <circle key={`${index}-${cell.r}-${cell.c}`} cx={(cell.c + (props.creatorEditPathSnapped ? 0 : 0.5)) * SUDOKUPAD_CELL_SIZE} cy={(cell.r + (props.creatorEditPathSnapped ? 0 : 0.5)) * SUDOKUPAD_CELL_SIZE} r={6.5} />)}
      </g> : null}
      {props.creatorShowGrid && props.creatorDirectMode && (props.creatorDirectMode === "point" || props.creatorDirectMode === "free-line") ? <g className="sphenpad-creator-drawing-grid" pointerEvents="none">
        {Array.from({ length: cols * creatorGridResolution() }, (_, index) => (index + 0.5) / creatorGridResolution()).map((c) => <line key={`v-${c}`} x1={c * SUDOKUPAD_CELL_SIZE} y1={0} x2={c * SUDOKUPAD_CELL_SIZE} y2={rows * SUDOKUPAD_CELL_SIZE} />)}
        {Array.from({ length: rows * creatorGridResolution() }, (_, index) => (index + 0.5) / creatorGridResolution()).map((r) => <line key={`h-${r}`} x1={0} y1={r * SUDOKUPAD_CELL_SIZE} x2={cols * SUDOKUPAD_CELL_SIZE} y2={r * SUDOKUPAD_CELL_SIZE} />)}
      </g> : null}
      {selectionPath ? <path d={selectionPath} fill="none" stroke={stroke} strokeWidth={selectionStrokeWidth} vectorEffect="non-scaling-stroke" strokeLinejoin="miter" strokeMiterlimit={4} strokeLinecap="butt" /> : null}
      {creatorPointPreview?.length ? <g className="sphenpad-creator-point-preview" pointerEvents="none">
        {creatorPointPreview.length > 1 ? <polyline points={creatorPointPreview.map((point) => `${point.c * SUDOKUPAD_CELL_SIZE},${point.r * SUDOKUPAD_CELL_SIZE}`).join(" ")} fill="none" /> : null}
        {creatorPointPreview.map((point, index) => <circle key={index} cx={point.c * SUDOKUPAD_CELL_SIZE} cy={point.r * SUDOKUPAD_CELL_SIZE} r={5} />)}
      </g> : null}
      <g ref={linePreviewRef} pointerEvents="none" />
      <g ref={freeLinePreviewRef} pointerEvents="none" />
      {props.lineDeleteMode && <g pointerEvents="none" aria-label="Selectable lines">
        {selectableLines.map(({ line }, index) => {
          const [a, b] = line.wayPoints ?? [];
          if (!a || !b) return null;
          return <line key={index} x1={a[1] * SUDOKUPAD_CELL_SIZE} y1={a[0] * SUDOKUPAD_CELL_SIZE} x2={b[1] * SUDOKUPAD_CELL_SIZE} y2={b[0] * SUDOKUPAD_CELL_SIZE} stroke="#ff9825" strokeOpacity={.68} strokeWidth={(line.thickness ?? 4.544) + 6} strokeLinecap="round" />;
        })}
        {selectableLines.map(({ line }, index) => {
          const [a, b] = line.wayPoints ?? [];
          if (!a || !b) return null;
          return <line key={`color-${index}`} x1={a[1] * SUDOKUPAD_CELL_SIZE} y1={a[0] * SUDOKUPAD_CELL_SIZE} x2={b[1] * SUDOKUPAD_CELL_SIZE} y2={b[0] * SUDOKUPAD_CELL_SIZE} stroke={line.color} strokeWidth={line.thickness} strokeLinecap="round" />;
        })}
      </g>}
      {props.creatorPathDrawing && preview?.segments.map((segment, index) => {
        const center = preview.kind === "center";
        const x1 = (segment.a.c + (center ? 0.5 : 0)) * 64;
        const y1 = (segment.a.r + (center ? 0.5 : 0)) * 64;
        const x2 = (segment.b.c + (center ? 0.5 : 0)) * 64;
        const y2 = (segment.b.r + (center ? 0.5 : 0)) * 64;
        return <line key={index} x1={x1} y1={y1} x2={x2} y2={y2} stroke={props.creatorPathDrawing ? "var(--accent)" : progress.linePaletteColor} strokeWidth={props.creatorPathDrawing ? 7 : center ? 4.544 : 4.352} opacity={preview.action === "erase" ? 0.35 : 0.9} strokeLinecap="round" />;
      })}
    </svg>
  );
}
