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
const { progressLines, removeProgressLine } = load('src/sudokupad/app/progressScene.ts');
const grid = load('src/ui/solverLineGrid.ts');
const board = ts.createSourceFile('BoardInteractionLayer.tsx', fs.readFileSync(path.join(root, 'src/ui/BoardInteractionLayer.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
assert.equal(board.parseDiagnostics.length, 0);
function extract(name) {
  function find(node) { return ts.isFunctionDeclaration(node) && node.name?.text === name ? node : ts.forEachChild(node, find); }
  const fn = find(board); assert.ok(fn, name); return fn.getText(board);
}
const names = ['keyOf','segKey','lineColorIndex','clearSolverLinePreview','clearFreeLinePreview','extendFreeLine','updateSolverLinePreview','segmentAction','centerLineHopsFromPointer','edgeLineHopsFromPointer','onPointerMove','onPointerUp','abortForNavigation'];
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
  const props = { progress, getCurrentProgress: () => progress, onLineStroke: (...args) => commits.push(args), onFreeLine: (...args) => commits.push(args) };
  const scope = { ...preview, ...grid, ...refs, props, interactive: true, rows: 9, cols: 9, SUDOKUPAD_CELL_SIZE: 64, svg: {classList:{ add:k=>classes.add(k), remove:k=>classes.delete(k), contains:k=>classes.has(k) }},
    pointerGridPoint: (gx,gy)=>({gx,gy}), inCellBounds: (r,c)=>r>=0&&c>=0&&r<9&&c<9, inCornerBounds: (r,c)=>r>=0&&c>=0&&r<=9&&c<=9, LINE_NODE_RADIUS: .5,
    clearLongPress: () => {}, cellAt: () => start, setSelectionPreview: () => {}, setCreatorPointPreview: () => {}, setCreatorEditPathPreview: () => {},
    setPreview: () => {}, window: {cancelAnimationFrame: () => {}} };
  const api = new Function(...Object.keys(scope), `${compiled}\nreturn {${names.join(',')}};`)(...Object.values(scope));
  const event = (x,y,points=[]) => ({clientX:x+offset, clientY:y+offset, pointerType:'mouse', nativeEvent:{getCoalescedEvents:()=>points.map(([px,py])=>({clientX:px+offset,clientY:py+offset}))}});
  return { api, drag, group, freeGroup, classes, commits, progress, event, refs };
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
assert.deepEqual(preview.indexSolverLineColors([rawStroke]).center.size,0,'freehand must not participate in snapped erase/double mode');
console.log('Line settings: all subdivisions, immediate draw/backtrack/erase/double, coalesced unsnapped freehand, per-lane and whole freehand deletion passed');
