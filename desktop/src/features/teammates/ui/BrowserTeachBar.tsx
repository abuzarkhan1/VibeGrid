import { TeachRecorder } from "./TeachRecorder";
import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "../styles/teammates.css";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { getTeammatesState } from "../model/teammatesStore";
import { openTeammateUi } from "../model/teammateUiBus";

export type TeachRecordedStep = {
  readonly action: "navigate" | "click" | "type" | "wait";
  readonly target: string;
  readonly timestampMs: number;
};

type SavedTeachRecipe = {
  readonly recipeId: string;
  readonly teammateId: string;
  readonly title: string;
  readonly stepsJson: string;
};

export function BrowserTeachBar({
  teammateId,
  onSaved,
}: {
  readonly teammateId: string;
  readonly onSaved?:
    ((title: string, steps: readonly TeachRecordedStep[]) => void) | undefined;
}) {
  const [address, setAddress] = useState("");
  const [recording, setRecording] = useState<{
    sessionId: string;
    url: string;
  } | null>(null);
  const [editing, setEditing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [title, setTitle] = useState("Browser workflow");
  const [steps, setSteps] = useState<TeachRecordedStep[]>([]);
  const [stepAction, setStepAction] =
    useState<TeachRecordedStep["action"]>("click");
  const [stepTarget, setStepTarget] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [savedRecipes, setSavedRecipes] = useState<SavedTeachRecipe[]>([]);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    void invoke<SavedTeachRecipe[]>("teammates_browser_teach_list", {
      teammateId,
    })
      .then((rows) => {
        if (alive && Array.isArray(rows)) setSavedRecipes(rows);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [teammateId]);

  useEffect(() => {
    if (!editing) {
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [editing]);

  const formattedTimer = `${String(Math.floor(elapsedSec / 60)).padStart(2, "0")}:${String(
    elapsedSec % 60,
  ).padStart(2, "0")}`;

  const addStep = () => {
    const clean = stepTarget.trim();
    if (!clean) return;
    setSteps((prev) => [
      ...prev,
      { action: stepAction, target: clean, timestampMs: Date.now() },
    ]);
    setStepTarget("");
  };

  const saveRecipe = async () => {
    const recorded: TeachRecordedStep[] =
      steps.length > 0
        ? steps
        : stepTarget.trim()
          ? [
              {
                action: stepAction,
                target: stepTarget.trim(),
                timestampMs: Date.now(),
              },
            ]
          : [];
    if (recorded.length === 0) {
      setStatus("Add at least one step before saving.");
      return;
    }
    setEditing(false);
    if (isTauri()) {
      try {
        const rec = await invoke<SavedTeachRecipe>(
          "teammates_browser_teach_save",
          {
            teammateId,
            title: title.trim() || "Browser workflow",
            stepsJson: JSON.stringify(recorded),
          },
        );
        if (rec) {
          setSavedRecipes((prev) => [
            ...prev.filter((r) => r.recipeId !== rec.recipeId),
            rec,
          ]);
        }
      } catch {
        setEditing(true);
        setStatus("Could not save. Review the steps and try again.");
        return;
      }
    }
    setStatus(
      `Saved "${title}" (${recorded.length} step${recorded.length === 1 ? "" : "s"})`,
    );
    setSteps([]);
    setStepTarget("");
    onSaved?.(title, recorded);
  };

  const deleteRecipe = (recipeId: string) => {
    setSavedRecipes((prev) => prev.filter((r) => r.recipeId !== recipeId));
    if (isTauri()) {
      void invoke("teammates_browser_teach_delete", {
        teammateId,
        recipeId,
      }).catch(() => {});
    }
  };

  const runRecipe = (rec: SavedTeachRecipe) => {
    let parsedSteps: TeachRecordedStep[] = [];
    try {
      const raw = JSON.parse(rec.stepsJson);
      if (Array.isArray(raw)) parsedSteps = raw as TeachRecordedStep[];
    } catch {}
    const lines = parsedSteps
      .map((s, idx) => `${idx + 1}. ${s.action}: ${s.target}`)
      .join("\n");
    const prompt = `Run saved browser workflow "${rec.title}":\n${lines || "(no steps)"}`;
    const prof = getTeammatesState().profiles.find((p) => p.id === teammateId);
    const bridge = getTeammateTurnBridge();
    if (prof && bridge) {
      openTeammateUi(prof.id);
      void bridge.ensureSession(prof).then((s) => bridge.submit(s.id, prompt));
      setStatus(`Dispatched "${rec.title}" to ${prof.name}.`);
    } else {
      setStatus(`Ready to run "${rec.title}".`);
    }
  };

  return (
    <div
      className="tm flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.03] px-3 py-2 text-[12px]"
      data-browser-teach-bar
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <input
            aria-label="Teach recipe title"
            className="tm-input h-7 w-40 text-[11.5px]"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          {editing ? (
            <span className="flex items-center gap-1.5 tabular-nums text-[11px] text-content-muted">
              <span
                data-teach-timer
                className="rounded bg-content/10 px-1.5 py-0.5 font-mono text-[10.5px] text-content"
              >
                {formattedTimer}
              </span>
              <span>
                {steps.length} step{steps.length === 1 ? "" : "s"} queued
              </span>
            </span>
          ) : status ? (
            <span className="text-[11px] text-content-muted">{status}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          {!editing ? (
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--primary"
              onClick={() => {
                setSteps([]);
                setStatus(null);
                setEditing(true);
              }}
            >
              Log steps
            </button>
          ) : (
            <>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost"
                onClick={() => {
                  setEditing(false);
                  setSteps([]);
                  setStatus("Discarded");
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--primary"
                onClick={() => void saveRecipe()}
              >
                Save recipe
              </button>
            </>
          )}
        </div>
      </div>

      {editing ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Teach step action"
              className="tm-select h-7 text-[11.5px]"
              value={stepAction}
              onChange={(e) =>
                setStepAction(e.target.value as TeachRecordedStep["action"])
              }
            >
              <option value="navigate">Navigate</option>
              <option value="click">Click</option>
              <option value="type">Type</option>
              <option value="wait">Wait</option>
            </select>
            <input
              aria-label="Teach step target"
              className="tm-input h-7 flex-1 text-[11.5px]"
              placeholder="URL, button label, or selector…"
              value={stepTarget}
              onChange={(e) => setStepTarget(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addStep();
                }
              }}
            />
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={addStep}
            >
              + Add step
            </button>
          </div>
          {isTauri() && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label="Recording start URL"
                className="tm-input flex-1"
                placeholder="https://example.com"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
              <button
                className="tm-btn"
                type="button"
                onClick={() => {
                  try {
                    const page = new URL(address.trim());
                    if (
                      page.protocol !== "https:" ||
                      page.username ||
                      page.password ||
                      page.search ||
                      page.hash
                    )
                      throw new Error();
                    const mate = getTeammatesState().profiles.find(
                      (p) => p.id === teammateId,
                    );
                    if (!mate?.sessionId) {
                      setStatus("Open a chat with this teammate first.");
                      return;
                    }
                    setStatus(null);
                    setRecording({ url: page.href, sessionId: mate.sessionId });
                  } catch {
                    setStatus(
                      "Use an HTTPS start URL without credentials, query or fragment.",
                    );
                  }
                }}
              >
                Record in browser
              </button>
              <small>
                Records the start address, sites and control selectors. Excludes
                typed values. Review before saving.
              </small>
            </div>
          )}
          {recording && (
            <TeachRecorder
              {...recording}
              onDone={(rows, error) => {
                setRecording(null);
                setSteps((old) => [...old, ...rows]);
                setStatus(error ?? null);
              }}
            />
          )}
          {status && <span role="status">{status}</span>}
          {steps.length > 0 ? (
            <ol className="m-0 flex flex-col gap-1 pl-4 text-[11px] text-content-muted">
              {steps.map((s, idx) => (
                <li key={`${s.timestampMs}-${idx}`}>
                  <strong className="text-content">{s.action}</strong>:{" "}
                  {s.target}
                  <button
                    type="button"
                    aria-label={"Remove step " + (idx + 1)}
                    onClick={() =>
                      setSteps((old) => old.filter((_, i) => i !== idx))
                    }
                  >
                    {" "}
                    ×
                  </button>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : null}

      {savedRecipes.length > 0 ? (
        <div className="flex flex-col gap-1 border-t border-[var(--tm-border)] pt-1.5">
          <span className="text-[10.5px] font-medium text-content-muted">
            Saved browser recipes
          </span>
          {savedRecipes.map((rec) => (
            <div
              key={rec.recipeId}
              className="flex items-center justify-between gap-2 text-[11.5px]"
            >
              <span className="truncate text-content">{rec.title}</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--primary"
                  onClick={() => runRecipe(rec)}
                >
                  Run
                </button>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--ghost"
                  onClick={() => deleteRecipe(rec.recipeId)}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
