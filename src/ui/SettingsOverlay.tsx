import { useEffect, useRef, useState } from "react";
import { useAccountSync } from "../app/accountSync";
import { hasSyncDirtyRecords } from "../core/syncJournal";
import { useTheme, type SelectionColor, type SelectionOutlineThickness, type ThemeColor } from "../app/theme";

type ThemePreset = {
  id: string;
  label: string;
  mode: "light" | "dark";
  color: ThemeColor;
  preview: string[];
};

const themePresets: ThemePreset[] = [
  { id: "bw-light", label: "Light", mode: "light", color: "bw", preview: ["#ffffff", "#d8d8d8", "#1f1f1f"] },
  { id: "bw-dark", label: "Dark", mode: "dark", color: "bw", preview: ["#000000", "#3a3a3a", "#f8f8f8"] },
  { id: "clay-light", label: "Clay", mode: "light", color: "clay", preview: ["#ffffff", "#E8DFDA", "#CBB5A9"] },
  { id: "ocean-light", label: "Ocean (light)", mode: "light", color: "ocean", preview: ["#ffffff", "#93A7BF", "#475F73"] },
  { id: "ocean-dark", label: "Ocean (dark)", mode: "dark", color: "ocean", preview: ["#000000", "#475F73", "#93A7BF"] },
  { id: "forest-light", label: "Forest", mode: "light", color: "forest", preview: ["#ffffff", "#93A390", "#5E6E5B"] },
  { id: "berry-light", label: "Berry", mode: "light", color: "berry", preview: ["#ffffff", "#DEBFCE", "#9E6A84"] },
];

const selectionColorOptions: Array<{ value: SelectionColor; label: string }> = [
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
  { value: "yellow", label: "Yellow" },
  { value: "orange", label: "Orange" },
  { value: "red", label: "Red" },
  { value: "purple", label: "Purple" },
  { value: "pink", label: "Pink" },
];

const selectionThicknessOptions: Array<{ value: SelectionOutlineThickness; label: string }> = [
  { value: "extra-thin", label: "Extra thin" },
  { value: "thin", label: "Thin" },
  { value: "medium", label: "Medium" },
  { value: "thick", label: "Thick" },
  { value: "extra-thick", label: "Extra thick" },
];

export function SettingsOverlay(props: { onClose: () => void; fromPauseMenu?: boolean }) {
  const { onClose, fromPauseMenu = false } = props;
  const appCommitSha = __APP_COMMIT_SHA__ || "unknown";
  const {
    firebaseEnabled,
    login,
    loginPending,
    logout,
    syncError,
    syncStatus,
    user,
  } = useAccountSync();
  const {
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
  } = useTheme();
  const activePreset = themePresets.find((preset) => preset.mode === mode && preset.color === color) ?? themePresets[0];
  const [highlightTransparencyDraft, setHighlightTransparencyDraft] = useState(highlightTransparency);
  const highlightTransparencyDraftRef = useRef(highlightTransparency);

  const previewHighlightTransparency = (value: number) => {
    const next = Math.max(0, Math.min(100, Math.round(value)));
    highlightTransparencyDraftRef.current = next;
    setHighlightTransparencyDraft(next);
    document.documentElement.style.setProperty("--sphenpad-highlight-opacity", String(1 - next / 100));
  };
  const commitHighlightTransparency = () => {
    const next = highlightTransparencyDraftRef.current;
    if (next !== highlightTransparency) setHighlightTransparency(next);
  };
  const closeSettings = () => {
    commitHighlightTransparency();
    onClose();
  };

  const applyThemePreset = (presetId: string) => {
    const preset = themePresets.find((item) => item.id === presetId);
    if (!preset) return;
    setTheme(preset.mode, preset.color);
  };
  useEffect(() => {
    highlightTransparencyDraftRef.current = highlightTransparency;
    document.documentElement.style.setProperty("--sphenpad-highlight-opacity", String(1 - highlightTransparency / 100));
  }, [highlightTransparency]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      const next = highlightTransparencyDraftRef.current;
      if (next !== highlightTransparency) setHighlightTransparency(next);
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [highlightTransparency, onClose, setHighlightTransparency]);

  return (
    <div className="overlayBackdrop" onClick={closeSettings}>
      <div className={`card settingsCard${fromPauseMenu ? " pauseSizedSettingsCard" : ""}`} role="dialog" aria-modal="true" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <div className="settingsHeader">
          <div>
            <div style={{ fontWeight: 800, fontSize: 22 }}>Settings</div>
            <div className="muted" style={{ marginTop: 2, fontSize: 12 }}>Commit: {appCommitSha}</div>
          </div>
          <button
            type="button"
            className="btn"
            onClick={closeSettings}
            aria-label="Close settings"
            title="Close"
            style={{ width: 32, height: 32, minHeight: 32, padding: 0, lineHeight: 1, fontSize: 16, flexShrink: 0 }}
          >
            x
          </button>
        </div>

        <div className="settingsBody">
          <div className="settingsSection">
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Account</div>
            <div className="settingsAccountBlock">
              <div>
                <div style={{ fontWeight: 700 }}>{user ? (user.displayName || user.email || "Signed in") : "Not signed in"}</div>
                <div className="muted" style={{ marginTop: 4 }}>
                  {!firebaseEnabled
                    ? "Google sync is disabled until Firebase env vars are configured."
                    : syncError
                      ? syncError
                      : user && (syncStatus === "syncing" || hasSyncDirtyRecords())
                        ? "Syncing..."
                        : user
                          ? "Synced"
                          : "Sign in with Google to sync everything across devices."}
                </div>
              </div>
              <div className="settingsAccountActions">
                {user ? (
                  <button className="btn" onClick={() => logout().catch((error) => alert(error instanceof Error ? error.message : String(error)))} type="button">
                    Logout
                  </button>
                ) : (
                  <button
                    className="btn primary"
                    disabled={!firebaseEnabled || syncStatus === "syncing" || loginPending}
                    onClick={() => login().catch((error) => alert(error instanceof Error ? error.message : String(error)))}
                    type="button"
                  >
                    {loginPending ? "Opening Google..." : "Google login"}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="settingsSection">
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Theme</div>
            <select
              className="settingsThemeNativeSelect"
              aria-label="Select app theme"
              value={activePreset.id}
              onChange={(event) => applyThemePreset(event.target.value)}
            >
              {themePresets.map((preset) => (
                <option key={preset.id} value={preset.id}>{preset.label}</option>
              ))}
            </select>

            <div className="settingsRow" style={{ marginTop: 4 }}>
              <div className="muted">White background</div>
              <button
                className={"switch" + (whiteBackground ? " is-on" : "")}
                onClick={() => setWhiteBackground(!whiteBackground)}
                aria-label="Toggle white puzzle background"
                aria-pressed={whiteBackground}
              >
                <span className="switchThumb" />
              </button>
            </div>

            <div className="settingsRow" style={{ marginTop: 4 }}>
              <div className="muted">Hide timer</div>
              <button
                className={"switch" + (hideTimer ? " is-on" : "")}
                onClick={() => setHideTimer(!hideTimer)}
                aria-label="Toggle live timer visibility"
              >
                <span className="switchThumb" />
              </button>
            </div>

            <div className="settingsRow" style={{ marginTop: 4 }}>
              <div className="muted">Outline digits</div>
              <button
                className={"switch" + (outlineDigits ? " is-on" : "")}
                onClick={() => setOutlineDigits(!outlineDigits)}
                aria-label="Toggle digit outline"
              >
                <span className="switchThumb" />
              </button>
            </div>

            <div className="settingsRow" style={{ marginTop: 4 }}>
              <div className="muted">Compact marks</div>
              <button
                className={"switch" + (compactMarks ? " is-on" : "")}
                onClick={() => setCompactMarks(!compactMarks)}
                aria-label="Toggle compact candidate marks"
              >
                <span className="switchThumb" />
              </button>
            </div>

            <div className="settingsRow" style={{ marginTop: 4 }}>
              <div className="muted">Row/column labels</div>
              <button
                className={"switch" + (labelRowsCols ? " is-on" : "")}
                onClick={() => setLabelRowsCols(!labelRowsCols)}
                aria-label="Toggle row and column labels"
              >
                <span className="switchThumb" />
              </button>
            </div>

            <div className="settingsRow" style={{ marginTop: 4 }}>
              <div className="muted">Conflict checker</div>
              <button
                className={"switch" + (conflictChecker ? " is-on" : "")}
                onClick={() => setConflictChecker(!conflictChecker)}
                aria-label="Toggle conflict checker"
              >
                <span className="switchThumb" />
              </button>
            </div>

            <div className="settingsRow" style={{ marginTop: 4 }}>
              <div className="muted">Wrong digit checker</div>
              <button
                className={"switch" + (wrongDigitChecker ? " is-on" : "")}
                onClick={() => setWrongDigitChecker(!wrongDigitChecker)}
                aria-label="Toggle wrong digit checker (uses supplied solution)"
                aria-pressed={wrongDigitChecker}
                type="button"
              >
                <span className="switchThumb" />
              </button>
            </div>

            <div className="settingsRow" style={{ marginTop: 4, alignItems: "center", gap: 10 }}>
              <div className="muted">Selection color</div>
              <select
                className="settingsThemeNativeSelect"
                aria-label="Select selection outline color"
                style={{ width: "min(220px, 60%)", minHeight: 38, padding: "8px 10px" }}
                value={selectionColor}
                onChange={(event) => setSelectionColor(event.target.value as SelectionColor)}
              >
                {selectionColorOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>

            <div className="settingsRow" style={{ marginTop: 4, alignItems: "center", gap: 10 }}>
              <div className="muted">Selection outline thickness</div>
              <select
                className="settingsThemeNativeSelect"
                aria-label="Select selection outline thickness"
                style={{ width: "min(220px, 60%)", minHeight: 38, padding: "8px 10px" }}
                value={selectionOutlineThickness}
                onChange={(event) => setSelectionOutlineThickness(event.target.value as SelectionOutlineThickness)}
              >
                {selectionThicknessOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>

            <div className="settingsRow settingsHighlightRow" style={{ marginTop: 8 }}>
              <div className="muted">Highlight transparency</div>
              <div className="settingsSliderControl">
                <input
                  className="settingsRange"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={highlightTransparencyDraft}
                  onInput={(event) => previewHighlightTransparency(Number(event.currentTarget.value))}
                  onPointerUp={commitHighlightTransparency}
                  onTouchEnd={commitHighlightTransparency}
                  onKeyUp={commitHighlightTransparency}
                  onBlur={commitHighlightTransparency}
                  aria-label="Highlight transparency"
                />
                <output>{highlightTransparencyDraft}%</output>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
