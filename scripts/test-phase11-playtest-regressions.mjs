import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const [interaction, puzzlePage, gridCanvas, renderer, fog, layers, rendererCss, appCss, emojiAssets, progressScene, conflicts, renderCells, creatorPage, creatorEditor, youtubePlayer, theme, settingsOverlay, viewportLayout, storage] = await Promise.all([
  read("src/ui/BoardInteractionLayer.tsx"),
  read("src/ui/PuzzlePage.tsx"),
  read("src/ui/GridCanvas.tsx"),
  read("src/sudokupad/render/SvgRenderer.ts"),
  read("src/sudokupad/fog/fogMasks.ts"),
  read("src/sudokupad/render/layers.ts"),
  read("src/sudokupad/styles/sudokupad-renderer.css"),
  read("src/app/styles.css"),
  read("src/sudokupad/assets/emojiAssets.ts"),
  read("src/sudokupad/app/progressScene.ts"),
  read("src/sudokupad/app/conflicts.ts"),
  read("src/sudokupad/render/renderCells.ts"),
  read("src/ui/PuzzleCreatorPage.tsx"),
  read("src/ui/PuzzleEditorPage.tsx"),
  read("src/ui/YouTubePlayer.tsx"),
  read("src/app/theme.tsx"),
  read("src/ui/SettingsOverlay.tsx"),
  read("src/app/viewportLayout.ts"),
  read("src/core/storage.ts"),
]);

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

expect(interaction.includes("getCellOutline(visualSelection") && interaction.includes("selectionPreview ?? progress.selection"), "selection must render as a merged perimeter using the immediate drag preview");
expect(!interaction.includes("<rect key={key}"), "selection must not draw one border rectangle per cell");
expect(interaction.includes("const next = progress.multiSelect ? new Set(current) : new Set<string>();"), "SudokuPad multi-select add/remove state machine missing");
expect(interaction.includes('!progress.multiSelect && !drag.moved && drag.startedSelected && drag.startedSelectionSize === 1'), "single selected-cell toggle rule missing");
expect(puzzlePage.includes('.sphenpad-sudokupad-renderer, .sphenpad-board-interaction') && !puzzlePage.includes('.sphenpad-native-board, .sphenpad-sudokupad-renderer, .sphenpad-board-interaction'), "only actual rendered/interaction SVG taps should count as in-grid; white board fitting space must deselect");
expect(!puzzlePage.includes('querySelector<HTMLCanvasElement>("canvas")'), "portrait video resizing must not depend on the removed canvas renderer");
expect(puzzlePage.includes('querySelector<SVGSVGElement>(".sphenpad-sudokupad-renderer")'), "portrait video resizing must use the live SVG geometry");
expect(puzzlePage.includes("setPortraitBoardHeight") && puzzlePage.includes("requestedHeight={portraitBoardHeight ?? undefined}"), "pre-Phase-1 portrait video slider must resize the board height as well as the video");
expect(puzzlePage.includes("syncInitialPortraitVideoLayout") && puzzlePage.includes("getPortraitVideoLayout(gridLayout, video.getBoundingClientRect().height)"), "opening mobile portrait video must initialize the same explicit board/video sizing used by the slider");
expect(puzzlePage.includes("scalePuzzleStrokes={videoLayoutOn}"), "video layout must opt into image-like puzzle stroke scaling");
expect(renderer.includes("sudokuPadScopedSvgId(this.svg, `arrow_${this.svgId++}`)"), "arrow marker IDs must be scoped per board");
expect(fog.includes('sudokuPadScopedSvgId(svg, "fog-mask-fog")'), "fog mask IDs must be scoped per board");
expect(!fog.includes('setAttribute("mask", "url(#fog-mask-fog)")'), "fog masks must not use global fragment IDs");
expect(layers.includes('sudokuPadScopedSvgId(svg, "outlinefilter")'), "outline filter IDs must be scoped per board");
expect(rendererCss.includes("filter: var(--sphenpad-outline-filter);"), "outline filter CSS must reference the board-scoped filter variable");
expect(interaction.includes("GRID_STROKE_WIDTH_PX / 2 + selectionStrokeWidth / 2") && interaction.includes("vectorEffect=\"non-scaling-stroke\""), "selection stroke must sit fully inside the grid border at screen-pixel thickness");
expect(interaction.includes('"extra-thin": 3.3') && interaction.includes('"extra-thick": 11.25') && interaction.includes("strokeWidth={selectionStrokeWidth}"), "selection outline thickness choices must span extra-thin through the enlarged extra-thick value");
expect(interaction.includes('strokeLinejoin="miter"') && interaction.includes('strokeLinecap="butt"'), "selection perimeter exterior corners must be square rather than rounded");
expect(interaction.includes("selectionStroke(props.selectionColor)") && (await read("src/ui/selectionOutline.ts")).includes("rgba(46,120,255,.7)"), "selection perimeter must use SudokuPad-style transparency");
expect(interaction.includes("const LINE_NODE_RADIUS = 0.5") && interaction.includes("function centerLineHopsFromPointer") && interaction.includes("samplesPerCell ?? 24") && interaction.includes("function edgeLineHopsFromPointer"), "pre-Phase-1 circular-node sampled drag tracking is missing");
expect(rendererCss.includes('[data-sphenpad-fog-root="cover"] { fill:#afafaf; }'), "light-mode fog cover must use SudokuPad gray #afafaf");
expect(fog.includes('fogEdge.dataset.sphenpadFogEdge = "true"'), "scoped fog edge styling marker missing");
expect(emojiAssets.includes("emojiObjectUrlCache") && emojiAssets.includes('textEl.style.visibility = "hidden"'), "emoji redraw cache/flicker guard missing");
expect(gridCanvas.includes("spaceAboveControls") && gridCanvas.includes("visualViewport") && gridCanvas.includes("availableWidth / vb.width") && gridCanvas.includes("availableHeight / vb.height"), "pre-Phase-1 fit-to-free-space sizing model is missing");
expect(gridCanvas.includes('scalePuzzleStrokes ? " scalePuzzleStrokes" : ""'), "GridCanvas must expose the video-only image-like stroke-scaling class");
expect(appCss.includes(".sphenpad-native-board.fitted > .sphenpad-sudokupad-renderer") && appCss.includes("--sphenpad-board-fit-height"), "live puzzle fit dimensions must drive both render and interaction SVGs");
expect(appCss.includes(".sphenpad-native-board.scalePuzzleStrokes > .sphenpad-sudokupad-renderer [vector-effect=\"non-scaling-stroke\"]") && appCss.includes("vector-effect: none !important;"), "video-resized puzzles must scale native SVG line weights with the board");
expect(appCss.includes(".videoLayoutOn.videoModeDesktop .mobileControlPanel") && appCss.includes("grid-template-rows: repeat(5, minmax(0, 1fr));"), "desktop video controls must contract within the available viewport instead of clipping the bottom row");
expect(!gridCanvas.includes('theme.mode === "dark"'), "app light/dark theme must not recolor the puzzle canvas");
expect(gridCanvas.includes("darkMode: false"), "puzzle canvas must remain on the canonical pre-Phase-1 light rendering regardless of app theme");
expect(appCss.includes('.sphenpad-native-board.preview > .sphenpad-sudokupad-renderer') && appCss.includes('width: 100% !important;'), "preview-only exact scaling rule missing");

expect(progressScene.includes("computePuzzleConflictMarks") && !progressScene.includes("playerPencilmarks: true"), "player pencilmark conflicts must remain attached without the removed value-based placement override");
expect(conflicts.includes("computePuzzleConflictMarks") && conflicts.includes("markConflictsAt"), "pencilmark conflict checking must use active Sudoku conflict rules");
expect(renderCells.includes("mark-error") && !rendererCss.includes(".cell-pencilmark.playerPencilmark[data-val=\"5\"]") && rendererCss.includes(".pm-0") && rendererCss.includes("--puzzle-pencilmarkerror"), "conflicting pencilmarks must render red and player corner marks must use the normal insertion-order positions");
expect(theme.includes("SelectionOutlineThickness") && settingsOverlay.includes("Selection outline thickness") && settingsOverlay.includes("Extra thin") && settingsOverlay.includes("Extra thick"), "selection outline thickness setting is missing or mislabeled");
expect(settingsOverlay.includes('? "Synced"') && !settingsOverlay.includes("Your puzzles, progress, folders, and creator projects sync"), "signed-in idle account status must use the compact Synced label");
expect(settingsOverlay.includes("highlightTransparencyDraft") && settingsOverlay.includes("onInput={(event) => previewHighlightTransparency") && appCss.includes(".settingsSliderControl"), "highlight transparency slider must preview locally without rerendering the full theme on every drag tick");
expect(appCss.includes(".settingsBody") && appCss.includes("overflow-x: hidden") && appCss.includes(".settingsRow { flex-wrap: wrap;"), "settings dialog must not horizontally scroll on narrow phones");
expect(puzzlePage.includes('button, a, input, select, textarea, [role=button], [role=link]') && puzzlePage.includes('Plain whitespace, rules text') && puzzlePage.includes('setSelection([]);'), "outside-grid whitespace/rules must deselect while buttons and navigation preserve the selection being saved on exit");
expect(!creatorPage.includes("Recent projects") && !creatorPage.includes("All creator projects") && !creatorPage.includes("All projects are shown above.") && creatorPage.includes("rows.map(projectRow)"), "creator project menu must show one non-duplicated project list without redundant section labels");
expect(appCss.includes(".creatorDimensionsPreview") && appCss.includes("contain: layout paint") && appCss.includes(".creatorDimensionFields { position: relative; z-index: 1; }"), "custom creator grid preview must stay confined behind dimension controls");
expect(creatorEditor.includes("creatorInlineAuthoringPanel") && creatorEditor.indexOf("creatorInlineAuthoringPanel") > creatorEditor.indexOf('<div className="kbdPanel">') && !creatorEditor.includes('overlayBackdrop creatorOverlayBackdrop'), "constraint/object settings must live in the controls pane without blocking the board");
expect(appCss.includes("Creator control pane parity") && appCss.includes(".creatorInlineAuthoringPanel .creatorInspectorBody") && appCss.includes("overflow-y: auto"), "creator settings pane must scroll inside the solver-sized controls area");
expect(interaction.includes("selectionPreview") && interaction.includes("requestAnimationFrame") && interaction.includes("dragTransformRef"), "selection drag rendering must stay local/frame-batched and cache the SVG transform to avoid pointer lag");
expect(!creatorEditor.includes('{ id: "solution-digits"') && creatorEditor.includes("activeCatalogElement === null") && creatorEditor.includes("applyCreatorDigit") && creatorEditor.includes("handleCreatorBackspace"), "creator neutral mode must replace the removed Solution digits catalog element");
expect(creatorEditor.includes("layoutTabletPortrait") && creatorEditor.includes("layoutTabletLandscape") && viewportLayout.includes('(orientation: portrait)') && viewportLayout.includes('(orientation: landscape)'), "creator/tablet layout must use explicit orientation-aware solver layout classes");


expect(puzzlePage.includes("normalizeUndoSelectionHistory") && puzzlePage.includes("normalizeRedoSelectionHistory") && puzzlePage.includes("splitTrailingSelectionHistory") && puzzlePage.includes("Undo always targets the latest NON-selection event") && puzzlePage.includes("single terminal step") && puzzlePage.includes("terminal selection snapshot") && puzzlePage.includes("nextRedo = redoParts.substantive.length ? normalizedRedo : []") && puzzlePage.includes("button, a, input, select, textarea") && storage.includes("pendingPuzzleWrites") && storage.includes("puzzleWriteTails") && puzzlePage.includes("Queue one final local-only write on exit"), "selection history must contain only substantive actions plus one frozen terminal selection snapshot while substantive redo actions exist; mid-redo selections must not rewrite it");
const playableFit = await read("src/ui/playableBoardFit.ts");
expect(
  gridCanvas.includes("fitPlayableBoard(svg, scene.rows, scene.cols, def.id, true)") &&
  gridCanvas.includes("setPreviewFitSize") &&
  gridCanvas.includes("Math.min(width / vb.width, height / vb.height)") &&
  playableFit.includes("function measureAuthoredBounds(") &&
  playableFit.includes("part.getBBox()") &&
  playableFit.includes("part.getScreenCTM()") &&
  playableFit.includes("fitCache.set(svg") &&
  !gridCanvas.includes("expandPreviewViewBox"),
  "puzzle previews must measure authored SVG geometry and scale to fit without cropping",
);
expect(appCss.includes(".sphenpad-native-board.preview.fitted > .sphenpad-sudokupad-renderer") && appCss.includes("width: var(--sphenpad-board-fit-width) !important") && appCss.includes("height: var(--sphenpad-board-fit-height) !important"), "preview thumbnails must use the largest explicit contain-fit size without cropping rectangular puzzles");
expect(theme.includes('selectionOutlineThickness: "medium"'), "new/default selection outline thickness must be medium");
expect(!puzzlePage.includes("useEffect(() => {\n    void refreshFolders();\n  }, []);"), "opening a puzzle must not eagerly hydrate the entire puzzle library for the folder picker");
expect(puzzlePage.includes("onHold={selectAllCells}") && puzzlePage.includes("onTap={toggleSelectionMode}") && puzzlePage.includes("hold to select all cells"), "solver multi-select button must select the full grid on press-and-hold without toggling mode");
expect(creatorEditor.includes("startSelectModeHold") && creatorEditor.includes("selectAllGridCells") && creatorEditor.includes("hold to select all cells"), "creator multi-select button must select the full grid on press-and-hold without toggling mode");
expect(creatorEditor.includes('conflictCheckerEnabled={activeCatalogElement === "regions" ? false : theme.conflictChecker}') && creatorEditor.includes('hideAuthoredEntries={activeCatalogElement === "regions"}') && creatorEditor.includes("liveCreatorConflictCells") && creatorEditor.includes("validateGrid(data.def"), "creator live conflict checking must cover authored constraints while Regions mode suppresses conflict rendering and authored entries");
expect(creatorEditor.includes("<SettingsOverlay") && creatorEditor.includes("topbarSettingsButton"), "creator editor must expose the same Settings overlay as the solver");
expect(creatorEditor.includes('!element.core && activeCatalogElement === element.id ? <PopupMenuButton') && !creatorEditor.includes('!element.core ? <PopupMenuButton className="btn creatorElementMoreButton"'), "top element three-dot menu must appear only on the selected element");
expect(!creatorEditor.includes('creatorManualSave') && !creatorEditor.includes('>Deselect</button>') && !creatorEditor.includes('creatorInspectorHeading">{selectedCatalog'), "creator element controls must omit manual Save, Deselect, and the redundant selected-element heading");
expect(creatorEditor.includes('<IconFitView />') && creatorEditor.includes('Fit puzzle to available space') && !creatorEditor.includes('creatorNavigationButton') && !creatorEditor.includes('Zoom and pan controls.'), "creator topbar must expose a single fit-to-space button instead of pan or zoom dropdown controls");
expect(!creatorEditor.includes('className="creatorCanvasToolbar"'), "creator zoom/pan control must not cover the board");
expect(gridCanvas.includes("const layoutRect = (boardCard ?? boardColumn ?? surface).getBoundingClientRect()") && gridCanvas.includes("surface.clientWidth || pane.clientWidth"), "creator zoom must not feed transformed board dimensions back into auto-fit");
expect(appCss.includes('.puzzleShell:not(.creatorEditorShell)') && appCss.includes('.creatorEditorShell .creatorEditorTopbar'), "creator mobile landscape topbar must not inherit the solver left-rail layout");
expect(gridCanvas.includes("additionalConflictCells") && gridCanvas.includes("hideAuthoredEntries") && gridCanvas.includes("checkerEnabled"), "GridCanvas must support creator-wide conflict overlays and Regions-only entry hiding");
expect(youtubePlayer.includes("youtube-nocookie.com/embed") && youtubePlayer.includes("window.setTimeout(fallBack, 8000)") && youtubePlayer.includes("host.replaceChildren(mount)"), "video player must recover from black/stalled YouTube API embeds");
expect(
  puzzlePage.includes('const [videoPlayerEverOpened, setVideoPlayerEverOpened] = useState(false)') &&
  puzzlePage.includes('const showGridVideoPlayer = hasLinkedVideo && videoPlayerEverOpened') &&
  puzzlePage.includes('if (!videoPlayerOpen) setVideoPlayerEverOpened(true)') &&
  puzzlePage.includes('active={videoPlayerOpen}') &&
  youtubePlayer.includes('playerRef.current?.pauseVideo?.()') &&
  youtubePlayer.includes('if (!activeRef.current) player.pauseVideo?.()') &&
  youtubePlayer.includes('fallbackIframeRef.current?.contentWindow?.postMessage(') &&
  appCss.includes('.puzzleTopbarVideoPlayer,\n.puzzleGridVideoPlayer {\n  display: none;'),
  "closing and reopening the video panel must pause/reveal the SAME iframe without reloading the video",
);


expect(creatorEditor.includes('regionDigitEntryRef') && creatorEditor.includes('regions[index].label') && creatorEditor.includes('now - previous.at <= 900'), "region editing must use stored labels and replace the existing label on the first digit instead of deriving it from array order");
expect(creatorEditor.includes('creatorActiveElementName') && appCss.includes('.creatorActiveElementName') && appCss.includes('text-overflow: ellipsis'), "creator element tabs must keep names on one line and truncate only at a bounded width");
expect(appCss.includes('overflow-x: hidden') && appCss.includes('creatorInlineAuthoringPanel input'), "creator settings panels must never create a horizontal scrollbar");
console.log("Phase 11 playtest rendering/selection regression checks passed");

// Exercise original SphenPad matching-cell gestures against the current pointer-up path.
await import("./test-matching-cell-selection.cjs");
await import("./test-creator-gesture-polish.cjs");

await import("./test-rapid-solver-input.cjs");
await import("./test-solver-pointer-input.cjs");

await import("./test-solver-line-preview.cjs");
