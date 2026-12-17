import type { PuzzleProgress } from "../../core/model";

export type AnswerCheckResult = "correct" | "incorrect" | "no-solution";

/** Compare entered digits only against the supplied answer key, never conflicts. */
export function checkEnteredAnswers(progress: PuzzleProgress, solution: string | undefined): AnswerCheckResult {
  const { cells } = progress;
  const rows = cells.length;
  const cols = cells[0]?.length ?? 0;
  if (!solution || !rows || !cols || solution.length !== rows * cols || !/[^.\s?]/.test(solution)) return "no-solution";
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    const cell = cells[r][c];
    if (cell.given) continue;
    const actual = cell.value?.trim().toUpperCase();
    const expected = solution[r * cols + c]?.trim().toUpperCase();
    if (actual && expected && expected !== "." && expected !== "?" && actual !== expected) return "incorrect";
  }
  return "correct";
}
