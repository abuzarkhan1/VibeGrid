import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  canRunHarnessTextPrompt,
  isHarnessAvailable,
  pickTextHarness,
} from "../../integrations/harness";
import { Check, Palette, X } from "../../shared/ui/icons";
import type { Attachment } from "../sessions/model/session";
import { openStudio } from "./command";
import {
  generate,
  LOCAL_HINT,
  offline,
  referenceBlobs,
  analyzeImage,
  type Provider,
  type Reference,
} from "./generate";
import {
  activate,
  getActive,
  saveTheme,
  showMode,
  undoTheme,
  useLibrary,
} from "./library";
import {
  loadThemePreference,
  resolveColorScheme,
  SCHEME_CHANGE_EVENT,
  THEME_PREFERENCE_CHANGE_EVENT,
} from "../settings/model/appearance";
import { buildTheme, type Mode, type Theme } from "./theme";
import { SIGNATURE_ID } from "./signature/definition";
import { exportTheme } from "./share";
import { Wallpaper } from "./Wallpaper";
import "./themes.css";

type State =
  { progress: string } | { error: string; local: boolean } | { id: string; local: boolean };
function textProvider(provider: Provider): Provider | null {
  if (!isTauri()) return null;
  if (canRunHarnessTextPrompt(provider.harness)) return provider;
  const harness = pickTextHarness(provider.harness);
  return canRunHarnessTextPrompt(harness) && isHarnessAvailable(harness)
    ? { harness, cwd: provider.cwd }
    : null;
}
export function useInlineTheme(sessionId?: string) {
  const [state, set] = useState<State | null>(null);
  const flight = useRef<AbortController | null>(null);
  function dismiss() {
    flight.current?.abort();
    flight.current = null;
    set(null);
  }
  useEffect(() => {
    set(null);
    return () => {
      flight.current?.abort();
      flight.current = null;
    };
  }, [sessionId]);
  async function start(
    prompt: string,
    files: Attachment[],
    provider: Provider,
    localOnly: boolean,
  ) {
    flight.current?.abort();
    const task = new AbortController();
    flight.current = task;
    const { signal } = task;
    const writer = localOnly ? null : textProvider(provider);
    try {
      if (prompt.length > 2000)
        throw Error("Use up to 2,000 characters for your theme.");
      const active = getActive();
      const current = active && active.id !== SIGNATURE_ID ? active : null;
      const refs: Reference[] = [];
      if (files.length) {
        set({ progress: "Reading image colors…" });
        for (const blob of await referenceBlobs(files)) {
          signal.throwIfAborted();
          refs.push(await analyzeImage(blob));
        }
      }
      signal.throwIfAborted();
      set({
        progress: writer ? "Generating theme…" : "Building theme locally…",
      });
      const design = writer
        ? await generate(writer, prompt, refs, "", signal, current)
        : offline(prompt, refs, "", current);
      if (!design) throw Error(LOCAL_HINT);
      signal.throwIfAborted();
      set({ progress: "Saving theme…" });
      const saved = await saveTheme(buildTheme(design));
      if (signal.aborted) return false;
      activate(saved.id);
      set({ id: saved.id, local: !writer });
      return true;
    } catch (e) {
      if (!signal.aborted)
        set({
          error: e instanceof Error ? e.message : String(e),
          local: !writer,
        });
      return false;
    } finally {
      if (flight.current === task) flight.current = null;
    }
  }
  return { state, start, dismiss };
}

const shownMode = () => resolveColorScheme(loadThemePreference());
function watchMode(changed: () => void) {
  const events = [SCHEME_CHANGE_EVENT, THEME_PREFERENCE_CHANGE_EVENT];
  for (const name of events) window.addEventListener(name, changed);
  return () => {
    for (const name of events) window.removeEventListener(name, changed);
  };
}
function Tile({
  theme,
  mode,
  pressed,
  onClick,
}: {
  theme: Theme;
  mode: Mode;
  pressed: boolean;
  onClick: () => void;
}) {
  const p = theme.variants[mode];
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={`Use ${mode}`}
      onClick={onClick}
      className="vg-tile"
      style={{ background: p.bg, color: p.text }}
    >
      <Wallpaper theme={theme} mode={mode} view="home" still />
      <span className="flex items-center justify-between text-ui-xs font-medium capitalize">
        {mode}
        {pressed ? <Check className="size-3.5" aria-hidden /> : null}
      </span>
      <span
        aria-hidden
        className="vg-tile-code"
        style={{ background: p.surface }}
      >
        <span style={{ color: p.syntax.keyword }}>const </span>
        <span style={{ color: p.syntax.callable }}>theme</span>
        {" = "}
        <span style={{ color: p.syntax.string }}>"yours"</span>
      </span>
      <span aria-hidden className="flex items-center gap-1.5">
        <i
          className="h-4 rounded-full px-2 text-[10px] leading-4 not-italic"
          style={{ background: p.accent, color: p.onAccent }}
        >
          Accent
        </i>
        {[p.foreground, p.syntax.type, p.syntax.number, p.muted].map(
          (color, i) => (
            <i
              key={i}
              className="size-2.5 rounded-full"
              style={{ background: color }}
            />
          ),
        )}
      </span>
    </button>
  );
}

export function InlineTheme({
  state,
  dismiss,
  retry,
  refine,
  refinable,
  activeCommand,
}: {
  state: State;
  dismiss: () => void;
  retry: (local: boolean) => void;
  refine: () => void;
  refinable: boolean;
  activeCommand: boolean;
}) {
  const { themes, active, undo } = useLibrary();
  const [notice, setNotice] = useState("");
  const theme = "id" in state ? themes.find((t) => t.id === state.id) : null;
  const applied = !!theme && active?.id === theme.id;
  const busy = "progress" in state;
  const shown = useSyncExternalStore(watchMode, shownMode);
  if ("id" in state && !theme) return null;
  return (
    <section
      data-inline-theme
      aria-label="Theme"
      className="mb-2 overflow-hidden rounded-2xl border border-stroke bg-surface text-content"
    >
      <div className="flex items-center gap-2 px-3 py-2 text-ui-sm">
        <Palette
          className={`size-4 shrink-0 ${busy ? "motion-safe:animate-pulse" : ""}`}
        />
        <div
          className="min-w-0 flex-1 break-words"
          role={"error" in state ? "alert" : "status"}
        >
          {busy ? (
            state.progress
          ) : "error" in state ? (
            state.error
          ) : (
            <>
              <strong>{theme?.name}</strong>
              <span className="ml-2 text-ui-xs text-content-muted">
                {notice || (applied ? "Theme applied" : "Saved to My Themes")}
                {"local" in state && state.local ? " · Local" : ""}
              </span>
            </>
          )}
        </div>
        <button
          type="button"
          className="grid size-6 place-items-center rounded-md hover:bg-content/10"
          aria-label={busy ? "Cancel generation" : "Dismiss theme"}
          onClick={dismiss}
        >
          {busy ? <span className="sr-only">Cancel</span> : null}
          <X className="size-3.5" />
        </button>
      </div>
      {"error" in state && !state.local && activeCommand && (
        <div className="flex gap-2 px-3 pb-3">
          <button type="button" className="vg-btn" onClick={() => retry(false)}>
            Retry
          </button>
          <button type="button" className="vg-btn" onClick={() => retry(true)}>
            Use local
          </button>
        </div>
      )}
      {theme && (
        <>
          <div className="mx-3 grid grid-cols-2 gap-2">
            {(["light", "dark"] as const).map((mode) => (
              <Tile
                key={mode}
                theme={theme}
                mode={mode}
                pressed={applied && shown === mode}
                onClick={() => {
                  setNotice("");
                  if (applied) showMode(mode);
                  else activate(theme.id, mode);
                }}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 p-3">
            {applied && undo ? (
              <button
                type="button"
                className="vg-btn"
                onClick={() => {
                  setNotice("");
                  undoTheme();
                }}
              >
                Undo
              </button>
            ) : (
              <button
                type="button"
                className="vg-btn vg-primary"
                disabled={applied}
                onClick={() => {
                  setNotice("");
                  activate(theme.id);
                }}
              >
                {applied ? "Applied" : "Apply"}
              </button>
            )}
            {applied && (
              <button
                type="button"
                className="vg-btn"
                disabled={!refinable}
                title={refinable ? undefined : "Send or clear your draft first"}
                onClick={refine}
              >
                Refine
              </button>
            )}
            <button
              type="button"
              className="vg-btn"
              onClick={() => openStudio({ theme })}
            >
              Edit
            </button>
            <button
              type="button"
              className="vg-btn"
              onClick={async () => {
                try {
                  if (await exportTheme(theme)) setNotice("Theme exported");
                } catch {
                  setNotice("Export failed. Try again.");
                }
              }}
            >
              Share
            </button>
          </div>
        </>
      )}
    </section>
  );
}
