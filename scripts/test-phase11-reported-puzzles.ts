import { readFile } from "node:fs/promises";
import { definitionFromSudokuPadImport } from "../src/sudokupad/app/coreAdapter";
import { loadResolvedSudokuPadPayload } from "../src/sudokupad/loader/importPuzzle";
import { emptySudokuPadUrlSettings } from "../src/sudokupad/loader/urlSettings";
import { sceneWithPuzzleProgress } from "../src/sudokupad/app/progressScene";
import { makeInitialProgress } from "../src/core/scl";
import { getSudokuPadLitCells } from "../src/sudokupad/fog/fogState";
import { createAuthoredPuzzleDefinition } from "../src/sudokupad/creator/nativeAuthoring";
import { computePuzzleConflictCells, computePuzzleConflictMarks } from "../src/sudokupad/app/conflicts";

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
