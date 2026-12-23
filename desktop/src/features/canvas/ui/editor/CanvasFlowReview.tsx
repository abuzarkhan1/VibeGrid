import type { Wire } from "../../model/canvasStudio";
import { useMemo, useState } from "react";
import { Modal } from "../../../../shared/ui/Modal";
import { CanvasFramePreview } from "../CanvasFramePreview";
import {
  frameLinks,
  screenGroups,
  splitState,
  relevantStates,
  suggestState,
  transitions,
  type ScreenState,
} from "../../model/canvasFlows";
import type { DesignFrame } from "../../model/types";

type Step = { index: number; state: ScreenState; action: string };
const button =
  "rounded-lg border border-stroke px-3 py-1.5 text-ui-sm hover:bg-content/10 focus-visible:outline-ring disabled:opacity-45";

export function CanvasFlowReview({
  frames,
  workId,
  activeId,
  layerId,
  onClose,
  onShow,
  wires = [],
  onAdd,
}: {
  frames: DesignFrame[];
  workId: string;
  wires?: Wire[];
  activeId?: string;
  layerId?: string;
  onClose(): void;
  onShow(frame: DesignFrame): void;
  onAdd?: (frames: DesignFrame[]) => Promise<void>;
}) {
  const groups = useMemo(() => screenGroups(frames), [frames]);
  const [trail, setTrail] = useState<Step[]>(() => {
    const index = Math.max(
      0,
      groups.findIndex((g) =>
        [...g.frames.values()].some((f) => f.id === activeId),
      ),
    );
    const frame = frames.find((f) => f.id === activeId);
    return [
      {
        index,
        state: frame ? splitState(frame.title).state : "Default",
        action: "",
      },
    ];
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { index, state } = trail[trail.length - 1];
  const group = groups[index];
  const base =
    group?.frames.get("Default") ?? group?.frames.values().next().value;
  const authored = group?.frames.get(state);
  const preview = useMemo(
    () =>
      authored ??
      (base
        ? suggestState(
            base,
            group.name,
            state,
            base.id === activeId ? layerId : undefined,
          )
        : null),
    [authored, base, group, state, activeId, layerId],
  );
  const go = (step: Step) => {
    setError("");
    setTrail((t) => [...t.slice(-29), step]);
  };
  const states = base
    ? [
        ...new Set([
          ...relevantStates(base, base.id === activeId ? layerId : undefined),
          ...group.frames.keys(),
          state,
        ]),
      ]
    : [];
  const missing = states.filter((s) => !group?.frames.has(s));
  const add = async (all: boolean) => {
    if (!onAdd || !base || !preview || saving) return;
    setSaving(true);
    try {
      await onAdd(
        all
          ? missing.map((s) =>
              suggestState(
                base,
                group.name,
                s,
                base.id === activeId ? layerId : undefined,
              ),
            )
          : [preview],
      );
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  };
  const links: { action: string; target: string; id?: string }[] = authored
    ? frameLinks(authored)
    : [];
  for (const wire of wires) {
    if (wire.from !== authored?.id) continue;
    const dest = frames.find((f) => f.id === wire.to);
    if (dest && !links.some((l) => l.target === dest.title))
      links.push({ action: wire.trigger, target: dest.title, id: dest.id });
  }
  return (
    <Modal title="States & flows" size="lg" fitViewport onClose={onClose}>
      {!preview || !group ? (
        <p className="p-5 text-ui">Select a screen to review its states.</p>
      ) : (
        <div className="@container flex flex-col gap-4 p-4">
          <div className="flex items-center gap-2">
            <button
              className={button}
              disabled={trail.length < 2}
              onClick={() => setTrail((t) => t.slice(0, -1))}
            >
              Back
            </button>
            <select
              aria-label="Screen"
              value={index}
              onChange={(event) => {
                const i = Number(event.target.value);
                go({
                  index: i,
                  state: groups[i].frames.has("Default")
                    ? "Default"
                    : (groups[i].frames.keys().next().value ?? "Default"),
                  action: "Open",
                });
              }}
              className="min-w-0 flex-1 rounded-lg border border-stroke bg-background-base p-2 text-ui"
            >
              {groups.map((g, i) => (
                <option key={i} value={i}>
                  {g.name}
                </option>
              ))}
            </select>
            {onAdd && missing.length > 0 && (
              <button
                className={button}
                disabled={saving}
                onClick={() => void add(true)}
              >
                Add missing states ({missing.length})
              </button>
            )}
          </div>
          <div className="flex flex-col gap-3 @min-[540px]:flex-row">
            <div
              role="group"
              aria-label="Screen states"
              className="grid max-h-[390px] overflow-y-auto grid-cols-3 gap-1 @min-[540px]:flex @min-[540px]:w-36 @min-[540px]:flex-col"
            >
              {states.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={state === s}
                  onClick={() => go({ index, state: s, action: "Preview" })}
                  className="flex items-center justify-between rounded-lg px-3 py-2 text-left text-ui text-content-muted hover:bg-content/5 aria-pressed:bg-content/10 aria-pressed:text-content"
                >
                  {s}
                  {group.frames.has(s) && (
                    <span
                      title="On canvas"
                      className="size-1.5 rounded-full bg-accent"
                    />
                  )}
                </button>
              ))}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-center overflow-hidden rounded-xl border border-stroke bg-content/5 p-3">
                <div className="pointer-events-none w-full" inert>
                  <CanvasFramePreview
                    frame={preview}
                    workId={workId}
                    className="flex items-center"
                    fitHeight={Math.min(390, window.innerHeight * 0.46)}
                  />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span
                  aria-live="polite"
                  className="text-ui-sm text-content-muted"
                >
                  {state} · {authored ? "On canvas" : "Suggested preview"}
                </span>
                {authored ? (
                  <button className={button} onClick={() => onShow(authored)}>
                    Show on canvas
                  </button>
                ) : (
                  onAdd && (
                    <button
                      className={button}
                      disabled={saving}
                      onClick={() => void add(false)}
                    >
                      Add to canvas
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
          {error && <p role="alert">{error}</p>}
          <section className="space-y-2 border-t border-stroke pt-3">
            <h3 className="text-ui font-semibold">
              {links.length ? "Screen transitions" : "Suggested transitions"}
            </h3>
            <div className="flex flex-wrap gap-2">
              {links.map(({ action, target, id }, i) => {
                const dest = splitState(target);
                const next = groups.findIndex((g) =>
                  id
                    ? g.frames.get(dest.state)?.id === id
                    : g.name === dest.name,
                );
                return (
                  <button
                    key={i}
                    className={button}
                    disabled={next < 0}
                    onClick={() =>
                      go({ index: next, state: dest.state, action })
                    }
                  >
                    {action} → {target}
                    {next < 0 ? " (missing)" : ""}
                  </button>
                );
              })}
              {!links.length &&
                (Object.prototype.hasOwnProperty.call(transitions, state)
                  ? transitions[state]
                  : [["Back", "Default"]]
                ).map(([action, next]) => (
                  <button
                    className={button}
                    key={action}
                    onClick={() => go({ index, state: next, action })}
                  >
                    {action} → {next}
                  </button>
                ))}
            </div>
            {trail.length > 1 && (
              <p className="break-words text-ui-sm text-content-muted">
                {trail
                  .slice(-5)
                  .map(
                    (step, i) =>
                      (i ? " — " + step.action + " → " : "") +
                      (groups[step.index]?.name ?? "") +
                      " · " +
                      step.state,
                  )
                  .join("")}
              </p>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
