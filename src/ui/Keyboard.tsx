import React, { useRef } from "react";
import type { PuzzleProgress } from "../core/model";
import { IconBackspace, IconCycle, IconSettings } from "./icons";
import { highlightPalettePages, linePalette } from "./toolPalettes";
import { SolverTapButton } from "./SolverTapButton";

const alphabetPages: ReadonlyArray<ReadonlyArray<string>> = [
  ["A", "B", "C", "D", "E", "F", "G", "H", "I"],
  ["J", "K", "L", "M", "N", "O", "P", "Q", "R"],
  ["S", "T", "U", "V", "W", "X", "Y", "Z", "*"],
];

function digits(alphabetMode: boolean, alphabetPage: 0 | 1 | 2) {
  if (alphabetMode) return alphabetPages[alphabetPage] ?? alphabetPages[0];
  return Array.from({ length: 9 }, (_, i) => String(i + 1));
}

export function Keyboard(props: {
  kind: "numbers" | "highlight" | "line";
  progress: PuzzleProgress;
  title?: string;
  hideEntryModeButtons?: boolean;
  compact?: boolean;
  solverPointerInput?: boolean;

  onDigit?: (d: string) => void;
  onDigitLongPress?: (d: string) => void;
  onBackspace?: () => void;
  onBackspaceLongPress?: () => void;
  onToggleAlphabet?: () => void;
  onCycleAlphabetPage?: () => void;
  onMode?: (m: PuzzleProgress["entryMode"]) => void;

  onColor?: (c: string) => void;
  onColorLongPress?: (c: string) => void;
  onWhite?: () => void;
  onFlipPalette?: () => void;

  onLineSettings?: () => void;
  onToggleDoubleLine?: () => void; // Existing creator control.
}) {
  const { kind, progress } = props;
  const compact = Boolean(props.compact);
  const EntryKey = props.solverPointerInput ? SolverKey : Key;
  const EntryColorKey = props.solverPointerInput ? SolverColorKey : ColorKey;

  if (kind === "numbers") {
    const keys = digits(progress.alphabetMode, progress.alphabetPage ?? 0);
    const grid = (
      <Grid3x4 compact={compact}>
        {keys.map((k) => (
          <EntryKey key={k} symbol={k} className="keyButtonValue" onClick={() => props.onDigit?.(k)} onLongPress={() => props.onDigitLongPress?.(k)}>{k}</EntryKey>
        ))}
        {progress.alphabetMode ? (
          <EntryKey className="keyButtonCycle keyButtonCycleIcon" onClick={() => props.onCycleAlphabetPage?.()} title="Cycle letter page">
            <IconCycle size={17} />
          </EntryKey>
        ) : (
          <EntryKey symbol="0" className="keyButtonValue" onClick={() => props.onDigit?.("0")} onLongPress={() => props.onDigitLongPress?.("0")}>0</EntryKey>
        )}
        <EntryKey className="keyButtonCycle" onClick={() => props.onToggleAlphabet?.()}>{progress.alphabetMode ? "123" : "ABC"}</EntryKey>
        <EntryKey className="keyButtonBackspace" onClick={() => props.onBackspace?.()} onLongPress={props.onBackspaceLongPress} title="Backspace (hold to clear a tool)"><IconBackspace size={26} /></EntryKey>
      </Grid3x4>
    );

    if (compact) return grid;

    return (
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div style={{ fontWeight: 700 }}>{props.title ?? "Entry"}</div>
          {!props.hideEntryModeButtons ? (
            <div className="row">
              {(["value","center","corner","candidates"] as const).map((m) => (
                <button
                  key={m}
                  className={"btn" + (progress.entryMode === m ? " primary" : "")}
                  onClick={() => props.onMode?.(m)}
                >
                  {m}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {grid}
      </div>
    );
  }

  if (kind === "highlight") {
    const palette = highlightPalettePages[progress.highlightPalettePage] ?? highlightPalettePages[0];
    const grid = (
      <Grid3x4 compact={compact}>
        {palette.map((c) => (
          <EntryColorKey key={c} color={c} onClick={() => props.onColor?.(c)} onLongPress={() => props.onColorLongPress?.(c)} />
        ))}
        <EntryColorKey color="#ffffff" onClick={() => props.onWhite?.()} onLongPress={() => props.onColorLongPress?.("#ffffff")} />
        <EntryKey onClick={() => props.onFlipPalette?.()}>⇄</EntryKey>
        <EntryKey className="keyButtonBackspace" onClick={() => props.onBackspace?.()} onLongPress={props.onBackspaceLongPress} title="Backspace (hold to clear a tool)"><IconBackspace size={26} /></EntryKey>
      </Grid3x4>
    );

    if (compact) return grid;

    return (
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div style={{ fontWeight: 700 }}>Highlight</div>
          <div className="muted">page {progress.highlightPalettePage + 1}/2</div>
        </div>

        {grid}
      </div>
    );
  }

  const lineGrid = (
    <Grid3x4 compact={compact}>
      {linePalette.map((c) => (
        <EntryColorKey
          key={c}
          color={c}
          selected={progress.linePaletteColor.toLowerCase() === c.toLowerCase()}
          onClick={() => props.onColor?.(c)}
          onLongPress={() => props.onColorLongPress?.(c)}
        />
      ))}
      <EntryColorKey
        color="#ffffff"
        selected={progress.linePaletteColor.toLowerCase() === "#ffffff"}
        onClick={() => props.onColor?.("#ffffff")}
        onLongPress={() => props.onColorLongPress?.("#ffffff")}
      />
      {props.onLineSettings ? <EntryKey className="keyButtonValue keyButtonCycleIcon" onClick={props.onLineSettings} title="Line settings">
        <IconSettings />
      </EntryKey> : <EntryKey active={progress.lineDoubleMode} className="keyButtonValue" onClick={props.onToggleDoubleLine} title="Toggle double-line mode">2x</EntryKey>}
      <EntryKey className="keyButtonBackspace" onClick={() => props.onBackspace?.()} onLongPress={props.onBackspaceLongPress} title="Backspace (hold to clear a tool)"><IconBackspace size={26} /></EntryKey>
    </Grid3x4>
  );

  if (compact) return lineGrid;

  // line tool
  return (
    <div className="card">
      <div style={{ fontWeight: 700, marginBottom: 10 }}>Line tool</div>
      {lineGrid}
    </div>
  );
}

function Grid3x4(props: { children: React.ReactNode; compact?: boolean }) {
  return (
    <div
      className={"keyGrid" + (props.compact ? " compact" : "")}
      style={{
        marginTop: props.compact ? 0 : 10,
        display: "grid",
        gridTemplateColumns: "repeat(3, 1fr)",
        gridTemplateRows: props.compact ? "repeat(4, minmax(0, 1fr))" : "repeat(4, minmax(44px, 52px))",
        gap: props.compact ? 4 : 8,
      }}
    >
      {props.children}
    </div>
  );
}

type KeyProps = { symbol?: string; children: React.ReactNode; onClick?: () => void; onLongPress?: () => void; style?: React.CSSProperties; title?: string; className?: string; active?: boolean };
type ColorKeyProps = { color: string; onClick?: () => void; onLongPress?: () => void; label?: string; selected?: boolean };

function SolverKey(props: KeyProps) {
  return <SolverTapButton
    className={"btn keyButton" + (props.active ? " primary" : "") + (props.className ? ` ${props.className}` : "")}
    style={{ height: "100%", ...props.style }} title={props.title} data-solver-symbol={props.symbol} onTap={props.onClick} onHold={props.onLongPress}>
    {props.children}
  </SolverTapButton>;
}

function SolverColorKey(props: ColorKeyProps) {
  return <SolverTapButton className={"btn keyButton colorKey" + (props.selected ? " is-selected" : "")}
    title={props.label ?? props.color} aria-pressed={props.selected} onTap={props.onClick} onHold={props.onLongPress}
    style={{ height: "100%", background: props.color, borderColor: "rgba(255,255,255,.18)" }}>
    {props.label ? <span style={{ mixBlendMode: "difference" }}>{props.label}</span> : ""}
  </SolverTapButton>;
}

function Key(props: KeyProps) {
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current === null) return;
    clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = null;
  };

  const startLongPress = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!props.onLongPress || !event.isPrimary || event.button !== 0) return;
    suppressClickRef.current = false;
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      suppressClickRef.current = true;
      props.onLongPress?.();
    }, 600);
  };

  return (
    <button
      className={"btn keyButton" + (props.active ? " primary" : "") + (props.className ? ` ${props.className}` : "")}
      style={{ height: "100%", ...props.style }}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        props.onClick?.();
      }}
      onPointerDown={startLongPress}
      onPointerUp={clearLongPress}
      onPointerLeave={clearLongPress}
      onPointerCancel={clearLongPress}
      onContextMenu={props.onLongPress ? (event) => event.preventDefault() : undefined}
      title={props.title}
    >
      {props.children}
    </button>
  );
}

function ColorKey(props: ColorKeyProps) {
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current === null) return;
    clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = null;
  };

  const startLongPress = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!props.onLongPress || !event.isPrimary || event.button !== 0) return;
    suppressClickRef.current = false;
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      suppressClickRef.current = true;
      props.onLongPress?.();
    }, 600);
  };

  return (
    <button
      className={"btn keyButton colorKey" + (props.selected ? " is-selected" : "")}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        props.onClick?.();
      }}
      onPointerDown={startLongPress}
      onPointerUp={clearLongPress}
      onPointerLeave={clearLongPress}
      onPointerCancel={clearLongPress}
      onContextMenu={props.onLongPress ? (event) => event.preventDefault() : undefined}
      title={props.label ?? props.color}
      aria-pressed={props.selected}
      style={{
        height: "100%",
        background: props.color,
        borderColor: "rgba(255,255,255,.18)",
      }}
    >
      {props.label ? <span style={{ mixBlendMode: "difference" }}>{props.label}</span> : ""}
    </button>
  );
}