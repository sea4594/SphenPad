// Regression for the multiselect-to-symbol drag, using the actual pointer
// handler and PuzzlePage callbacks (no browser or React renderer required).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'src/ui/PuzzlePage.tsx'), 'utf8');
const compile = (source) => ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
function extract(source, name) {
  const ast = ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function find(node) { if (ts.isFunctionDeclaration(node) && node.name?.text === name) return node; return ts.forEachChild(node, find); }
  const node = find(ast); assert.ok(node, name); return compile(node.getText(ast));
}
const tapModule = {exports:{}};
new Function('exports', compile(fs.readFileSync(path.join(root,'src/ui/solverTap.ts'),'utf8')))(tapModule.exports);
const {createSolverTapHandlers} = tapModule.exports;
const fogModule = {exports:{}};
new Function('exports', compile(fs.readFileSync(path.join(root,'src/sudokupad/fog/fogState.ts'),'utf8')))(fogModule.exports);
const {getSudokuPadLitCells} = fogModule.exports;
const rcKey = ({r,c}) => `${r},${c}`;
const keys = (cells) => cells.map(rcKey).sort();
const sameSelection = (a,b) => JSON.stringify(keys(a)) === JSON.stringify(keys(b));
const cell = (value, center=[], corner=[], given) => ({value,given,notes:{center:new Set(center),corner:new Set(corner),candidates:new Set()}});
const cells = [[cell('4'),cell(undefined,['4']),cell(undefined,[],['4']),cell(undefined,['4'],['4'])],
  [cell('7',['4'],['4']),cell('4',[],[],'4'),cell('2'),cell(undefined,[],['5'])]];
const ref = {current:{def:{},progress:{cells,activeTool:'value',multiSelect:false,selection:[],paused:false,status:'in_progress'}}};
const state = () => ref.current.progress;
const erase = {current:false};
const api = new Function('latestDataRef','selectiveEraseModeRef','getSudokuPadLitCells','rcKey','sameSelection','setSelection','patchAt','applySessionPatches','pushSessionPatch',
  `${extract(page,'selectAllNumberForms')}\n${extract(page,'clearLineToolSelection')}\nreturn {selectAllNumberForms,clearLineToolSelection};`)(ref,erase,getSudokuPadLitCells,rcKey,sameSelection,
  (selection)=>{state().selection=selection;},(_,path,next)=>({path,next}),
  (list)=>{for(const p of list) state()[p.path[0]]=p.next;},(p)=>{state()[p.path[0]]=p.next;});
const expected=['0,0','0,1','0,2','0,3','1,1'];
for(const tool of ['value','center','corner','highlight','line']) for(const multi of [false,true]) {
  Object.assign(state(),{activeTool:tool,multiSelect:multi,selection:[{r:1,c:2}],storedSelectionWhenLineTool:[]});
  api.selectAllNumberForms('4');
  assert.deepEqual(keys(state().selection),expected); assert.equal(state().activeTool,tool); assert.equal(state().multiSelect,multi);
  api.selectAllNumberForms('4'); assert.deepEqual(keys(state().selection),expected,'repeat drop is not a toggle');
  if(tool==='line') {assert.deepEqual(keys(state().storedSelectionWhenLineTool),expected); api.clearLineToolSelection();assert.deepEqual(state().selection,[]);}
  api.selectAllNumberForms('9'); assert.deepEqual(state().selection,[]); if(tool==='line') assert.deepEqual(state().storedSelectionWhenLineTool,[]);
}
// A drop is a selection-only action: no cell changes, no palette/tool changes.
assert.equal(state().cells,cells);
// Authored visible marks and zero are supported; hidden clues and marks under digits are not selected.
ref.current.def.scene={rows:2,cols:4,metadata:{},cells:cells.map((row,r)=>row.map((_,c)=>({row:r,col:c}))) };
ref.current.def.scene.cells[1][3].givenCentremarks=['4'];
state().activeTool='value';api.selectAllNumberForms('4');assert.deepEqual(keys(state().selection),[...expected,'1,3']);
const scene=ref.current.def.scene;
scene.fog={initialLightCells:[[0,0]],triggerLinks:[],triggerEffects:[]};
// A nonempty explicit trigger-link list keeps the visibility fixed for this test.
scene.fog.triggerLinks=[{triggerCells:[[0,1]],effectCells:[[1,1],[1,3]]}];
scene.cells[1][1].given='4';
api.selectAllNumberForms('4');assert.deepEqual(keys(state().selection),['0,0','0,1','0,2','0,3'],'hidden givens/authored marks do not leak; user marks in fog still match');
ref.current.def={};state().cells[1][2].value='0';api.selectAllNumberForms('0');assert.deepEqual(keys(state().selection),['1,2']);
state().paused=true;api.selectAllNumberForms('4');assert.deepEqual(keys(state().selection),['1,2']);state().paused=false;
erase.current=true;api.selectAllNumberForms('4');assert.deepEqual(keys(state().selection),['1,2']);erase.current=false;
// Actual pointer capture/drop logic: starts only on exit, resolves the target
// before the temporary keypad is removed, and never toggles the source button.
let count=0,taps=0,holds=0,hit=true;
const key={dataset:{solverSymbol:'4'},disabled:false};const panel={contains:(x)=>x===key};
const target={isConnected:true,setPointerCapture(){},getBoundingClientRect:()=>({left:0,right:40,top:0,bottom:40}),closest:()=>panel,ownerDocument:{elementFromPoint:()=>hit&&count>0?{closest:()=>key}:null}};
const event=(x,id=1)=>({pointerId:id,button:0,clientX:x,clientY:20,currentTarget:target,preventDefault(){}});
const handler=createSolverTapHandlers(()=>({onTap:()=>taps++,onHold:()=>holds++,holdMs:500,onDragStart:()=>count++,onDragEnd:()=>count--,onDropSymbol:api.selectAllNumberForms}));
for(const tool of ['value','center','corner','highlight','line']) {
  state().activeTool=tool;state().selection=[];
  handler.onPointerDown(event(20));handler.onPointerMove(event(30));assert.equal(count,0);
  handler.onPointerMove(event(45));assert.equal(count,1);assert.equal(state().activeTool,tool);
  handler.onPointerUp(event(80));assert.equal(count,0);assert.deepEqual(keys(state().selection),expected);assert.equal(state().activeTool,tool);
  handler.onPointerDown(event(20));handler.onPointerMove(event(45));hit=false;handler.onPointerUp(event(80));hit=true;assert.equal(count,0);assert.deepEqual(keys(state().selection),expected);
}
handler.onPointerDown(event(20));handler.onPointerMove(event(45));handler.onPointerCancel(event(45));assert.equal(count,0);
handler.onPointerDown(event(20));handler.onPointerMove(event(45));handler.onLostPointerCapture(event(45));assert.equal(count,0);
handler.onPointerDown(event(20));handler.onPointerMove(event(45));handler.onPointerDown(event(20,2));handler.onPointerMove(event(45,2));assert.equal(count,2);handler.cancelAll();assert.equal(count,0);
assert.equal(taps,0);assert.equal(holds,0);handler.onPointerDown(event(20));handler.onPointerUp(event(20));assert.equal(taps,1);
// Verify the actual JSX wiring reuses the shared palette and line clear callback.
const toggle=page.slice(page.indexOf('className={"btn panelBtn panelSelectToggle"'),page.indexOf('<IconSelectMode multi='));
assert.match(toggle,/onTap=\{toggleSelectionMode\}/);assert.match(toggle,/onHold=\{selectAllCells\}/);assert.match(toggle,/onDropSymbol=.*selectAllNumberForms/);
assert.match(toggle,/onDragStart=.*setPencilmarkDrags/);assert.match(toggle,/onDragEnd=.*setPencilmarkDrags/);
assert.match(page,/pencilmarkDrags > 0 \|\| data\.progress\.activeTool === "value"/);
assert.match(page,/pencilmarkDrags === 0 && data\.progress\.activeTool === "highlight"/);
assert.match(page,/pencilmarkDrags === 0 && data\.progress\.activeTool === "line"/);
assert.match(page,/onLineGridTouch=\{clearLineToolSelection\}/);
assert.match(extract(page,'onDeleteLine'),/clearLineToolSelection\(\)/);
assert.match(page,/if \(data\.progress\.activeTool === "line"\) clearLineToolSelection\(\);/);
console.log('Multiselect symbol drag: all tools, both toggle states, mixed marks, fog, drop cancellation, and temporary keypad passed.');
