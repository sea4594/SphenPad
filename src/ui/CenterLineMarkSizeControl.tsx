import { useEffect, useState, type RefObject } from "react";
import { CENTER_LINE_MARK_MIN, CENTER_LINE_MARK_MAX, centerLineMarkGeometry, normalizeCenterLineMarkSize } from "../core/centerLineMarkSize";
import { CELL_SIZE } from "../sudokupad/render/constants";

type Props = {
  boardLayoutRef: RefObject<HTMLDivElement | null>;
  size?: number;
  color: string;
  onChange: (size: number) => void;
};

/** Preview the exact center-mark geometry in two cells at the live board scale. */
export function CenterLineMarkSizeControl({ boardLayoutRef, size, color, onChange }: Props) {
  const [cellPixels, setCellPixels] = useState(CELL_SIZE);
  useEffect(() => {
    const board = boardLayoutRef.current?.querySelector<SVGSVGElement>(".boardCard svg.sphenpad-sudokupad-renderer");
    if (!board) return;
    const measure = () => {
      const matrix = board.getScreenCTM();
      if (!matrix) return;
      const pixels = CELL_SIZE * Math.hypot(matrix.a, matrix.b);
      if (Number.isFinite(pixels) && pixels > 0) setCellPixels(pixels);
    };
    // Measure outside the render/commit phase; also respond to board resizing.
    const frame = window.requestAnimationFrame(measure);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(board);
    window.addEventListener("resize", measure);
    return () => { window.cancelAnimationFrame(frame); observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [boardLayoutRef]);

  const value = normalizeCenterLineMarkSize(size);
  const { diameter, radius, stroke } = centerLineMarkGeometry(value);
  const mid = CELL_SIZE / 2;
  const xRadius = radius * CELL_SIZE;
  const oRadius = (diameter * CELL_SIZE - stroke) / 2;
  return <div style={{ display: "grid", gap: 6 }}>
    <label htmlFor="center-line-mark-size">X and O size (centers only)</label>
    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
      <input id="center-line-mark-size" aria-label="Center X and O size" aria-valuetext={`${value}% of a cell`} type="range"
        min={CENTER_LINE_MARK_MIN} max={CENTER_LINE_MARK_MAX} step={1} value={value}
        onChange={(event) => onChange(Number(event.target.value))} style={{ flex: "1 1 100px", minWidth: 80, margin: 0 }} />
      <svg role="img" aria-label="X and O size preview" viewBox={`0 0 ${2 * CELL_SIZE} ${CELL_SIZE}`}
        width={2 * cellPixels} height={cellPixels} style={{ display: "block", maxWidth: "100%", height: "auto", flexShrink: 0 }}>
        <rect x={0} y={0} width={2 * CELL_SIZE} height={CELL_SIZE} fill="white" />
        <rect x={0.5} y={0.5} width={2 * CELL_SIZE - 1} height={CELL_SIZE - 1} fill="none" stroke="#888" />
        <path d={`M${CELL_SIZE} 0 V${CELL_SIZE}`} stroke="#888" />
        <path d={`M${mid - xRadius} ${mid - xRadius} L${mid + xRadius} ${mid + xRadius} M${mid + xRadius} ${mid - xRadius} L${mid - xRadius} ${mid + xRadius}`}
          stroke={color} strokeWidth={stroke} strokeLinecap="round" fill="none" />
        <circle cx={CELL_SIZE + mid} cy={mid} r={oRadius} fill="none" stroke={color} strokeWidth={stroke} />
      </svg>
    </div>
  </div>;
}
