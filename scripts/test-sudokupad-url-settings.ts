import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  effectiveSudokuPadImportContext, loadSudokuPadForApp, needsArchivePresentationRecovery,
  rehydrateImportedSudokuPadDefinition, sudokuPadImportContextKey, withArchivePresentationSettings,
} from "../src/sudokupad/app/coreAdapter";
import { sudokuPadBoardClassNames } from "../src/sudokupad/app/boardClasses";
import { emptySudokuPadUrlSettings } from "../src/sudokupad/loader/urlSettings";
import { definitionForPersistence } from "../src/sudokupad/migration/puzzleDefinition";
import { makeInitialProgress } from "../src/core/scl";
import { sceneWithPuzzleProgress } from "../src/sudokupad/app/progressScene";

async function archived(folder: string, id: string) {
  const cached = JSON.parse(await readFile(new URL(`../public/${folder}/puzzles/${id}.json`, import.meta.url), "utf8")) as { sourceId: string; payload: string };
  const manifest = JSON.parse(await readFile(new URL(`../public/${folder}/${folder === "archive" ? "archive" : "lmg"}-manifest.json`, import.meta.url), "utf8")) as { entries: Array<{ sourceId: string; sudokuPadUrl: string }> };
  const entry = manifest.entries.find((item) => item.sourceId === cached.sourceId && item.sudokuPadUrl.includes("setting-nogrid"));
  assert.ok(entry, `${id}: catalog link missing`);
  return { ...cached, sudokuPadUrl: entry.sudokuPadUrl };
}
const originalFetch = globalThis.fetch;
let fetches = 0;
// All archive preview/import and offline recovery tests must use local payloads.
globalThis.fetch = async () => { fetches++; throw new Error("unexpected network request"); };
try {
  for (const [folder, id] of [["archive", "a48228snwx"], ["archive", "fvdkiaq6vi"], ["archive", "w51sf3oxio"], ["lmg", "t1b0ic951k"], ["lmg", "fx41qqib2j"]]) {
    const row = await archived(folder, id);
    console.log("Testing", folder, id);
    const plain = await loadSudokuPadForApp(row.sourceId, { preloadedPayload: row.payload });
    const direct = await loadSudokuPadForApp(row.sudokuPadUrl, { preloadedPayload: row.payload });
    const imported = await loadSudokuPadForApp(row.sourceId, { preloadedPayload: row.payload, archiveUrl: row.sudokuPadUrl });
    assert.equal(imported.key, plain.key, `${id}: preserve storage ID`);
    assert.equal(imported.def.sourceId, plain.def.sourceId);
    assert.ok(plain.def.scene && imported.def.scene && direct.def.scene);
    assert.equal(plain.def.scene.renderSettings.noGrid, false);
    assert.equal(imported.def.scene.renderSettings.noGrid, true);
    assert.deepEqual(imported.def.scene, direct.def.scene, `${id}: archive and direct import must render the same`);
    assert.deepEqual(imported.def.logic, plain.def.logic);
    assert.deepEqual({ ...imported.def.scene, renderSettings: plain.def.scene.renderSettings }, plain.def.scene, `${id}: all other scene properties unchanged`);
    assert.ok(sudokuPadBoardClassNames(imported.def.scene).includes("setting-nogrid"));
    const live = sceneWithPuzzleProgress(imported.def.scene, makeInitialProgress(imported.def), imported.def.logic, true);
    assert.ok(sudokuPadBoardClassNames(live).includes("setting-nogrid"));
    assert.notEqual(sudokuPadImportContextKey(plain.def), sudokuPadImportContextKey(imported.def));

    // Old archive records lost the context but retained the original link.
    const old = { ...plain.def, meta: { ...plain.def.meta, archiveSudokuPadUrl: row.sudokuPadUrl } };
    assert.ok(needsArchivePresentationRecovery(old));
    assert.equal(sudokuPadImportContextKey(old), sudokuPadImportContextKey(imported.def));
    const restored = await rehydrateImportedSudokuPadDefinition(definitionForPersistence(old));
    assert.deepEqual(restored.scene, imported.def.scene);
    assert.deepEqual(restored.logic, imported.def.logic);
    assert.equal(restored.id, old.id);
    assert.equal(restored.sourcePayload, old.sourcePayload);
    assert.deepEqual(restored.meta, old.meta);
    assert.equal(needsArchivePresentationRecovery(restored), false);
    assert.strictEqual(await rehydrateImportedSudokuPadDefinition(restored), restored);
    assert.deepEqual((await rehydrateImportedSudokuPadDefinition(old)).scene, imported.def.scene, "recover existing hydrated scene too");
    assert.deepEqual((await rehydrateImportedSudokuPadDefinition(definitionForPersistence(imported.def))).scene, imported.def.scene);

    const ordinary = await loadSudokuPadForApp(row.sourceId, { preloadedPayload: row.payload, archiveUrl: `https://sudokupad.app/${row.sourceId}` });
    assert.deepEqual(ordinary.def, plain.def, "ordinary URL must not change any definition field");
    assert.strictEqual(await rehydrateImportedSudokuPadDefinition(plain.def), plain.def);
  }
  const row = await archived("archive", "a48228snwx");
  const link = `https://sudokupad.app/${row.sourceId}?setting-nogrid=0&setting-dashedgrid=1&puzzlefont=sevensegment`;
  const { def } = await loadSudokuPadForApp(row.sourceId, { preloadedPayload: row.payload, archiveUrl: link });
  assert.equal(def.scene?.renderSettings.noGrid, false);
  assert.equal(def.scene?.renderSettings.dashedGrid, true);
  assert.equal(def.scene?.renderSettings.puzzleFont, "sevensegment");
  const saved = { ...def, meta: { ...def.meta, archiveSudokuPadUrl: row.sudokuPadUrl } };
  assert.equal(needsArchivePresentationRecovery(saved), false, "an explicitly disabled grid setting must not be overwritten by archive metadata");
  assert.equal(effectiveSudokuPadImportContext(saved).urlSettings.render.noGrid, false);
  const settings = withArchivePresentationSettings({ ...emptySudokuPadUrlSettings(), packIndex: 2 }, `${row.sudokuPadUrl}#puzzle1`);
  assert.equal(settings.packIndex, 2, "recover rendering settings without changing pack selection");
  assert.equal(settings.render.noGrid, true);
  const empty = emptySudokuPadUrlSettings();
  assert.strictEqual(withArchivePresentationSettings(empty, "https://example.com/puzzle?setting-nogrid"), empty);
  assert.strictEqual(withArchivePresentationSettings(empty, "invalid url"), empty);
  assert.equal(fetches, 0);
  // Definition/metadata refresh by stable ID retains the stored URL settings.
  globalThis.fetch = async () => new Response(row.payload);
  const refreshed = await loadSudokuPadForApp(row.sourceId, { urlSettings: effectiveSudokuPadImportContext(def).urlSettings });
  assert.deepEqual(refreshed.def.scene, def.scene);
  assert.equal(refreshed.key, def.id);
} finally {
  globalThis.fetch = originalFetch;
}
console.log("SudokuPad URL settings: archive/direct parity, explicit false, font/grid settings, offline recovery, stable IDs, refresh and unchanged ordinary scenes PASS");
