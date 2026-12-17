import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { onSyncedLocalDataApplied, setSyncedLocalStorageItem } from "../core/localDataState";

export type ThemeMode = "light" | "dark";
export type ThemeColor = "bw" | "ocean" | "forest" | "clay" | "berry";
export type SelectionColor = "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
export type SelectionOutlineThickness = "extra-thin" | "thin" | "medium" | "thick" | "extra-thick";

type ThemeContextValue = {
  mode: ThemeMode;
  color: ThemeColor;
  hideTimer: boolean;
  whiteBackground: boolean;
  outlineDigits: boolean;
  compactMarks: boolean;
  labelRowsCols: boolean;
  conflictChecker: boolean;
  wrongDigitChecker: boolean;
  selectionColor: SelectionColor;
  selectionOutlineThickness: SelectionOutlineThickness;
  highlightTransparency: number;
  setTheme: (mode: ThemeMode, color: ThemeColor) => void;
  setMode: (mode: ThemeMode) => void;
  setColor: (color: ThemeColor) => void;
  setHideTimer: (hideTimer: boolean) => void;
  setWhiteBackground: (whiteBackground: boolean) => void;
  setOutlineDigits: (outlineDigits: boolean) => void;
  setCompactMarks: (compactMarks: boolean) => void;
  setLabelRowsCols: (labelRowsCols: boolean) => void;
  setConflictChecker: (conflictChecker: boolean) => void;
  setWrongDigitChecker: (enabled: boolean) => void;
  setSelectionColor: (selectionColor: SelectionColor) => void;
  setSelectionOutlineThickness: (selectionOutlineThickness: SelectionOutlineThickness) => void;
  setHighlightTransparency: (highlightTransparency: number) => void;
};

const STORAGE_KEY = "sphenpad-theme-v1";

const ThemeContext = createContext<ThemeContextValue | null>(null);

function normalizeSelectionOutlineThickness(value: unknown, version: unknown): SelectionOutlineThickness {
  if (version === 2 && ["extra-thin", "thin", "medium", "thick", "extra-thick"].includes(String(value))) {
    return value as SelectionOutlineThickness;
  }
  // Migrate the original five-value scale without making existing users suddenly
  // jump to a much heavier outline after the range expansion.
  if (value === "thin" || value === "normal") return "extra-thin";
  if (value === "medium") return "thin";
  if (value === "thick" || value === "extra") return "medium";
  return "medium";
}

function normalizeThemeSelection(mode: ThemeMode, color: ThemeColor): { mode: ThemeMode; color: ThemeColor } {
  if (color === "bw" || color === "ocean") return { mode, color };
  return { mode: "light", color };
}

function readInitialTheme(): {
  mode: ThemeMode;
  color: ThemeColor;
  hideTimer: boolean;
  whiteBackground: boolean;
  outlineDigits: boolean;
  compactMarks: boolean;
  labelRowsCols: boolean;
  conflictChecker: boolean;
  wrongDigitChecker: boolean;
  selectionColor: SelectionColor;
  selectionOutlineThickness: SelectionOutlineThickness;
  highlightTransparency: number;
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        mode: "light",
        color: "ocean",
        hideTimer: false,
        whiteBackground: true,
        outlineDigits: true,
        compactMarks: false,
        labelRowsCols: false,
        conflictChecker: true,
        wrongDigitChecker: false,
        selectionColor: "blue",
        selectionOutlineThickness: "medium",
        highlightTransparency: 0,
      };
    }
    const parsed = JSON.parse(raw) as {
      mode?: ThemeMode;
      color?: ThemeColor | "sunset" | "sepia";
      hideTimer?: boolean;
      whiteBackground?: boolean;
      outlineDigits?: boolean;
      compactMarks?: boolean;
      labelRowsCols?: boolean;
      conflictChecker?: boolean;
      wrongDigitChecker?: boolean;
      selectionColor?: SelectionColor;
      selectionOutlineThickness?: SelectionOutlineThickness | "normal" | "extra";
      selectionOutlineThicknessVersion?: number;
      highlightTransparency?: number;
    };
    const mode: ThemeMode = parsed.mode === "light" || parsed.mode === "dark" ? parsed.mode : "light";
    const mappedColor = parsed.color === "sunset" || parsed.color === "sepia" ? "clay" : parsed.color;
    const color: ThemeColor = ["bw", "ocean", "forest", "clay", "berry"].includes(mappedColor ?? "")
      ? (mappedColor as ThemeColor)
      : "ocean";
    const normalizedTheme = normalizeThemeSelection(mode, color);
    const hideTimer = typeof parsed.hideTimer === "boolean" ? parsed.hideTimer : false;
    const whiteBackground = typeof parsed.whiteBackground === "boolean" ? parsed.whiteBackground : true;
    const outlineDigits = typeof parsed.outlineDigits === "boolean" ? parsed.outlineDigits : true;
    const compactMarks = typeof parsed.compactMarks === "boolean" ? parsed.compactMarks : false;
    const labelRowsCols = typeof parsed.labelRowsCols === "boolean" ? parsed.labelRowsCols : false;
    const conflictChecker = typeof parsed.conflictChecker === "boolean" ? parsed.conflictChecker : true;
    const wrongDigitChecker = parsed.wrongDigitChecker === true;
    const selectionColor: SelectionColor = ["blue", "green", "yellow", "orange", "red", "purple", "pink"].includes(parsed.selectionColor ?? "")
      ? (parsed.selectionColor as SelectionColor)
      : "blue";
    const selectionOutlineThickness = normalizeSelectionOutlineThickness(parsed.selectionOutlineThickness, parsed.selectionOutlineThicknessVersion);
    const highlightTransparency = typeof parsed.highlightTransparency === "number" && Number.isFinite(parsed.highlightTransparency)
      ? Math.max(0, Math.min(100, Math.round(parsed.highlightTransparency)))
      : 0;
    return { mode: normalizedTheme.mode, color: normalizedTheme.color, hideTimer, whiteBackground, outlineDigits, compactMarks, labelRowsCols, conflictChecker, wrongDigitChecker, selectionColor, selectionOutlineThickness, highlightTransparency };
  } catch {
    return {
      mode: "light",
      color: "ocean",
      hideTimer: false,
      whiteBackground: true,
      outlineDigits: true,
      compactMarks: false,
      labelRowsCols: false,
      conflictChecker: true,
      wrongDigitChecker: false,
      selectionColor: "blue",
      selectionOutlineThickness: "medium",
      highlightTransparency: 0,
    };
  }
}

export function ThemeProvider(props: { children: ReactNode }) {
  const initialTheme = readInitialTheme();
  const [mode, setModeState] = useState<ThemeMode>(initialTheme.mode);
  const [color, setColorState] = useState<ThemeColor>(initialTheme.color);
  const [hideTimer, setHideTimer] = useState<boolean>(initialTheme.hideTimer);
  const [whiteBackground, setWhiteBackground] = useState<boolean>(initialTheme.whiteBackground);
  const [outlineDigits, setOutlineDigits] = useState<boolean>(initialTheme.outlineDigits);
  const [compactMarks, setCompactMarks] = useState<boolean>(initialTheme.compactMarks);
  const [labelRowsCols, setLabelRowsCols] = useState<boolean>(initialTheme.labelRowsCols);
  const [conflictChecker, setConflictChecker] = useState<boolean>(initialTheme.conflictChecker);
  const [wrongDigitChecker, setWrongDigitChecker] = useState<boolean>(initialTheme.wrongDigitChecker);
  const [selectionColor, setSelectionColor] = useState<SelectionColor>(initialTheme.selectionColor);
  const [selectionOutlineThickness, setSelectionOutlineThickness] = useState<SelectionOutlineThickness>(initialTheme.selectionOutlineThickness);
  const [highlightTransparency, setHighlightTransparencyState] = useState<number>(initialTheme.highlightTransparency);

  const setTheme = (nextMode: ThemeMode, nextColor: ThemeColor) => {
    const normalized = normalizeThemeSelection(nextMode, nextColor);
    setModeState(normalized.mode);
    setColorState(normalized.color);
  };

  const setMode = (nextMode: ThemeMode) => {
    setTheme(nextMode, color);
  };

  const setColor = (nextColor: ThemeColor) => {
    setTheme(mode, nextColor);
  };

  useEffect(() => {
    const applyThemeFromStorage = () => {
      const next = readInitialTheme();
      setModeState(next.mode);
      setColorState(next.color);
      setHideTimer(next.hideTimer);
      setWhiteBackground(next.whiteBackground);
      setOutlineDigits(next.outlineDigits);
      setCompactMarks(next.compactMarks);
      setLabelRowsCols(next.labelRowsCols);
      setConflictChecker(next.conflictChecker);
      setWrongDigitChecker(next.wrongDigitChecker);
      setSelectionColor(next.selectionColor);
      setSelectionOutlineThickness(next.selectionOutlineThickness);
      setHighlightTransparencyState(next.highlightTransparency);
    };
    return onSyncedLocalDataApplied(applyThemeFromStorage);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.mode = mode;
    document.documentElement.dataset.theme = color;
    document.documentElement.dataset.whiteBackground = String(whiteBackground);
    document.documentElement.style.setProperty("--sphenpad-highlight-opacity", String(1 - highlightTransparency / 100));

    // Keep browser chrome (notch/status bar area) aligned with the active theme color.
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#191c22";
    let themeMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
    if (!themeMeta) {
      themeMeta = document.createElement("meta");
      themeMeta.name = "theme-color";
      document.head.appendChild(themeMeta);
    }
    themeMeta.content = bg;

    document.documentElement.style.backgroundColor = bg;
    document.body.style.backgroundColor = bg;

    setSyncedLocalStorageItem(STORAGE_KEY, JSON.stringify({ mode, color, hideTimer, whiteBackground, outlineDigits, compactMarks, labelRowsCols, conflictChecker, wrongDigitChecker, selectionColor, selectionOutlineThickness, selectionOutlineThicknessVersion: 2, highlightTransparency }));
  }, [mode, color, hideTimer, whiteBackground, outlineDigits, compactMarks, labelRowsCols, conflictChecker, wrongDigitChecker, selectionColor, selectionOutlineThickness, highlightTransparency]);

  const setHighlightTransparency = useCallback((value: number) => {
    setHighlightTransparencyState(Math.max(0, Math.min(100, Math.round(value))));
  }, []);

  const value = useMemo(
    () => ({
      mode,
      color,
      hideTimer,
      whiteBackground,
      outlineDigits,
      compactMarks,
      labelRowsCols,
      conflictChecker,
      wrongDigitChecker,
      selectionColor,
      selectionOutlineThickness,
      highlightTransparency,
      setTheme,
      setMode,
      setColor,
      setHideTimer,
      setWhiteBackground,
      setOutlineDigits,
      setCompactMarks,
      setLabelRowsCols,
      setConflictChecker,
      setWrongDigitChecker,
      setSelectionColor,
      setSelectionOutlineThickness,
      setHighlightTransparency,
    }),
    [mode, color, hideTimer, whiteBackground, outlineDigits, compactMarks, labelRowsCols, conflictChecker, wrongDigitChecker, selectionColor, selectionOutlineThickness, highlightTransparency, setMode, setColor, setHighlightTransparency],
  );
  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
