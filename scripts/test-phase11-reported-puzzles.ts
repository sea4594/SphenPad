import { readFile } from "node:fs/promises";
import { definitionFromSudokuPadImport } from "../src/sudokupad/app/coreAdapter";
import { loadResolvedSudokuPadPayload } from "../src/sudokupad/loader/importPuzzle";
import { emptySudokuPadUrlSettings } from "../src/sudokupad/loader/urlSettings";
import { sceneWithPuzzleProgress } from "../src/sudokupad/app/progressScene";
import { makeInitialProgress } from "../src/core/scl";
import { getSudokuPadLitCells } from "../src/sudokupad/fog/fogState";
import { createAuthoredPuzzleDefinition } from "../src/sudokupad/creator/nativeAuthoring";
import { computePuzzleConflictCells, computePuzzleConflictMarks, computePuzzleCandidates, resolvePuzzleCheckerLogic } from "../src/sudokupad/app/conflicts";
import { pencilmarkAutofillPatches, inferAutofillSymbols, parseAutofillSymbols } from "../src/sudokupad/app/centerAutofill";
import { applyPatchShared, invertPatch } from "../src/core/undo";
import { checkEnteredAnswers, computeWrongDigitCells } from "../src/sudokupad/app/answerCheck";

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function archivedPayload(fileName: string): Promise<string> {
  const raw = JSON.parse(await readFile(new URL(`../public/archive/puzzles/${fileName}`, import.meta.url), "utf8")) as { payload?: unknown };
  expect(typeof raw.payload === "string" && raw.payload.length > 0, `${fileName}: archive payload missing`);
  return raw.payload;
}

const arrowPayload = await archivedPayload("nz9u2li1vk.json");
const arrowResult = await loadResolvedSudokuPadPayload(arrowPayload, { context: { sourceId: "nz9u2li1vk", urlSettings: emptySudokuPadUrlSettings() } });
const arrowImported = definitionFromSudokuPadImport(arrowResult);
expect(arrowImported.def.scene, "nz9u2li1vk: normalized scene missing");
expect(arrowImported.def.scene.arrows.length > 0, "nz9u2li1vk: arrows were lost during import");
const arrowLive = sceneWithPuzzleProgress(arrowImported.def.scene, makeInitialProgress(arrowImported.def), arrowImported.def.logic, true);
expect(arrowLive.arrows.length === arrowImported.def.scene.arrows.length, "nz9u2li1vk: arrows changed between preview and live progress scene");

const fogPayload = await archivedPayload("sandra-and-nala_search-and-surprise.json");
const fogResult = await loadResolvedSudokuPadPayload(fogPayload, { context: { sourceId: "sandra-and-nala/search-and-surprise", urlSettings: emptySudokuPadUrlSettings() } });
const fogImported = definitionFromSudokuPadImport(fogResult);
expect(fogImported.def.scene?.fog, "search-and-surprise: fog state was lost during import");
const fogLive = sceneWithPuzzleProgress(fogImported.def.scene, makeInitialProgress(fogImported.def), fogImported.def.logic, true);
expect(fogLive.fog, "search-and-surprise: fog state was lost in live progress rendering");
expect(getSudokuPadLitCells(fogLive).length > 0, "search-and-surprise: initial fog state has no lit cells");

// RAT RUN 19: Brainwaves stores its solution as lowercase letters, but
// SphenPad's letter input uses uppercase. Correct entries must light the fog.
const brainwavesPayload = await archivedPayload("oj8y6yrx16.json");
const brainwavesResult = await loadResolvedSudokuPadPayload(brainwavesPayload, { context: { sourceId: "oj8y6yrx16", urlSettings: emptySudokuPadUrlSettings() } });
const brainwavesDef = definitionFromSudokuPadImport(brainwavesResult).def;
expect(brainwavesDef.scene?.fog, "oj8y6yrx16: fog state missing");
const brainwavesScene = brainwavesDef.scene;
const brainwavesSolution = brainwavesScene.metadata.solution;
expect(typeof brainwavesSolution === "string" && brainwavesSolution.length >= brainwavesScene.rows * brainwavesScene.cols, "oj8y6yrx16: solution unavailable");
expect(brainwavesScene.fog?.triggerLinks?.length === 23, "oj8y6yrx16: expected 23 authored fog triggers");
const brainwavesProgress = makeInitialProgress(brainwavesDef);
const initialBrainwaves = getSudokuPadLitCells(sceneWithPuzzleProgress(brainwavesScene, brainwavesProgress, brainwavesDef.logic, true)).length;
expect(initialBrainwaves === 21, "oj8y6yrx16: wrong initial fog cell count");
for (let r = 0; r < brainwavesScene.rows; r += 1) for (let c = 0; c < brainwavesScene.cols; c += 1) {
  brainwavesProgress.cells[r][c].value = brainwavesSolution[r * brainwavesScene.cols + c].toUpperCase();
}
const fullyLitBrainwaves = getSudokuPadLitCells(sceneWithPuzzleProgress(brainwavesScene, brainwavesProgress, brainwavesDef.logic, true)).length;
expect(fullyLitBrainwaves > initialBrainwaves, "oj8y6yrx16: solved uppercase letters must reveal more fog");
expect(fullyLitBrainwaves === brainwavesScene.rows * brainwavesScene.cols, "oj8y6yrx16: solved grid must reveal all cells");


// Brainwaves has an 11x9 SVG canvas, but only rows 0..8 are playable
// Sudoku cells. The last two rows are editable notes, not checker groups.
{
  const progress = makeInitialProgress(brainwavesDef);
  progress.cells[0][0].value = "S";
  progress.cells[9][0].value = "S";
  progress.cells[10][0].value = "S";
  progress.cells[9][1].notes.corner.add("S");
  const check = () => computePuzzleConflictCells(progress, brainwavesDef.logic, brainwavesScene.rows, brainwavesScene.cols);
  expect(check().size === 0, "oj8y6yrx16: exterior note rows must not trigger conflicts in the grid or with one another");
  const marks = computePuzzleConflictMarks(progress, brainwavesDef.logic, brainwavesScene.rows, brainwavesScene.cols);
  expect(marks.size === 0, "oj8y6yrx16: pencilmarks in exterior notes must not trigger conflicts");
  expect(!sceneWithPuzzleProgress(brainwavesScene, progress, brainwavesDef.logic, true).cells[9][0].hasError, "oj8y6yrx16: exterior note must never render as an error");
  progress.cells[0][1].value = "S";
  expect(check().has("0:0") && check().has("0:1"), "oj8y6yrx16: duplicates within the real Sudoku grid must still be detected");
  progress.cells[0][1].value = undefined;
  progress.cells[9][0].value = "S";
  expect(check().size === 0, "oj8y6yrx16: exterior edits must not produce false positives");
}
// A complete partition inside a larger canvas is sufficient; a partial,
// overlapping or absent region system must retain the prior checker behavior.
{
  const progress = makeInitialProgress(brainwavesDef);
  progress.cells[0][0].value = "T";
  progress.cells[9][0].value = "T";
  const allCells = computePuzzleConflictCells(progress, { regions: brainwavesDef.logic?.regions?.slice(0, 1) }, 11, 9);
  expect(allCells.has("0:0") && allCells.has("9:0"), "partial regions must not be mistaken for a complete Sudoku grid");
  const unpartitioned = computePuzzleConflictCells(progress, undefined, 11, 9);
  expect(unpartitioned.has("0:0") && unpartitioned.has("9:0"), "regionless puzzles must preserve row/column checking");
  const limited = computePuzzleConflictCells(progress, { rowColCells: [{ r: 0, c: 0 }] }, 11, 9);
  expect(limited.size === 0, "explicit row/column checker domains must remain authoritative");
  const solutionDomain = computePuzzleConflictCells(progress, { solution: brainwavesSolution }, 11, 9);
  expect(solutionDomain.size === 0, "solution padding must identify exterior notes in regionless imports when fully unambiguous");
}

// User-drawn double lines share the same progress renderer in solving and creator mode.
// Stored segment direction is intentionally inconsistent here: rendering must keep each
// colour in a stable lane and join same-colour corners/splits without mutating progress.
const lineDef = createAuthoredPuzzleDefinition({ id: "double-line-rendering", rows: 4, cols: 4, meta: {}, subgrid: { r: 2, c: 2 }, digitRange: { min: 1, max: 4 } });
expect(lineDef.scene, "double-line-rendering: authored scene missing");
const userLines = (progress: ReturnType<typeof makeInitialProgress>) => sceneWithPuzzleProgress(lineDef.scene!, progress, lineDef.logic, true).lines.filter((line) => line.className === "sphenpad-user-line");
const pointDistance = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
{
  const progress = makeInitialProgress(lineDef);
  const segments = [{ a: { r: 0, c: 0 }, b: { r: 0, c: 1 } }, { a: { r: 0, c: 2 }, b: { r: 0, c: 1 } }];
  progress.lines = [{ kind: "center", color: "#57d38c", segments }, { kind: "center", color: "#ff8fc3", segments }];
  const lines = userLines(progress), green = lines.filter((line) => line.color === "#57d38c");
  expect(green.length === 2, "double-line-rendering: expected two green straight segments");
  expect(pointDistance(green[0].wayPoints![1] as [number, number], green[1].wayPoints![0] as [number, number]) < 1e-9, "double-line-rendering: reversed stored segment direction swapped the green lane");
}
{
  const progress = makeInitialProgress(lineDef);
  const segments = [{ a: { r: 0, c: 0 }, b: { r: 0, c: 1 } }, { a: { r: 0, c: 1 }, b: { r: 1, c: 1 } }];
  progress.lines = [{ kind: "center", color: "#57d38c", segments }, { kind: "center", color: "#ff8fc3", segments }];
  const lines = userLines(progress), green = lines.filter((line) => line.color === "#57d38c"), pink = lines.filter((line) => line.color === "#ff8fc3");
  expect(pointDistance(green[0].wayPoints![1] as [number, number], green[1].wayPoints![0] as [number, number]) < 1e-9, "double-line-rendering: green corner did not join cleanly");
  expect(pointDistance(pink[0].wayPoints![1] as [number, number], pink[1].wayPoints![0] as [number, number]) < 1e-9, "double-line-rendering: pink corner did not join cleanly");
  expect(pointDistance(green[0].wayPoints![1] as [number, number], pink[0].wayPoints![1] as [number, number]) > 0.04, "double-line-rendering: parallel corner lanes collapsed together");
}
{
  const progress = makeInitialProgress(lineDef);
  const incoming = { a: { r: 1, c: 0 }, b: { r: 1, c: 1 } };
  progress.lines = [
    { kind: "center", color: "#ff8fc3", segments: [incoming, { a: { r: 1, c: 1 }, b: { r: 2, c: 1 } }] },
    { kind: "center", color: "#57d38c", segments: [incoming, { a: { r: 1, c: 1 }, b: { r: 0, c: 1 } }] },
  ];
  const lines = userLines(progress);
  const incomingGreen = lines.find((line) => line.color === "#57d38c" && Math.min(...line.wayPoints!.map((point) => point[1])) < 1);
  const incomingPink = lines.find((line) => line.color === "#ff8fc3" && Math.min(...line.wayPoints!.map((point) => point[1])) < 1);
  expect(incomingGreen && incomingPink, "double-line-rendering: split incoming lanes missing");
  const greenJoin = incomingGreen.wayPoints![1] as [number, number], pinkJoin = incomingPink.wayPoints![1] as [number, number];
  expect(greenJoin[0] < pinkJoin[0], "double-line-rendering: split heuristic did not keep green toward its upper branch and pink toward its lower branch");
}


// Schrodinger's Carry On contains internally scaled authored cage paths with
// non-scaling strokes and direct stock fog-mask references. Thumbnail CSS must
// not turn those strokes into giant black blocks, and fog IDs must be scoped per SVG.
const schrodingerPayload = await archivedPayload("james-sinclair_schrodingers-carry-on.json");
const schrodingerResult = await loadResolvedSudokuPadPayload(schrodingerPayload, { context: { sourceId: "james-sinclair/schrodingers-carry-on", urlSettings: emptySudokuPadUrlSettings() } });
const schrodingerImported = definitionFromSudokuPadImport(schrodingerResult);
expect(schrodingerImported.def.scene, "schrodingers-carry-on: normalized scene missing");
const schrodingerSource = JSON.stringify(schrodingerResult.sourcePuzzle);
expect(schrodingerSource.includes("non-scaling-stroke"), "schrodingers-carry-on: expected non-scaling authored path missing");
expect(schrodingerSource.includes("scale(56 56)"), "schrodingers-carry-on: expected internally scaled authored path missing");
expect(schrodingerSource.includes("fog-mask-fog"), "schrodingers-carry-on: expected authored fog-mask reference missing");
const stylesSource = await readFile(new URL("../src/app/styles.css", import.meta.url), "utf8");
expect(stylesSource.includes(':not([transform*="scale("])'), "preview CSS must preserve non-scaling-stroke on internally scaled authored paths");
const fogMaskSource = await readFile(new URL("../src/sudokupad/fog/fogMasks.ts", import.meta.url), "utf8");
expect(fogMaskSource.includes('[mask="url(#fog-mask-fog)"]'), "authored fog-mask references must be scoped per board");
expect(fogMaskSource.includes('fogEdge.setAttribute("clip-path", `url(#${fogBoardClipId})`)'), "fog gradient must not obscure exterior clues");
expect(fogMaskSource.includes('fogCore.setAttribute("d", opaqueCellPath(fogged))'), "exact hidden cell geometry must not depend on the outline tracer");
expect(fogMaskSource.includes('edgeUses(fogShapeId, false).forEach') && fogMaskSource.indexOf('edgeUses(fogShapeId, false).forEach') < fogMaskSource.indexOf('fogEdge.appendChild(opaqueFog)') && fogMaskSource.includes('opaqueFog.classList.add("fog-mask-black")'), "artwork mask must restore full opacity after the gradient");
expect(fogMaskSource.includes('edgeUses(fogShapeId, true).forEach') && fogMaskSource.indexOf('edgeUses(fogShapeId, true).forEach') < fogMaskSource.indexOf('lightEdge.appendChild(opaqueLight)') && fogMaskSource.includes('opaqueLight.classList.add("fog-mask-white")'), "cover mask must restore full opacity after the gradient");
expect(fogMaskSource.includes('coverRect.setAttribute("mask", `url(#${lightMaskId})`)'), "fog cover must render the restored translucent edge");

// RAT RUN 39: Together Apart has a nontrivial initial fog layout.
const togetherApart = await loadResolvedSudokuPadPayload(await archivedPayload("pja7uaxak9.json"), {
  context: { sourceId: "pja7uaxak9", urlSettings: emptySudokuPadUrlSettings() },
});
expect(togetherApart.scene.fog, "pja7uaxak9: fog missing");
const togetherApartLit = getSudokuPadLitCells(togetherApart.scene);
expect(togetherApart.scene.rows === 11 && togetherApart.scene.cols === 11 && togetherApartLit.length === 6, "pja7uaxak9: initial fog layout changed");

// Imported SVG backgrounds and letter givens must preserve source fidelity.
// Outside-grid artwork/clues are features of the source format, not special cases.
{
  const jungle = await loadResolvedSudokuPadPayload(await archivedPayload("55em9pvc2c.json"), {
    context: { sourceId: "55em9pvc2c", urlSettings: emptySudokuPadUrlSettings() },
  });
  expect(jungle.scene.metadata.bgimage?.startsWith("data:image/svg+xml"), "embedded SVG artwork must survive jungle import");
  const letterGivens = jungle.sourcePuzzle.cells.flatMap((row) => row.map((cell) => cell.value))
    .filter((value): value is string => typeof value === "string" && /[A-Z]/.test(value));
  expect(letterGivens.length > 0, "test fixture needs uppercase letter givens");
  for (let r = 0; r < jungle.scene.rows; r += 1) for (let c = 0; c < jungle.scene.cols; c += 1) {
    const value = jungle.sourcePuzzle.cells[r]?.[c]?.value;
    if (typeof value === "string" && /[A-Z]/.test(value)) {
      expect(jungle.scene.cells[r][c].given === value, "import must preserve the case of authored givens");
    }
  }
}
{
  const lmgRaw = JSON.parse(await readFile(new URL("../public/lmg/puzzles/wu0j06yqei.json", import.meta.url), "utf8")) as { payload: string };
  const robo = await loadResolvedSudokuPadPayload(lmgRaw.payload, {
    context: { sourceId: "wu0j06yqei", urlSettings: emptySudokuPadUrlSettings() },
  });
  expect(typeof robo.scene.metadata.bgimage === "string" && robo.scene.metadata.bgimage.includes("robo-rally"), "external artwork must survive import");
  expect(robo.scene.overlays.length >= 2, "outside frame-setting graphics must survive RoboRally import");
}
{
  const balanced = await loadResolvedSudokuPadPayload(await archivedPayload("g0gb6ifc1r.json"), {
    context: { sourceId: "g0gb6ifc1r", urlSettings: emptySudokuPadUrlSettings() },
  });
  const outsideText = balanced.scene.underlays.filter((graphic) => graphic.text && graphic.center &&
    (graphic.center[0] < 0 || graphic.center[1] < 0 || graphic.center[0] > balanced.scene.rows || graphic.center[1] > balanced.scene.cols));
  expect(outsideText.length > 0, "outside-grid text graphics must survive import into previews");
}

console.log("Reported arrow/fog/preview puzzle import-to-play regressions passed");

// Conflict checking must be conservative about answer-derived information.
// A duplicate in one group disables its whole category, not just that group.
{
  const progress = makeInitialProgress(lineDef);
  const latin = "1234341221434321";
  // Construct a grid with a single repeated row and no column repeats by
  // swapping two values in one column of a valid Latin solution.
  const rowRepeat = latin.split("");
  [rowRepeat[0], rowRepeat[4]] = [rowRepeat[4], rowRepeat[0]];
  const logic = { solution: rowRepeat.join("") };
  const set = (r: number, c: number, value?: string) => { progress.cells[r][c].value = value; };
  const errors = (rules = logic) => computePuzzleConflictCells(progress, rules, 4, 4);
  set(2, 0, "1"); set(2, 1, "1");
  expect(errors().size === 0, "row category must be disabled even in a row without repeats in the solution");
  progress.cells[2][1].notes.center.add("1"); set(2, 1, undefined);
  expect(computePuzzleConflictMarks(progress, logic, 4, 4).size === 0, "disabled row category must also apply to pencilmarks");
  set(3, 0, "1");
  expect(errors().has("2:0") && errors().has("3:0"), "column checking must remain enabled when only rows repeat");
  progress.cells[0][0].notes.corner.add("1");
  expect(computePuzzleConflictMarks(progress, logic, 4, 4).get("0:0")?.has("1"), "column pencilmark conflict must remain enabled");
  const columnRepeat = latin.split("");
  [columnRepeat[0], columnRepeat[1]] = [columnRepeat[1], columnRepeat[0]];
  set(3, 0, undefined); set(2, 1, "1");
  expect(errors({ solution: columnRepeat.join("") }).has("2:0"), "row checks must remain enabled when only columns repeat");
  set(2, 1, undefined); set(3, 0, "1");
  expect(errors({ solution: columnRepeat.join("") }).size === 0, "all columns must be disabled when one column repeats");
  // Region groups are independent of both rows and columns. Choose a valid
  // Latin solution with repeated values in an explicitly defined region.
  const regionLogic = { solution: latin, regions: [[{r:0,c:0},{r:1,c:2}], [{r:2,c:0},{r:3,c:1}]] };
  set(2, 0, "1"); set(3, 0, undefined); set(3, 1, "1");
  expect(computePuzzleConflictCells(progress, regionLogic, 4, 4).size === 0, "region category must be disabled even for a distinct-value solution region");
  expect(computePuzzleConflictCells(progress, {regions: regionLogic.regions}, 4, 4).size === 2, "defined regions without a solution must still be checked");
  progress.cells[3][1].notes.center.add("1"); set(3, 1, undefined);
  expect(!computePuzzleConflictMarks(progress, regionLogic, 4, 4).get("3:1")?.has("1"), "disabled regions must not leak through pencilmarks");
  expect(computePuzzleConflictMarks(progress, {regions: regionLogic.regions}, 4, 4).get("3:1")?.has("1"), "active regions must detect pencilmark conflicts");
  const outline = Array.from({length:16}, (_, i) => ({r:Math.floor(i / 4), c:i % 4}));
  const validRegion = [{r:2,c:0},{r:3,c:1}];
  set(3, 1, "1");
  expect(computePuzzleConflictCells(progress, {solution:latin, regions:[outline, validRegion]}, 4, 4).size === 2, "whole-board outline must be removed before testing region category eligibility");
  expect(computePuzzleConflictCells(progress, {regions:[outline]}, 4, 4).size === 0, "whole-board outline must not act as a region even without a supplied solution");
  set(3, 1, undefined);
  const explicitNoRows = resolvePuzzleCheckerLogic(undefined, undefined, "true");
  set(2, 1, "1");
  expect(computePuzzleConflictCells(progress, explicitNoRows, 4, 4).size === 0, "authored norowcol must be respected");
  expect(computePuzzleConflictCells(progress, {conflictChecker:false}, 4, 4).size === 0, "disabled checker must remain disabled");
  expect(computePuzzleConflictCells(progress, undefined, 4, 4, false).size === 0, "user checker toggle must remain authoritative");
  expect(resolvePuzzleCheckerLogic(logic, latin, undefined)?.solution === latin, "effective solution override must be used");
  const antiKing = { sudokuRules: false, antiKing: true };
  set(2, 1, undefined); set(3, 1, "1");
  expect(computePuzzleConflictCells(progress, antiKing, 4, 4).has("2:0"), "explicit anti-king rules must still be checked");
  const antiKnight = { sudokuRules: false, antiKnight: true };
  set(3, 1, undefined); set(3, 2, "1");
  expect(computePuzzleConflictCells(progress, antiKnight, 4, 4).has("2:0"), "explicit anti-knight rules must still be checked");
  // Custom row/column areas remain authoritative (no inferred full rows).
  set(3, 2, undefined); set(2, 1, "1");
  expect(computePuzzleConflictCells(progress, {rowColAreas: [[{r:2,c:0},{r:2,c:2}]]}, 4, 4).size === 0, "explicit custom row/column areas must not expand to full rows");
}

// Unusable answer keys must not accidentally report success. Dot padding
// stays compatible with imported puzzles whose answer keys omit note cells.
{
  const progress = makeInitialProgress(lineDef);
  progress.cells[0][0].value = "a";
  expect(checkEnteredAnswers(progress, "") === "no-solution", "empty solution");
  expect(checkEnteredAnswers(progress, "................") === "no-solution", "placeholder-only solution");
  expect(checkEnteredAnswers(progress, "123") === "no-solution", "truncated solution");
  expect(checkEnteredAnswers(progress, "A...............") === "correct", "case-insensitive padded solution");
  progress.cells[0][0].value = "B";
  expect(checkEnteredAnswers(progress, "A...............") === "incorrect", "incorrect entry in padded solution");
}

// Verify the exact reported archive payloads without changing any archive files.
for (const [id, file, regionCount] of [
  ["NmLdm7gjPB", "webapp_NmLdm7gjPB.json", 9],
  ["LjtD6LjLRF", "sudoku_LjtD6LjLRF.json", 0],
  ["hHRtRmf448", "sudoku_hHRtRmf448.json", 0],
  ["4awj1whza3", "4awj1whza3.json", 1],
] as const) {
  const imported = await loadResolvedSudokuPadPayload(await archivedPayload(file), {context: {sourceId:id, urlSettings:emptySudokuPadUrlSettings()}});
  const def = definitionFromSudokuPadImport(imported).def;
  const progress = makeInitialProgress(def);
  const logic = def.logic;
  const {rows, cols} = def;
  expect((logic?.regions ?? []).filter((region) => region.length).length === regionCount, `${id}: region fixture changed`);
  const check = () => computePuzzleConflictCells(progress, logic, rows, cols);
  if (id === "4awj1whza3") {
    const solution = logic?.solution;
    expect(solution?.length === rows * cols, `${id}: solution missing`);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) progress.cells[r][c].value = solution![r * cols + c];
    expect(check().size === 0, `${id}: exact solution must have no false conflicts`);
    expect(checkEnteredAnswers(progress, solution) === "correct", `${id}: correct answer key check`);
    const editable = progress.cells.flatMap((row, r) => row.flatMap((cell, c) => cell.given ? [] : [{cell,r,c}]));
    expect(editable.length > 0, `${id}: missing editable cells`);
    const {cell,r,c} = editable[0];
    cell.value = solution![r * cols + ((c + 1) % cols)];
    expect(check().has(`${r}:${c}`), `${id}: genuine row conflict must remain detectable`);
    expect(checkEnteredAnswers(progress, solution) === "incorrect", `${id}: incorrect answer key check`);
  } else {
    expect(!logic?.solution, `${id}: unexpected solution`);
    expect(checkEnteredAnswers(progress, logic?.solution) === "no-solution", `${id}: no solution must not report success`);
    for (const row of progress.cells) for (const cell of row) { cell.value = undefined; cell.given = undefined; }
    progress.cells[0][0].value = "1"; progress.cells[0][1].value = "1";
    expect(check().has("0:0") && check().has("0:1"), `${id}: ordinary row conflicts must still be detected`);
    expect(checkEnteredAnswers(progress, logic?.solution) === "no-solution", `${id}: answer check must remain independent of conflicts`);
    progress.cells[0][1].value = undefined; progress.cells[1][0].value = "1";
    expect(check().has("0:0") && check().has("1:0"), `${id}: ordinary column conflicts must still be detected`);
    progress.cells[1][0].value = undefined;
    if (regionCount) {
      progress.cells[0][0].value = undefined;
      const region = logic!.regions!.find((group) => group.some((a) => group.some((b) => a.r !== b.r && a.c !== b.c)))!;
      const a = region.find((a) => region.some((b) => a.r !== b.r && a.c !== b.c))!;
      const b = region.find((b) => a.r !== b.r && a.c !== b.c)!;
      progress.cells[a.r][a.c].value = "1"; progress.cells[b.r][b.c].value = "1";
      expect(check().has(`${a.r}:${a.c}`) && check().has(`${b.r}:${b.c}`), `${id}: provided irregular regions must still be checked`);
    } else {
      progress.cells[1][1].value = "1";
      expect(check().size === 0, `${id}: do not invent regions for regionless puzzles`);
    }
  }
}
console.log("Reported answer/conflict checker regressions passed");


// Live checker flags are independent. Previews pass neither flag and must
// remove inherited error state as well as avoiding new conflict computation.
{
  const def = createAuthoredPuzzleDefinition({ id: "preview-checkers", rows: 4, cols: 4, meta: {}, subgrid: {r: 2, c: 2} });
  const progress = makeInitialProgress(def);
  progress.cells[0][0].value = "1"; progress.cells[0][1].value = "1";
  progress.cells[1][2].notes.center.add("1");
  const solution = "1234341221434321";
  const wrong = computeWrongDigitCells(progress, solution);
  expect(wrong.size === 1 && wrong.has("0:1"), "wrong-digit checking must not flag the correct half of a conflict");
  expect(checkEnteredAnswers(progress, solution) === "incorrect", "button and live wrong checker agree");
  expect(computeWrongDigitCells(progress, undefined).size === 0 && computeWrongDigitCells(progress, "....").size === 0, "no usable key means no wrong-digit indicators");
  expect(computeWrongDigitCells(progress, "1...............").size === 0, "partial answer must not mark unspecified digits wrong");
  const scene = def.scene!;
  scene.cells[0][0].hasError = true;
  scene.cells[1][2].candidateErrors = ["1"];
  const preview = sceneWithPuzzleProgress(scene, progress, def.logic, false);
  expect(preview.cells.flat().every((cell) => !cell.hasError && !cell.candidateErrors?.length && !cell.pencilmarkErrors?.length), "preview must never display checker errors, including inherited errors");
  const onlyWrong = sceneWithPuzzleProgress(scene, progress, def.logic, false, wrong);
  expect(!onlyWrong.cells[0][0].hasError && onlyWrong.cells[0][1].hasError, "wrong checker must work independently of conflict checker");
  const onlyConflicts = sceneWithPuzzleProgress(scene, progress, def.logic, true);
  expect(onlyConflicts.cells[0][0].hasError && onlyConflicts.cells[0][1].hasError, "conflict checker must still work independently");
  const both = sceneWithPuzzleProgress(scene, progress, def.logic, true, wrong);
  expect(both.cells[0][0].hasError && both.cells[0][1].hasError, "the two checkers must be combined by union");
  const multi = [{rc: {r: 0, c: 0}, value: "10"}];
  expect(computeWrongDigitCells(progress, undefined, multi).has("0:0"), "structured creator answer keys support multi-character digits");
  expect(checkEnteredAnswers(progress, undefined, multi) === "incorrect", "structured answer button uses same key");
  const gridSource = await readFile(new URL("../src/ui/GridCanvas.tsx", import.meta.url), "utf8");
  expect(gridSource.includes("!previewMode && (conflictCheckerEnabled ?? theme.conflictChecker)") && gridSource.includes("!previewMode && wrongDigitCheckerEnabled"), "preview must suppress both live checkers");
  const themeSource = await readFile(new URL("../src/app/theme.tsx", import.meta.url), "utf8");
  expect(themeSource.includes("wrongDigitChecker: false") && themeSource.includes("parsed.wrongDigitChecker === true") && themeSource.includes("setWrongDigitChecker(next.wrongDigitChecker)"), "wrong checker must default off and sync through existing settings");
}

// Candidate autofill is a snapshot operation on currently entered big digits.
// Both note types share candidate logic and one undoable action in the page.
for (const kind of ["center", "corner"] as const) {
  const other = kind === "center" ? "corner" : "center";
  const def = createAuthoredPuzzleDefinition({ id: "autofill", rows: 4, cols: 4, meta: {}, subgrid: {r: 2, c: 2} });
  const progress = makeInitialProgress(def);
  progress.selection = [];
  progress.cells[0][0].given = "1"; progress.cells[0][0].value = "1";
  progress.cells[0][2].value = "2";
  progress.cells[3][1].value = "3";
  progress.cells[1][1].notes[kind].add("4");
  progress.cells[1][1].notes[other].add("2");
  progress.cells[1][1].highlights.push("#ff0000");
  progress.cells[0][0].notes[kind].add("4");
  const symbols = inferAutofillSymbols(def, progress);
  expect(symbols?.join("") === "1234", "4x4 alphabet");
  const patches = pencilmarkAutofillPatches(def, progress, symbols, kind);
  expect(patches.every((patch) => patch.path[0] === "cells" && patch.path[3] === "notes" && patch.path[4] === kind), "autofill only edits the requested note type");
  const filled = patches.reduce((state, patch) => applyPatchShared(state, patch), progress);
  expect([...filled.cells[0][1].notes[kind]].join("") === "4", "row/column/box exclusions");
  expect([...filled.cells[1][1].notes[kind]].join("") === "24", "existing notes are replaced by all eligible values");
  expect(filled.cells[1][1].notes[other].has("2") && filled.cells[1][1].highlights[0] === "#ff0000", "other notes and highlights remain unchanged");
  expect(filled.cells[0][0] === progress.cells[0][0] && filled.cells[0][2] === progress.cells[0][2], "never modify givens or filled cells");
  expect(pencilmarkAutofillPatches(def, filled, symbols, kind).length === 0, "idempotent fill must not add undo history");
  const undone = [...patches].reverse().reduce((state, patch) => applyPatchShared(state, invertPatch(patch)), filled);
  expect([...undone.cells[1][1].notes[kind]].join("") === "4" && undone.cells[0][1].notes[kind].size === 0, "undo restores original notes");
  const redone = patches.reduce((state, patch) => applyPatchShared(state, patch), undone);
  expect([...redone.cells[1][1].notes[kind]].join("") === "24", "redo restores all autofilled marks");
  // Selection restricts destinations only: outside digits still constrain the
  // selected cells, and outside notes, even incorrect ones, are untouched.
  progress.cells[2][2].notes[kind].add("1");
  const selected = {...progress, selection: [{r:1,c:1},{r:0,c:1},{r:0,c:0},{r:0,c:2},{r:1,c:1}]};
  const selectedPatches = pencilmarkAutofillPatches(def, selected, symbols, kind);
  expect(selectedPatches.length === 2, "fill each selected empty cell once and skip selected digits/givens");
  const selectedFilled = selectedPatches.reduce((state, patch) => applyPatchShared(state, patch), selected);
  expect([...selectedFilled.cells[0][1].notes[kind]].join("") === "4" && [...selectedFilled.cells[1][1].notes[kind]].join("") === "24", "selected notes are replaced using digits from the entire grid");
  expect(selectedFilled.cells[2][2] === selected.cells[2][2] && selectedFilled.selection === selected.selection, "unselected notes and selection are preserved");
  expect(pencilmarkAutofillPatches(def, {...progress, selection:[{r:0,c:0},{r:0,c:2}]}, symbols, kind).length === 0, "selection with no eligible cells must not fall back to whole-grid fill");
  // A tool-to-key drag adds only that symbol, without replacing other notes.
  const dragProgress = {...progress, selection:[{r:0,c:1},{r:1,c:1},{r:0,c:0},{r:0,c:2}]};
  const dragPatches = pencilmarkAutofillPatches(def, dragProgress, symbols, kind, "2");
  expect(dragPatches.length === 1 && dragPatches[0].path[1] === 1 && dragPatches[0].path[2] === 1, "single-symbol fill only in selected eligible cells");
  const dragFilled = dragPatches.reduce((state, patch) => applyPatchShared(state, patch), dragProgress);
  expect(dragFilled.cells[1][1].notes[kind].has("2") && dragFilled.cells[1][1].notes[kind].has("4"), "drag fill preserves existing marks");
  expect(dragFilled.cells[1][1].notes[other] === dragProgress.cells[1][1].notes[other] && dragFilled.cells[0][1] === dragProgress.cells[0][1], "drag preserves other note type and ineligible cells");
  expect(pencilmarkAutofillPatches(def, dragFilled, symbols, kind, "2").length === 0, "repeated drag is a no-op, not a toggle");
  const dragUndone = [...dragPatches].reverse().reduce((state, patch) => applyPatchShared(state, invertPatch(patch)), dragFilled);
  expect(!dragUndone.cells[1][1].notes[kind].has("2") && dragUndone.cells[1][1].notes[kind].has("4"), "drag undo restores previous marks");
  const allDrag = pencilmarkAutofillPatches(def, progress, symbols, kind, "2");
  expect(allDrag.length > dragPatches.length && allDrag.every((patch) => (patch.next as Set<string>).has("2")), "no selection fills the whole eligible board");
  expect(pencilmarkAutofillPatches(def, progress, symbols, kind, "9").length === 0, "symbol outside known puzzle alphabet does not fill");
  const blocked = makeInitialProgress(def);
  blocked.selection = [{r:0,c:0}];
  blocked.cells[0][0].notes[kind].add("4");
  blocked.cells[0][1].value = "1"; blocked.cells[0][2].value = "2"; blocked.cells[0][3].value = "3"; blocked.cells[1][0].value = "4";
  const cleared = pencilmarkAutofillPatches(def, blocked, symbols, kind);
  expect(cleared.length === 1 && (cleared[0].next as Set<string>).size === 0, "replace stale notes even when no candidates remain");
  const pageSource = await readFile(new URL("../src/ui/PuzzlePage.tsx", import.meta.url), "utf8");
  const icon = kind === "center" ? "IconToolCenter" : "IconToolCorner";
  expect(pageSource.includes(`onHold={!editor && !selectiveEraseMode && !data.progress.paused && data.progress.status !== "complete" ? () => autofillNotes("${kind}") : undefined}`) && pageSource.includes(`holdMs={500}><${icon} /></SolverTapButton>`) && !pageSource.includes('IconAutofillCenter'), "hold existing pencilmark tool to autofill; no extra button or selective erase interference");
  expect(pageSource.includes('applyPatches(pencilmarkAutofillPatches(current.def, current.progress, symbols, kind));') && pageSource.includes('applyPatches(pencilmarkAutofillPatches(current.def, progress, symbols, kind, symbol));') && pageSource.includes(`(symbol) => autofillOneNote("${kind}", symbol)`), "all autofill patches go through one history-recording action");
  const authored = createAuthoredPuzzleDefinition({ id: "authored-marks", rows: 4, cols: 4, meta: {}, subgrid: {r: 2, c: 2} });
  const authoredProgress = makeInitialProgress(authored);
  authoredProgress.selection = [{r:0,c:0}];
  const authoredCell = authored.scene!.cells[0][0];
  authoredCell[kind === "center" ? "givenCentremarks" : "givenCornermarks"] = ["1"];
  expect(pencilmarkAutofillPatches(authored, authoredProgress, symbols, kind).length === 0, "preserve authored marks of the requested type");
  expect(pencilmarkAutofillPatches(authored, authoredProgress, symbols, other).length === 1, "authored marks do not block autofill of the other type");
  const noRegions = {...def, logic: {regions: []}};
  const markAt = (puzzle: typeof def, r: number, c: number) => pencilmarkAutofillPatches(puzzle, progress, symbols, kind).find((patch) => patch.path[1] === r && patch.path[2] === c)?.next as Set<string> | undefined;
  expect(markAt(noRegions, 1, 1)?.has("1"), "undefined regions must not invent box exclusions");
  const outlined = {...def, logic: {regions: [Array.from({length:16}, (_, i) => ({r: Math.floor(i/4), c: i%4}))]}};
  expect(markAt(outlined, 1, 1)?.has("1"), "whole-board outline is not an exclusion group");
  const irregular = {...def, logic: {regions: [[{r:0,c:0},{r:2,c:2}]]}};
  expect(!markAt(irregular, 2, 2)?.has("1"), "irregular authored regions exclude digits");
  const rowsDisabled = {...def, logic: {solution: "3234141221434321", regions: []}};
  expect(markAt(rowsDisabled, 0, 1)?.has("2"), "a duplicate solution row disables every row, including autofill");
  const knight = {...def, logic: {sudokuRules:false, antiKnight:true}};
  expect(!markAt(knight, 1, 2)?.has("1"), "anti-knight constraints exclude candidates independently of rows/columns");
  const king = {...def, logic: {sudokuRules:false, antiKing:true}};
  expect(!markAt(king, 1, 1)?.has("1"), "anti-king constraints exclude candidates");
  const exterior = {...def, logic: {rowColCells: [{r:0,c:0},{r:0,c:1}]} };
  expect(!markAt(exterior, 1, 1), "explicit notes-cell domains are excluded");
  const groups = {...def, logic: {rowColAreas: [[{r:0,c:0},{r:0,c:1}]]}};
  expect(!markAt(groups, 1, 1), "explicit separate grid areas do not fill notes cells");
  const noRows = {...def, logic: {sudokuRules:false, regions:[]}};
  expect(markAt(noRows, 1, 1)?.size === 4, "disabled uniqueness rules must not eliminate candidates");
  expect(parseAutofillSymbols("0-9")?.length === 10 && parseAutofillSymbols("A-D")?.join("") === "ABCD" && parseAutofillSymbols("1, 3, 10")?.join(",") === "1,3,10", "custom alphabet parsing");
  const wide = createAuthoredPuzzleDefinition({id:"wide",rows:3,cols:4,meta:{},digitRange:{min:3,max:12}});
  expect(inferAutofillSymbols(wide,makeInitialProgress(wide))?.join(",") === "3,4,5,6,7,8,9,10,11,12", "custom creator digit range");
  const variant = {...def, logic:{sudokuRules:false, constraints:[{id:"odd",type:"odd",cells:[{r:1,c:0}]},{id:"pair",type:"difference",difference:1,cells:[{r:0,c:0},{r:0,c:1}]}]}};
  expect([...markAt(variant,1,0)!].join("") === "13" && [...markAt(variant,0,1)!].join("") === "2", "structured creator parity and pair constraints");
  const fog = {...def, scene:{...def.scene!, fog:{initialLightCells:[[0,0],[0,1],[1,1]] as [number,number][],triggerLinks:[],triggerEffects:[]}}};
  // Prevent the hidden authored given from acting as a player lamp.
  const fogProgress = makeInitialProgress(fog);
  fogProgress.selection = [];
  fogProgress.cells[0][2].given = "2";
  fogProgress.cells[0][2].value = undefined;
  fogProgress.cells[0][0].given = "1";
  const fogPatches = pencilmarkAutofillPatches(fog, fogProgress, symbols, kind);
  const fogAt = (r: number, c: number) => fogPatches.find((patch) => patch.path[1] === r && patch.path[2] === c)?.next as Set<string> | undefined;
  expect(fogPatches.length === 14 && fogAt(3,3)?.size === 4, "fill all empty cells, including under fog, without editing givens");
  expect(fogAt(0,1)?.has("2") && !fogAt(0,1)?.has("1"), "hidden givens must not exclude marks; visible givens must");
  expect(fogAt(1,1)?.has("2") && !fogAt(1,1)?.has("1"), "partially revealed boxes still exclude visible givens from revealed diagonal box peers");
  const fogDrag = pencilmarkAutofillPatches(fog, fogProgress, symbols, kind, "2");
  expect(fogDrag.length === 14 && fogDrag.every((patch) => (patch.next as Set<string>).has("2")), "single-symbol fill includes fog-covered cells without consulting hidden givens");
  const blockedDrag = pencilmarkAutofillPatches(fog, fogProgress, symbols, kind, "1");
  expect(!blockedDrag.some((patch) => patch.path[1] === 1 && patch.path[2] === 1) && blockedDrag.some((patch) => patch.path[1] === 3 && patch.path[2] === 3), "single-symbol fill respects partially revealed boxes");
  const fogSelected = {...fogProgress, selection:[{r:1,c:0},{r:3,c:3}]};
  expect(pencilmarkAutofillPatches(fog, fogSelected, symbols, kind).length === 2, "selection can target only fog-covered cells");
  // Use the candidate engine directly with an explicit mask: wrong player
  // digits can remain over fog without lighting it. They are still visible.
  fogProgress.cells[3][3].value = "3";
  fogProgress.cells[0][2].value = "2"; // mirrored hidden given is not a player digit
  const masked = computePuzzleCandidates(fogProgress, def.logic, 4, 4, symbols, new Set(["0:0", "0:1"]));
  expect(!masked.get("2:3")?.has("3") && !masked.get("2:2")?.has("3"), "player digits in fog constrain column and box peers");
  expect(masked.get("0:1")?.has("2"), "a hidden given mirrored into progress.value is not a visible digit");
  const anti = computePuzzleCandidates(fogProgress, {global:["antiknight"], regions:[]}, 4, 4, symbols, new Set(["0:0", "0:1"]));
  expect(!anti.get("2:1")?.has("1") && !anti.get("1:2")?.has("3"), "explicit global anti-knight applies between revealed and fog-covered cells");
  const disabledAnti = computePuzzleCandidates(fogProgress, {global:["antiknight"], antiKnight:false, regions:[]}, 4, 4, symbols, new Set(["0:0", "0:1"]));
  expect(disabledAnti.get("2:1")?.has("1"), "explicitly disabled anti-knight takes precedence");
  const importedCage = {...def, meta:{...def.meta, creatorPuzzle:false}, logic:{regions:[]}, scene:{...def.scene!, metadata:{...def.scene!.metadata, rules:"Digits cannot repeat in cages."}, cages:[{style:"killer",cells:[[0,0],[2,2]] as [number,number][]}]}};
  expect(!(pencilmarkAutofillPatches(importedCage, progress, symbols, kind).find((patch) => patch.path[1] === 2 && patch.path[2] === 2)?.next as Set<string>).has("1"), "recognized killer rules apply to killer-style cages without an explicit unique flag");
  const hiddenCage = {...importedCage, scene:{...importedCage.scene, fog:{initialLightCells:[[0,0],[0,1]] as [number,number][],triggerLinks:[{triggerCells:[[3,0]] as [number,number][],effectCells:[[2,2]] as [number,number][] }],triggerEffects:[]}}};
  expect((pencilmarkAutofillPatches(hiddenCage, progress, symbols, kind).find((patch) => patch.path[1] === 2 && patch.path[2] === 2)?.next as Set<string>).has("1"), "do not infer uniqueness from concealed killer cages");
}
console.log("Preview isolation, wrong digit checker and center/corner pencilmark autofill regressions passed");
