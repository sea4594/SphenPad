// Pointer gestures and keyboard/accessibility clicks are separate input paths.
// A delayed compatibility click must never apply a tap a second time or consume
// a later gesture (particularly after a touch-and-hold).
export type SolverTapOptions = {
  onTap?: () => void;
  onHold?: () => void;
  holdMs?: number;
  disabled?: boolean;
};

type PointerInput = Pick<PointerEvent, "pointerId" | "button" | "clientX" | "clientY" | "preventDefault"> & {
  currentTarget: HTMLButtonElement;
};
type ClickInput = Pick<MouseEvent, "detail"> & { nativeEvent?: MouseEvent | PointerEvent; pointerType?: string };
type Gesture = { target: HTMLButtonElement; timer: ReturnType<typeof setTimeout> | null; held: boolean };

export function createSolverTapHandlers(options: () => SolverTapOptions) {
  const gestures = new Map<number, Gesture>();
  function clear(pointerId: number) {
    const gesture = gestures.get(pointerId);
    if (!gesture) return;
    if (gesture.timer !== null) clearTimeout(gesture.timer);
    gestures.delete(pointerId);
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
      const gesture: Gesture = { target, timer: null, held: false };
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
      if (gesture && !inside(event, gesture.target)) clear(event.pointerId);
    },
    onPointerUp(event: PointerInput) {
      const gesture = clear(event.pointerId);
      if (!gesture) return;
      // Clear the timer before running an action that may replace the keypad.
      if (gesture.held || !inside(event, gesture.target) || options().disabled) return;
      options().onTap?.();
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
