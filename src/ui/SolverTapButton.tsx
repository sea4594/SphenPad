import { useLayoutEffect, useRef, type ButtonHTMLAttributes } from "react";
import { createSolverTapHandlers, type SolverTapOptions } from "./solverTap";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick"> & SolverTapOptions;

/** Solver controls act on pointer release instead of waiting for native click. */
export function SolverTapButton({ onTap, onHold, holdMs, onDragStart, onDragEnd, onDropSymbol, disabled, style, ...button }: Props) {
  const options = useRef<SolverTapOptions>({ onTap, onHold, holdMs, onDragStart, onDragEnd, onDropSymbol, disabled });
  useLayoutEffect(() => { options.current = { onTap, onHold, holdMs, onDragStart, onDragEnd, onDropSymbol, disabled }; }, [onTap, onHold, holdMs, onDragStart, onDragEnd, onDropSymbol, disabled]);
  const handlersRef = useRef<ReturnType<typeof createSolverTapHandlers> | null>(null);
  useLayoutEffect(() => {
    const handlers = createSolverTapHandlers(() => options.current);
    handlersRef.current = handlers;
    const cancel = () => handlers.cancelAll();
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      cancel();
      handlersRef.current = null;
    };
  }, []);
  return <button {...button} data-solver-tap="true" type="button" disabled={disabled} style={{ ...style, touchAction: "none" }}
    onPointerDown={(event) => handlersRef.current?.onPointerDown(event)} onPointerMove={(event) => handlersRef.current?.onPointerMove(event)} onPointerUp={(event) => handlersRef.current?.onPointerUp(event)}
    onPointerCancel={(event) => handlersRef.current?.onPointerCancel(event)} onLostPointerCapture={(event) => handlersRef.current?.onLostPointerCapture(event)}
    onClick={(event) => handlersRef.current?.onClick(event)} onContextMenu={(event) => event.preventDefault()} />;
}
