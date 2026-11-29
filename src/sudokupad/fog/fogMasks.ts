import type { SudokuPadScene } from "../types/scene";
import { CELL_SIZE } from "../render/constants";
import { getCellOutline } from "../render/cellOutline";
import { SvgRenderer } from "../render/SvgRenderer";
import { sudokuPadScopedSvgId } from "../render/svgScope";
import { getSudokuPadLitCells } from "./fogState";

export const SUDOKUPAD_FOGGED_LAYERS = ["background", "underlay", "arrows", "cages", "overlay", "cell-givens"] as const;
export const SUDOKUPAD_FOG_SIZE = 0.2;
export const SUDOKUPAD_FOG_DARK = 0.235;
export const SUDOKUPAD_FOG_LIGHT = 0.9;

function createSvgElement<K extends keyof SVGElementTagNameMap>(name: K): SVGElementTagNameMap[K] {
  return document.createElementNS("http://www.w3.org/2000/svg", name);
}

function outlinePath(scene: SudokuPadScene): string {
  const lit = new Set(getSudokuPadLitCells(scene).map(([r, c]) => `${r},${c}`));
  const fogged = scene.cells.flat().filter((cell) => !lit.has(`${cell.row},${cell.col}`));
  if (fogged.length === 0) return "";
  return getCellOutline(fogged.map(({ row, col }) => ({ row, col })))
    .map(([command, row, col]) => command === "Z" ? "Z" : `${command}${col * CELL_SIZE} ${row * CELL_SIZE}`)
    .join(" ");
}

export function clearSudokuPadFogMasks(svg: SVGSVGElement): void {
  svg.querySelectorAll("[data-sphenpad-fog-root], #fog-defs, #fog-fogcover").forEach((elem) => elem.remove());
  SUDOKUPAD_FOGGED_LAYERS.forEach((id) => svg.querySelector(`#${id}`)?.removeAttribute("mask"));
}

/** Render the final/static state of SudokuPad's fog masks. Animation is presentation-only. */
export function applySudokuPadFogMasks(svg: SVGSVGElement, scene: SudokuPadScene): () => void {
  clearSudokuPadFogMasks(svg);
  if (!scene.fog) return () => undefined;

  const contentBounds = new SvgRenderer(svg).getContentBounds();
  const left = Number.isFinite(contentBounds.left) ? contentBounds.left : 0;
  const top = Number.isFinite(contentBounds.top) ? contentBounds.top : 0;
  const width = contentBounds.width || scene.cols * CELL_SIZE;
  const height = contentBounds.height || scene.rows * CELL_SIZE;
  const fogDefsId = sudokuPadScopedSvgId(svg, "fog-defs");
  const fogShapeId = sudokuPadScopedSvgId(svg, "fog-shape");
  const fogPathId = sudokuPadScopedSvgId(svg, "fog-path");
  const fogFadeOutId = sudokuPadScopedSvgId(svg, "fog-fadeout");
  const fogFadeInId = sudokuPadScopedSvgId(svg, "fog-fadein");
  const fogEdgeId = sudokuPadScopedSvgId(svg, "fog-edge");
  const fogInnerClipId = sudokuPadScopedSvgId(svg, "fog-inner-clip");
  const fogMaskId = sudokuPadScopedSvgId(svg, "fog-mask-fog");
  const lightMaskId = sudokuPadScopedSvgId(svg, "fog-mask-light");
  const fogCoverId = sudokuPadScopedSvgId(svg, "fog-fogcover");
  // Some native SudokuPad/SudokuMaker payloads contain authored paths that
  // directly reference the stock fog mask IDs. SphenPad scopes generated SVG
  // IDs per board so multiple thumbnails can coexist; scope those authored
  // references too, otherwise a preview can resolve another board's mask.
  svg.querySelectorAll<SVGElement>('[mask="url(#fog-mask-fog)"]').forEach((elem) => elem.setAttribute("mask", `url(#${fogMaskId})`));
  svg.querySelectorAll<SVGElement>('[mask="url(#fog-mask-light)"]').forEach((elem) => elem.setAttribute("mask", `url(#${lightMaskId})`));
  const defs = createSvgElement("defs");
  defs.id = fogDefsId;
  defs.dataset.sphenpadFogRoot = "defs";

  const fogShape = createSvgElement("g");
  fogShape.id = fogShapeId;
  const pathGroup = createSvgElement("g");
  pathGroup.id = fogPathId;
  const path = createSvgElement("path");
  path.setAttribute("vector-effect", "non-scaling-stroke");
  const fogOutline = outlinePath(scene);
  path.setAttribute("d", fogOutline);
  pathGroup.appendChild(path);
  const fadeOut = createSvgElement("g"); fadeOut.id = fogFadeOutId; fadeOut.style.opacity = "0";
  const fadeIn = createSvgElement("g"); fadeIn.id = fogFadeInId; fadeIn.style.opacity = "1";
  fogShape.append(pathGroup, fadeOut, fadeIn);

  // Keep an opaque mask strictly inside the hidden region.
  const fogInnerClip = createSvgElement("clipPath");
  fogInnerClip.id = fogInnerClipId;
  fogInnerClip.setAttribute("clipPathUnits", "userSpaceOnUse");
  const clipPath = createSvgElement("path"); clipPath.setAttribute("d", fogOutline);
  fogInnerClip.appendChild(clipPath);
  const fogEdge = createSvgElement("g");
  fogEdge.id = fogEdgeId;
  fogEdge.dataset.sphenpadFogEdge = "true";
  fogEdge.setAttribute("clip-path", `url(#${fogInnerClipId})`);
  const shapeUse = createSvgElement("use"); shapeUse.setAttribute("href", `#${fogShapeId}`); fogEdge.appendChild(shapeUse);
  // No luminance-gradient strokes: they exposed clues inside hidden cells.

  const maskFog = createSvgElement("mask");
  maskFog.id = fogMaskId;
  maskFog.setAttribute("maskUnits", "userSpaceOnUse");
  maskFog.setAttribute("x", String(left)); maskFog.setAttribute("y", String(top));
  maskFog.setAttribute("width", String(width)); maskFog.setAttribute("height", String(height));
  const white = createSvgElement("rect");
  white.classList.add("fog-mask-white");
  white.setAttribute("x", String(left)); white.setAttribute("y", String(top)); white.setAttribute("width", String(width)); white.setAttribute("height", String(height));
  const edgeUse = createSvgElement("use"); edgeUse.setAttribute("href", `#${fogEdgeId}`); edgeUse.classList.add("fog-mask-black");
  maskFog.append(white, edgeUse);

  const maskLight = createSvgElement("mask");
  maskLight.id = lightMaskId;
  maskLight.setAttribute("maskUnits", "userSpaceOnUse");
  maskLight.setAttribute("x", String(left)); maskLight.setAttribute("y", String(top));
  maskLight.setAttribute("width", String(width)); maskLight.setAttribute("height", String(height));
  const lightShape = createSvgElement("use");
  lightShape.setAttribute("href", `#${fogShapeId}`);
  lightShape.classList.add("fog-mask-white");
  maskLight.append(lightShape);
  defs.append(maskFog, maskLight, fogShape, fogInnerClip, fogEdge);

  const cover = createSvgElement("g");
  cover.id = fogCoverId;
  cover.dataset.sphenpadFogRoot = "cover";
  const coverPath = createSvgElement("path");
  coverPath.setAttribute("d", fogOutline);
  cover.appendChild(coverPath);

  svg.insertBefore(cover, svg.firstChild);
  svg.insertBefore(defs, svg.firstChild);
  SUDOKUPAD_FOGGED_LAYERS.forEach((id) => svg.querySelector(`#${id}`)?.setAttribute("mask", `url(#${fogMaskId})`));
  return () => clearSudokuPadFogMasks(svg);
}
