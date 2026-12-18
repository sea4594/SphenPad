// Verify actual user-mark scene geometry and the exact SVG shown by the slider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const cache = new Map();
const jsx = (type, props) => ({ type, props });
const fakeReact = { useState: (initial) => [initial, () => {}], useEffect: () => {} };
const compile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
function load(file) {
  file = path.resolve(root, file);
  if (cache.has(file)) return cache.get(file);
  const exports = {}; cache.set(file, exports);
  new Function('exports', 'require', compile(fs.readFileSync(file, 'utf8')))(exports, (name) => {
    if (name === 'react') return fakeReact;
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    assert.ok(name.startsWith('.'), `Unexpected dependency ${name}`);
    return load(path.resolve(path.dirname(file), name + '.ts'));
  });
  return exports;
}
const { normalizeCenterLineMarkSize, CENTER_LINE_MARK_DEFAULT, CENTER_LINE_MARK_MIN, CENTER_LINE_MARK_MAX } = load('src/core/centerLineMarkSize.ts');
const { sceneWithPuzzleProgress } = load('src/sudokupad/app/progressScene.ts');
const { CenterLineMarkSizeControl } = load('src/ui/CenterLineMarkSizeControl.tsx');
const { CELL_SIZE } = load('src/sudokupad/render/constants.ts');
const { rcToPathData } = load('src/sudokupad/render/geometry.ts');
const color = '#ff08ff';
const scene = { rows: 2, cols: 2, cells: [[], []], metadata: {}, lines: [{ target: 'overlay', thickness: 7 }], overlays: [{ target: 'overlay', width: 1 }] };
const progress = { status: 'in_progress', cells: [], lines: [{ kind: 'center', color, segments: [{ a: {r:0,c:0}, b:{r:1,c:0} }] }],
  lineCenterMarks: [{ rc: { r:0,c:0 }, kind:'x', color }, { rc:{r:0,c:1}, kind:'circle', color }],
  lineEdgeMarks: [{ a:{r:0,c:0}, b:{r:0,c:1}, color }, { a:{r:0,c:0}, b:{r:0,c:0}, point:{r:0,c:0}, color }, { a:{r:1,c:0}, b:{r:1,c:1}, kind:'circle', color }] };
const render = size => sceneWithPuzzleProgress(scene, {...progress, lineCenterMarkSize:size}, undefined, false);
const original = render(undefined);
assert.deepEqual(original, render(36));
assert.equal(CENTER_LINE_MARK_DEFAULT,36);
assert.equal(normalizeCenterLineMarkSize(NaN),36);
assert.equal(normalizeCenterLineMarkSize(Infinity),36);
assert.equal(normalizeCenterLineMarkSize(null),36);
assert.equal(normalizeCenterLineMarkSize('75'),36);
assert.equal(normalizeCenterLineMarkSize(-10),15);
assert.equal(normalizeCenterLineMarkSize(1000),85);
assert.equal(normalizeCenterLineMarkSize(42.4),42);
assert.equal(original.overlays[1].width,.36);
assert.equal(original.overlays[1].borderSize,3.456);
assert.deepEqual(original.lines[2].wayPoints,[[.5-.18,.5-.18],[.5+.18,.5+.18]]);
assert.equal(original.lines[2].thickness,3.456);
function flatten(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  return [node,...flatten(node.props?.children)];
}
const approx = (a,b) => assert.ok(Math.abs(a-b) < 1e-9, `${a} != ${b}`);
for(let size=CENTER_LINE_MARK_MIN;size<=CENTER_LINE_MARK_MAX;size++) {
  const next=render(size);
  assert.deepEqual(next.lines.slice(0,2), original.lines.slice(0,2), 'authored and ordinary user lines unchanged');
  assert.deepEqual(next.lines.slice(4), original.lines.slice(4), 'edge and corner X unchanged');
  assert.deepEqual(next.overlays.slice(2), original.overlays.slice(2), 'edge O unchanged');
  assert.deepEqual(next.overlays[0], original.overlays[0], 'authored graphic unchanged');
  assert.equal(next.overlays[1].width,size/100);
  assert.equal(next.overlays[1].height,size/100);
  let selected;
  const tree=flatten(CenterLineMarkSizeControl({boardLayoutRef:{current:null},size,color,onChange:value=>{selected=value;}}));
  const slider=tree.find(node=>node.type==='input').props;
  assert.equal(slider.value,size); assert.equal(slider.min,15); assert.equal(slider.max,85);
  slider.onChange({target:{value:'42'}}); assert.equal(selected,42);
  const svg=tree.find(node=>node.type==='svg').props;
  assert.equal(svg.viewBox,`0 0 ${2*CELL_SIZE} ${CELL_SIZE}`);
  const x=tree.find(node=>node.type==='path' && node.props.stroke===color).props;
  const expected=next.lines.slice(2,4).map(line=>rcToPathData(line.wayPoints)).join(' ');
  // The path is mathematically identical; permit tiny floating-point differences.
  const nums=str=>str.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi).map(Number);
  nums(x.d).forEach((v,i)=>approx(v,nums(expected)[i]));
  assert.equal(x.strokeWidth,next.lines[2].thickness);
  const o=tree.find(node=>node.type==='circle').props;
  approx(o.r,(next.overlays[1].width*CELL_SIZE-next.overlays[1].borderSize)/2);
  assert.equal(o.strokeWidth,next.overlays[1].borderSize);
}
// The minimal memoized scene snapshot must retain the display preference.
const canvas=fs.readFileSync(path.join(root,'src/ui/GridCanvas.tsx'),'utf8');
const ast=ts.createSourceFile('GridCanvas.tsx',canvas,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const fn=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='sceneProgressOnly');
assert.ok(fn);
const sceneProgressOnly=new Function(`${compile(fn.getText(ast))}\nreturn sceneProgressOnly;`)();
assert.equal(sceneProgressOnly([],[],[],[],'in_progress',68).lineCenterMarkSize,68);
assert.ok(canvas.includes('sceneStatus, sceneCenterMarkSize]'));
console.log('Center X/O size: 71 slider positions, exact SVG geometry, legacy defaults, unchanged edge/corner/ordinary/authored marks, and scene memoization passed.');
