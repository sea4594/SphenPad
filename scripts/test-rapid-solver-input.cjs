// Exercise the actual solver handlers without allowing React to rerender between inputs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const page = read('src/ui/PuzzlePage.tsx');
const ast = ts.createSourceFile('PuzzlePage.tsx', page, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function find(predicate, node = ast) {
  if (predicate(node)) return node;
  return ts.forEachChild(node, (child) => find(predicate, child));
}
const compile = (source) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const extract = (name) => {
  const fn = find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(fn, `Missing ${name}`);
  return fn.getText(ast);
};
const names = ['rcKey', 'sameSelection', 'segKey', 'isPatchLike', 'toPatchEntry', 'normalizeSelection', 'toHistoryEntry', 'toHistorySelection', 'selectionOnlyTransition', 'isSelectionOnlyHistoryEntry', 'makeSelectionHistoryEntry', 'normalizeUndoSelectionHistory', 'normalizeRedoSelectionHistory', 'splitTrailingSelectionHistory', 'withTrailingSelectionHistoryEntry', 'normalizeSelectionHistories', 'symbolSortRank', 'compareSymbols', 'maybePromoteToInProgress', 'persist', 'applyPatches', 'pushPatch', 'applySessionPatches', 'pushSessionPatch', 'updateSessionField', 'persistHistory', 'flushHeldHistory', 'undo', 'redo', 'stopHoldRepeat', 'startHoldRepeat', 'runHoldAction', 'setSelection', 'setActiveTool', 'applyDigit', 'selectMatchingCells', 'clearFeatureType', 'handleBackspace', 'onLineTapCell', 'onLineTapEdge', 'onLineStroke'];
const keyboardEffect = find((node) => ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('const toolCycle:'));
assert.ok(keyboardEffect, 'Missing keyboard listener');
const undoModule = { exports: {} };
new Function('exports', compile(read('src/core/undo.ts')))(undoModule.exports);
const geometryModule = { exports: {} };
new Function('exports', compile(read('src/core/solverLineGeometry.ts')))(geometryModule.exports);
const makeCell = () => ({ notes: { center: new Set(), corner: new Set(), candidates: new Set() }, highlights: [] });
const initial = { def: {}, updatedAt: 1, undo: [], redo: [], progress: {
  cells: Array.from({ length: 2 }, () => Array.from({ length: 3 }, makeCell)), selection: [{ r: 0, c: 0 }], activeTool: 'value', entryMode: 'value', status: 'in_progress', paused: false, totalMillis: 0, multiSelect: false, alphabetMode: false, alphabetPage: 0, highlightPalettePage: 0, lines: [], lineCenterMarks: [], lineEdgeMarks: [], linePaletteColor: '#000000', lineDoubleMode: false,
} };
const ref = (current = null) => ({ current });
const latestDataRef = ref(initial), undoRef = ref(), redoRef = ref();
const writes = [], listeners = new Map(), timers = new Map();
let timerId = 0, clock = 0;
const schedule = (fn, delay, interval = false) => { const id = ++timerId; timers.set(id, { fn, delay, at: clock + delay, interval }); return id; };
function advance(ms) {
  const end = clock + ms;
  while (true) {
    const entry = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!entry) break;
    const [id, t] = entry; clock = t.at;
    if (t.interval) t.at += t.delay; else timers.delete(id);
    t.fn();
  }
  clock = end;
}
const scope = {
  ...undoModule.exports, ...geometryModule.exports, latestDataRef, undoRef, redoRef, data: initial, // intentionally stale render snapshot
  key: 'test', loadedPuzzleKey: 'test', requestedCreatorPlaytest: false, editor: false,
  setData: () => {}, upsertPuzzle: async (_, next, options) => { writes.push({ next, sync: options.sync }); },
  setCompletionOpen: () => {}, setPauseMenuOpen: () => {}, isSolved: () => false, puzzleSolution: () => undefined,
  lineSettingsOpen: false, setLineSettingsOpen: () => {}, selectiveEraseModeRef: ref(false), setSelectiveEraseMode: () => {}, AUTO_IN_PROGRESS_MILLIS: 5000,
  holdDelayRef: ref(), holdIntervalRef: ref(), activeHoldRef: ref(), activeHoldKeyRef: ref(), holdSaveTimerRef: ref(), holdSyncPendingRef: ref(false),
  window: { setTimeout: (f, ms) => schedule(f, ms), setInterval: (f, ms) => schedule(f, ms, true), clearTimeout: (id) => timers.delete(id), clearInterval: (id) => timers.delete(id), addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: (name) => listeners.delete(name) },
};
const source = names.map(extract).join('\n') + '\nconst installKeyboard = ' + keyboardEffect.arguments[0].getText(ast) + ';';
const api = new Function(...Object.keys(scope), `${compile(source)}\nreturn { ${names.join(',')}, installKeyboard };`)(...Object.values(scope));
undoRef.current = api.undo; redoRef.current = api.redo; api.installKeyboard();
const key = (key, extra = {}) => listeners.get('keydown')({ key, preventDefault() {}, ...extra });
const up = (key) => listeners.get('keyup')({ key });
const progress = () => latestDataRef.current.progress;
key('c'); key('1'); key('2'); key('ArrowRight'); key('3'); key('x'); key('4'); key('ArrowRight'); key('z'); key('5'); key('ArrowDown'); key('6');
assert.deepEqual([...progress().cells[0][0].notes.center], ['1','2']);
assert.deepEqual([...progress().cells[0][1].notes.center], ['3']);
assert.deepEqual([...progress().cells[0][1].notes.corner], ['4']);
assert.equal(progress().cells[0][2].value, '5');
assert.equal(progress().cells[1][2].value, '6');
key('Backspace'); key('ArrowUp'); key('Backspace');
assert.equal(progress().cells[1][2].value, undefined);
assert.equal(progress().cells[0][2].value, undefined);
key(' '); key(' '); key(' ', { ctrlKey: true });
assert.equal(progress().activeTool, 'corner', 'rapid cycling must use latest tool');
api.updateSessionField('alphabetMode', (value) => !value);
api.updateSessionField('alphabetPage', (value) => (value + 1) % 3);
api.updateSessionField('alphabetPage', (value) => (value + 1) % 3);
key('1'); assert.ok(progress().cells[0][2].notes.corner.has('S'));
api.setActiveTool('line');
api.onLineTapCell({ r: 0, c: 0 }); api.onLineTapCell({ r: 0, c: 1 }); api.onLineTapCell({ r: 0, c: 0 });
assert.equal(progress().lineCenterMarks.length, 2); assert.equal(progress().lineCenterMarks[0].kind, 'x');
api.onLineTapEdge({r:0,c:0},{r:0,c:1}); api.onLineTapEdge({r:1,c:0},{r:1,c:1});
assert.equal(progress().lineEdgeMarks.length, 2);
api.onLineTapEdge({r:0,c:0},{r:0,c:1});
assert.equal(progress().lineEdgeMarks[0].kind, 'circle', 'interior edge X cycles to O');
api.onLineTapEdge({r:0,c:0},{r:0,c:1});
assert.equal(progress().lineEdgeMarks.length, 1, 'interior edge O cycles to empty');
const a={r:0,c:0}, corner={r:0,c:0}, perimeter={r:0,c:.5};
api.onLineTapEdge(a,a,corner); api.onLineTapEdge(a,a,perimeter);
assert.equal(progress().lineEdgeMarks.length,3,'corner and perimeter markers are distinct');
api.onLineTapEdge(a,a,corner);
assert.equal(progress().lineEdgeMarks.length,2,'corner toggles off without changing perimeter marker');
assert.deepEqual(progress().lineEdgeMarks.at(-1).point,perimeter);
api.onLineStroke([{a:{r:0,c:0},b:{r:0,c:1}}], 'center', 'draw'); api.onLineStroke([{a:{r:1,c:0},b:{r:1,c:1}}], 'center', 'draw');
assert.equal(progress().lines.length, 2);
const beforeCrossGrid = progress().lines;
api.onLineStroke([{a:{r:0,c:0},b:{r:0,c:.5}}], 'center', 'erase');
assert.deepEqual(progress().lines[0].segments, [{a:{r:0,c:.5},b:{r:0,c:1}}]);
const afterCrossGrid = progress().lines;
api.undo(); assert.deepEqual(progress().lines, beforeCrossGrid, 'cross-grid erase must undo as one action');
api.redo(); assert.deepEqual(progress().lines, afterCrossGrid, 'cross-grid erase must redo as one action');

api.setActiveTool('value'); api.setSelection([{r:1,c:1}]);
for(let i = 0; i < 30; i++) api.applyDigit(String(i % 9 + 1));
const before = latestDataRef.current, beforeWrites = writes.length;
key('n'); advance(180 + 40 * 19); up('n');
assert.equal(latestDataRef.current.undo.length, before.undo.length - 21, 'hold must apply all 21 history steps');
assert.ok(writes.length - beforeWrites < 10, 'continuous hold must batch background saves');
assert.equal(writes.at(-1).next, latestDataRef.current, 'release must save the final exact snapshot');
assert.equal(writes.at(-1).sync, true);
key('m'); advance(180 + 40 * 19); up('m');
assert.equal(latestDataRef.current.undo.length, before.undo.length);
assert.deepEqual(progress().cells, before.progress.cells, 'redo must recover every rapid edit');
assert.ok(latestDataRef.current.updatedAt > before.updatedAt);
const afterRelease = latestDataRef.current; advance(1000); assert.equal(latestDataRef.current, afterRelease, 'no extra history steps after release');
key('n'); key('m'); key('n', { repeat: true }); up('m'); up('n');
assert.deepEqual(progress().cells, before.progress.cells, 'native repeat must not hijack a newer hold');
const paper = read('src/ui/playableGridPaper.ts');
assert.match(paper, /insertBefore\(paper, svg\.querySelector\([^\n]+data-sphenpad-fog-root="cover"/);
console.log('Rapid solver input: same-render keys, tool/selection changes, line edits, 21-step held undo/redo, and final sync passed');

// Exercise actual solver mutations through the same pointer controller as the
// UI, with no React rerender, no synthetic click and no pause after a hold.
const pointerModule = { exports: {} };
new Function('exports', 'setTimeout', 'clearTimeout', compile(read('src/ui/solverTap.ts')))(pointerModule.exports, scope.window.setTimeout, scope.window.clearTimeout);
const buttonTarget = { isConnected: true, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 50, bottom: 50 }) };
const pointer = { pointerId: 1, button: 0, currentTarget: buttonTarget, clientX: 20, clientY: 20, preventDefault() {} };
const button = (onTap, onHold) => pointerModule.exports.createSolverTapHandlers(() => ({onTap, onHold}));
const tap = (handler) => { handler.onPointerDown(pointer); handler.onPointerUp(pointer); };
latestDataRef.current = {...initial, undo: [], redo: [], progress: {...initial.progress, cells: Array.from({length: 2}, () => Array.from({length: 3}, makeCell))}};
const valueTool = button(() => api.setActiveTool('value'));
const centerTool = button(() => api.setActiveTool('center'));
const cornerTool = button(() => api.setActiveTool('corner'));
const digit = (d) => button(() => api.applyDigit(d), () => api.selectMatchingCells(d));
const d1 = digit('1'), d2 = digit('2'), d3 = digit('3'), d4 = digit('4'), d5 = digit('5'), d6 = digit('6');
const aCell = button(() => api.setSelection([{r:0,c:0}]));
const bCell = button(() => api.setSelection([{r:0,c:1}]));
const cCell = button(() => api.setSelection([{r:0,c:2}]));
for (let i=0;i<12;i++) {
  tap(valueTool); tap(aCell); tap(d1); tap(bCell); tap(d1);
  tap(cCell); d1.onPointerDown(pointer); advance(600); d1.onPointerUp(pointer);
  assert.deepEqual(progress().selection, [{r:0,c:0},{r:0,c:1}], 'hold must select both 1s');
  tap(d2); tap(centerTool); tap(cCell); tap(d3); tap(d4);
  tap(cornerTool); tap(d5); tap(d6);
  assert.equal(progress().cells[0][0].value,'2'); assert.equal(progress().cells[0][1].value,'2');
  assert.deepEqual([...progress().cells[0][2].notes.center],['3','4']);
  assert.deepEqual([...progress().cells[0][2].notes.corner],['5','6']);
  // Reset just the test fixture, with no interaction delay between iterations.
  latestDataRef.current = {...initial, undo: [], redo: [], progress: {...initial.progress, cells: Array.from({length: 2}, () => Array.from({length: 3}, makeCell))}};
}
console.log('Mixed pointer solver sequence: 12 rapid tool/digit/selection cycles with immediate post-hold edits passed');

// A normal delete chooses exactly one feature class for the whole selection.
for (const kind of ['center', 'corner']) {
  const other = kind === 'center' ? 'corner' : 'center';
  const cells = Array.from({length: 2}, () => Array.from({length: 3}, makeCell));
  cells[0][0].notes[kind].add('1');
  cells[0][1].value = '2'; cells[0][1].notes[kind].add('3');
  cells[0][2].notes[other].add('4');
  cells[1][0].value = '5';
  cells[1][1].given = '6'; cells[1][1].value = '6';
  cells[1][2].notes[kind].add('7');
  latestDataRef.current = {...initial, undo:[], redo:[], progress:{...initial.progress, cells, activeTool:kind, selection:[{r:0,c:0},{r:0,c:1},{r:0,c:2},{r:1,c:0},{r:1,c:1}]}};
  api.handleBackspace();
  assert.equal(progress().cells[0][0].notes[kind].size, 0);
  assert.equal(progress().cells[0][1].value, '2', 'visible selected marks take priority over entered digits elsewhere');
  assert.ok(progress().cells[0][1].notes[kind].has('3'), 'hidden notes are not deleted');
  assert.ok(progress().cells[0][2].notes[other].has('4'));
  assert.equal(progress().cells[1][0].value, '5');
  assert.equal(progress().cells[1][1].given, '6');
  assert.ok(progress().cells[1][2].notes[kind].has('7'), 'unselected marks stay untouched');
  assert.equal(latestDataRef.current.undo.length, 1);
  api.undo(); assert.deepEqual(progress().cells, cells);
  api.redo(); assert.equal(progress().cells[0][0].notes[kind].size, 0);
  api.handleBackspace();
  assert.equal(progress().cells[0][1].value, undefined, 'fallback deletes all selected player digits together');
  assert.equal(progress().cells[1][0].value, undefined);
  assert.equal(progress().cells[1][1].value, '6');
  assert.ok(progress().cells[0][2].notes[other].has('4'), 'fallback does not also delete the other note type');
  api.handleBackspace();
  assert.equal(progress().cells[0][1].notes[kind].size, 0, 'now-visible notes take priority again');
  api.handleBackspace();
  assert.equal(progress().cells[0][2].notes[other].size, 0, 'fallback clears the other type once higher priority types are absent');
}
console.log('Selection-wide delete priority, hidden notes, givens and undo/redo passed for both pencilmark types');
