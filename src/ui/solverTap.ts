// Pointer gestures and keyboard/accessibility clicks are separate input paths.
// A delayed compatibility click must never apply a tap a second time or consume
// a later gesture (particularly after a touch-and-hold).
export type SolverTapOptions = {
  onTap?: () => void;
  onHold?: () => void;
  holdMs?: number;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onDropSymbol?: (symbol: string) => void;
  disabled?: boolean;
};

type PointerInput = Pick<PointerEvent, "pointerId" | "button" | "clientX" | "clientY" | "preventDefault"> & {
  currentTarget: HTMLButtonElement;
};
type ClickInput = Pick<MouseEvent, "detail"> & { nativeEvent?: MouseEvent | PointerEvent; pointerType?: string };
type DragIndicator = { move(x: number, y: number): void; remove(): void };
type Gesture = { target: HTMLButtonElement; timer: ReturnType<typeof setTimeout> | null; held: boolean; dragging: boolean; endDrag?: () => void; indicator?: DragIndicator };

// Use viewport coordinates for both the source and pointer, including in the
// rotated portrait layout. The overlay must never intercept a drop target.
function createDragIndicator(target: HTMLButtonElement, x: number, y: number): DragIndicator | undefined {
  const stroke = target.closest<HTMLElement>(".mobileControlPanel")?.dataset?.solverDragStroke;
  if (!stroke) return;
  const doc = target.ownerDocument;
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("data-solver-drag-indicator", "");
  svg.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:1000;pointer-events:none;";
  const line = doc.createElementNS(ns, "line");
  const rect = target.getBoundingClientRect();
  line.setAttribute("x1", String((rect.left + rect.right) / 2));
  line.setAttribute("y1", String((rect.top + rect.bottom) / 2));
  line.setAttribute("stroke", stroke);
  line.setAttribute("stroke-width", "4");
  line.setAttribute("stroke-linecap", "round");
  line.setAttribute("pointer-events", "none");
  const move = (nextX: number, nextY: number) => {
    line.setAttribute("x2", String(nextX));
    line.setAttribute("y2", String(nextY));
  };
  move(x, y);
  svg.appendChild(line);
  doc.body.appendChild(svg);
  return { move, remove: () => svg.remove() };
}

export function createSolverTapHandlers(options: () => SolverTapOptions) {
  const gestures = new Map<number, Gesture>();
  function clear(pointerId: number) {
    const gesture = gestures.get(pointerId);
    if (!gesture) return;
    if (gesture.timer !== null) clearTimeout(gesture.timer);
    gestures.delete(pointerId);
    gesture.indicator?.remove();
    gesture.endDrag?.();
    return gesture;
  }
  function inside(event: PointerInput, target: HTMLButtonElement) {
    const rect = target.getBoundingClientRect();
    return event.clientX >= rect.left && event.clientX <= rect.right &&
      event.clientY >= rect.top && event.clientY <= rect.bottom;
  }
  return {
    onPointerDown(event: PointerInput) {
      if (event.button !== 0 || options().disabled) return;
      // Avoid native focus/selection/compatibility mouse gestures. Pointer-up
      // still fires for each finger independently, including non-primary touch.
      event.preventDefault();
      clear(event.pointerId);
      const target = event.currentTarget;
      const gesture: Gesture = { target, timer: null, held: false, dragging: false };
      gestures.set(event.pointerId, gesture);
      try { target.setPointerCapture(event.pointerId); } catch { /* no active pointer in synthetic tests */ }
      if (options().onHold) {
        const pointerId = event.pointerId;
        gesture.timer = setTimeout(() => {
          if (gestures.get(pointerId) !== gesture) return;
          gesture.timer = null;
          const latest = options();
          if (latest.disabled || !target.isConnected || !latest.onHold) { clear(pointerId); return; }
          gesture.held = true;
          latest.onHold();
        }, options().holdMs ?? 600);
      }
    },
    onPointerMove(event: PointerInput) {
      const gesture = gestures.get(event.pointerId);
      if (!gesture) return;
      if (gesture.dragging) {
        gesture.indicator?.move(event.clientX, event.clientY);
        return;
      }
      if (inside(event, gesture.target)) return;
      const latest = options();
      if (gesture.held || latest.disabled || !latest.onDropSymbol) { clear(event.pointerId); return; }
      // Keep pointer capture on the originating tool. Only the release point
      // determines the destination, even if the keypad changes during a drag.
      if (gesture.timer !== null) clearTimeout(gesture.timer);
      gesture.timer = null;
      gesture.dragging = true;
      gesture.endDrag = latest.onDragEnd;
      gesture.indicator = createDragIndicator(gesture.target, event.clientX, event.clientY);
      latest.onDragStart?.();
    },
    onPointerUp(event: PointerInput) {
      const gesture = gestures.get(event.pointerId);
      if (!gesture) return;
      // Find the destination before ending the temporary keypad display.
      const latest = options();
      if (gesture.held || latest.disabled || !gesture.target.isConnected) { clear(event.pointerId); return; }
      if (gesture.dragging || !inside(event, gesture.target)) {
        if (!latest.onDropSymbol) { clear(event.pointerId); return; }
        const panel = gesture.target.closest(".mobileControlPanel");
        const hit = gesture.target.ownerDocument.elementFromPoint(event.clientX, event.clientY);
        const key = hit?.closest<HTMLButtonElement>("button[data-solver-symbol]");
        const symbol = key?.dataset.solverSymbol;
        const valid = panel && key && panel.contains(key) && !key.disabled && symbol;
        clear(event.pointerId);
        if (valid) latest.onDropSymbol(symbol);
        return;
      }
      clear(event.pointerId);
      latest.onTap?.();
    },
    onPointerCancel(event: Pick<PointerEvent, "pointerId">) { clear(event.pointerId); },
    onLostPointerCapture(event: Pick<PointerEvent, "pointerId">) { clear(event.pointerId); },
    onClick(event: ClickInput) {
      // A real pointer action has already been processed (or cancelled). Keep
      // native keyboard/assistive-technology activation, which has detail 0.
      if (event.detail !== 0 || (event.nativeEvent && "pointerType" in event.nativeEvent && event.nativeEvent.pointerType) || event.pointerType || options().disabled) return;
      options().onTap?.();
    },
    cancelAll() { for (const id of gestures.keys()) clear(id); },
  };
}
