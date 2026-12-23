import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { canRunHarnessTextPrompt } from "../../integrations/harness";
import { Palette, X } from "../../shared/ui/icons";
import type { Attachment } from "../sessions/model/session";
import { openStudio } from "./command";
import {
  generate,
  offline,
  referenceBlobs,
  analyzeImage,
  type Provider,
  type Reference,
} from "./generate";
import { activate, saveTheme, undoTheme, useLibrary } from "./library";
import { buildTheme } from "./theme";
import { exportTheme } from "./share";
import { Wallpaper } from "./Wallpaper";
import "./themes.css";

type State =
  { progress: string } | { error: string } | { id: string; local: boolean };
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
    try {
      if (prompt.length > 2000)
        throw Error("Use up to 2,000 characters for your theme.");
      const local =
        localOnly || !isTauri() || !canRunHarnessTextPrompt(provider.harness);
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
        progress: local ? "Building theme locally…" : "Generating theme…",
      });
      const design = local
        ? offline(prompt, refs, "")
        : await generate(provider, prompt, refs, "", signal);
      signal.throwIfAborted();
      set({ progress: "Saving theme…" });
      const saved = await saveTheme(buildTheme(design));
      if (signal.aborted) return false;
      set({ id: saved.id, local });
      return true;
    } catch (e) {
      if (!signal.aborted)
        set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      if (flight.current === task) flight.current = null;
    }
  }
  return { state, start, dismiss };
}

export function InlineTheme({
  state,
  dismiss,
  retry,
  activeCommand,
}: {
  state: State;
  dismiss: () => void;
  retry: (local: boolean) => void;
  activeCommand: boolean;
}) {
  const { themes, active, undo } = useLibrary();
  const [notice, setNotice] = useState("");
  const theme = "id" in state ? themes.find((t) => t.id === state.id) : null;
  const applied = !!theme && active?.id === theme.id;
  const busy = "progress" in state;
  if ("id" in state && !theme) return null;
  return (
    <section
      data-inline-theme
      aria-label="Theme"
      className="mb-2 overflow-hidden rounded-2xl border border-stroke bg-surface text-content"
    >
      <div className="flex items-center gap-2 px-3 py-2 text-ui-sm">
        <Palette className="size-4 shrink-0" />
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
      {"error" in state && activeCommand && (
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
          <div className="mx-3 flex overflow-hidden rounded-lg border border-stroke">
            {(["light", "dark"] as const).map((mode) => {
              const p = theme.variants[mode];
              return (
                <div
                  key={mode}
                  className="relative isolate flex min-w-0 flex-1 flex-col gap-2 overflow-hidden p-3"
                  style={{ background: p.bg, color: p.text }}
                >
                  <Wallpaper theme={theme} mode={mode} view="home" still />
                  <span className="text-ui-xs font-medium capitalize">
                    {mode}
                  </span>
                  <div className="flex gap-1" aria-hidden>
                    {[
                      p.accent,
                      p.foreground,
                      p.syntax.string,
                      p.syntax.keyword,
                      p.text,
                    ].map((color, i) => (
                      <i
                        key={i}
                        className="size-3 rounded-full"
                        style={{ background: color }}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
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
