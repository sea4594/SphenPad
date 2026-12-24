import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PuzzleDefinition } from "../src/core/model";
import { displayCollection, formatDurationHm, lmgSolveCounts, normalizeLmgDifficulty, storedArchiveCardData } from "../src/ui/archiveCardData.ts";

const def = (meta: PuzzleDefinition["meta"]): PuzzleDefinition => ({
  id: "p", sourceId: "p", rows: 9, cols: 9, size: 9, givens: [], meta,
});
const archiveMeta = {
  title: "A Puzzle", author: "A Setter", collection: "A collection",
  archiveConstraints: ["Renban lines", "Killer cages"],
  archiveSudokuPadUrl: "https://sudokupad.app/p?setting-nogrid",
  archiveYouTubeUrl: "https://www.youtube.com/watch?v=abc",
  archiveVideoTitle: "A Solve", archiveVideoDate: "2026-12-12",
  archiveVideoLengthSeconds: 3750, archiveVideoHost: "A Host",
};
const data = storedArchiveCardData(def(archiveMeta), ["Renban lines", "Inferred clue"]);
assert.deepEqual(data, {
  title: archiveMeta.title, author: archiveMeta.author, collection: archiveMeta.collection,
  constraints: archiveMeta.archiveConstraints,
  sudokuPadUrl: archiveMeta.archiveSudokuPadUrl, youtubeUrl: archiveMeta.archiveYouTubeUrl,
  videoTitle: archiveMeta.archiveVideoTitle, videoDate: archiveMeta.archiveVideoDate,
  videoLengthSeconds: 3750, videoHost: archiveMeta.archiveVideoHost,
  lmgUrl: undefined, lmgDifficulty: undefined, lmgRating: undefined, lmgSolves: undefined,
});
assert.equal(formatDurationHm(data?.videoLengthSeconds), "1h 2m");
assert.equal(formatDurationHm(null), "~");
assert.equal(displayCollection("None"), "");
assert.equal(storedArchiveCardData(def({ title: "Direct link" }), []), null);
assert.equal(storedArchiveCardData(def({ ...archiveMeta, creatorPuzzle: true }), []), null);
assert.deepEqual(storedArchiveCardData(def({ ...archiveMeta, archiveConstraints: [] }), ["Inferred"])?.constraints, []);
const lmgUrl = "https://logic-masters.de/Raetselportal/Raetsel/zeigen.php?id=abc";
const lmgMeta = { ...archiveMeta, archiveConstraints: [], archiveLMGUrl: lmgUrl,
  archiveLMGDifficulty: "sehr schwer", archiveLMGRating: 98 };
const counts = lmgSolveCounts([null, {}, { lmgUrl, lmgSolves: 0 }, { lmgUrl: "other", lmgSolves: -1 }]);
assert.equal(counts.get(lmgUrl), 0);
assert.equal(counts.has("other"), false);
const oldLmg = storedArchiveCardData(def(lmgMeta), ["Arrow constraints"], counts.get(lmgUrl));
assert.equal(oldLmg?.lmgUrl, lmgUrl);
assert.equal(oldLmg?.lmgSolves, 0);
assert.equal(oldLmg?.lmgRating, 98);
assert.equal(normalizeLmgDifficulty(oldLmg?.lmgDifficulty ?? ""), "Very hard");
assert.deepEqual(oldLmg?.constraints, ["Arrow constraints"]);
assert.equal(storedArchiveCardData(def({ ...lmgMeta, archiveLMGSolves: 123 }), [], 12)?.lmgSolves, 123);
assert.equal(storedArchiveCardData(def({ ...lmgMeta, archiveLMGSolves: null }), [], 12)?.lmgSolves, null);
assert.equal(storedArchiveCardData(def(lmgMeta), [])?.lmgSolves, undefined);
const read = (p: string) => readFileSync(p, "utf8");
const archive = read("src/ui/CtCArchivePage.tsx");
assert.match(archive, /<ArchiveCardDetails\s+data=\{\{ \.\.\.entry, author, constraints \}\}/);
assert.match(archive, /archiveLMGSolves: entry.lmgSolves/);
assert.match(archive, /folderPuzzleByKey\.has\(entry\.sourceKey\)/);
const details = read("src/ui/ArchiveCardDetails.tsx");
assert.equal((details.match(/onClick=\{stopCardClick\}/g) ?? []).length, 2);
assert.match(details, /event\.stopPropagation\(\)/);
for (const page of ["MainMenu", "FoldersPage"]) {
  const s = read(`src/ui/${page}.tsx`);
  assert.match(s, /<StoredPuzzleCardDetails\s+def=\{row.def\}/);
  assert.match(s, /<PuzzleListPreview def=\{row.def\} progress=\{row.progress\}/);
  assert.match(s, /fmtHMS\(row.progress\?\.totalMillis/);
  assert.match(s, /statusLabel\(puzzleStatus\(row\)\)/);
  assert.match(s, /<PopupMenuButton/);
}
assert.match(read("src/ui/PuzzlePage.tsx"), /"archiveLMGUrl",\s*"archiveLMGRating",\s*"archiveLMGDifficulty",\s*"archiveLMGSolves"/);
console.log("Imported card fields, LMG backfill, ordinary/creator fallback and navigation/status wiring passed.");
