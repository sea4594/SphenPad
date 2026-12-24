import { createElement } from "react";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { ArchiveCardDetails } from "../src/ui/ArchiveCardDetails.tsx";
import { StoredPuzzleCardDetails } from "../src/ui/StoredPuzzleCardDetails.tsx";

const meta = {
  title: "Puzzle", author: "Setter", collection: "Series",
  archiveConstraints: ["Arrow constraints"],
  archiveSudokuPadUrl: "https://sudokupad.app/p?setting-nogrid",
  archiveYouTubeUrl: "https://www.youtube.com/watch?v=xyz",
  archiveVideoTitle: "Video title", archiveVideoDate: "2026-12-12",
  archiveVideoLengthSeconds: 5100, archiveVideoHost: "Host",
};
const def = { id: "p", sourceId: "p", rows: 9, cols: 9, size: 9, givens: [], meta };
const saved = renderToStaticMarkup(createElement(StoredPuzzleCardDetails, { def, solved: true, constraints: [] }));
const imported = renderToStaticMarkup(createElement(ArchiveCardDetails, { solved: true, data: {
  title: "Puzzle", author: "Setter", collection: "Series", constraints: ["Arrow constraints"],
  sudokuPadUrl: meta.archiveSudokuPadUrl, youtubeUrl: meta.archiveYouTubeUrl,
  videoTitle: meta.archiveVideoTitle, videoDate: meta.archiveVideoDate,
  videoLengthSeconds: 5100, videoHost: "Host",
} }));
assert.equal(saved, imported, "the importer and saved puzzle use identical metadata markup");
for (const value of ["Video title", "2026-12-12", "1h 25m", "Host", "Collection: Series", "Open SudokuPad", "Open YouTube", "setting-nogrid"]) {
  assert.ok(saved.includes(value), value);
}
const lmg = renderToStaticMarkup(createElement(StoredPuzzleCardDetails, { def: {
  ...def, meta: { ...meta, archiveLMGUrl: "https://logic-masters.de/p", archiveLMGDifficulty: "medium", archiveLMGRating: 99 },
}, constraints: [], solved: false, legacyLmgSolves: 42 }));
for (const value of ["Logic Masters Germany", "Difficulty: Medium", "Quality: 99%", "Solves: 42", "Open on LMG"]) {
  assert.ok(lmg.includes(value), value);
}
const creator = renderToStaticMarkup(createElement(StoredPuzzleCardDetails, { def: {
  ...def, meta: { title: "Creator puzzle", creatorPuzzle: true },
}, constraints: ["Normal Sudoku rules only"], solved: false }));
assert.ok(creator.includes("Creator · editable"));
assert.ok(!creator.includes("archiveVideoInfo"));
console.log("Shared imported/saved card rendering and creator fallback passed.");
