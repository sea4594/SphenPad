// Execute real pointer handlers and the native preview painter without a React render or timer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const compile = (source) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const modules = new Map();
function load(relative) {
  const file = path.resolve(root, relative);
  if (modules.has(file)) return modules.get(file);
  const exports = {}; modules.set(file, exports);
  new Function('exports', 'require', compile(fs.readFileSync(file, 'utf8')))(exports, (name) => {
    assert.ok(name.startsWith('.'), `Unexpected dependency ${name}`);
    return load(path.resolve(path.dirname(file), name + '.ts'));
  });
  return exports;
}
const preview = load('src/ui/solverLinePreview.ts');
const { progressLines, removeProgressLine, sceneWithPuzzleProgress } = load('src/sudokupad/app/progressScene.ts');
const grid = load('src/ui/solverLineGrid.ts');
const shape = load('src/ui/solverLineShape.ts');
const board = ts.createSourceFile('BoardInteractionLayer.tsx', fs.readFileSync(path.join(root, 'src/ui/BoardInteractionLayer.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
assert.equal(board.parseDiagnostics.length, 0);
function extract(name) {
  function find(node) { return ts.isFunctionDeclaration(node) && node.name?.text === name ? node : ts.forEachChild(node, find); }
  const fn = find(board); assert.ok(fn, name); return fn.getText(board);
}
const names = ['keyOf','segKey','lineColorIndex','clearSolverLinePreview','clearFreeLinePreview','appendFreeSegment','extendFreeLine','clearShapeHold','snapHeldShape','trackShapeGesture','commitLineTap','updateSolverLinePreview','segmentAction','centerLineHopsFromPointer','edgeLineHopsFromPointer','onPointerMove','onPointerUp','abortForNavigation'];
const compiled = compile(names.map(extract).join('\n'));
const cell = (r,c) => ({r,c});
const seg = (r,c,r2,c2) => ({a:cell(r,c),b:cell(r2,c2)});
function groupFixture() {
  const children = [], changes = { created: 0, inserted: 0, removed: 0 };
  const group = { children, changes,
    get firstElementChild() { return children[0] ?? null; },
    insertBefore(node, before) {
      const old = children.indexOf(node); if (old !== -1) children.splice(old,1);
      children.splice(before ? children.indexOf(before) : children.length, 0, node); changes.inserted++;
    },
    replaceChildren() { children.splice(0); },
    appendChild(node) { this.insertBefore(node, null); },
    ownerDocument: { createElementNS() {
      changes.created++;
      return { dataset: {}, attrs: {}, setAttribute(k,v) { this.attrs[k] = v; },
        get nextElementSibling() { return children[children.indexOf(this)+1] ?? null; },
        remove() { children.splice(children.indexOf(this),1); changes.removed++; } };
    } }
  };
  return group;
}
function fixture(kind, lines = [], color = '#000000', double = false) {
  const start = cell(0,0), offset = kind === 'center' ? .5 : 0;
  const drag = { last: start, path: [start], segments: [], moved: false, lineKind: kind, startClientX: offset, startClientY: offset, lastClientX: offset, lastClientY: offset };
  const progress = { activeTool: 'line', lines, linePaletteColor: color, lineDoubleMode: double, multiSelect: false };
  const group = groupFixture(), freeGroup = groupFixture(), classes = new Set(), commits = [];
  const refs = { dragRef: {current:drag}, lineColorIndexRef: {current:null}, linePreviewRef: {current:group}, freeLinePreviewRef: {current:freeGroup}, linePreviewActiveRef: {current:false}, dragTransformRef: {current:null}, selectionPreviewRafRef: {current:null}, pendingSelectionPreviewRef: {current:null}, tapRef: {current:null} };
  const props = { progress, getCurrentProgress: () => progress, onLineStroke: (...args) => commits.push(args), onFreeLine: (...args) => commits.push(args), onLineTapCell: (...args) => commits.push(['cell',...args]), onLineTapEdge: (...args) => commits.push(['edge',...args]) };
  const timers = new Map(); let time = 0, timerId = 0;
  const advance = ms => { time += ms; for (const [id,t] of [...timers]) if (t.at <= time) { timers.delete(id); t.fn(); } };
  const scope = { ...preview, ...grid, ...shape, ...refs, setTimeout: (fn,ms) => { const id = ++timerId; timers.set(id,{fn,at:time+ms}); return id; }, clearTimeout: id => timers.delete(id), props, interactive: true, rows: 9, cols: 9, SUDOKUPAD_CELL_SIZE: 64, svg: {classList:{ add:k=>classes.add(k), remove:k=>classes.delete(k), contains:k=>classes.has(k) }},
    pointerGridPoint: (gx,gy)=>({gx,gy}), inCellBounds: (r,c)=>r>=0&&c>=0&&r<9&&c<9, inCornerBounds: (r,c)=>r>=0&&c>=0&&r<=9&&c<=9, LINE_NODE_RADIUS: .5,
    clearLongPress: () => {}, cellAt: () => start, setSelectionPreview: () => {}, setCreatorPointPreview: () => {}, setCreatorEditPathPreview: () => {},
    setPreview: () => {}, window: {cancelAnimationFrame: () => {}} };
  const api = new Function(...Object.keys(scope), `${compiled}\nreturn {${names.join(',')}};`)(...Object.values(scope));
  const event = (x,y,points=[]) => ({clientX:x+offset, clientY:y+offset, pointerType:'mouse', nativeEvent:{getCoalescedEvents:()=>points.map(([px,py])=>({clientX:px+offset,clientY:py+offset}))}});
  return { api, drag, group, freeGroup, classes, commits, progress, event, refs, advance, timers };
}
for (const kind of ['center','edge']) {
  const f = fixture(kind);
  f.api.onPointerMove(f.event(1,0));
  assert.equal(f.group.children.length,1,'draw must be visible before pointer release');
  assert.equal(f.commits.length,0,'draw preview must not save or create undo entries');
  assert.ok(f.classes.has('sphenpad-line-preview-active'));
  const first = f.group.children[0];
  f.api.onPointerMove(f.event(1,1));
  assert.equal(f.group.children.length,2);
  assert.equal(f.group.children[0],first,'unchanged line node must stay attached');
  f.api.onPointerMove(f.event(1,0));
  assert.equal(f.group.children.length,1,'backtracking must immediately remove the latest segment');
  f.api.onPointerUp(f.event(2,0));
  assert.equal(f.commits.length,1,'one stroke must be one action');
  assert.deepEqual(f.commits[0],[[seg(0,0,0,1),seg(0,1,0,2)],kind,'draw'],'final pointer-up position must be included');
  assert.equal(f.group.children.length,0);
  assert.equal(f.classes.size,0);
  const e = fixture(kind,[{kind,color:'#000000',segments:[seg(0,0,0,1),seg(0,1,0,2)]}]);
  e.api.onPointerMove(e.event(1,0));
  assert.equal(e.group.children.length,1,'erasing must remove the first segment immediately');
  const retained=e.group.children[0];
  e.api.onPointerMove(e.event(2,0));
  assert.equal(e.group.children.length,0,'erasing the final line must show an empty preview');
  assert.ok(e.classes.has('sphenpad-line-preview-active'),'saved lines must stay hidden during erase');
  e.api.onPointerMove(e.event(1,0));
  assert.deepEqual(e.group.children[0].attrs,retained.attrs,'erase backtracking must restore the line immediately');
  e.api.abortForNavigation();
  assert.equal(e.classes.size,0); assert.equal(e.commits.length,0,'cancel must not commit a partial stroke');
}
const fast = fixture('center');
fast.api.onPointerMove(fast.event(2,2,[[2,0],[2,1]]));
assert.deepEqual(fast.drag.segments,[seg(0,0,0,1),seg(0,1,0,2),seg(0,2,1,2),seg(1,2,2,2)],'coalesced events must preserve turns instead of taking a diagonal shortcut');
assert.equal(fast.group.children.length,4);
const base=[{kind:'center',color:'#000000',segments:[seg(0,0,0,1),seg(0,1,1,1)]},{kind:'edge',color:'#000000',segments:[seg(0,0,0,1)]}];
const double = fixture('center',base,'#ff0000',true);
double.api.onPointerMove(double.event(1,0));
const expected = progressLines({...double.progress,lines:[...base,{kind:'center',color:'#ff0000',segments:[seg(0,0,0,1)]}]});
assert.deepEqual(double.group.children.map(n=>[+n.attrs.y1/64,+n.attrs.x1/64,+n.attrs.y2/64,+n.attrs.x2/64,n.attrs.stroke,+n.attrs['stroke-width']]),expected.map(l=>[...l.wayPoints[0],...l.wayPoints[1],l.color,l.thickness]),'double lanes and edge geometry must match the committed renderer');
const eraseDouble=fixture('center',[...base,{kind:'center',color:'#ff0000',segments:[seg(0,0,0,1)]}],'#ff0000',true);
eraseDouble.api.onPointerMove(eraseDouble.event(1,0));
assert.equal(eraseDouble.group.children.length,3,'erasing one double lane must preserve the other lane and unrelated lines');
assert.ok(eraseDouble.group.children.every(n=>n.attrs.stroke==='#000000'));
console.log('Solver line preview: synchronous draw/erase, unchanged SVG nodes, backtracking, coalesced turns, final sample, double lanes and one commit per stroke passed');

// Every supported subdivision has canonical snapped coordinates and fast sweeps.
assert.equal(grid.normalizeLineGridSize(undefined), 1);
assert.deepEqual(grid.LINE_GRID_SIZES, [1,2,3,4,6,8,'free']);
for (const size of [2,3,4,6,8]) {
  for (const kind of ['center','edge']) {
    const f = fixture(kind);
    const first = kind === 'center' ? .5 / size : 0;
    const start = grid.fractionalLineNode({gx:first,gy:first},kind,size,9,9);
    Object.assign(f.drag,{last:start,path:[start],lineGridSize:size,lastClientX:first,lastClientY:first});
    const event = (x,y) => ({clientX:x,clientY:y,pointerType:'mouse',nativeEvent:{getCoalescedEvents:()=>[]}});
    f.api.onPointerMove(event(first+1,first));
    assert.equal(f.group.children.length,size,`all ${size} subdivisions must render immediately`);
    assert.equal(f.commits.length,0);
    f.api.onPointerMove(event(first,first));
    assert.equal(f.group.children.length,0,'fractional backtracking must remove preview');
    f.api.onPointerUp(event(first+1,first));
    assert.equal(f.commits.length,1);
    assert.equal(f.commits[0][0].length,size);
    for (const segment of f.commits[0][0]) assert.ok(Math.abs(Math.abs(segment.b.c-segment.a.c)-1/size)<1e-10);
    const existing = [{kind,color:'#000000',segments:f.commits[0][0]}];
    const erase = fixture(kind, existing);
    Object.assign(erase.drag,{last:start,path:[start],lineGridSize:size,lastClientX:first,lastClientY:first});
    erase.api.onPointerMove(event(first+1,first));
    assert.equal(erase.group.children.length,0,'fractional draw-to-erase must match canonical keys');
    const double = fixture(kind, existing, '#ff0000', true);
    Object.assign(double.drag,{last:start,path:[start],lineGridSize:size,lastClientX:first,lastClientY:first});
    double.api.onPointerMove(event(first+1,first));
    assert.equal(double.group.children.length,size*2,'fractional double lanes');
  }
}
const free = fixture('edge', [], '#ff0000', true);
Object.assign(free.drag,{lineKind:undefined,freeLineColor:'#ff0000',last:cell(.123,.234),segments:[]});
free.api.onPointerMove(free.event(.789,.456,[[.345,.567]]));
assert.equal(free.freeGroup.children.length,2,'each freehand sample appears immediately');
assert.equal(free.group.children.length,0,'freehand must not use snapped/double preview');
assert.equal(free.commits.length,0);
free.api.onPointerUp(free.event(1.234,1.789));
assert.equal(free.commits.length,1);
assert.deepEqual(free.commits[0][0], [seg(.123,.234,.567,.345),seg(.567,.345,.456,.789),seg(.456,.789,1.789,1.234)]);
assert.equal(free.freeGroup.children.length,0);
const rawStroke={kind:'center',freehand:true,color:'#000000',segments:free.commits[0][0]};
const drawn=[{kind:'center',color:'#000000',segments:[seg(0,0,0,1)]},{kind:'center',color:'#ff0000',segments:[seg(0,0,0,1)]},rawStroke];
const targets=[]; const rendered=progressLines({lines:drawn},entry=>targets.push(entry));
assert.deepEqual(rendered.at(-1).wayPoints,[[.456,.789],[1.789,1.234]],'freehand rendering uses raw coordinates');
assert.deepEqual(removeProgressLine(drawn,targets.find(t=>t.target.kind==='center'&&t.target.color==='#ff0000').target),[drawn[0],rawStroke]);
assert.deepEqual(removeProgressLine(drawn,targets.at(-1).target),drawn.slice(0,2),'selecting any freehand segment removes the whole stroke');
assert.deepEqual(preview.indexSolverLineColors([rawStroke]).size,0,'freehand must not participate in snapped erase/double mode');
console.log('Line settings: all subdivisions, immediate draw/backtrack/erase/double, coalesced unsnapped freehand, per-lane and whole freehand deletion passed');

// Circular hit regions scale with the subdivision and do not force an
// axis-aligned hop while the pointer is in a diagonal gap.
for (const size of [2,3,4,6,8]) for (const kind of ['center','edge']) {
  const o = kind === 'center' ? .5/size : 0;
  const start = grid.fractionalLineNode({gx:o,gy:o},kind,size,9,9);
  const p = (x,y) => ({gx:o+x/size,gy:o+y/size});
  assert.deepEqual(grid.fractionalLineHops(start,p(0,0),p(.5,.5),kind,size,9,9),[], 'diagonal gap must not produce a square-zone hop');
  const hops = grid.fractionalLineHops(start,p(0,0),p(3,3),kind,size,9,9);
  assert.equal(hops.length,3);
  for (let i=0;i<hops.length;i++) {
    assert.ok(Math.abs(hops[i].r-start.r-(i+1)/size)<1e-10);
    assert.ok(Math.abs(hops[i].c-start.c-(i+1)/size)<1e-10);
  }
}
// The timer executes the real pointer handlers and previews, with no React
// rerender. A snapped stroke is committed only on release, including its tail.
function heldFree(start) {
  const f = fixture('edge');
  Object.assign(f.drag,{lineKind:undefined,freeLineColor:'#000000',last:start,path:[start],segments:[],shapeRaw:[start],shapeAnchor:start,startClientX:start.c,startClientY:start.r,lastClientX:start.c,lastClientY:start.r});
  return f;
}
const hold = heldFree(cell(2,1));
hold.api.onPointerMove(hold.event(2,2.07));
hold.api.onPointerMove(hold.event(3,1.96));
hold.advance(749);
assert.equal(hold.freeGroup.children.length,2);
assert.equal(hold.drag.shapeLocked,undefined);
hold.advance(1);
assert.equal(hold.drag.shapeLocked,'line');
assert.equal(hold.freeGroup.children.length,1);
assert.deepEqual(hold.drag.segments,[seg(2,1,2,3)]);
assert.equal(hold.commits.length,0);
hold.api.onPointerMove(hold.event(3,1.97));
assert.equal(hold.drag.segments.length,1,'stationary jitter after snap must not add a tail');
hold.api.onPointerMove(hold.event(4,3));
hold.api.onPointerUp(hold.event(4,3));
assert.deepEqual(hold.commits[0][0],[seg(2,1,2,3),seg(2,3,3,4)]);
assert.equal(hold.timers.size,0);
const snapped = fixture('center');
Object.assign(snapped.drag,{shapeRaw:[cell(.5,.5)],shapeAnchor:cell(.5,.5),lineGridSize:1});
snapped.api.onPointerMove(snapped.event(1,.08));
snapped.api.onPointerMove(snapped.event(2,0));
snapped.advance(750);
assert.equal(snapped.drag.shapeLocked,'line');
assert.equal(snapped.drag.lineKind,'center');
snapped.api.onPointerMove(snapped.event(2,1));
snapped.api.onPointerUp(snapped.event(2,1));
assert.deepEqual(snapped.commits[0],[[seg(0,0,0,1),seg(0,1,0,2),seg(0,2,1,2)],'center','draw']);
const circle = Array.from({length:65},(_,i)=>cell(4+Math.sin(i*Math.PI/32)*(1+.025*Math.sin(i*2)),4+Math.cos(i*Math.PI/32)*(1+.025*Math.sin(i*2))));
const rect=[cell(1,1),cell(1.03,2),cell(1,3),cell(2,3.04),cell(3,3),cell(3.03,2),cell(3,1),cell(2,1.03),cell(1,1)];
for (const [path,kind] of [[circle,'circle'],[rect,'rectangle']]) {
  const result=shape.recognizeSolverLineShape(path);
  assert.equal(result?.kind,kind);
  assert.deepEqual(result.points[0],result.points.at(-1));
  const f=heldFree(path[0]);
  for (const p of path.slice(1)) f.api.onPointerMove(f.event(p.c,p.r));
  f.advance(750);
  assert.equal(f.drag.shapeLocked,'closed');
  assert.equal(f.freeGroup.children.length,result.points.length-1);
  f.api.onPointerMove(f.event(6,6));
  f.api.onPointerUp(f.event(6,6));
  assert.equal(f.commits.length,1);
  assert.equal(f.commits[0][0].length,result.points.length-1);
}
// Slightly bowed lines, uneven circles and bowed rectangle sides should now
// snap, but substantially distorted versions must still remain freehand.
const bowedLine = amount => [cell(2,1),cell(2+amount,3),cell(2,5)];
const oval = ratio => Array.from({length:65},(_,i)=>cell(4+ratio*Math.sin(i*Math.PI/32),4+Math.cos(i*Math.PI/32)));
const bowedRect = amount => [cell(1,1),cell(1+amount,2),cell(1,3),cell(2,3-amount),cell(3,3),cell(3-amount,2),cell(3,1),cell(2,1+amount),cell(1,1)];
for (const [path,kind] of [[bowedLine(.35),'line'],[oval(.77),'circle'],[bowedRect(.35),'rectangle']]) {
  assert.equal(shape.recognizeSolverLineShape(path)?.kind,kind);
  const f=heldFree(path[0]);
  for (const p of path.slice(1)) f.api.onPointerMove(f.event(p.c,p.r));
  f.advance(749);
  assert.equal(f.drag.shapeLocked,undefined);
  f.advance(1);
  assert.equal(f.drag.shapeLocked,kind==='line'?'line':'closed');
  f.api.abortForNavigation();
}
for (const path of [bowedLine(.5),oval(.60),bowedRect(.6)]) {
  assert.equal(shape.recognizeSolverLineShape(path),null,'reject excessive distortion');
}
// Near-axis lines and rectangles align exactly; deliberate rotations remain.
const axisAligned = points => points.slice(1).every((p,i)=>p.r===points[i].r || p.c===points[i].c);
const rotatePath = (path,degrees) => {
  const a=degrees*Math.PI/180, cos=Math.cos(a), sin=Math.sin(a);
  return path.map(p=>cell(4+(p.r-4)*cos+(p.c-4)*sin,4+(p.c-4)*cos-(p.r-4)*sin));
};
for (const degrees of [-5,5,85,95,175,185,265,275,12,78,45]) {
  const path=rotatePath([cell(4,2),cell(4,6)],degrees);
  const fitted=shape.recognizeSolverLineShape(path);
  assert.equal(fitted?.kind,'line');
  assert.deepEqual(fitted.points[0],path[0],'keep the start fixed');
  const align=Math.abs(degrees-Math.round(degrees/90)*90)<=6;
  assert.equal(axisAligned(fitted.points),align,`line at ${degrees} degrees`);
  const f=heldFree(path[0]);
  f.api.onPointerMove(f.event(path[1].c,path[1].r)); f.advance(750);
  f.api.onPointerUp(f.event(path[1].c,path[1].r));
  assert.deepEqual(f.commits[0][0],[{a:fitted.points[0],b:fitted.points[1]}]);
}
for (const degrees of [-5,5,85,95,175,12,78,45]) {
  const path=rotatePath([cell(3,2),cell(3,6),cell(5,6),cell(5,2),cell(3,2)],degrees);
  const fitted=shape.recognizeSolverLineShape(path);
  assert.equal(fitted?.kind,'rectangle');
  const align=Math.abs(degrees-Math.round(degrees/90)*90)<=6;
  assert.equal(axisAligned(fitted.points),align,`rectangle at ${degrees} degrees`);
  assert.deepEqual(fitted.points[0],fitted.points.at(-1));
  if (align) {
    const width=Math.max(...fitted.points.map(p=>p.c))-Math.min(...fitted.points.map(p=>p.c));
    const height=Math.max(...fitted.points.map(p=>p.r))-Math.min(...fitted.points.map(p=>p.r));
    assert.ok(Math.abs(Math.max(width,height)-4)<.1 && Math.abs(Math.min(width,height)-2)<.1,'preserve rectangle dimensions');
  }
  const f=heldFree(path[0]);
  for (const p of path.slice(1)) f.api.onPointerMove(f.event(p.c,p.r));
  f.advance(750); f.api.onPointerUp(f.event(path.at(-1).c,path.at(-1).r));
  assert.deepEqual(f.commits[0][0],fitted.points.slice(1).map((p,i)=>({a:fitted.points[i],b:p})));
}
// Fractional-grid near-axis strokes stay normal lattice lines, including the
// corrected endpoint for a continued stroke (not a stale off-axis node).
for (const vertical of [false,true]) {
  const f=fixture('edge');
  Object.assign(f.drag,{shapeRaw:[cell(0,0)],shapeAnchor:cell(0,0),lineGridSize:4});
  const end=vertical?cell(4,.25):cell(.25,4);
  f.api.onPointerMove(f.event(end.c,end.r));
  assert.deepEqual(f.drag.last,end);
  f.advance(750);
  const aligned=vertical?cell(4,0):cell(0,4);
  assert.equal(f.drag.shapeLocked,'line');
  assert.equal(f.drag.lineKind,'edge');
  assert.deepEqual(f.drag.last,aligned);
  assert.ok(f.drag.segments.every(s=>vertical?s.a.c===0&&s.b.c===0:s.a.r===0&&s.b.r===0));
  const count=f.drag.segments.length;
  f.api.onPointerMove(f.event(vertical?.75:4.5,vertical?4.5:.75));
  assert.ok(f.drag.segments.length>count);
  assert.deepEqual(f.drag.segments[count].a,aligned);
  f.api.onPointerUp(f.event(vertical?.75:4.5,vertical?4.5:.75));
  assert.equal(f.commits.length,1);
}
const irregular=[cell(1,1),cell(2,3),cell(3,1),cell(4,4),cell(5,2)];
assert.equal(shape.recognizeSolverLineShape(irregular),null);
const nonShape=heldFree(irregular[0]);
for(const p of irregular.slice(1)) nonShape.api.onPointerMove(nonShape.event(p.c,p.r));
nonShape.advance(750);
assert.equal(nonShape.drag.shapeLocked,undefined);
assert.equal(nonShape.freeGroup.children.length,4);
nonShape.api.abortForNavigation();
assert.equal(nonShape.timers.size,0); assert.equal(nonShape.commits.length,0);
const cancelHold=heldFree(cell(1,1)); cancelHold.api.onPointerMove(cancelHold.event(3,1));
cancelHold.api.abortForNavigation(); cancelHold.advance(750);
assert.equal(cancelHold.freeGroup.children.length,0);
const eraseHold=fixture('center',[{kind:'center',color:'#000000',segments:[seg(0,0,0,1)]}]);
Object.assign(eraseHold.drag,{shapeRaw:[cell(.5,.5)],shapeAnchor:cell(.5,.5)});
eraseHold.api.onPointerMove(eraseHold.event(1,0)); eraseHold.advance(750);
assert.equal(eraseHold.drag.shapeLocked,undefined,'never convert erase gesture to a shape');
// Mark locations are chosen from the full-cell lattice even when freehand or
// a different line type is active. Corners and all four boundaries are exact.
const targetsToTest=[
  [cell(.5,.5),['cell',cell(0,0)]],
  [cell(.5,1),['edge',cell(0,0),cell(0,1),undefined]],
  [cell(1,.5),['edge',cell(0,0),cell(1,0),undefined]],
  [cell(0,.5),['edge',cell(0,0),cell(0,0),cell(0,.5)]],
  [cell(.5,0),['edge',cell(0,0),cell(0,0),cell(.5,0)]],
  [cell(9,8.5),['edge',cell(8,8),cell(8,8),cell(9,8.5)]],
  [cell(8.5,9),['edge',cell(8,8),cell(8,8),cell(8.5,9)]],
  [cell(1,1),['edge',cell(1,1),cell(1,1),cell(1,1)]],
  [cell(9,9),['edge',cell(8,8),cell(8,8),cell(9,9)]],
];
for (const [p,expected] of targetsToTest) for (const size of grid.LINE_GRID_SIZES) for (const kind of ['center','edge']) {
  const f=size==='free'?heldFree(p):fixture(kind);
  Object.assign(f.drag,{shapeRaw:[p],shapeAnchor:p,lineGridSize:size==='free'?undefined:size,startClientX:p.c,startClientY:p.r,lastClientX:p.c,lastClientY:p.r});
  const event={clientX:p.c,clientY:p.r,pointerType:'mouse',nativeEvent:{getCoalescedEvents:()=>[]}};
  f.api.onPointerUp(event);
  assert.deepEqual(f.commits,[expected],`tap at ${JSON.stringify(p)} in ${kind}/${size}`);
}
console.log('Scaled circular nodes, diagonal hops, 750ms shape recognition, continuation, cancellation, irregular paths and all-grid tap targets passed');

const markScene = sceneWithPuzzleProgress({rows:2,cols:2,cells:[[{},{}],[{},{}]],lines:[],overlays:[],metadata:{}}, {
  cells:[],lines:[],lineCenterMarks:[],lineEdgeMarks:[
    {a:cell(0,0),b:cell(0,1),kind:'circle',color:'#000'},
    {a:cell(0,0),b:cell(0,0),point:cell(0,.5),color:'#000'},
    {a:cell(1,1),b:cell(1,1),point:cell(2,2),color:'#000'},
  ],status:'in_progress'
},undefined,false);
assert.deepEqual(markScene.overlays[0].center,[.5,1]);
assert.deepEqual(markScene.lines[0].wayPoints,[[-.11,.39],[.11,.61]],'perimeter X must straddle the grid border');
assert.deepEqual(markScene.lines[2].wayPoints,[[1.89,1.89],[2.11,2.11]],'corner X must be centered on the exact corner');
console.log('Edge O and boundary X committed renderer geometry passed');

// All snapped sizes share physical line identity, not the endpoint pairs of
// the grid that happened to be active when the line was first drawn.
const { editSolverLines, indexSolverLineColors, solverSegmentAction } = load('src/core/solverLineGeometry.ts');
const black = '#000000', red = '#ff0000', blue = '#0000ff';
const state = (lines, color = black, double = false) => ({lines, linePaletteColor:color, lineDoubleMode:double});
const stroke = (kind,color,segments) => ({kind,color,segments});
const sizeList = [1,2,3,4,6,8];
const lattice = n => Math.round(n*48)/48;
const pathSegments = (n,point) => Array.from({length:n},(_,i)=>({a:point(i/n),b:point((i+1)/n)}));
const reversePath = segments => segments.slice().reverse().map(({a,b})=>({a:b,b:a}));
const directions = [t=>cell(0,lattice(t)),t=>cell(lattice(t),0),t=>cell(lattice(t),lattice(t)),t=>cell(lattice(t),lattice(1-t))];
for (const n of sizeList) for (const m of sizeList) for (const point of directions) {
  const old = [stroke('edge',black,pathSegments(n,point))];
  const target = reversePath(pathSegments(m,point));
  const initial = state(old);
  assert.equal(solverSegmentAction(target[0],'edge',initial,indexSolverLineColors(old)), 'erase');
  assert.deepEqual(editSolverLines(initial,target,'edge','erase'),[],`${n} → ${m} must erase the complete physical path`);
  const doubled = editSolverLines(state(old,red,true),target,'edge','draw');
  const lanes = progressLines({lines:doubled});
  const byGeometry = new Map();
  for (const line of doubled) for (const s of line.segments) {
    const k = JSON.stringify([s.a,s.b].sort((a,b)=>a.r-b.r||a.c-b.c));
    const colors = byGeometry.get(k) ?? [];
    colors.push(line.color); byGeometry.set(k,colors);
  }
  assert.ok([...byGeometry.values()].every(colors=>colors.length===2&&colors.includes(black)&&colors.includes(red)),`${n} → ${m}: both lanes must share exactly the same geometry`);
  assert.equal(lanes.length,byGeometry.size*2);
  // There must be a physical lane offset, not two colors drawn on top of one another.
  for (let i=0;i<lanes.length;i+=2) {
    assert.notDeepEqual(lanes[i].wayPoints,lanes[i+1].wayPoints);
    assert.notEqual(lanes[i].color,lanes[i+1].color);
  }
  assert.equal(editSolverLines(state(doubled,red,true),target,'edge','draw'),doubled,'redrawing an already-present color is a no-op in draw mode');
  const erased = editSolverLines(state(doubled,red,true),pathSegments(n,point),'edge','erase');
  assert.ok(erased.every(s=>s.color===black));
  assert.equal(erased.flatMap(s=>s.segments).length,byGeometry.size);
}
// Center-node grids of different even/odd sizes can have different origins,
// yet their diagonal paths still overlap. Check the exact retained lengths.
const diagonalLength = lines => lines.reduce((sum,line)=>sum+line.segments.reduce((length,s)=>length+Math.abs(s.b.r-s.a.r),0),0);
for (const n of sizeList) for (const m of sizeList) {
  const centerPath = size => pathSegments(size,t=>cell(lattice(t+.5/size-.5),lattice(t+.5/size-.5)));
  const original = [stroke('center',black,centerPath(n))];
  const target = centerPath(m);
  const expectedOverlap = 1-Math.abs(.5/n-.5/m);
  const erased = editSolverLines(state(original),target,'center','erase');
  assert.ok(Math.abs(diagonalLength(erased)-(1-expectedOverlap))<1e-9,`center ${n} → ${m}: retain only uncovered length`);
  const doubled = editSolverLines(state(original,red,true),target,'center','draw');
  assert.ok(Math.abs(diagonalLength(doubled.filter(s=>s.color===black))-1)<1e-9);
  assert.ok(Math.abs(diagonalLength(doubled.filter(s=>s.color===red))-1)<1e-9);
  const blackKeys=new Set(doubled.filter(s=>s.color===black).flatMap(s=>s.segments.map(seg=>JSON.stringify(seg))));
  const paired = doubled.filter(s=>s.color===red).map(s=>({...s,segments:s.segments.filter(seg=>blackKeys.has(JSON.stringify(seg)))}));
  assert.ok(Math.abs(diagonalLength(paired)-expectedOverlap)<1e-9,`center ${n} → ${m}: exactly the shared path gets a second lane`);
}
// Partial overlaps: preserve exactly the uncovered portion, including when a
// new coarse hop contains both ink and empty space, and when direction reverses.
const long = stroke('edge',black,[seg(0,0,0,1)]);
const untouched = stroke('edge',blue,[seg(1,0,1,1),seg(0,1,1,1)]);
const freehand = {...stroke('center',black,[seg(0,0,0,1)]),freehand:true};
const partial = state([long,untouched,freehand]);
assert.deepEqual(editSolverLines(partial,[seg(0,.25,0,.75)],'edge','erase'),[stroke('edge',black,[seg(0,0,0,.25),seg(0,.75,0,1)]),untouched,freehand]);
const half = state([stroke('edge',black,[seg(0,0,0,.5)])]);
const coarse = seg(0,0,0,1);
assert.equal(solverSegmentAction(coarse,'edge',half,indexSolverLineColors(half.lines)),'erase');
assert.equal(solverSegmentAction(seg(0,1,0,0),'edge',half,indexSolverLineColors(half.lines)),'draw');
assert.deepEqual(editSolverLines(half,[coarse],'edge','erase'),[]);
assert.deepEqual(editSolverLines(half,[coarse],'edge','draw'),[half.lines[0],stroke('edge',black,[seg(0,.5,0,1)])]);
assert.equal(editSolverLines(partial,[seg(0,1,0,2)],'edge','erase'),partial.lines,'endpoint contact is not overlap');
assert.equal(editSolverLines(partial,[seg(-.5,.5,.5,.5)],'edge','erase'),partial.lines,'a perpendicular crossing is not overlap');
assert.equal(editSolverLines(partial,[seg(.125,0,.125,1)],'edge','erase'),partial.lines,'nearby parallel ink is not overlap');
const differentKind = state([stroke('center',black,[seg(0,0,0,1)]),freehand]);
const edgeOverCenter = [seg(.5,.5,.5,1),seg(.5,1,.5,1.5)];
assert.deepEqual(editSolverLines(differentKind,edgeOverCenter,'edge','erase'),[freehand]);
const crossKindDouble = editSolverLines(state(differentKind.lines,red,true),edgeOverCenter,'edge','draw');
assert.deepEqual(crossKindDouble,[stroke('center',black,[seg(0,0,0,.5),seg(0,.5,0,1)]),freehand,stroke('center',red,[seg(0,0,0,.5),seg(0,.5,0,1)])]);
assert.equal(progressLines({lines:crossKindDouble}).length,5);
const centerOverEdge = state([stroke('edge',black,[seg(.5,.5,.5,1.5)])]);
assert.deepEqual(editSolverLines(centerOverEdge,[seg(0,0,0,1)],'center','erase'),[]);
const legacyOverlap = state([long,stroke('edge',red,[seg(0,0,0,.5),seg(0,.5,0,1)])],red,true);
assert.deepEqual(editSolverLines(legacyOverlap,[coarse],'edge','erase'),[long],'previously saved overlapping lengths remain editable');
const oldFree = state([freehand]);
assert.equal(editSolverLines(oldFree,[coarse],'edge','erase'),oldFree.lines);

// Exercise the actual pointer preview, cancellation, backtracking, and commit
// against an existing stroke produced at a different grid size.
const fineErase = fixture('edge',[long]);
fineErase.drag.lineGridSize = 2;
fineErase.api.onPointerMove(fineErase.event(.5,0));
assert.deepEqual(fineErase.group.children.map(n=>[+n.attrs.x1/64,+n.attrs.x2/64]),[[.5,1]]);
fineErase.api.onPointerMove(fineErase.event(0,0));
assert.equal(fineErase.group.children.length,0);
assert.ok(!fineErase.classes.has('sphenpad-line-preview-active'),'backtracking must reveal the original unsplit saved line');
fineErase.api.onPointerMove(fineErase.event(.5,0));
fineErase.api.onPointerUp(fineErase.event(.5,0));
assert.deepEqual(fineErase.commits,[[[seg(0,0,0,.5)],'edge','erase']]);
const coarseErase = fixture('edge',[stroke('edge',black,pathSegments(3,directions[0]))]);
coarseErase.api.onPointerMove(coarseErase.event(1,0));
assert.equal(coarseErase.group.children.length,0,'coarse pointer gesture erases all covered fine segments immediately');
coarseErase.api.onPointerUp(coarseErase.event(1,0));
assert.equal(coarseErase.commits.length,1);
const fineDouble = fixture('edge',[long],red,true);
fineDouble.drag.lineGridSize=2;
fineDouble.api.onPointerMove(fineDouble.event(.5,0));
const exactCommit = editSolverLines(fineDouble.progress,[seg(0,0,0,.5)],'edge','draw');
const geometry = lines => lines.map(l=>[...l.wayPoints[0],...l.wayPoints[1],l.color,l.thickness]);
assert.deepEqual(fineDouble.group.children.map(n=>[+n.attrs.y1/64,+n.attrs.x1/64,+n.attrs.y2/64,+n.attrs.x2/64,n.attrs.stroke,+n.attrs['stroke-width']]),geometry(progressLines({lines:exactCommit})), 'cross-size double preview must exactly match committed geometry');
fineDouble.api.abortForNavigation();
assert.equal(fineDouble.commits.length,0);
console.log('Cross-grid lines: 144 edge and 36 center-grid size combinations, partial and legacy overlaps, double lanes, center/edge coincidence, freehand isolation, and synchronous pointer preview passed');
