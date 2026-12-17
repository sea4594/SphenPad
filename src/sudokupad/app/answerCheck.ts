import type { PuzzleProgress } from "../../core/model";

export type AnswerCheckResult = "correct" | "incorrect" | "no-solution";

function normalized(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const token = value.trim().toUpperCase();
  return token && token !== "." && token !== "?" ? token : undefined;
}

/** The button and live wrong-digit overlay use the same answer-key comparison. */
function compareEnteredAnswers(progress: PuzzleProgress, solution: string | undefined, entries?: unknown) {
  const { cells } = progress;
  const rows = cells.length, cols = cells[0]?.length ?? 0;
  const expected = new Map<string, string>();
  if (solution && rows && cols && solution.length === rows * cols) {
    for (let i = 0; i < solution.length; i += 1) {
      const value = normalized(solution[i]);
      if (value) expected.set(`${Math.floor(i / cols)}:${i % cols}`, value);
    }
  } else if (solution === undefined && Array.isArray(entries)) {
    // Creator puzzles can store multi-character values in a structured answer key.
    for (const entry of entries) {
      const r = entry?.rc?.r, c = entry?.rc?.c, value = normalized(entry?.value);
      if (Number.isInteger(r) && Number.isInteger(c) && cells[r]?.[c] && value) expected.set(`${r}:${c}`, value);
    }
  }
  const wrong = new Set<string>();
  for (const [key, answer] of expected) {
    const [r, c] = key.split(":").map(Number);
    const cell = cells[r]?.[c];
    if (!cell || cell.given) continue;
    const actual = cell.value?.trim().toUpperCase();
    if (actual && actual !== answer) wrong.add(key);
  }
  return { provided: expected.size > 0, wrong };
}

/** Compare entered digits only against the supplied answer key, never conflicts. */
export function checkEnteredAnswers(progress: PuzzleProgress, solution: string | undefined, entries?: unknown): AnswerCheckResult {
  const { provided, wrong } = compareEnteredAnswers(progress, solution, entries);
  return !provided ? "no-solution" : wrong.size ? "incorrect" : "correct";
}

export function computeWrongDigitCells(progress: PuzzleProgress, solution: string | undefined, entries?: unknown): Set<string> {
  return compareEnteredAnswers(progress, solution, entries).wrong;
}
