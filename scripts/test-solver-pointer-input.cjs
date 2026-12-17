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
const page = read('src/ui/PuzzlePage.tsx'), keyboard = read('src/ui/Keyboard.tsx'), board = read('src/ui/BoardInteractionLayer.tsx');
assert.equal((page.match(/<SolverTapButton title=.*panelTool[1-5]/g) || []).length, 5, 'all five solver tools use direct pointer input');
assert.equal((page.match(/\bsolverPointerInput\b/g) || []).length, 3, 'number, highlight and line keyboards opt in');
assert.match(keyboard,/props\.solverPointerInput \? SolverKey : Key/);
assert.match(keyboard,/props\.solverPointerInput \? SolverColorKey : ColorKey/);
assert.match(page,/onHold=\{selectAllCells\}/);
assert.match(page,/sphenpad:solver-control-input/);
assert.match(board,/const onSolverControlInput = \(\) => \{\s*tapRef\.current = null;/);
assert.match(board,/if \(drag\?\.selectionSet && !drag\.longPressTriggered\)/);
assert.match(board,/drag\.pointerId !== undefined && drag\.pointerId !== event\.pointerId/);
console.log('Solver pointer input: 120 rapid taps without clicks, late clicks, immediate post-hold taps, overlapping pointers, cancellation and accessible activation passed');
