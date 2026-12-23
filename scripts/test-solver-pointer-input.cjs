const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const code = ts.transpileModule(read('src/ui/solverTap.ts'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const timers = new Map(); let now = 0, nextId = 0;
function advance(ms) {
  const end = now + ms;
  while (true) {
    const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    now = next[1].at; timers.delete(next[0]); next[1].fn();
  }
  now = end;
}
const exportsObj = {};
new Function('exports', 'setTimeout', 'clearTimeout', code)(exportsObj, (fn, ms) => { const id = ++nextId; timers.set(id, { fn, at: now + ms }); return id; }, (id) => timers.delete(id));
const { createSolverTapHandlers } = exportsObj;
const target = { isConnected: true, getBoundingClientRect: () => ({ left: 0, right: 50, top: 0, bottom: 50 }), setPointerCapture() {} };
let prevented = 0;
const event = (pointerId = 1, extras = {}) => ({ pointerId, button: 0, clientX: 25, clientY: 25, isPrimary: pointerId === 1, currentTarget: target, preventDefault() { prevented++; }, ...extras });
const click = { detail: 1, nativeEvent: { pointerType: 'touch' } };
const actions = [];
const make = (name) => createSolverTapHandlers(() => ({ onTap: () => actions.push(name), onHold: () => actions.push(`hold:${name}`) }));
const one = make('1'), two = make('2'), tool = make('tool'), color = make('color');
function tap(handler, id = 1) { handler.onPointerDown(event(id)); handler.onPointerUp(event(id)); }
// No browser click events arrive at all. 120 rapidly alternating controls still act.
for (let i = 0; i < 30; i++) { tap(tool); tap(one); tap(two); tap(color); }
assert.deepEqual(actions, Array.from({length: 30}, () => ['tool','1','2','color']).flat());
assert.equal(timers.size, 0);
// Delayed compatibility clicks cannot double-apply any of these pointer taps.
for (let i = 0; i < 30; i++) for (const handler of [tool,one,two,color]) handler.onClick(click);
assert.equal(actions.length, 120);
// Hold, then immediately reuse the very same key; late hold-click arrives
// while the second pointer is down. There is no cooldown/suppression flag.
one.onPointerDown(event()); advance(599); assert.equal(actions.length,120); advance(1);
assert.equal(actions.at(-1), 'hold:1'); one.onPointerUp(event());
one.onPointerDown(event(2)); one.onClick(click); one.onPointerUp(event(2));
tap(tool); tap(two); tap(color); one.onClick(click);
assert.deepEqual(actions.slice(120), ['hold:1','1','tool','2','color']);
// Overlapping touches, including non-primary fingers, retain separate timers.
const before = actions.length;
one.onPointerDown(event(1)); one.onPointerDown(event(2)); one.onPointerUp(event(2)); advance(600); one.onPointerUp(event(1));
assert.deepEqual(actions.slice(before), ['1','hold:1']);
const n = actions.length;
// Release outside, move out and return, cancellation, lost capture and unmount.
one.onPointerDown(event()); one.onPointerUp(event(1,{clientX:60}));
one.onPointerDown(event()); one.onPointerMove(event(1,{clientX:60})); one.onPointerUp(event());
one.onPointerDown(event()); one.onPointerCancel(event()); one.onPointerUp(event());
one.onPointerDown(event()); one.onLostPointerCapture(event()); one.onPointerUp(event());
one.onPointerDown(event()); one.cancelAll(); advance(1000); one.onPointerUp(event());
assert.equal(actions.length,n); assert.equal(timers.size,0);
// Native keyboard/accessibility click works; pointer click with detail 0 does not.
one.onClick({detail:0,nativeEvent:{pointerType:'touch'}});
assert.equal(actions.length,n);
one.onClick({detail:0}); assert.equal(actions.length,n+1);
assert.ok(prevented >= 120);
// Most recent callback and disabled state are used at release/hold, not stale closures.
let opts = { onTap: () => actions.push('old'), onHold: () => actions.push('old hold') };
const current = createSolverTapHandlers(() => opts);
current.onPointerDown(event()); opts = {...opts, onTap: () => actions.push('new')}; current.onPointerUp(event());
assert.equal(actions.at(-1),'new');
current.onPointerDown(event()); opts = {...opts, disabled:true}; advance(600); current.onPointerUp(event()); assert.equal(actions.at(-1),'new');
// Drag from a note tool to the actual symbol key under the pointer, not
// the capture target. A drag cancels the hold immediately and never taps.
const drops = [];
const key = { dataset: { solverSymbol: '4' }, disabled: false };
const panel = { contains: (candidate) => candidate === key };
let hit = key;
const dragTarget = { ...target, closest: () => panel, ownerDocument: { elementFromPoint: () => hit && ({ closest: () => hit }) } };
const dragEvent = (id = 1, extras = {}) => event(id, { currentTarget: dragTarget, ...extras });
const dragTool = createSolverTapHandlers(() => ({ onTap: () => drops.push('tap'), onHold: () => drops.push('hold'), holdMs:500,
  onDragStart: () => drops.push('start'), onDropSymbol: (symbol) => drops.push(symbol) }));
dragTool.onPointerDown(dragEvent()); advance(200); dragTool.onPointerMove(dragEvent(1,{clientX:60})); advance(1000);
dragTool.onPointerUp(dragEvent(1,{clientX:80})); dragTool.onClick(click);
assert.deepEqual(drops,['start','4']); assert.equal(timers.size,0);
// Completed hold cannot also drop a symbol.
dragTool.onPointerDown(dragEvent()); advance(500); dragTool.onPointerMove(dragEvent(1,{clientX:60})); dragTool.onPointerUp(dragEvent(1,{clientX:80}));
assert.deepEqual(drops,['start','4','hold']);
// Cancellation, invalid target, return to source, and ordinary tap.
for (const destination of [null, {dataset:{solverSymbol:'7'},disabled:false}]) {
  hit=destination; dragTool.onPointerDown(dragEvent()); dragTool.onPointerMove(dragEvent(1,{clientX:60})); dragTool.onPointerUp(dragEvent(1,{clientX:80}));
}
hit=key; key.disabled=true; dragTool.onPointerDown(dragEvent()); dragTool.onPointerMove(dragEvent(1,{clientX:60})); dragTool.onPointerUp(dragEvent(1,{clientX:80})); key.disabled=false;
dragTool.onPointerDown(dragEvent()); dragTool.onPointerMove(dragEvent(1,{clientX:60})); dragTool.onPointerCancel(dragEvent()); dragTool.onPointerUp(dragEvent(1,{clientX:80}));
hit=null; dragTool.onPointerDown(dragEvent()); dragTool.onPointerMove(dragEvent(1,{clientX:60})); dragTool.onPointerUp(dragEvent());
dragTool.onPointerDown(dragEvent()); dragTool.onPointerUp(dragEvent());
assert.deepEqual(drops,['start','4','hold','start','start','start','start','start','tap']);
assert.equal(timers.size,0);
// A temporary number palette does not change the selected tool, and survives
// overlapping drags until the final pointer ends. Every cancellation closes it.
let activeTool = 'highlight', paletteCount = 0;
const additions = [];
const preserveTool = createSolverTapHandlers(() => ({ onTap: () => { activeTool = 'center'; },
  onHold: () => additions.push('hold'), holdMs: 500,
  onDragStart: () => { paletteCount++; }, onDragEnd: () => { paletteCount--; },
  onDropSymbol: (symbol) => additions.push(symbol) }));
// Hit-testing happens while the temporary keypad is still visible.
const tempTarget = {...dragTarget, ownerDocument: { elementFromPoint: () => paletteCount > 0 ? {closest: () => key} : null }};
const tempEvent = (id = 1, x = 25) => event(id, {currentTarget: tempTarget, clientX: x});
for (const selectedTool of ['value', 'center', 'corner', 'highlight', 'line']) {
  activeTool = selectedTool;
  preserveTool.onPointerDown(tempEvent()); preserveTool.onPointerMove(tempEvent(1,60));
  assert.equal(paletteCount,1); assert.equal(activeTool,selectedTool);
  preserveTool.onPointerUp(tempEvent(1,80));
  assert.equal(paletteCount,0); assert.equal(activeTool,selectedTool);
  assert.equal(additions.at(-1),'4');
}
preserveTool.onPointerDown(tempEvent(1)); preserveTool.onPointerMove(tempEvent(1,60));
preserveTool.onPointerDown(tempEvent(2)); preserveTool.onPointerMove(tempEvent(2,60));
assert.equal(paletteCount,2);
preserveTool.onLostPointerCapture(tempEvent(1)); assert.equal(paletteCount,1);
preserveTool.cancelAll(); assert.equal(paletteCount,0);
preserveTool.onPointerDown(tempEvent()); preserveTool.onPointerMove(tempEvent(1,60));
preserveTool.onPointerCancel(tempEvent()); assert.equal(paletteCount,0);
preserveTool.onPointerDown(tempEvent()); advance(500); preserveTool.onPointerMove(tempEvent(1,60));
preserveTool.onPointerUp(tempEvent(1,80)); assert.equal(paletteCount,0); assert.equal(additions.at(-1),'hold');
assert.equal(activeTool,'line'); assert.equal(timers.size,0);
const page = read('src/ui/PuzzlePage.tsx'), keyboard = read('src/ui/Keyboard.tsx'), board = read('src/ui/BoardInteractionLayer.tsx');
assert.equal((page.match(/<SolverTapButton title=.*panelTool[1-5]/g) || []).length, 5, 'all five solver tools use direct pointer input');
assert.equal((page.match(/\bsolverPointerInput\b/g) || []).length, 3, 'number, highlight and line keyboards opt in');
assert.match(keyboard,/props\.solverPointerInput \? SolverKey : Key/);
assert.match(keyboard,/props\.solverPointerInput \? SolverColorKey : ColorKey/);
assert.match(page,/onHold=\{selectAllCells\}/);
assert.equal((page.match(/onDragStart=\{\(\) => setPencilmarkDrags/g) || []).length, 3, 'both pencilmark tools and multiselect support symbol drags');
assert.doesNotMatch(page,/onDragStart=\{[^}]*setActiveTool/);
assert.match(page,/pencilmarkDrags > 0 \|\| data\.progress\.activeTool === "value"/);
assert.match(page,/pencilmarkDrags === 0 && data\.progress\.activeTool === "highlight"/);
assert.match(page,/pencilmarkDrags === 0 && data\.progress\.activeTool === "line"/);
assert.match(page,/selection: current\.progress\.storedSelectionWhenLineTool \?\? current\.progress\.selection/);
assert.match(page,/sphenpad:solver-control-input/);
assert.match(board,/const onSolverControlInput = \(\) => \{\s*tapRef\.current = null;/);
assert.match(board,/if \(drag\?\.selectionSet && !drag\.longPressTriggered\)/);
assert.match(board,/drag\.pointerId !== undefined && drag\.pointerId !== event\.pointerId/);
console.log('Solver pointer input: 120 rapid taps without clicks, late clicks, immediate post-hold taps, overlapping pointers, cancellation and accessible activation passed');

// Visual feedback is per pointer, begins only when a symbol drag begins,
// and must neither block hit testing nor survive any gesture termination.
const outlineModule = {};
new Function('exports', ts.transpileModule(read('src/ui/selectionOutline.ts'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText)(outlineModule);
const { selectionStroke } = outlineModule;
const overlays = new Set();
const createElement = (tag) => ({tag, attributes: {}, children: [], style: {},
  setAttribute(name,value) { this.attributes[name] = value; },
  appendChild(child) { this.children.push(child); },
  remove() { overlays.delete(this); }
});
const visualPanel = { dataset: {}, contains: (candidate) => candidate === key };
const visualTarget = {...target, closest: () => visualPanel, ownerDocument: {
  createElementNS: (_,tag) => createElement(tag), body: {appendChild: (node) => overlays.add(node)},
  elementFromPoint: () => hit && ({closest: () => hit})
}};
const visualEvent = (id = 1, x = 25, y = 25) => event(id,{currentTarget: visualTarget,clientX:x,clientY:y});
let visualTaps=0, visualHolds=0, visualDrops=0;
const visual = createSolverTapHandlers(() => ({onTap:()=>visualTaps++,onHold:()=>visualHolds++,holdMs:500,onDropSymbol:()=>visualDrops++}));
const oneOverlay = () => { assert.equal(overlays.size,1); return [...overlays][0]; };
for (const [color,rgba] of Object.entries({blue:'rgba(46,120,255,.7)',green:'rgba(16,163,77,.7)',yellow:'rgba(214,166,0,.7)',orange:'rgba(230,121,0,.7)',red:'rgba(220,45,55,.7)',purple:'rgba(123,69,217,.7)',pink:'rgba(212,59,130,.7)'})) {
  assert.equal(selectionStroke(color),rgba);
  visualPanel.dataset.solverDragStroke=selectionStroke(color);
  hit=key;
  visual.onPointerDown(visualEvent()); visual.onPointerMove(visualEvent(1,35,30)); assert.equal(overlays.size,0);
  visual.onPointerMove(visualEvent(1,80,100));
  const svg=oneOverlay(), line=svg.children[0];
  assert.equal(svg.tag,'svg'); assert.match(svg.style.cssText,/pointer-events:none/); assert.equal(svg.attributes['aria-hidden'],'true');
  assert.deepEqual([line.attributes.x1,line.attributes.y1,line.attributes.x2,line.attributes.y2],['25','25','80','100']);
  assert.equal(line.attributes.stroke,rgba); assert.equal(line.attributes['pointer-events'],'none');
  visual.onPointerMove(visualEvent(1,90,120)); assert.equal(oneOverlay(),svg);
  assert.deepEqual([line.attributes.x2,line.attributes.y2],['90','120']);
  visual.onPointerMove(visualEvent(1,20,20)); assert.equal(oneOverlay(),svg); assert.equal(line.attributes.x2,'20');
  visual.onPointerUp(visualEvent(1,80,100)); assert.equal(overlays.size,0);
}
assert.equal(visualDrops,7);
visual.onPointerDown(visualEvent()); visual.onPointerUp(visualEvent()); assert.equal(visualTaps,1); assert.equal(overlays.size,0);
visual.onPointerDown(visualEvent()); advance(500); visual.onPointerMove(visualEvent(1,80,100)); visual.onPointerUp(visualEvent(1,80,100)); assert.equal(visualHolds,1); assert.equal(overlays.size,0); assert.equal(visualDrops,7);
for (const terminate of ['onPointerCancel','onLostPointerCapture','cancelAll','onPointerUp']) {
  visual.onPointerDown(visualEvent()); visual.onPointerMove(visualEvent(1,80,100)); oneOverlay(); hit=null;
  visual[terminate](visualEvent(1,80,100)); assert.equal(overlays.size,0);
}
assert.equal(visualDrops,7);
visual.onPointerDown(visualEvent(1)); visual.onPointerMove(visualEvent(1,80,100)); const first=oneOverlay();
visual.onPointerDown(visualEvent(2)); visual.onPointerMove(visualEvent(2,70,90)); assert.equal(overlays.size,2);
visual.onPointerCancel(visualEvent(2)); assert.equal(oneOverlay(),first); visual.cancelAll(); assert.equal(overlays.size,0);
assert.equal(timers.size,0);
assert.match(page,/data-solver-drag-stroke=\{selectionStroke\(selectionColor\)\}/);
assert.match(board,/selectionStroke\(props\.selectionColor\)/);
console.log('Solver drag indicator: exact selection colors, live endpoints, all cancellation paths, and overlapping pointers passed');
