import type { SelectionColor } from "../app/theme";

export function selectionStroke(color: SelectionColor): string {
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
