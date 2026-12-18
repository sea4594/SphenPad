/** Center X/O size as a percentage of one cell. Older saves retain the original size. */
export const CENTER_LINE_MARK_MIN = 15;
export const CENTER_LINE_MARK_MAX = 85;
export const CENTER_LINE_MARK_DEFAULT = 36;
export const CENTER_LINE_MARK_STROKE = 3.456;

export function normalizeCenterLineMarkSize(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return CENTER_LINE_MARK_DEFAULT;
  return Math.max(CENTER_LINE_MARK_MIN, Math.min(CENTER_LINE_MARK_MAX, Math.round(value)));
}

export function centerLineMarkGeometry(size: unknown) {
  const diameter = normalizeCenterLineMarkSize(size) / 100;
  return { diameter, radius: diameter / 2, stroke: CENTER_LINE_MARK_STROKE };
}
